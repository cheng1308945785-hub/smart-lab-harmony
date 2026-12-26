import * as automationService from './automationService.js';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type mysql from 'mysql2/promise';
import { pool, toUtcMysqlDateTime } from '../db/pool.js';
import { AppError } from '../middleware/envelope.js';
import { env } from '../config/env.js';
import { disconnectMqttDevice, recordEvent, queryDailyTelemetry } from './labService.js';
import * as mediaService from './mediaService.js';

export type InstrumentRole = 'viewer' | 'operator' | 'owner';
export type NodeKind = 'hi3861' | 'phone';

const ROLE_RANK: Record<InstrumentRole, number> = {
  viewer: 1,
  operator: 2,
  owner: 3
};

const now = () => toUtcMysqlDateTime(new Date());
const parseJson = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function sha256Buf(raw: string): Buffer {
  return createHash('sha256').update(raw).digest();
}

function revokedTokenHash(): string {
  return sha256Hex(`revoked-${randomBytes(32).toString('hex')}`);
}

function shapeNode(r: mysql.RowDataPacket) {
  return {
    deviceId: String(r.device_id),
    name: String(r.name),
    nodeKind: (r.node_kind as NodeKind | null) ?? null,
    instrumentId: r.instrument_id ? Number(r.instrument_id) : null,
    hardwareModel: String(r.hardware_model),
    firmwareVersion: String(r.firmware_version),
    boardProfile: String(r.board_profile),
    capabilities: parseJson(r.capabilities) as string[],
    controlMode: String(r.control_mode),
    status: String(r.status),
    lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null
  };
}

export async function getInstrumentRole(userId: number, instrumentId: number): Promise<InstrumentRole | null> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT i.owner_user_id, m.role AS member_role
       FROM instruments i
       LEFT JOIN instrument_members m
         ON m.instrument_id = i.instrument_id AND m.user_id = ?
      WHERE i.instrument_id = ?
      LIMIT 1`,
    [userId, instrumentId]
  );
  const row = rows[0];
  if (!row) return null;
  if (Number(row.owner_user_id) === userId) return 'owner';
  if (row.member_role === 'operator' || row.member_role === 'viewer') return row.member_role;
  return null;
}

export async function assertInstrumentRole(
  userId: number,
  instrumentId: number,
  minRole: InstrumentRole
): Promise<InstrumentRole> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT i.instrument_id, i.owner_user_id, m.role AS member_role
       FROM instruments i
       LEFT JOIN instrument_members m
         ON m.instrument_id = i.instrument_id AND m.user_id = ?
      WHERE i.instrument_id = ?
      LIMIT 1`,
    [userId, instrumentId]
  );
  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');
  }
  const role: InstrumentRole | null =
    Number(row.owner_user_id) === userId
      ? 'owner'
      : row.member_role === 'operator' || row.member_role === 'viewer'
        ? row.member_role
        : null;
  if (!role || ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient instrument permission');
  }
  return role;
}

export async function assertDeviceRole(
  userId: number,
  deviceId: string,
  minRole: InstrumentRole
): Promise<{ instrumentId: number; role: InstrumentRole }> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT d.device_id, d.instrument_id, i.owner_user_id, m.role AS member_role
       FROM devices d
       LEFT JOIN instruments i ON i.instrument_id = d.instrument_id
       LEFT JOIN instrument_members m
         ON m.instrument_id = d.instrument_id AND m.user_id = ?
      WHERE d.device_id = ?
      LIMIT 1`,
    [userId, deviceId]
  );
  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
  }
  if (!row.instrument_id) {
    throw new AppError(403, 'FORBIDDEN', 'Device is not bound to an accessible instrument');
  }
  const role: InstrumentRole | null =
    Number(row.owner_user_id) === userId
      ? 'owner'
      : row.member_role === 'operator' || row.member_role === 'viewer'
        ? row.member_role
        : null;
  if (!role || ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient device permission');
  }
  return { instrumentId: Number(row.instrument_id), role };
}

export async function assertAlarmRole(
  userId: number,
  alarmId: number,
  minRole: InstrumentRole
): Promise<{ deviceId: string; role: InstrumentRole }> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT device_id FROM alarms WHERE alarm_id=? LIMIT 1',
    [alarmId]
  );
  if (!rows[0]) {
    throw new AppError(404, 'VALIDATION_ERROR', 'Alarm not found');
  }
  const deviceId = String(rows[0].device_id);
  const { role } = await assertDeviceRole(userId, deviceId, minRole);
  return { deviceId, role };
}

export async function assertCommandRole(
  userId: number,
  cmdId: string,
  minRole: InstrumentRole
): Promise<{ deviceId: string; role: InstrumentRole }> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT device_id FROM commands WHERE cmd_id=? LIMIT 1',
    [cmdId]
  );
  if (!rows[0]) {
    throw new AppError(404, 'VALIDATION_ERROR', 'Command not found');
  }
  const deviceId = String(rows[0].device_id);
  const { role } = await assertDeviceRole(userId, deviceId, minRole);
  return { deviceId, role };
}

export async function getAccessibleDeviceIds(userId: number): Promise<string[]> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT d.device_id
       FROM devices d
       JOIN instruments i ON i.instrument_id = d.instrument_id
       LEFT JOIN instrument_members m
         ON m.instrument_id = i.instrument_id AND m.user_id = ?
      WHERE i.owner_user_id = ? OR m.user_id IS NOT NULL
      ORDER BY d.device_id`,
    [userId, userId]
  );
  return rows.map(r => String(r.device_id));
}

export async function listInstruments(userId: number) {
  const [instRows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT i.instrument_id, i.name, i.location, i.owner_user_id, i.created_at, i.updated_at,
            CASE WHEN i.owner_user_id = ? THEN 'owner' ELSE m.role END AS my_role
       FROM instruments i
       LEFT JOIN instrument_members m
         ON m.instrument_id = i.instrument_id AND m.user_id = ?
      WHERE i.owner_user_id = ? OR m.user_id IS NOT NULL
      ORDER BY i.instrument_id ASC`,
    [userId, userId, userId]
  );
  if (instRows.length === 0) return [];

  const instrumentIds = instRows.map(r => Number(r.instrument_id));
  const placeholders = instrumentIds.map(() => '?').join(',');

  const [deviceRows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM devices WHERE instrument_id IN (${placeholders}) ORDER BY node_kind ASC, device_id ASC`,
    instrumentIds
  );

  const [alarmRows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT d.instrument_id,
            SUM(CASE WHEN a.state = 'open' THEN 1 ELSE 0 END) AS open_cnt,
            SUM(CASE WHEN a.state = 'acked' THEN 1 ELSE 0 END) AS acked_cnt
       FROM alarms a
       JOIN devices d ON d.device_id = a.device_id
      WHERE d.instrument_id IN (${placeholders})
        AND a.state IN ('open', 'acked')
      GROUP BY d.instrument_id`,
    instrumentIds
  );

  const nodesByInstrument = new Map<number, ReturnType<typeof shapeNode>[]>();
  for (const row of deviceRows) {
    const instId = Number(row.instrument_id);
    const list = nodesByInstrument.get(instId) ?? [];
    list.push(shapeNode(row));
    nodesByInstrument.set(instId, list);
  }

  const alarmCountsByInstrument = new Map<number, { open: number; acked: number }>();
  for (const row of alarmRows) {
    alarmCountsByInstrument.set(Number(row.instrument_id), {
      open: Number(row.open_cnt),
      acked: Number(row.acked_cnt)
    });
  }

  return instRows.map(r => {
    const instrumentId = Number(r.instrument_id);
    const nodes = nodesByInstrument.get(instrumentId) ?? [];
    const alarmCounts = alarmCountsByInstrument.get(instrumentId) ?? { open: 0, acked: 0 };
    const openAlarmCount = alarmCounts.open;
    const ackedAlarmCount = alarmCounts.acked;
    const anyOnline = nodes.some(n => n.status === 'online');
    const overallStatus: 'alarm' | 'online' | 'offline' =
      openAlarmCount > 0 ? 'alarm' : anyOnline ? 'online' : 'offline';
    return {
      instrumentId,
      name: String(r.name),
      location: String(r.location ?? ''),
      ownerUserId: Number(r.owner_user_id),
      myRole: r.my_role as InstrumentRole,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
      nodes,
      openAlarmCount,
      ackedAlarmCount,
      overallStatus
    };
  });
}

export async function createInstrument(
  userId: number,
  input: { name: string; location?: string },
  traceId: string
) {
  const ts = now();
  const name = input.name.trim();
  const location = (input.location ?? '').trim();
  const [res] = await pool.execute<mysql.ResultSetHeader>(
    `INSERT INTO instruments (name, location, owner_user_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    [name, location, userId, ts, ts]
  );
  const instrumentId = res.insertId;
  await recordEvent('INSTRUMENT_CREATED', `Instrument "${name}" created`, traceId, 'user', String(userId), undefined, {
    instrumentId,
    name,
    location
  });
  const iso = new Date(ts.replace(' ', 'T') + 'Z').toISOString();
  return {
    instrumentId,
    name,
    location,
    ownerUserId: userId,
    myRole: 'owner' as InstrumentRole,
    createdAt: iso,
    updatedAt: iso,
    nodes: [],
    openAlarmCount: 0,
    ackedAlarmCount: 0,
    overallStatus: 'offline' as const
  };
}

export async function updateInstrument(userId: number, instrumentId: number, input: { name?: string; location?: string }, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM instruments WHERE instrument_id=? LIMIT 1', [instrumentId]);
  if (!rows[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');
  const name = input.name === undefined ? String(rows[0].name) : input.name.trim();
  const location = input.location === undefined ? String(rows[0].location ?? '') : input.location.trim();
  const ts = now();
  await pool.execute('UPDATE instruments SET name=?, location=?, updated_at=? WHERE instrument_id=?', [name, location, ts, instrumentId]);
  await recordEvent('INSTRUMENT_UPDATED', `Instrument "${name}" updated`, traceId, 'user', String(userId), undefined, { instrumentId, name, location });
  return getInstrumentDetail(userId, instrumentId);
}

export async function getInstrumentDetail(userId: number, instrumentId: number) {
  const myRole = await assertInstrumentRole(userId, instrumentId, 'viewer');

  const [instRows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT * FROM instruments WHERE instrument_id=? LIMIT 1',
    [instrumentId]
  );
  const inst = instRows[0];
  if (!inst) throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');

  const [deviceRows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT * FROM devices WHERE instrument_id=? ORDER BY node_kind ASC, device_id ASC',
    [instrumentId]
  );

  const deviceIds = deviceRows.map(r => String(r.device_id));
  const nodeKindByDevice = new Map<string, NodeKind | null>(
    deviceRows.map(r => [String(r.device_id), (r.node_kind as NodeKind | null) ?? null])
  );

  const actualStateByDevice = new Map<string, Record<string, unknown>>();
  let latestReadings: Array<{
    sensorKey: string;
    value: number;
    unit: string;
    rawValue: number | null;
    quality: string;
    sampledAt: string | null;
    receivedAt: string;
    deviceId: string;
    nodeKind: NodeKind | null;
  }> = [];
  let openAlarms: Array<Record<string, unknown>> = [];

  if (deviceIds.length > 0) {
    const placeholders = deviceIds.map(() => '?').join(',');
    const [cmdRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT device_id, actuator_key, actual_state
         FROM commands
        WHERE device_id IN (${placeholders})
          AND status = 'succeeded'
          AND actual_state IS NOT NULL
        ORDER BY completed_at DESC`,
      deviceIds
    );
    for (const row of cmdRows) {
      const devId = String(row.device_id);
      let states = actualStateByDevice.get(devId);
      if (!states) {
        states = {};
        actualStateByDevice.set(devId, states);
      }
      if (!(row.actuator_key in states)) {
        states[row.actuator_key] = parseJson(row.actual_state);
      }
    }

    const [telRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT t.*
         FROM telemetry t
         JOIN (
           SELECT device_id, sensor_key, MAX(received_at) AS received_at
             FROM telemetry
            WHERE device_id IN (${placeholders})
            GROUP BY device_id, sensor_key
         ) x
           ON x.device_id = t.device_id
          AND x.sensor_key = t.sensor_key
          AND x.received_at = t.received_at
        WHERE t.device_id IN (${placeholders})
        ORDER BY t.received_at DESC`,
      [...deviceIds, ...deviceIds]
    );
    const dedup = new Set<string>();
    latestReadings = [];
    for (const x of telRows) {
      const key = `${x.device_id}:${x.sensor_key}`;
      if (dedup.has(key)) continue;
      dedup.add(key);
      latestReadings.push({
        sensorKey: String(x.sensor_key),
        value: Number(x.value),
        unit: String(x.unit),
        rawValue: x.raw_value === null ? null : Number(x.raw_value),
        quality: String(x.quality),
        sampledAt: x.sampled_at ? new Date(x.sampled_at).toISOString() : null,
        receivedAt: new Date(x.received_at).toISOString(),
        deviceId: String(x.device_id),
        nodeKind: nodeKindByDevice.get(String(x.device_id)) ?? null
      });
    }

    const [alarmRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT a.alarm_id alarmId, a.device_id deviceId, a.sensor_key sensorKey, a.sample_id sampleId,
              a.threshold_version thresholdVersion, a.severity, a.state, a.trigger_value triggerValue,
              a.message, a.opened_at openedAt, a.last_seen_at lastSeenAt, a.closed_at closedAt,
              a.occurrence_count occurrenceCount, t.low_value thresholdLow, t.high_value thresholdHigh,
              d.node_kind nodeKind, d.name deviceName
         FROM alarms a
         LEFT JOIN thresholds t ON t.device_id=a.device_id AND t.sensor_key=a.sensor_key
         LEFT JOIN devices d ON d.device_id=a.device_id
        WHERE a.device_id IN (${placeholders})
          AND a.state IN ('open', 'acked')
        ORDER BY CASE WHEN a.state = 'open' THEN 0 ELSE 1 END, a.opened_at DESC
        LIMIT 100`,
      deviceIds
    );
    openAlarms = alarmRows.map(x => ({
      ...x,
      alarmId: Number(x.alarmId),
      thresholdVersion: Number(x.thresholdVersion),
      triggerValue: Number(x.triggerValue),
      occurrenceCount: Number(x.occurrenceCount),
      openedAt: new Date(x.openedAt).toISOString(),
      lastSeenAt: new Date(x.lastSeenAt).toISOString(),
      closedAt: x.closedAt ? new Date(x.closedAt).toISOString() : null,
      thresholdLow: x.thresholdLow === null ? null : Number(x.thresholdLow),
      thresholdHigh: x.thresholdHigh === null ? null : Number(x.thresholdHigh),
      nodeKind: x.nodeKind ?? null,
      deviceName: x.deviceName ?? null
    }));
  }

  let members: Array<{
    userId: number;
    username: string;
    displayName: string;
    role: 'viewer' | 'operator';
    createdAt: string;
  }> = [];
  if (myRole === 'owner') {
    const [memberRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT m.user_id, u.username, u.display_name, m.role, m.created_at
         FROM instrument_members m
         JOIN users u ON u.user_id = m.user_id
        WHERE m.instrument_id = ?
        ORDER BY m.created_at ASC`,
      [instrumentId]
    );
    members = memberRows.map(m => ({
      userId: Number(m.user_id),
      username: String(m.username),
      displayName: String(m.display_name),
      role: m.role as 'viewer' | 'operator',
      createdAt: new Date(m.created_at).toISOString()
    }));
  }

  const nodes = deviceRows.map(r => ({
    ...shapeNode(r),
    actualState: actualStateByDevice.get(String(r.device_id)) ?? {}
  }));
  const openAlarmCount = openAlarms.filter(a => a.state === 'open').length;
  const ackedAlarmCount = openAlarms.filter(a => a.state === 'acked').length;
  const overallStatus: 'alarm' | 'online' | 'offline' =
    openAlarmCount > 0 ? 'alarm' : nodes.some(n => n.status === 'online') ? 'online' : 'offline';

  return {
    instrumentId,
    name: String(inst.name),
    location: String(inst.location ?? ''),
    ownerUserId: Number(inst.owner_user_id),
    myRole,
    createdAt: new Date(inst.created_at).toISOString(),
    updatedAt: new Date(inst.updated_at).toISOString(),
    overallStatus,
    openAlarmCount,
    ackedAlarmCount,
    nodes,
    latestReadings,
    automation: await automationService.getAutomationState(instrumentId),
    latestSnapshots: (await mediaService.listSnapshots(instrumentId, 5)).snapshots,
    openAlarms,
    members
  };
}

async function unbindDeviceInTx(
  conn: mysql.PoolConnection,
  deviceId: string,
  ts: string
): Promise<void> {
  await conn.execute(
    `UPDATE commands
        SET status='expired'
      WHERE device_id=?
        AND status IN ('queued', 'sent', 'acknowledged')`,
    [deviceId]
  );
  await conn.execute(
    `UPDATE devices
        SET instrument_id=NULL, node_kind=NULL, status='offline',
            device_token_hash=?, updated_at=?
      WHERE device_id=?`,
    [revokedTokenHash(), ts, deviceId]
  );
}

export async function deleteInstrument(userId: number, instrumentId: number, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const conn = await pool.getConnection();
  const unboundIds: string[] = [];
  try {
    await conn.beginTransaction();
    const [instRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT instrument_id, owner_user_id FROM instruments WHERE instrument_id=? FOR UPDATE',
      [instrumentId]
    );
    if (!instRows[0] || Number(instRows[0].owner_user_id) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only instrument owner can delete instrument');
    }
    const [devRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT device_id FROM devices WHERE instrument_id=? FOR UPDATE',
      [instrumentId]
    );
    const ts = now();
    for (const row of devRows) {
      const devId = String(row.device_id);
      unboundIds.push(devId);
      await unbindDeviceInTx(conn, devId, ts);
    }
    await conn.execute('DELETE FROM instruments WHERE instrument_id=?', [instrumentId]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  for (const devId of unboundIds) {
    disconnectMqttDevice(devId);
  }
  await recordEvent('INSTRUMENT_DELETED', `Instrument #${instrumentId} deleted`, traceId, 'user', String(userId), undefined, {
    instrumentId,
    unboundDeviceIds: unboundIds
  });
  return { instrumentId, deleted: true };
}

export async function createPairingOrProvision(
  userId: number,
  instrumentId: number,
  input: { nodeKind: NodeKind; deviceName?: string },
  traceId: string
) {
  await assertInstrumentRole(userId, instrumentId, 'owner');

  if (input.nodeKind === 'phone') {
    const expiresInSec = 600;
    const expiresDate = new Date(Date.now() + expiresInSec * 1000);
    const expiresMysql = toUtcMysqlDateTime(expiresDate);
    let code = '';
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [instRows] = await conn.execute<mysql.RowDataPacket[]>(
        'SELECT owner_user_id FROM instruments WHERE instrument_id=? FOR UPDATE',
        [instrumentId]
      );
      if (!instRows[0] || Number(instRows[0].owner_user_id) !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'Only instrument owner can create pairing codes');
      }
      const ts = now();
      await conn.execute(
        `UPDATE pairing_codes
            SET consumed_at=?
          WHERE instrument_id=? AND node_kind='phone' AND consumed_at IS NULL`,
        [ts, instrumentId]
      );
      for (let attempt = 0; attempt < 5; attempt++) {
        code = String(randomInt(0, 1_000_000)).padStart(6, '0');
        try {
          await conn.execute(
            `INSERT INTO pairing_codes (code_hash, instrument_id, node_kind, created_by, expires_at, created_at)
             VALUES (?, ?, 'phone', ?, ?, ?)`,
            [sha256Buf(code), instrumentId, userId, expiresMysql, ts]
          );
          break;
        } catch (e) {
          if (attempt < 4 && e instanceof Error && 'code' in e && e.code === 'ER_DUP_ENTRY') {
            continue;
          }
          throw e;
        }
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }

    await recordEvent('PAIRING_CODE_CREATED', 'Phone pairing code generated', traceId, 'user', String(userId), undefined, {
      instrumentId,
      nodeKind: 'phone',
      expiresAt: expiresDate.toISOString()
    });
    return {
      nodeKind: 'phone' as const,
      pairingCode: code,
      expiresAt: expiresDate.toISOString(),
      expiresInSec,
      instrumentId
    };
  }

  // Provision Hi3861 box atomically
  const conn = await pool.getConnection();
  let replacedDeviceId: string | null = null;
  let newDeviceId = '';
  let rawToken = '';
  try {
    await conn.beginTransaction();
    const [instRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT instrument_id, name, owner_user_id FROM instruments WHERE instrument_id=? FOR UPDATE',
      [instrumentId]
    );
    if (!instRows[0] || Number(instRows[0].owner_user_id) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only instrument owner can provision hardware');
    }
    const ts = now();
    const [existing] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT device_id FROM devices WHERE instrument_id=? AND node_kind='hi3861' FOR UPDATE`,
      [instrumentId]
    );
    if (existing[0]) {
      replacedDeviceId = String(existing[0].device_id);
      await unbindDeviceInTx(conn, replacedDeviceId, ts);
    }

    newDeviceId = `hw-${randomBytes(6).toString('hex')}`;
    rawToken = randomBytes(24).toString('hex');
    const deviceName = input.deviceName?.trim() || `${String(instRows[0].name)} 环境盒 (Hi3861)`;

    await conn.execute(
      `INSERT INTO devices
        (device_id, name, hardware_model, firmware_version, board_profile, capabilities,
         device_token_hash, instrument_id, node_kind, control_mode, status, created_at, updated_at)
       VALUES (?, ?, 'Hi3861V100', '1.0.0', 'ENV',
               JSON_ARRAY('temp','humi','smoke','buzzer','oled_msg'),
               ?, ?, 'hi3861', 'auto', 'offline', ?, ?)`,
      [newDeviceId, deviceName, sha256Hex(rawToken), instrumentId, ts, ts]
    );

    await conn.execute(
      `INSERT INTO thresholds
        (device_id, sensor_key, low_value, high_value, hysteresis, debounce_samples, cooldown_seconds, enabled, version, updated_by, updated_at)
       VALUES
        (?, 'temp', 10, 32, 1, 3, 60, TRUE, 1, ?, ?),
        (?, 'humi', 20, 80, 2, 3, 60, TRUE, 1, ?, ?),
        (?, 'smoke', NULL, 300, 20, 3, 60, TRUE, 1, ?, ?)`,
      [newDeviceId, userId, ts, newDeviceId, userId, ts, newDeviceId, userId, ts]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  if (replacedDeviceId) {
    disconnectMqttDevice(replacedDeviceId);
  }
  await recordEvent('NODE_PROVISIONED', `Hi3861 node ${newDeviceId} provisioned`, traceId, 'user', String(userId), newDeviceId, {
    instrumentId,
    nodeKind: 'hi3861',
    replacedDeviceId
  });
  return {
    nodeKind: 'hi3861' as const,
    deviceId: newDeviceId,
    deviceToken: rawToken,
    instrumentId,
    mqttHost: env.publicMqttHost,
    mqttPort: env.publicMqttPort,
    mqttEndpoint: `${env.publicMqttHost}:${env.publicMqttPort}`,
    softApHint: '192.168.5.1'
  };
}

export async function redeemPairingCode(
  input: { pairingCode: string; deviceName?: string },
  traceId: string
) {
  const codeHash = sha256Buf(input.pairingCode);
  const conn = await pool.getConnection();
  let replacedDeviceId: string | null = null;
  let newDeviceId = '';
  let rawToken = '';
  let instrumentId = 0;
  let instrumentName = '';
  try {
    await conn.beginTransaction();
    const [lookup] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT instrument_id FROM pairing_codes WHERE code_hash=?', [codeHash]);
    if (!lookup[0]) throw new AppError(400, 'INVALID_PAIRING_CODE', 'Pairing code is invalid or expired');
    instrumentId = Number(lookup[0].instrument_id);
    const [instRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT instrument_id, name FROM instruments WHERE instrument_id=? FOR UPDATE',
      [instrumentId]
    );
    if (!instRows[0]) {
      throw new AppError(400, 'INVALID_PAIRING_CODE', 'Pairing code is invalid or expired');
    }
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT * FROM pairing_codes WHERE code_hash=? FOR UPDATE',
      [codeHash]
    );
    const codeRow = rows[0];
    if (
      !codeRow || Number(codeRow.instrument_id) !== instrumentId ||
      codeRow.consumed_at !== null ||
      codeRow.node_kind !== 'phone' ||
      new Date(codeRow.expires_at).getTime() <= Date.now()
    ) {
      throw new AppError(400, 'INVALID_PAIRING_CODE', 'Pairing code is invalid or expired');
    }

    instrumentName = String(instRows[0].name);
    const ts = now();

    const [existing] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT device_id FROM devices WHERE instrument_id=? AND node_kind='phone' FOR UPDATE`,
      [instrumentId]
    );
    if (existing[0]) {
      replacedDeviceId = String(existing[0].device_id);
      await unbindDeviceInTx(conn, replacedDeviceId, ts);
    }

    newDeviceId = `mob-${randomBytes(6).toString('hex')}`;
    rawToken = randomBytes(24).toString('hex');
    const deviceName = input.deviceName?.trim() || `${instrumentName} 声振节点`;
    const creatorId = Number(codeRow.created_by);

    await conn.execute(
      `INSERT INTO devices
        (device_id, name, hardware_model, firmware_version, board_profile, capabilities,
         device_token_hash, instrument_id, node_kind, control_mode, status, created_at, updated_at)
       VALUES (?, ?, 'Android-MEMS', '1.0.0', 'MOBILE',
               JSON_ARRAY('vib','noise','alarm_strobe','oled_msg'),
               ?, ?, 'phone', 'auto', 'offline', ?, ?)`,
      [newDeviceId, deviceName, sha256Hex(rawToken), instrumentId, ts, ts]
    );

    await conn.execute(
      `INSERT INTO thresholds
        (device_id, sensor_key, low_value, high_value, hysteresis, debounce_samples, cooldown_seconds, enabled, version, updated_by, updated_at)
       VALUES
        (?, 'vib', NULL, 3.5, 0.5, 2, 30, TRUE, 1, ?, ?),
        (?, 'noise', NULL, 75, 5, 2, 30, TRUE, 1, ?, ?)`,
      [newDeviceId, creatorId, ts, newDeviceId, creatorId, ts]
    );

    await conn.execute(
      'UPDATE pairing_codes SET consumed_at=?, consumed_device_id=? WHERE pairing_id=?',
      [ts, newDeviceId, codeRow.pairing_id]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  if (replacedDeviceId) {
    disconnectMqttDevice(replacedDeviceId);
  }
  await recordEvent('NODE_PAIRED', `Mobile node ${newDeviceId} paired to instrument #${instrumentId}`, traceId, 'device', newDeviceId, newDeviceId, {
    instrumentId,
    instrumentName,
    nodeKind: 'phone',
    replacedDeviceId
  });
  return {
    deviceId: newDeviceId,
    deviceToken: rawToken,
    instrumentId,
    instrumentName,
    nodeKind: 'phone' as const,
    boardProfile: 'MOBILE' as const
  };
}

export async function unbindNode(
  userId: number,
  instrumentId: number,
  nodeKind: NodeKind,
  traceId: string
) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const conn = await pool.getConnection();
  let unboundDeviceId = '';
  try {
    await conn.beginTransaction();
    const [instRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT owner_user_id FROM instruments WHERE instrument_id=? FOR UPDATE',
      [instrumentId]
    );
    if (!instRows[0] || Number(instRows[0].owner_user_id) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only instrument owner can unbind nodes');
    }
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT device_id FROM devices WHERE instrument_id=? AND node_kind=? FOR UPDATE',
      [instrumentId, nodeKind]
    );
    if (!rows[0]) {
      throw new AppError(404, 'DEVICE_NOT_FOUND', 'No bound node found for this slot');
    }
    unboundDeviceId = String(rows[0].device_id);
    await unbindDeviceInTx(conn, unboundDeviceId, now());
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  disconnectMqttDevice(unboundDeviceId);
  await recordEvent('NODE_UNBOUND', `Node ${unboundDeviceId} unbound from instrument #${instrumentId}`, traceId, 'user', String(userId), unboundDeviceId, {
    instrumentId,
    nodeKind
  });
  return { instrumentId, nodeKind, unboundDeviceId };
}

export async function upsertInstrumentMember(
  userId: number,
  instrumentId: number,
  input: { username: string; role: 'viewer' | 'operator' },
  traceId: string
) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const [userRows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT user_id, username, display_name FROM users WHERE username=? AND is_active=TRUE LIMIT 1',
    [input.username.trim()]
  );
  const target = userRows[0];
  if (!target) {
    throw new AppError(404, 'VALIDATION_ERROR', 'Target user not found');
  }
  const targetUserId = Number(target.user_id);
  if (targetUserId === userId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Owner already has full instrument permissions');
  }
  await pool.execute(
    `INSERT INTO instrument_members (instrument_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE role=VALUES(role)`,
    [instrumentId, targetUserId, input.role, now()]
  );
  await recordEvent('INSTRUMENT_MEMBER_UPSERTED', `Member ${target.username} set as ${input.role}`, traceId, 'user', String(userId), undefined, {
    instrumentId,
    targetUserId,
    role: input.role
  });
  return {
    instrumentId,
    userId: targetUserId,
    username: String(target.username),
    displayName: String(target.display_name),
    role: input.role
  };
}

export async function removeInstrumentMember(
  userId: number,
  instrumentId: number,
  targetUserId: number,
  traceId: string
) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const [res] = await pool.execute<mysql.ResultSetHeader>(
    'DELETE FROM instrument_members WHERE instrument_id=? AND user_id=?',
    [instrumentId, targetUserId]
  );
  if (res.affectedRows === 0) {
    throw new AppError(404, 'VALIDATION_ERROR', 'Member not found on this instrument');
  }
  await recordEvent('INSTRUMENT_MEMBER_REMOVED', `Member #${targetUserId} removed`, traceId, 'user', String(userId), undefined, {
    instrumentId,
    targetUserId
  });
  return { instrumentId, userId: targetUserId, removed: true };
}


function csvCell(value: unknown): string {
  const isNumber = (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value));
  let text = value === null || value === undefined ? '' : String(value);
  if (!isNumber && (/^[\t\r ]*[=+\-@]/.test(text) || /^[\t\r]/.test(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function exportInstrumentReport(userId: number, instrumentId: number, days = 7) {
  await assertInstrumentRole(userId, instrumentId, 'viewer');
  const [instRows] = await pool.execute<mysql.RowDataPacket[]>('SELECT instrument_id,name,location,owner_user_id,created_at,updated_at FROM instruments WHERE instrument_id=?', [instrumentId]);
  if (!instRows[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');
  const [nodes] = await pool.execute<mysql.RowDataPacket[]>('SELECT device_id,node_kind,name FROM devices WHERE instrument_id=? ORDER BY device_id', [instrumentId]);
  const ids = nodes.map(n => String(n.device_id));
  const telemetry: mysql.RowDataPacket[] = [];
  const daily: unknown[] = [];
  const alarms: mysql.RowDataPacket[] = [];
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [t] = await pool.execute<mysql.RowDataPacket[]>(`SELECT device_id,sensor_key,\`value\`,unit,quality,sampled_at,received_at FROM telemetry WHERE device_id IN (${ph}) AND received_at>=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY) ORDER BY received_at DESC LIMIT 500`, [...ids, days]);
    telemetry.push(...t);
    for (const id of ids) daily.push(...await queryDailyTelemetry(id, { limit: 90 }));
    const [a] = await pool.execute<mysql.RowDataPacket[]>(`SELECT a.alarm_id alarmId,a.device_id deviceId,a.sensor_key sensorKey,a.severity,a.state,a.trigger_value triggerValue,a.message,a.opened_at openedAt,a.closed_at closedAt,t.low_value thresholdLow,t.high_value thresholdHigh,d.node_kind nodeKind,d.name deviceName FROM alarms a LEFT JOIN thresholds t ON t.device_id=a.device_id AND t.sensor_key=a.sensor_key LEFT JOIN devices d ON d.device_id=a.device_id WHERE a.device_id IN (${ph}) ORDER BY a.opened_at DESC LIMIT 200`, ids);
    alarms.push(...a);
  }
  const rows: string[][] = [];
  rows.push(['Instrument summary']);
  rows.push(['instrumentId','name','location','ownerUserId','createdAt','updatedAt']);
  rows.push([instRows[0].instrument_id,instRows[0].name,instRows[0].location,instRows[0].owner_user_id,new Date(instRows[0].created_at).toISOString(),new Date(instRows[0].updated_at).toISOString()] as string[]);
  rows.push([]); rows.push(['Daily trend summary']);
  rows.push(['day','deviceId','sensorKey','minValue','maxValue','avgValue','sampleCount','source']);
  for (const d of daily as any[]) rows.push([d.day,d.deviceId,d.sensorKey,d.minValue,d.maxValue,d.avgValue,d.sampleCount,d.source]);
  rows.push([]); rows.push(['Recent telemetry samples']);
  rows.push(['deviceId','sensorKey','value','unit','quality','sampledAt','receivedAt']);
  for (const t of telemetry) rows.push([t.device_id,t.sensor_key,t.value,t.unit,t.quality,t.sampled_at ? new Date(t.sampled_at).toISOString() : '',new Date(t.received_at).toISOString()] as string[]);
  rows.push([]); rows.push(['Alarm history']);
  rows.push(['alarmId','deviceId','sensorKey','severity','state','triggerValue','thresholdLow','thresholdHigh','nodeKind','deviceName','message','openedAt','closedAt']);
  for (const a of alarms) rows.push([a.alarmId,a.deviceId,a.sensorKey,a.severity,a.state,a.triggerValue,a.thresholdLow,a.thresholdHigh,a.nodeKind,a.deviceName,a.message,a.openedAt ? new Date(a.openedAt).toISOString() : '',a.closedAt ? new Date(a.closedAt).toISOString() : ''] as string[]);
  const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const filename = `instrument-${instrumentId}-report.csv`;
  return { filename, csv, stats: { telemetryCount: telemetry.length, dailyCount: daily.length, alarmCount: alarms.length } };
}

