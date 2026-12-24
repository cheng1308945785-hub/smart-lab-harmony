import type mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';

export interface RetentionPolicy {
  telemetryRetentionDays: number;
  telemetryMaxRows: number;
  eventLogRetentionDays: number;
  eventLogMaxRows: number;
  commandRetentionDays: number;
  /** Restricts all rows affected by the sweep. Intended for isolated integration tests. */
  deviceId?: string;
}

const BATCH_SIZE = 500;

const configuredPolicy = (): RetentionPolicy => ({
  telemetryRetentionDays: env.telemetryRetentionDays,
  telemetryMaxRows: env.telemetryMaxRows,
  eventLogRetentionDays: env.eventLogRetentionDays,
  eventLogMaxRows: env.eventLogMaxRows,
  commandRetentionDays: env.commandRetentionDays
});

function assertIntRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid retention policy ${name}: expected integer in [${min}, ${max}]`);
  }
}

function validatePolicy(policy: RetentionPolicy): void {
  assertIntRange('telemetryRetentionDays', policy.telemetryRetentionDays, 1, 3650);
  assertIntRange('telemetryMaxRows', policy.telemetryMaxRows, 1, 10000000);
  assertIntRange('eventLogRetentionDays', policy.eventLogRetentionDays, 1, 3650);
  assertIntRange('eventLogMaxRows', policy.eventLogMaxRows, 1, 10000000);
  assertIntRange('commandRetentionDays', policy.commandRetentionDays, 1, 3650);
}

let sweepInFlight: Promise<void> | undefined;
let lastSweepAt: string | null = null;

interface CandidateTelemetryRow {
  sample_id: string;
  sensor_key: string;
  device_id: string;
  day: string;
  value: number;
}

async function telemetryCount(conn: mysql.Pool | mysql.PoolConnection, deviceId?: string): Promise<number> {
  const q = deviceId ? 'SELECT COUNT(*) AS n FROM telemetry WHERE device_id=?' : 'SELECT COUNT(*) AS n FROM telemetry';
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(q, deviceId ? [deviceId] : []);
  return Number(rows[0].n);
}

/**
 * Atomically folds an exact batch of telemetry rows being retired into `daily_telemetry`
 * and deletes those exact rows by primary key in a single transaction.
 * Because every retired row is folded exactly once in the same transaction that removes it,
 * partial-day rollovers and repeated sweeps are exact and idempotent.
 */
async function archiveAndDeleteTelemetryBatch(
  selectSql: string,
  selectParams: any[]
): Promise<number> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rawRows] = await conn.execute<mysql.RowDataPacket[]>(selectSql, selectParams);
    if (rawRows.length === 0) {
      await conn.commit();
      return 0;
    }
    const rows: CandidateTelemetryRow[] = rawRows.map(r => ({
      sample_id: String(r.sample_id),
      sensor_key: String(r.sensor_key),
      device_id: String(r.device_id),
      day: String(r.day),
      value: Number(r.value)
    }));

    const groups = new Map<string, { day: string; deviceId: string; sensorKey: string; min: number; max: number; sum: number; count: number }>();
    for (const row of rows) {
      const k = `${row.day}|${row.device_id}|${row.sensor_key}`;
      const existing = groups.get(k);
      if (!existing) {
        groups.set(k, { day: row.day, deviceId: row.device_id, sensorKey: row.sensor_key, min: row.value, max: row.value, sum: row.value, count: 1 });
      } else {
        if (row.value < existing.min) existing.min = row.value;
        if (row.value > existing.max) existing.max = row.value;
        existing.sum += row.value;
        existing.count += 1;
      }
    }

    for (const g of groups.values()) {
      const avg = g.sum / g.count;
      await conn.execute(
        `INSERT INTO daily_telemetry (\`day\`,device_id,sensor_key,min_value,max_value,avg_value,sample_count)
         VALUES (?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           min_value = LEAST(min_value, VALUES(min_value)),
           max_value = GREATEST(max_value, VALUES(max_value)),
           avg_value = (avg_value * sample_count + VALUES(avg_value) * VALUES(sample_count)) / (sample_count + VALUES(sample_count)),
           sample_count = sample_count + VALUES(sample_count)`,
        [g.day, g.deviceId, g.sensorKey, g.min, g.max, avg, g.count]
      );
    }

    const tuplePlaceholders = rows.map(() => '(?,?)').join(',');
    const deleteParams: string[] = [];
    for (const row of rows) {
      deleteParams.push(row.sample_id, row.sensor_key);
    }
    const [delResult] = await conn.execute<mysql.ResultSetHeader>(
      `DELETE FROM telemetry WHERE (sample_id, sensor_key) IN (${tuplePlaceholders})`,
      deleteParams
    );
    await conn.commit();
    return delResult.affectedRows;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function runSweep(policy: RetentionPolicy): Promise<void> {
  validatePolicy(policy);
  const deviceWhere = policy.deviceId ? ' AND device_id=?' : '';
  const deviceOnlyWhere = policy.deviceId ? ' WHERE device_id=?' : '';
  const deviceParams = policy.deviceId ? [policy.deviceId] : [];

  // 1. Telemetry TTL rollover (fixed snapshot cutoff per sweep, atomic archive + delete)
  const [cutoffRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DATE_FORMAT(DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${policy.telemetryRetentionDays} DAY), '%Y-%m-%d %H:%i:%s.%f') AS cutoff`
  );
  const telemetryCutoff = String(cutoffRows[0].cutoff).slice(0, 23);
  for (;;) {
    const deleted = await archiveAndDeleteTelemetryBatch(
      `SELECT sample_id, sensor_key, device_id, DATE_FORMAT(received_at, '%Y-%m-%d') AS day, \`value\`
       FROM telemetry
       WHERE received_at < ?${deviceWhere}
       ORDER BY received_at ASC, sample_id ASC, sensor_key ASC
       LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED`,
      [telemetryCutoff, ...deviceParams]
    );
    if (deleted < BATCH_SIZE) break;
  }

  // 2. Telemetry max-row cap rollover (oldest-first, atomic archive + delete)
  for (;;) {
    const count = await telemetryCount(pool, policy.deviceId);
    const excess = count - policy.telemetryMaxRows;
    if (excess <= 0) break;
    const limit = Math.min(BATCH_SIZE, excess);
    const deleted = await archiveAndDeleteTelemetryBatch(
      `SELECT sample_id, sensor_key, device_id, DATE_FORMAT(received_at, '%Y-%m-%d') AS day, \`value\`
       FROM telemetry${deviceOnlyWhere}
       ORDER BY received_at ASC, sample_id ASC, sensor_key ASC
       LIMIT ${limit} FOR UPDATE SKIP LOCKED`,
      deviceParams
    );
    if (deleted === 0) break;
  }

  // 3. Event logs TTL + max-row cap rollover (oldest event_id first)
  for (;;) {
    const [res] = await pool.execute<mysql.ResultSetHeader>(
      `DELETE FROM event_logs
       WHERE occurred_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY)${deviceWhere}
       ORDER BY event_id ASC LIMIT ${BATCH_SIZE}`,
      [policy.eventLogRetentionDays, ...deviceParams]
    );
    if (res.affectedRows < BATCH_SIZE) break;
  }
  for (;;) {
    const q = policy.deviceId ? 'SELECT COUNT(*) AS n FROM event_logs WHERE device_id=?' : 'SELECT COUNT(*) AS n FROM event_logs';
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(q, deviceParams);
    const excess = Number(rows[0].n) - policy.eventLogMaxRows;
    if (excess <= 0) break;
    const limit = Math.min(BATCH_SIZE, excess);
    const [res] = await pool.execute<mysql.ResultSetHeader>(
      `DELETE FROM event_logs WHERE event_id IN (
         SELECT event_id FROM (
           SELECT event_id FROM event_logs${deviceOnlyWhere} ORDER BY event_id ASC LIMIT ${limit}
         ) oldest
       )`,
      deviceParams
    );
    if (res.affectedRows === 0) break;
  }

  // 4. Terminal command pruning: never touch in-flight (queued/sent/acknowledged),
  // and always preserve the newest succeeded state-bearing command per (device_id, actuator_key).
  for (;;) {
    const [res] = await pool.execute<mysql.ResultSetHeader>(
      `DELETE FROM commands
       WHERE status IN ('succeeded','failed','expired')
         AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY)${deviceWhere}
         AND cmd_id NOT IN (
           SELECT latest_cmd_id FROM (
             SELECT SUBSTRING_INDEX(
               GROUP_CONCAT(cmd_id ORDER BY COALESCE(completed_at, created_at) DESC, cmd_id DESC),
               ',', 1
             ) AS latest_cmd_id
             FROM commands
             WHERE status = 'succeeded' AND actual_state IS NOT NULL${deviceWhere}
             GROUP BY device_id, actuator_key
           ) keep_latest
         )
       ORDER BY created_at ASC LIMIT ${BATCH_SIZE}`,
      [policy.commandRetentionDays, ...deviceParams, ...deviceParams]
    );
    if (res.affectedRows < BATCH_SIZE) break;
  }

  lastSweepAt = new Date().toISOString();
}

export function runRetentionSweep(policyOverrides?: Partial<RetentionPolicy>): Promise<void> {
  if (sweepInFlight) return sweepInFlight;
  const policy = { ...configuredPolicy(), ...policyOverrides };
  sweepInFlight = runSweep(policy).finally(() => { sweepInFlight = undefined; });
  return sweepInFlight;
}

export async function drainRetentionSweep(): Promise<void> {
  if (sweepInFlight) {
    try {
      await sweepInFlight;
    } catch {
      // Errors are logged by the caller/interval handler.
    }
  }
}

export async function getStorageStats() {
  const [counts] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT (SELECT COUNT(*) FROM telemetry) telemetryRows,(SELECT COUNT(*) FROM event_logs) eventLogRows,(SELECT COUNT(*) FROM daily_telemetry) dailySummaryRows'
  );
  return {
    telemetryRows: Number(counts[0].telemetryRows),
    eventLogRows: Number(counts[0].eventLogRows),
    dailySummaryRows: Number(counts[0].dailySummaryRows),
    telemetryMaxRows: env.telemetryMaxRows,
    telemetryRetentionDays: env.telemetryRetentionDays,
    eventLogMaxRows: env.eventLogMaxRows,
    lastSweepAt
  };
}
