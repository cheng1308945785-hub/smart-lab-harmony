import { evaluateInstrumentAutomation } from './automationService.js';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type mysql from 'mysql2/promise';
import { pool, toUtcMysqlDateTime } from '../db/pool.js';
import { AppError } from '../middleware/envelope.js';
import { logoutToken as revoke } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { assertDeviceRole, getAccessibleDeviceIds } from './instrumentService.js';
interface TimeRange {
  from?: string;
  to?: string;
}
interface TelemetryQuery extends TimeRange {
  sensor?: string;
  limit?: number;
}
interface TelemetryInput {
  sampleId: string;
  bootId: string;
  seq: number;
  boardProfile: string;
  sampledAt?: string;
  readings: Array<{
    sensorKey: string;
    value: number;
    rawValue?: number;
    unit: string;
    quality: string;
  }>;
}
interface ThresholdInput {
  lowValue?: number | null;
  highValue?: number | null;
  hysteresis: number;
  debounceSamples: number;
  cooldownSeconds: number;
  enabled: boolean;
}
interface CommandInput {
  actuatorKey: string;
  desiredState: Record<string, unknown>;
  ttlSec: number;
}
interface CommandResult {
  status: 'succeeded' | 'failed';
  resultCode: string;
  resultMessage?: string;
  actualState: Record<string, unknown>;
}

const now = () => toUtcMysqlDateTime(new Date());
const json = (v: unknown) => typeof v === 'string' ? JSON.parse(v) : v;

export interface MqttPublisher {
  publishCommand(deviceId: string, command: unknown): void | Promise<void>;
  publishThreshold(deviceId: string, threshold: unknown): void | Promise<void>;
  publishState(deviceId: string, state: unknown): void | Promise<void>;
  disconnectDevice?(deviceId: string): void;
}
let mqttPublisher: MqttPublisher | null = null;
let mqttPort = env.mqttPort;

export function setMqttPublisher(pub: MqttPublisher | null, port = env.mqttPort): void {
  mqttPublisher = pub;
  mqttPort = port;
}

export function disconnectMqttDevice(deviceId: string): void {
  try {
    mqttPublisher?.disconnectDevice?.(deviceId);
  } catch (error) {
    console.error('MQTT disconnect failed', error);
  }
}

export function getMqttStatus(): {
  running: boolean;
  port: number;
} {
  return { running: mqttPublisher !== null, port: mqttPort };
}

function publishSafely(publish: () => void | Promise<void>): void {
  try {
    void Promise.resolve(publish()).catch(error => console.error('MQTT publish failed', error));
  } catch (error) {
    console.error('MQTT publish failed', error);
  }
}

export async function recordEvent(type: string, message: string, traceId: string, actorType = 'user', actorId?: string, deviceId?: string, details?: unknown) {
  await pool.execute(
    `INSERT INTO event_logs (occurred_at, level, actor_type, actor_id, device_id, trace_id,
       event_type, message, details) VALUES (?, 'info',?,?,?,?,?,?,?)`, [
    now(), actorType, actorId ?? null, deviceId ?? null, traceId, type, message, details ? JSON.stringify(details) : null
  ]);
}
const event = recordEvent;
const userShape = (r: mysql.RowDataPacket) => ({
  userId: Number(r.user_id),
  username: r.username,
  displayName: r.display_name,
  role: r.role
});

export async function health() {
  await pool.query('SELECT 1');
  return {
    status: 'up',
    mode: 'mysql',
    db: 'up',
    uptimeSec: Math.floor(process.uptime()),
    mqtt: { enabled: env.mqttEnabled, ...getMqttStatus(), publicEndpoint: `${env.publicMqttHost}:${env.publicMqttPort}` }
  };
}

export async function registerUser(input: {
  username: string;
  password: string;
  displayName: string;
}, traceId: string) {
  const hash = await bcrypt.hash(input.password, 10);
  try {
    const [r] = await pool.execute<mysql.ResultSetHeader>(
      `INSERT INTO users(username, password_hash, display_name, role, is_active, created_at)
       VALUES(?,?,?, 'member', TRUE,?)`, [input.username, hash, input.displayName, now()]);
    const u = {
      userId: r.insertId,
      username: input.username,
      displayName: input.displayName,
      role: 'member'
    };
    await event('USER_REGISTERED', 'User registered', traceId, 'user', String(u.userId));
    return u;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ER_DUP_ENTRY')
      throw new AppError(409, 'VALIDATION_ERROR', 'Username already exists');
    throw e;
  }
}

export async function loginUser(username: string, password: string) {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM users WHERE username=? AND is_active=TRUE', [username]);
  const r = rows[0];
  if (!r || !await bcrypt.compare(password, r.password_hash))
    throw new AppError(401, 'AUTH_REQUIRED', 'Invalid username or password');
  return userShape(r);
}

export async function logoutToken(token: string) {
  await revoke(token);
}

export async function getUserById(id: number) {
  const [r] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM users WHERE user_id=? AND is_active=TRUE', [id]);
  if (!r[0])
    throw new AppError(401, 'AUTH_REQUIRED', 'User no longer active');
  return userShape(r[0]);
}

async function requireDevice(id: string) {
  const [r] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM devices WHERE device_id=?', [id]);
  if (!r[0])
    throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
  return r[0];
}

function deviceShape(r: mysql.RowDataPacket) {
  return {
    deviceId: r.device_id,
    name: r.name,
    hardwareModel: r.hardware_model,
    firmwareVersion: r.firmware_version,
    boardProfile: r.board_profile,
    capabilities: json(r.capabilities),
    instrumentId: r.instrument_id ? Number(r.instrument_id) : null,
    nodeKind: r.node_kind ?? null,
    controlMode: r.control_mode,
    status: r.status,
    lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null
  };
}

export async function setDeviceAvailability(deviceId: string, status: 'online' | 'offline', traceId: string) {
  await requireDevice(deviceId);
  const received = now();
  await pool.execute(
    `UPDATE devices
     SET status=?, last_seen_at=IF(?='online',?, last_seen_at), updated_at=?
     WHERE device_id=?`, [status, status, received, received, deviceId]);
  await event('DEVICE_AVAILABILITY', `Device ${status}`, traceId, 'device', deviceId, deviceId, { status });
}

export async function updateDeviceControlMode(deviceId: string, controlMode: 'auto' | 'manual', userId: number, traceId: string) {
  await requireDevice(deviceId);
  const updated = now();
  await pool.execute('UPDATE devices SET control_mode=?,updated_at=? WHERE device_id=?', [controlMode, updated, deviceId]);
  await event('CONTROL_MODE_UPDATED', 'Device control mode updated', traceId, 'user', String(userId), deviceId, { controlMode });
  const device = await getDeviceDetail(deviceId);
  if (mqttPublisher)
    publishSafely(() => mqttPublisher!.publishState(deviceId, {
      boardProfile: device.boardProfile,
      capabilities: device.capabilities,
      controlMode: device.controlMode,
      actualState: device.actualState
    }));
  return device;
}

export async function listDevices(userId: number) {
  const [r] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT d.*
       FROM devices d
       JOIN instruments i ON i.instrument_id = d.instrument_id
       LEFT JOIN instrument_members m
         ON m.instrument_id = i.instrument_id AND m.user_id = ?
      WHERE i.owner_user_id = ? OR m.user_id IS NOT NULL
      ORDER BY d.device_id`,
    [userId, userId]
  );
  return r.map(deviceShape);
}

export async function getDeviceDetail(id: string) {
  const d = await requireDevice(id);
  const [r] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT actuator_key, actual_state, completed_at
     FROM commands
     WHERE device_id=?
     AND status='succeeded'
     AND actual_state IS NOT NULL
     ORDER BY completed_at DESC`, [id]);
  const states: Record<string, unknown> = {};
  for (const x of r)
    if (!(x.actuator_key in states))
      states[x.actuator_key] = json(x.actual_state);
  return { ...deviceShape(d), actualState: states };
}

export async function ingestTelemetry(id: string, body: TelemetryInput, traceId: string) {
  const c = await pool.getConnection();
  let released = false;
  try {
    await c.beginTransaction();
    const [ds] = await c.execute<mysql.RowDataPacket[]>('SELECT device_id FROM devices WHERE device_id=? FOR UPDATE', [id]);
    if (!ds[0])
      throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
    const received = now();
    for (const x of body.readings)
      await c.execute(
        `INSERT INTO telemetry(sample_id, device_id, boot_id, seq, sensor_key, \`value\`, unit,
           raw_value, quality, sampled_at, received_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [
        body.sampleId, id, body.bootId, body.seq, x.sensorKey, x.value, x.unit, x.rawValue ?? null, x.quality, body.sampledAt ? toUtcMysqlDateTime(new Date(body.sampledAt)) : null, received
      ]);
    await c.execute(
      `UPDATE devices
       SET last_seen_at=?, status='online', boot_id=?, board_profile=?, updated_at=?
       WHERE device_id=?`, [received, body.bootId, body.boardProfile, received, id]);
    for (const x of body.readings) {
      if (x.quality === 'invalid' || x.quality === 'warming' || x.quality === 'warming_up') continue;
      const [ts] = await c.execute<mysql.RowDataPacket[]>(
        `SELECT *
         FROM thresholds
         WHERE device_id=?
         AND sensor_key=?
         AND enabled=TRUE`, [id, x.sensorKey]);
      const t = ts[0];
      if (!t)
        continue;
      const [as] = await c.execute<mysql.RowDataPacket[]>(
        `SELECT *
         FROM alarms
         WHERE device_id=?
         AND sensor_key=?
         AND state IN ('open', 'acked')
         ORDER BY alarm_id DESC LIMIT 1 FOR UPDATE`, [id, x.sensorKey]);
      const a = as[0];
      const outside = (t.low_value !== null && x.value < t.low_value) || (t.high_value !== null && x.value > t.high_value);
      if (a) {
        const safe = (t.low_value === null || x.value >= t.low_value + t.hysteresis) && (t.high_value === null || x.value <= t.high_value - t.hysteresis);
        if (safe)
          await c.execute(
            `UPDATE alarms
             SET state='resolved', closed_at=?, last_seen_at=?
             WHERE alarm_id=?`, [received, received, a.alarm_id]);
        else if (outside)
          await c.execute(
            `UPDATE alarms
             SET last_seen_at=?, occurrence_count=occurrence_count+1, trigger_value=?
             WHERE alarm_id=?`, [received, x.value, a.alarm_id]);
      } else if (outside) {
        const debounceCount = Number(t.debounce_samples);
        const [recent] = await c.execute<mysql.RowDataPacket[]>(
          `SELECT \`value\` FROM telemetry
           WHERE device_id=? AND sensor_key=? AND quality NOT IN ('invalid','warming','warming_up')
           ORDER BY received_at DESC, sample_id DESC LIMIT ${debounceCount}`,
          [id, x.sensorKey]
        );
        const allViolating = recent.length === debounceCount && recent.every(row =>
          (t.low_value !== null && Number(row.value) < Number(t.low_value)) ||
          (t.high_value !== null && Number(row.value) > Number(t.high_value))
        );
        const [lastClosed] = await c.execute<mysql.RowDataPacket[]>(
          `SELECT closed_at FROM alarms WHERE device_id=? AND sensor_key=? AND state='resolved'
           ORDER BY closed_at DESC, alarm_id DESC LIMIT 1`, [id, x.sensorKey]);
        const coolingDown = lastClosed[0]?.closed_at &&
          Date.now() - new Date(lastClosed[0].closed_at).getTime() < Number(t.cooldown_seconds) * 1000;
        if (allViolating && !coolingDown)
          await c.execute(
            `INSERT INTO alarms(device_id, sensor_key, sample_id, threshold_version, severity, state,
               trigger_value, message, opened_at, last_seen_at)
             VALUES(?,?,?,?,?, 'open',?,?,?,?)`, [
            id, x.sensorKey, body.sampleId, t.version, (x.sensorKey === 'smoke' || x.sensorKey === 'vib') ? 'critical' : 'warn', x.value, `${x.sensorKey} threshold exceeded`, received, received
          ]);
      }
    }
    await c.commit();
    c.release();
    released = true;
    await event('TELEMETRY_INGESTED', 'Telemetry received', traceId, 'device', id, id, { sampleId: body.sampleId });
    void evaluateInstrumentAutomation(id, traceId).catch(error => console.error('Automation evaluation failed', error));
    return {
      sampleId: body.sampleId,
      receivedAt: new Date(received.replace(' ', 'T') + 'Z').toISOString()
    };
  } catch (e) {
    if (!released) await c.rollback().catch(() => {});
    if (e instanceof Error && 'code' in e && e.code === 'ER_DUP_ENTRY')
      throw new AppError(409, 'DUPLICATE_SAMPLE', 'Duplicate telemetry sample');
    throw e;
  } finally {
    if (!released) c.release();
  }
}

export async function getLatestTelemetry(id: string) {
  await requireDevice(id);
  const [r] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT t.*
     FROM telemetry t
     JOIN (SELECT sensor_key, MAX(received_at) received_at
     FROM telemetry
     WHERE device_id=? GROUP BY sensor_key) x ON x.sensor_key=t.sensor_key
     AND x.received_at=t.received_at
     WHERE t.device_id=?`, [id, id]);
  return r.map((x) => ({
    sensorKey: x.sensor_key,
    value: x.value,
    unit: x.unit,
    rawValue: x.raw_value,
    quality: x.quality,
    sampledAt: x.sampled_at ? new Date(x.sampled_at).toISOString() : null,
    receivedAt: new Date(x.received_at).toISOString()
  }));
}

export async function getDay1LatestSensor(id: string) {
  const data = await getLatestTelemetry(id);
  const t = data.find((x) => x.sensorKey === 'temp'), h = data.find((x) => x.sensorKey === 'humi');
  const at = t?.sampledAt ?? t?.receivedAt ?? h?.sampledAt ?? h?.receivedAt;
  return {
    deviceId: id,
    temperatureC: t?.value ?? null,
    humidityPct: h?.value ?? null,
    sampledAt: at ? new Date(new Date(at).getTime() + 8 * 3600000).toISOString().replace('Z', '+08:00').replace(/\.\d{3}/, '') : null
  };
}

export async function queryTelemetryHistory(id: string, q: TelemetryQuery) {
  await requireDevice(id);
  const limit = Math.max(1, Math.min(Math.trunc(Number(q.limit ?? 50)) || 50, 200));
  const params: string[] = [id];
  let sql =
    `SELECT sample_id sampleId, boot_id bootId, seq, sensor_key sensorKey, \`value\`, unit,
       raw_value rawValue, quality, sampled_at sampledAt, received_at receivedAt
     FROM telemetry
     WHERE device_id=?`;
  if (q.sensor) {
    sql += ' AND sensor_key=?';
    params.push(q.sensor);
  }
  if (q.from) {
    sql += ' AND received_at>=?';
    params.push(toUtcMysqlDateTime(new Date(q.from)));
  }
  if (q.to) {
    sql += ' AND received_at<=?';
    params.push(toUtcMysqlDateTime(new Date(q.to)));
  }
  sql += ` ORDER BY received_at DESC LIMIT ${limit}`;
  const [r] = await pool.execute<mysql.RowDataPacket[]>(sql, params);
  return r.map((x) => ({
    ...x,
    sampledAt: x.sampledAt ? new Date(x.sampledAt).toISOString() : null,
    receivedAt: new Date(x.receivedAt).toISOString()
  }));
}

type ThresholdRow = mysql.RowDataPacket & ThresholdInput & { sensorKey: string; version: number; updatedAt: Date };

export async function listThresholds(id: string) {
  await requireDevice(id);
  const [r] = await pool.execute<ThresholdRow[]>(
    `SELECT sensor_key sensorKey, low_value lowValue, high_value highValue, hysteresis,
       debounce_samples debounceSamples, cooldown_seconds cooldownSeconds, enabled, version,
       updated_at updatedAt
     FROM thresholds
     WHERE device_id=?`, [id]);
  return r.map((x) => ({
    ...x,
    enabled: Boolean(x.enabled),
    updatedAt: new Date(x.updatedAt).toISOString()
  }));
}

export async function upsertThreshold(id: string, key: string, b: ThresholdInput, userId: number, traceId: string) {
  await requireDevice(id);
  await pool.execute(
    `INSERT INTO thresholds(device_id, sensor_key, low_value, high_value, hysteresis,
       debounce_samples, cooldown_seconds, enabled, version, updated_by, updated_at)
     VALUES(?,?,?,?,?,?,?,?, 1,?,?)
     ON DUPLICATE KEY UPDATE low_value=VALUES(low_value), high_value=VALUES(high_value),
       hysteresis=VALUES(hysteresis), debounce_samples=VALUES(debounce_samples),
       cooldown_seconds=VALUES(cooldown_seconds), enabled=VALUES(enabled), version=version+1,
       updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)`, [
    id, key, b.lowValue ?? null, b.highValue ?? null, b.hysteresis, b.debounceSamples, b.cooldownSeconds, b.enabled, userId, now()
  ]);
  await event('THRESHOLD_UPDATED', 'Threshold updated', traceId, 'user', String(userId), id, { sensorKey: key });
  const updatedThreshold = (await listThresholds(id)).find((x) => x.sensorKey === key);
  if (updatedThreshold && mqttPublisher)
    publishSafely(() => mqttPublisher!.publishThreshold(id, updatedThreshold));
  return updatedThreshold;
}

export async function listAlarms(
  q: TimeRange & {
    deviceId?: string;
    state?: string;
  },
  userId: number
) {
  const p: string[] = [];
  let s =
    `SELECT a.alarm_id alarmId, a.device_id deviceId, a.sensor_key sensorKey, a.sample_id sampleId,
       a.threshold_version thresholdVersion, a.severity, a.state, a.trigger_value triggerValue, a.message,
       a.opened_at openedAt, a.last_seen_at lastSeenAt, a.closed_at closedAt,
       a.occurrence_count occurrenceCount, t.low_value thresholdLow, t.high_value thresholdHigh,
       d.node_kind nodeKind, d.name deviceName
     FROM alarms a
     LEFT JOIN thresholds t ON t.device_id=a.device_id AND t.sensor_key=a.sensor_key
     LEFT JOIN devices d ON d.device_id=a.device_id
     WHERE 1=1`;
  if (q.deviceId) {
    await assertDeviceRole(userId, q.deviceId, 'viewer');
    s += ' AND a.device_id=?';
    p.push(q.deviceId);
  } else {
    const allowed = await getAccessibleDeviceIds(userId);
    if (allowed.length === 0) return [];
    s += ` AND a.device_id IN (${allowed.map(() => '?').join(',')})`;
    p.push(...allowed);
  }
  if (q.state) {
    s += ' AND a.state=?';
    p.push(q.state);
  }
  if (q.from) {
    s += ' AND a.opened_at>=?';
    p.push(toUtcMysqlDateTime(new Date(q.from)));
  }
  if (q.to) {
    s += ' AND a.opened_at<=?';
    p.push(toUtcMysqlDateTime(new Date(q.to)));
  }
  s += ' ORDER BY a.opened_at DESC LIMIT 200';
  const [r] = await pool.execute<mysql.RowDataPacket[]>(s, p);
  return r.map((x) => ({
    ...x,
    thresholdLow: x.thresholdLow === null ? null : Number(x.thresholdLow),
    thresholdHigh: x.thresholdHigh === null ? null : Number(x.thresholdHigh),
    nodeKind: x.nodeKind ?? null,
    deviceName: x.deviceName ?? null,
    openedAt: new Date(x.openedAt).toISOString(),
    lastSeenAt: new Date(x.lastSeenAt).toISOString(),
    closedAt: x.closedAt ? new Date(x.closedAt).toISOString() : null
  }));
}

export async function ackAlarm(id: number, traceId: string, userId: number) {
  const [update] = await pool.execute<mysql.ResultSetHeader>("UPDATE alarms SET state='acked' WHERE alarm_id=? AND state='open'", [id]);
  const [r] = await pool.execute<mysql.RowDataPacket[]>('SELECT device_id,state FROM alarms WHERE alarm_id=?', [id]);
  if (!r[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Alarm not found');
  if (update.affectedRows)
    await event('ALARM_ACKNOWLEDGED', 'Alarm acknowledged', traceId, 'user', String(userId), r[0].device_id, { alarmId: id });
  return { alarmId: id, state: r[0].state };
}

export async function resolveAlarm(id: number, traceId: string, userId: number) {
  const ts = now();
  const [update] = await pool.execute<mysql.ResultSetHeader>(
    "UPDATE alarms SET state='resolved', closed_at=?, last_seen_at=? WHERE alarm_id=? AND state IN ('open','acked')", [ts, ts, id]);
  const [r] = await pool.execute<mysql.RowDataPacket[]>('SELECT device_id,state,closed_at FROM alarms WHERE alarm_id=?', [id]);
  if (!r[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Alarm not found');
  if (update.affectedRows)
    await event('ALARM_RESOLVED', 'Alarm manually resolved', traceId, 'user', String(userId), r[0].device_id, { alarmId: id, manual: true });
  return { alarmId: id, state: r[0].state, closedAt: new Date(r[0].closed_at).toISOString() };
}

// Caller holds the device lock. Publish only after commit and connection release.
export async function enqueueLockedCommand(c: mysql.PoolConnection, id: string, b: CommandInput, userId: number, traceId: string) {
  const cmdId = randomUUID(), created = now(), expires = toUtcMysqlDateTime(new Date(Date.now() + b.ttlSec * 1000));
  await c.execute(
    `INSERT INTO commands(cmd_id, device_id, actuator_key, desired_state, source_user_id, status,
       created_at, expires_at)
     VALUES(?,?,?,?,?, 'queued',?,?)`, [
    cmdId, id, b.actuatorKey, JSON.stringify(b.desiredState), userId, created, expires
  ]);
  const createdCmd = {
    cmdId,
    deviceId: id,
    actuatorKey: b.actuatorKey,
    desiredState: b.desiredState,
    status: 'queued',
    createdAt: new Date(created.replace(' ', 'T') + 'Z').toISOString(),
    expiresAt: new Date(expires.replace(' ', 'T') + 'Z').toISOString()
  };
  return async () => {
    await event('COMMAND_CREATED', 'Command queued', traceId, 'user', String(userId), id, { cmdId });
    if (mqttPublisher)
      publishSafely(() => mqttPublisher!.publishCommand(id, createdCmd));
    return createdCmd;
  };
}

export async function createCommand(id: string, b: CommandInput, userId: number, traceId: string, opts?: { allowSafetyOverride?: boolean }) {
  const c = await pool.getConnection();
  let released = false;
  try {
    await c.beginTransaction();
    const [d] = await c.execute<mysql.RowDataPacket[]>('SELECT status, instrument_id FROM devices WHERE device_id=? FOR UPDATE', [id]);
    if (!d[0])
      throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
    if (d[0].instrument_id === null)
      throw new AppError(403, 'FORBIDDEN', 'Device is not bound to an instrument');
    if (!opts?.allowSafetyOverride && (b.actuatorKey === 'buzzer' || b.actuatorKey === 'alarm_strobe') && b.desiredState.on === false) {
      const [locks] = await c.execute<mysql.RowDataPacket[]>(
        `SELECT 1 FROM instrument_automation WHERE instrument_id=? AND virtual_estop=1
         UNION ALL SELECT 1 FROM alarms a JOIN devices d ON d.device_id=a.device_id
         WHERE d.instrument_id=? AND a.sensor_key='smoke' AND a.state='open' LIMIT 1`,
        [d[0].instrument_id, d[0].instrument_id]);
      if (locks.length) throw new AppError(409, 'LOCAL_ALARM_ACTIVE', '安全联锁生效中，禁止手动关闭现场声光警报');
    }
    if (d[0].status !== 'online')
      throw new AppError(409, 'DEVICE_OFFLINE', 'Device is offline');
    await c.execute(
      `UPDATE commands
       SET status='expired'
       WHERE device_id=?
       AND status IN ('queued', 'sent', 'acknowledged')
       AND expires_at<=?`, [id, now()]);
    const [active] = await c.execute<mysql.RowDataPacket[]>(
      `SELECT cmd_id
       FROM commands
       WHERE device_id=?
       AND actuator_key=?
       AND status IN ('queued', 'sent', 'acknowledged')
       AND expires_at>? LIMIT 1`, [id, b.actuatorKey, now()]);
    if (active[0])
      throw new AppError(409, 'COMMAND_CONFLICT', 'Actuator already has an active command');
    const publish = await enqueueLockedCommand(c, id, b, userId, traceId);
    await c.commit();
    c.release();
    released = true;
    return await publish();
  } catch (e) {
    if (!released) await c.rollback().catch(() => {});
    throw e;
  } finally {
    if (!released) c.release();
  }
}

export async function pullPendingCommands(id: string, traceId: string) {
  await requireDevice(id);
  await pool.execute(
    `UPDATE commands
     SET status='expired'
     WHERE device_id=?
     AND status IN ('queued', 'sent', 'acknowledged')
     AND expires_at<=?`, [id, now()]);
  const c = await pool.getConnection();
  let released = false;
  try {
    await c.beginTransaction();
    const [r] = await c.execute<mysql.RowDataPacket[]>(
      `SELECT *
       FROM commands
       WHERE device_id=?
       AND (status='queued' OR (status='sent' AND sent_at<=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 3 SECOND)))
       AND expires_at>?
       ORDER BY created_at FOR UPDATE`, [id, now()]);
    for (const x of r)
      await c.execute('UPDATE commands SET status=\'sent\',sent_at=? WHERE cmd_id=?', [now(), x.cmd_id]);
    await c.commit();
    c.release();
    released = true;
    await event('COMMANDS_PULLED', 'Pending commands pulled', traceId, 'device', id, id, { count: r.length });
    return r.map((x) => ({
      cmdId: x.cmd_id,
      deviceId: id,
      actuatorKey: x.actuator_key,
      desiredState: json(x.desired_state),
      status: 'sent',
      expiresAt: new Date(x.expires_at).toISOString()
    }));
  } catch (e) {
    if (!released) await c.rollback().catch(() => {});
    throw e;
  } finally {
    if (!released) c.release();
  }
}

export async function submitCommandResult(id: string, cmdId: string, b: CommandResult, traceId: string) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [r] = await c.execute<mysql.RowDataPacket[]>('SELECT * FROM commands WHERE cmd_id=? AND device_id=? FOR UPDATE', [cmdId, id]);
    if (!r[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Command not found');
    if (['succeeded', 'failed', 'expired'].includes(String(r[0].status))) {
      await c.commit();
      return getCommandById(cmdId);
    }
    if (new Date(r[0].expires_at).getTime() <= Date.now()) {
      await c.execute('UPDATE commands SET status=\'expired\' WHERE cmd_id=?', [cmdId]);
      await c.commit();
      throw new AppError(410, 'COMMAND_EXPIRED', 'Command has expired');
    }
    await c.execute(
      `UPDATE commands
       SET status=?, result_code=?, result_message=?, actual_state=?, completed_at=?
       WHERE cmd_id=?`, [b.status, b.resultCode, b.resultMessage ?? null, JSON.stringify(b.actualState), now(), cmdId]);
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
  await event('COMMAND_RESULT', 'Command result received', traceId, 'device', id, id, { cmdId, status: b.status });
  return await getCommandById(cmdId);
}

export async function getCommandById(id: string) {
  const [r] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM commands WHERE cmd_id=?', [id]);
  if (!r[0])
    throw new AppError(404, 'VALIDATION_ERROR', 'Command not found');
  const x = r[0];
  return {
    cmdId: x.cmd_id,
    deviceId: x.device_id,
    actuatorKey: x.actuator_key,
    desiredState: json(x.desired_state),
    status: x.status,
    createdAt: new Date(x.created_at).toISOString(),
    expiresAt: new Date(x.expires_at).toISOString(),
    sentAt: x.sent_at ? new Date(x.sent_at).toISOString() : null,
    completedAt: x.completed_at ? new Date(x.completed_at).toISOString() : null,
    resultCode: x.result_code,
    resultMessage: x.result_message,
    actualState: x.actual_state ? json(x.actual_state) : null
  };
}

export async function listEvents(
  q: TimeRange & {
    deviceId?: string;
    traceId?: string;
    limit?: number;
  },
  userId: number
) {
  const limit = Math.max(1, Math.min(Math.trunc(Number(q.limit ?? 50)) || 50, 200));
  const p: string[] = [];
  let s =
    `SELECT event_id eventId, occurred_at occurredAt, level, actor_type actorType, actor_id actorId,
       device_id deviceId, trace_id traceId, event_type eventType, message, details
     FROM event_logs
     WHERE 1=1`;
  if (q.deviceId) {
    await assertDeviceRole(userId, q.deviceId, 'viewer');
    s += ' AND device_id=?';
    p.push(q.deviceId);
  } else {
    const allowed = await getAccessibleDeviceIds(userId);
    if (allowed.length > 0) {
      s += ` AND ((device_id IS NULL AND actor_type='user' AND actor_id=?) OR device_id IN (${allowed.map(() => '?').join(',')}))`;
      p.push(String(userId), ...allowed);
    } else {
      s += " AND (device_id IS NULL AND actor_type='user' AND actor_id=?)";
      p.push(String(userId));
    }
  }
  if (q.traceId) {
    s += ' AND trace_id=?';
    p.push(q.traceId);
  }
  if (q.from) {
    s += ' AND occurred_at>=?';
    p.push(toUtcMysqlDateTime(new Date(q.from)));
  }
  if (q.to) {
    s += ' AND occurred_at<=?';
    p.push(toUtcMysqlDateTime(new Date(q.to)));
  }
  s += ` ORDER BY occurred_at DESC LIMIT ${limit}`;
  const [r] = await pool.execute<mysql.RowDataPacket[]>(s, p);
  return r.map((x) => ({
    ...x,
    occurredAt: new Date(x.occurredAt).toISOString(),
    details: x.details ? json(x.details) : null
  }));
}

export async function sweepMaintenance() {
  await pool.execute(
    `UPDATE devices
     SET status='offline'
     WHERE status='online'
     AND last_seen_at<DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? SECOND)`, [env.heartbeatTimeoutSec]);
  await pool.execute('DELETE FROM revoked_tokens WHERE expires_at<=UTC_TIMESTAMP(3)');
  await pool.execute(
    `UPDATE commands
     SET status='expired'
     WHERE status IN ('queued', 'sent', 'acknowledged')
     AND expires_at<=UTC_TIMESTAMP(3)`);
  if (mqttPublisher) {
    const [queued] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT c.*,d.device_id FROM commands c JOIN devices d ON d.device_id=c.device_id
       WHERE c.status='queued' AND c.expires_at>UTC_TIMESTAMP(3) AND d.status='online' AND d.node_kind='hi3861'
       ORDER BY c.created_at LIMIT 50`);
    for (const x of queued) {
      const command={cmdId:x.cmd_id,deviceId:x.device_id,actuatorKey:x.actuator_key,desiredState:json(x.desired_state),status:'queued',expiresAt:new Date(x.expires_at).toISOString()};
      publishSafely(()=>mqttPublisher!.publishCommand(String(x.device_id),command));
    }
  }
}

export interface DailyTelemetry {
  day: string;
  deviceId: string;
  sensorKey: string;
  minValue: number;
  maxValue: number;
  avgValue: number;
  sampleCount: number;
  source: 'cold' | 'live' | 'merged';
}

export async function queryDailyTelemetry(
  deviceId: string,
  query: TelemetryQuery
): Promise<DailyTelemetry[]> {
  await requireDevice(deviceId);
  const limit = Math.max(1, Math.min(365, Math.trunc(query.limit ?? 30)));
  const params: string[] = [deviceId];
  let filter = 'device_id = ?';
  if (query.sensor) {
    filter += ' AND sensor_key = ?';
    params.push(query.sensor);
  }
  let cold = filter;
  let live = filter;
  if (query.from) {
    cold += ' AND day >= ?';
    live += ' AND received_at >= ?';
    params.push(query.from);
  }
  if (query.to) {
    cold += ' AND day <= ?';
    live += ' AND received_at < DATE_ADD(?, INTERVAL 1 DAY)';
    params.push(query.to);
  }

  // One snapshot across rollover. Each branch contributes one total per sensor and UTC day.
  const [rows] = await pool.execute<(mysql.RowDataPacket & DailyTelemetry)[]>(
    `SELECT DATE_FORMAT(bucket_day, '%Y-%m-%d') AS day, device_id AS deviceId,
            sensor_key AS sensorKey, MIN(low) AS minValue, MAX(high) AS \`maxValue\`,
            SUM(total) / SUM(samples) AS avgValue, SUM(samples) AS sampleCount,
            IF(COUNT(*) = 2, 'merged', MIN(origin)) AS source
       FROM (
         SELECT day AS bucket_day, device_id, sensor_key, min_value AS low, max_value AS high,
                avg_value * sample_count AS total, sample_count AS samples, 'cold' AS origin
           FROM daily_telemetry WHERE ${cold}
         UNION ALL
         SELECT DATE(received_at), device_id, sensor_key, MIN(\`value\`), MAX(\`value\`),
                SUM(\`value\`), COUNT(*), 'live'
           FROM telemetry WHERE ${live}
          GROUP BY DATE(received_at), device_id, sensor_key
       ) AS daily
      GROUP BY bucket_day, device_id, sensor_key
      ORDER BY bucket_day DESC, sensor_key ASC LIMIT ${limit}`,
    [...params, ...params]
  );
  return rows.map(row => ({ ...row, sampleCount: Number(row.sampleCount) }));
}
