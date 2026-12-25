import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import type mysql from 'mysql2/promise';
import mqtt from 'mqtt';
import { env } from '../src/config/env.js';
import { resetAuthRateLimit } from '../src/middleware/auth.js';
import { ensureEnterpriseSchema, ensureSeedAdmin, pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { sweepMaintenance } from '../src/services/labService.js';
import { startMqttBroker, type MqttBroker } from '../src/mqtt/brokerAndBridge.js';

const suffix = randomUUID().slice(0, 8);
const deviceId = `it-${suffix}`;
const deviceToken = `integration-${suffix}`;
let server: Server;
let broker: MqttBroker;
let base = '';
let adminToken = '';
let memberToken = '';
let userId = 0;
let adminInstrumentId = 0;
const createdDeviceIds: string[] = [deviceId];
const createdInstrumentIds: number[] = [];

async function request(path: string, options: RequestInit = {}) {
  const r = await fetch(base + path, options);
  const text = await r.text();
  return { headers: r.headers, status: r.status, body: text ? JSON.parse(text) : null };
}

function headers(token = adminToken) {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise(r => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for condition');
}

before(async () => {
  await ensureEnterpriseSchema();
  await ensureSeedAdmin();
  broker = await startMqttBroker({ host: '127.0.0.1', port: 0 });
  server = createServer(createApp());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  const [adminRows] = await pool.execute<mysql.RowDataPacket[]>('SELECT user_id FROM users WHERE username=? LIMIT 1', ['admin']);
  const adminId = Number(adminRows[0].user_id);
  const [instRes] = await pool.execute<mysql.ResultSetHeader>(
    'INSERT INTO instruments(name,location,owner_user_id,created_at,updated_at) VALUES(?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',
    [`IT Instrument ${suffix}`, 'IT Lab', adminId]
  );
  adminInstrumentId = instRes.insertId;
  createdInstrumentIds.push(adminInstrumentId);

  const hash = createHash('sha256').update(deviceToken).digest('hex');
  await pool.execute(
    `INSERT INTO devices
      (device_id,name,hardware_model,firmware_version,board_profile,capabilities,device_token_hash,instrument_id,node_kind,control_mode,status,created_at,updated_at)
     VALUES(?,?,'test','test','ENV',JSON_ARRAY('temp','humi','buzzer'),?,?, 'hi3861','auto','offline',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`,
    [deviceId, 'Integration test', hash, adminInstrumentId]
  );

  const l = await request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'lab123456' })
  });
  assert.equal(l.status, 200);
  adminToken = l.body.data.accessToken;
});

after(async () => {
  if (broker) await broker.close();
  for (const id of createdDeviceIds) {
    await pool.execute('DELETE FROM event_logs WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM alarms WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM daily_telemetry WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM telemetry WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM commands WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM thresholds WHERE device_id=?', [id]);
    await pool.execute('DELETE FROM devices WHERE device_id=?', [id]);
  }
  for (const instId of createdInstrumentIds) {
    await pool.execute('DELETE FROM instruments WHERE instrument_id=?', [instId]);
  }
  if (userId) {
    await pool.execute('DELETE FROM event_logs WHERE actor_id=?', [String(userId)]);
    await pool.execute('DELETE FROM users WHERE user_id=?', [userId]);
  }
  server?.closeAllConnections?.();
  server?.close();
  await pool.end();
});

test('M1/M2 REST + Control Mode + Real TCP MQTT (QoS1, Non-Retained Command, LWT)', async () => {
  let r = await request('/api/v1/health');
  assert.equal(r.body.data.mode, 'mysql');
  assert.equal(r.body.data.db, 'up');
  assert.equal(r.body.data.mqtt.running, true);
  assert.equal(r.body.data.mqtt.port, broker.port);
  assert.equal(r.body.data.mqtt.publicEndpoint, `${env.publicMqttHost}:${env.publicMqttPort}`);

  // Register a second tenant user
  r = await request('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `it${suffix}`, password: 'good-pass-123', displayName: 'Integration' })
  });
  assert.equal(r.status, 201);
  userId = r.body.data.userId;

  r = await request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `it${suffix}`, password: 'good-pass-123' })
  });
  memberToken = r.body.data.accessToken;
  assert.ok(memberToken);
  assert.equal((await request('/api/v1/auth/me', { headers: headers(memberToken) })).body.data.username, `it${suffix}`);
  assert.equal((await request('/api/v1/devices', { headers: headers() })).body.data.some((x: any) => x.deviceId === deviceId), true);

  // Control mode toggle (owner)
  r = await request(`/api/v1/devices/${deviceId}/mode`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify({ controlMode: 'manual' })
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.controlMode, 'manual');
  assert.equal((await request(`/api/v1/devices/${deviceId}`, { headers: headers() })).body.data.controlMode, 'manual');
  r = await request(`/api/v1/devices/${deviceId}/mode`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify({ controlMode: 'auto' })
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.controlMode, 'auto');

  // REST telemetry, duplicate 409, Day1 alias, alarm lifecycle, threshold version++
  const telemetry = (seq: number, value: number) => ({
    sampleId: `${suffix}-${seq}`,
    bootId: 'boot-it',
    seq,
    boardProfile: 'ENV',
    readings: [
      { sensorKey: 'temp', value, unit: 'C', quality: 'ok' },
      { sensorKey: 'humi', value: 54, unit: '%', quality: 'ok' }
    ]
  });
  const deviceHeaders = { 'x-device-token': deviceToken, 'content-type': 'application/json' };
  await pool.execute(
    'INSERT INTO thresholds(device_id,sensor_key,low_value,high_value,hysteresis,debounce_samples,cooldown_seconds,enabled,version,updated_at) VALUES(?,?,10,32,1,1,1,TRUE,1,UTC_TIMESTAMP(3))',
    [deviceId, 'temp']
  );
  r = await request(`/api/v1/devices/${deviceId}/telemetry`, { method: 'POST', headers: deviceHeaders, body: JSON.stringify(telemetry(1, 40)) });
  assert.equal(r.status, 201);
  r = await request(`/api/v1/devices/${deviceId}/telemetry`, { method: 'POST', headers: deviceHeaders, body: JSON.stringify(telemetry(1, 40)) });
  assert.equal(r.body.error.code, 'DUPLICATE_SAMPLE');
  assert.equal((await request(`/api/sensor/latest?deviceId=${deviceId}`)).status, 401);
  assert.equal((await request(`/api/sensor/latest?deviceId=${deviceId}`, { headers: headers(memberToken) })).status, 403);
  assert.equal((await request(`/api/sensor/latest?deviceId=${deviceId}`, { headers: headers() })).body.deviceId, deviceId);
  assert.equal((await request('/api/v1/alarms', { headers: headers() })).body.data.some((x: any) => x.deviceId === deviceId && x.state === 'open'), true);
  r = await request(`/api/v1/alarms?deviceId=${deviceId}`, { headers: headers() });
  const alarmId = r.body.data[0].alarmId;
  assert.equal(r.body.data[0].thresholdLow, 10);
  assert.equal(r.body.data[0].thresholdHigh, 32);
  assert.equal(r.body.data[0].nodeKind, 'hi3861');
  // Foreign user cannot ack or read this alarm
  assert.equal((await request(`/api/v1/alarms/${alarmId}/ack`, { method: 'POST', headers: headers(memberToken) })).status, 403);
  assert.equal((await request(`/api/v1/alarms?deviceId=${deviceId}`, { headers: headers(memberToken) })).status, 403);

  await request(`/api/v1/alarms/${alarmId}/ack`, { method: 'POST', headers: headers() });
  r = await request(`/api/v1/devices/${deviceId}/thresholds/temp`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify({ lowValue: 10, highValue: 32, hysteresis: 1, debounceSamples: 1, cooldownSeconds: 1, enabled: true })
  });
  assert.equal(r.body.data.version, 2);
  await request(`/api/v1/devices/${deviceId}/telemetry`, { method: 'POST', headers: deviceHeaders, body: JSON.stringify(telemetry(2, 20)) });
  assert.equal((await request(`/api/v1/alarms?deviceId=${deviceId}&state=resolved`, { headers: headers() })).body.data.length, 1);

  // Real TCP MQTT client: telemetry + Non-Retained command push + receipt + LWT offline
  const client = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`, {
    clientId: `test-${deviceId}`,
    username: deviceId,
    password: deviceToken,
    reconnectPeriod: 0,
    will: {
      topic: `lab/v1/devices/${deviceId}/availability`,
      payload: Buffer.from('offline'),
      qos: 1,
      retain: true
    }
  });
  await once(client, 'connect');
  await new Promise<void>((res, rej) => client.subscribe(`lab/v1/devices/${deviceId}/commands`, { qos: 1 }, e => e ? rej(e) : res()));

  client.publish(`lab/v1/devices/${deviceId}/telemetry`, JSON.stringify(telemetry(3, 25.5)), { qos: 1, retain: false });
  await waitFor(async () => {
    const latest = await request(`/api/v1/devices/${deviceId}/telemetry/latest`, { headers: headers() });
    return latest.body.data.some((x: any) => x.sensorKey === 'temp' && Number(x.value) === 25.5);
  });

  const receivedCmd = new Promise<{ payload: any; retain: boolean }>((resolve) => {
    client.once('message', (_topic, payload, packet) => {
      resolve({ payload: JSON.parse(payload.toString('utf8')), retain: Boolean(packet.retain) });
    });
  });
  const cmd = await request(`/api/v1/devices/${deviceId}/commands`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ actuatorKey: 'buzzer', desiredState: { on: true }, ttlSec: 30 })
  });
  assert.equal(cmd.status, 201);
  // Foreign tenant cannot inspect command receipt
  assert.equal((await request(`/api/v1/commands/${cmd.body.data.cmdId}`, { headers: headers(memberToken) })).status, 403);

  assert.equal((await request(`/api/v1/devices/${deviceId}/commands`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ actuatorKey: 'buzzer', desiredState: { on: false }, ttlSec: 30 })
  })).body.error.code, 'COMMAND_CONFLICT');

  const pushed = await receivedCmd;
  assert.equal(pushed.retain, false, 'commands topic MUST be Non-Retained');
  assert.equal(pushed.payload.cmdId, cmd.body.data.cmdId);

  client.publish(`lab/v1/devices/${deviceId}/command-results`, JSON.stringify({
    cmdId: cmd.body.data.cmdId,
    status: 'succeeded',
    resultCode: 'OK',
    resultMessage: 'MQTT buzzer on',
    actualState: { on: true }
  }), { qos: 1, retain: false });

  await waitFor(async () => {
    const st = await request(`/api/v1/commands/${cmd.body.data.cmdId}`, { headers: headers() });
    return st.body.data.status === 'succeeded';
  });

  // Abrupt TCP drop triggers LWT availability=offline
  (client.stream as any).destroy();
  await waitFor(async () => {
    const d = await request(`/api/v1/devices/${deviceId}`, { headers: headers() });
    return d.body.data.status === 'offline';
  });

  assert.equal((await request(`/api/v1/devices/${deviceId}/commands`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ actuatorKey: 'buzzer', desiredState: { on: false }, ttlSec: 10 })
  })).body.error.code, 'DEVICE_OFFLINE');

  assert.ok((await request(`/api/v1/events?deviceId=${deviceId}`, { headers: headers() })).body.data.length > 0);
});

test('Enterprise Multi-Tenant Isolation, 6-Digit Pairing, Provisioning, Unbind & Member Sharing', async () => {
  // 1. Fresh registered user sees ZERO instruments/devices/alarms belonging to admin
  assert.deepEqual((await request('/api/v1/instruments', { headers: headers(memberToken) })).body.data, []);
  assert.deepEqual((await request('/api/v1/devices', { headers: headers(memberToken) })).body.data, []);
  assert.deepEqual((await request('/api/v1/alarms', { headers: headers(memberToken) })).body.data, []);
  assert.equal((await request(`/api/v1/instruments/${adminInstrumentId}`, { headers: headers(memberToken) })).status, 403);
  assert.equal((await request(`/api/v1/devices/${deviceId}`, { headers: headers(memberToken) })).status, 403);
  assert.equal((await request(`/api/v1/events?deviceId=${deviceId}`, { headers: headers(memberToken) })).status, 403);

  // 2. Member creates their own Instrument B -> becomes owner
  const createdInst = await request('/api/v1/instruments', {
    method: 'POST',
    headers: headers(memberToken),
    body: JSON.stringify({ name: `同学机床-${suffix}`, location: '工训楼 B202' })
  });
  assert.equal(createdInst.status, 201);
  const memberInstId = createdInst.body.data.instrumentId as number;
  createdInstrumentIds.push(memberInstId);
  assert.equal(createdInst.body.data.myRole, 'owner');

  // Even global admin MUST NOT access Member's private instrument!
  assert.equal((await request(`/api/v1/instruments/${memberInstId}`, { headers: headers(adminToken) })).status, 403);
  assert.equal(
    (await request('/api/v1/instruments', { headers: headers(adminToken) })).body.data.some((x: any) => x.instrumentId === memberInstId),
    false
  );

  // 3. Owner generates 6-digit phone pairing code -> public redemption -> reuse rejected
  const codeRes = await request(`/api/v1/instruments/${memberInstId}/pairing-codes`, {
    method: 'POST',
    headers: headers(memberToken),
    body: JSON.stringify({ nodeKind: 'phone' })
  });
  assert.equal(codeRes.status, 201);
  const pairingCode = codeRes.body.data.pairingCode as string;
  assert.match(pairingCode, /^\d{6}$/);

  const redeemRes = await request('/api/v1/pairing/redeem', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pairingCode, deviceName: 'K60 Pro 边缘节点' })
  });
  assert.equal(redeemRes.status, 201);
  const mobId = redeemRes.body.data.deviceId as string;
  const mobToken = redeemRes.body.data.deviceToken as string;
  createdDeviceIds.push(mobId);
  assert.match(mobId, /^mob-[0-9a-f]{12}$/);
  assert.equal(redeemRes.body.data.instrumentId, memberInstId);
  assert.equal(redeemRes.body.data.boardProfile, 'MOBILE');

  // Second redeem of same single-use code MUST fail
  const reuse = await request('/api/v1/pairing/redeem', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pairingCode })
  });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error.code, 'INVALID_PAIRING_CODE');

  // Paired phone streams vib + noise telemetry -> shows in Member's unified Instrument Detail
  const mobPush = await request(`/api/v1/devices/${mobId}/telemetry`, {
    method: 'POST',
    headers: { 'x-device-token': mobToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      sampleId: `${suffix}-mob-1`,
      bootId: 'mob-boot',
      seq: 1,
      boardProfile: 'MOBILE',
      readings: [
        { sensorKey: 'vib', value: 1.25, unit: 'm/s²', quality: 'ok' },
        { sensorKey: 'noise', value: 52, unit: 'dB', quality: 'ok' }
      ]
    })
  });
  assert.equal(mobPush.status, 201);

  const detail = await request(`/api/v1/instruments/${memberInstId}`, { headers: headers(memberToken) });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.nodes.length, 1);
  assert.equal(detail.body.data.latestReadings.some((r: any) => r.sensorKey === 'vib' && r.deviceId === mobId), true);

  // Member (as owner) can control their own phone strobe; admin gets 403
  assert.equal(
    (await request(`/api/v1/devices/${mobId}/commands`, {
      method: 'POST',
      headers: headers(memberToken),
      body: JSON.stringify({ actuatorKey: 'alarm_strobe', desiredState: { on: true }, ttlSec: 30 })
    })).status,
    201
  );
  assert.equal(
    (await request(`/api/v1/devices/${mobId}/commands`, {
      method: 'POST',
      headers: headers(adminToken),
      body: JSON.stringify({ actuatorKey: 'alarm_strobe', desiredState: { on: true }, ttlSec: 30 })
    })).status,
    403
  );

  // 4. Provision Hi3861 box + unbind revokes its token immediately
  const hwRes = await request(`/api/v1/instruments/${memberInstId}/pairing-codes`, {
    method: 'POST',
    headers: headers(memberToken),
    body: JSON.stringify({ nodeKind: 'hi3861' })
  });
  assert.equal(hwRes.status, 201);
  const hwId = hwRes.body.data.deviceId as string;
  const hwToken = hwRes.body.data.deviceToken as string;
  createdDeviceIds.push(hwId);
  assert.match(hwId, /^hw-[0-9a-f]{12}$/);
  assert.equal(hwRes.body.data.mqttHost, env.publicMqttHost);
  assert.equal(hwRes.body.data.mqttPort, env.publicMqttPort);
  assert.equal(hwRes.body.data.mqttEndpoint, `${env.publicMqttHost}:${env.publicMqttPort}`);

  // 4.5 Owner edits instrument name/location + CSV export (raw BOM & JSON envelope + formula injection guard)
  const edited = await request(`/api/v1/instruments/${memberInstId}`, {
    method: 'PATCH',
    headers: headers(memberToken),
    body: JSON.stringify({ name: `=SUM(1,2)-机床-${suffix}`, location: '精密车间 C303' })
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.data.name, `=SUM(1,2)-机床-${suffix}`);
  assert.equal(edited.body.data.location, '精密车间 C303');
  assert.equal(
    (await request(`/api/v1/instruments/${memberInstId}`, {
      method: 'PATCH',
      headers: headers(adminToken),
      body: JSON.stringify({ name: 'hacked' })
    })).status,
    403
  );

  const exportJson = await request(`/api/v1/instruments/${memberInstId}/export?format=json&days=7`, {
    headers: headers(memberToken)
  });
  assert.equal(exportJson.status, 200);
  assert.ok(exportJson.body.data.csv.startsWith('\uFEFF'));
  assert.ok(exportJson.body.data.csv.includes(`"'=SUM(1,2)-机床-${suffix}"`));
  assert.ok(exportJson.body.data.stats.telemetryCount >= 1);

  const exportRawRes = await fetch(`${base}/api/v1/instruments/${memberInstId}/export?format=csv`, {
    headers: { authorization: `Bearer ${memberToken}` }
  });
  assert.equal(exportRawRes.status, 200);
  assert.match(exportRawRes.headers.get('content-type') ?? '', /text\/csv/i);
  const rawBytes = Buffer.from(await exportRawRes.arrayBuffer());
  assert.deepEqual(rawBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));

  assert.equal(
    (await request(`/api/v1/instruments/${memberInstId}/export?format=json`, { headers: headers(adminToken) })).status,
    403
  );

  const unbindRes = await request(`/api/v1/instruments/${memberInstId}/nodes/hi3861`, {
    method: 'DELETE',
    headers: headers(memberToken)
  });
  assert.equal(unbindRes.status, 200);
  assert.equal(unbindRes.body.data.unboundDeviceId, hwId);
  // Revoked Hi3861 token MUST be rejected
  assert.equal(
    (await request(`/api/v1/devices/${hwId}/telemetry`, {
      method: 'POST',
      headers: { 'x-device-token': hwToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        sampleId: `${suffix}-hw-revoked`,
        bootId: 'hw-boot',
        seq: 1,
        boardProfile: 'ENV',
        readings: [{ sensorKey: 'temp', value: 25, unit: 'C', quality: 'ok' }]
      })
    })).status,
    403
  );

  // 5. Sharing lifecycle: admin shares adminInstrumentId with member as viewer -> operator -> removed
  await pool.execute("UPDATE devices SET status='online', last_seen_at=UTC_TIMESTAMP(3) WHERE device_id=?", [deviceId]);
  const addViewer = await request(`/api/v1/instruments/${adminInstrumentId}/members`, {
    method: 'POST',
    headers: headers(adminToken),
    body: JSON.stringify({ username: `it${suffix}`, role: 'viewer' })
  });
  assert.equal(addViewer.status, 201);
  // Viewer can read, CANNOT mutate
  assert.equal((await request(`/api/v1/devices/${deviceId}`, { headers: headers(memberToken) })).status, 200);
  assert.equal(
    (await request(`/api/v1/devices/${deviceId}/mode`, {
      method: 'PATCH',
      headers: headers(memberToken),
      body: JSON.stringify({ controlMode: 'manual' })
    })).status,
    403
  );
  assert.equal(
    (await request(`/api/v1/devices/${deviceId}/commands`, {
      method: 'POST',
      headers: headers(memberToken),
      body: JSON.stringify({ actuatorKey: 'buzzer', desiredState: { on: true }, ttlSec: 30 })
    })).status,
    403
  );

  // Upgrade to operator -> can control & update thresholds, still blocked on owner-only actions
  const upgrade = await request(`/api/v1/instruments/${adminInstrumentId}/members`, {
    method: 'POST',
    headers: headers(adminToken),
    body: JSON.stringify({ username: `it${suffix}`, role: 'operator' })
  });
  assert.equal(upgrade.status, 201);
  assert.equal(
    (await request(`/api/v1/devices/${deviceId}/commands`, {
      method: 'POST',
      headers: headers(memberToken),
      body: JSON.stringify({ actuatorKey: 'oled_msg', desiredState: { text: 'OP OK' }, ttlSec: 30 })
    })).status,
    201
  );
  assert.equal(
    (await request(`/api/v1/instruments/${adminInstrumentId}/pairing-codes`, {
      method: 'POST',
      headers: headers(memberToken),
      body: JSON.stringify({ nodeKind: 'phone' })
    })).status,
    403
  );

  // Remove member -> access revoked
  assert.equal(
    (await request(`/api/v1/instruments/${adminInstrumentId}/members/${userId}`, {
      method: 'DELETE',
      headers: headers(adminToken)
    })).status,
    200
  );
  assert.equal((await request(`/api/v1/devices/${deviceId}`, { headers: headers(memberToken) })).status, 403);

  // Persistent JTI logout revokes ONLY the logged-out token without kicking concurrent session
  const secondLogin = await request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `it${suffix}`, password: 'good-pass-123' })
  });
  assert.equal(secondLogin.status, 200);
  const secondToken = secondLogin.body.data.accessToken as string;

  assert.equal((await request('/api/v1/auth/logout', { method: 'POST', headers: headers(memberToken) })).status, 200);
  assert.equal((await request('/api/v1/auth/me', { headers: headers(memberToken) })).status, 401);
  assert.equal((await request('/api/v1/auth/me', { headers: headers(secondToken) })).status, 200);

  // Verify sweepMaintenance prunes expired revoked_tokens rows
  const expiredJti = randomUUID();
  await pool.execute(
    'INSERT INTO revoked_tokens (jti, expires_at) VALUES (?, DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 MINUTE))',
    [expiredJti]
  );
  await sweepMaintenance();
  const [pruned] = await pool.execute<mysql.RowDataPacket[]>('SELECT jti FROM revoked_tokens WHERE jti=?', [expiredJti]);
  assert.equal(pruned.length, 0);

  assert.equal((await request('/api/v1/auth/logout', { method: 'POST', headers: headers(secondToken) })).status, 200);
  assert.equal((await request('/api/v1/auth/me', { headers: headers(secondToken) })).status, 401);
});

test('MQTT rejects foreign topics, wildcard subscriptions and device command publishing', async () => {
  const foreign = 'lab/v1/devices/other-dev';
  const own = 'lab/v1/devices/' + deviceId;
  const sampleId = randomUUID();
  for (const [operation, topic] of [
    ['subscribe', foreign + '/commands'],
    ['subscribe', own + '/#'],
    ['subscribe', 'lab/v1/devices/+/commands'],
    ['publish', foreign + '/telemetry'],
    ['publish', own + '/commands']
  ]) {
    const client = mqtt.connect('mqtt://127.0.0.1:' + broker.port, {
      username: deviceId, password: deviceToken, reconnectPeriod: 0
    });
    try {
      await once(client, 'connect');
      const closed = once(client, 'close', { signal: AbortSignal.timeout(3000) });
      let accepted = false;
      if (operation === 'subscribe') {
        client.subscribe(topic, { qos: 1 }, (err, granted) => {
          accepted = !err && granted?.[0]?.qos === 1;
        });
      } else {
        const payload = {
          sampleId, bootId: 'acl', seq: 1, boardProfile: 'ENV',
          readings: [{ sensorKey: 'temp', value: 99, unit: 'C', quality: 'ok' }]
        };
        client.publish(topic, JSON.stringify(payload), { qos: 1 }, err => { accepted = !err; });
      }
      await closed;
      assert.equal(accepted, false, topic);
    } finally {
      client.end(true);
    }
  }
  const [rows] = await pool.execute('SELECT sample_id FROM telemetry WHERE sample_id=?', [sampleId]);
  assert.deepEqual(rows, []);
});

test('daily telemetry merges weighted samples and filters whole UTC days', async () => {
  const path = '/api/v1/devices/' + deviceId + '/telemetry/daily';
  const day = new Date().toISOString().slice(0, 10);
  await pool.execute(
    'INSERT INTO daily_telemetry(day,device_id,sensor_key,min_value,max_value,avg_value,sample_count) VALUES (?,?,?,2,18,10,3)',
    [day, deviceId, 'daily']
  );
  await pool.execute(
    "INSERT INTO telemetry(sample_id,device_id,boot_id,seq,sensor_key,`value`,unit,quality,received_at) VALUES(?,?,'daily',1,'daily',30,'C','ok',?)",
    [randomUUID(), deviceId, day + ' 12:00:00']
  );
  assert.equal((await request(path)).status, 401);
  const result = await request(path + '?sensor=daily&from=' + day + '&to=' + day + '&limit=1', { headers: headers() });
  assert.equal(result.status, 200, JSON.stringify(result.body.error));
  assert.deepEqual(result.body.data, [{
    day, deviceId, sensorKey: 'daily', minValue: 2, maxValue: 30,
    avgValue: 15, sampleCount: 4, source: 'merged'
  }]);
  assert.equal((await request(path + '?limit=366', { headers: headers() })).status, 400);
});

test('auth limits login, registration and pairing redemption independently with Retry-After', async () => {
  const previous = env.authRateLimitMax;
  resetAuthRateLimit();
  env.authRateLimitMax = 3;
  try {
    for (const path of ['/api/v1/auth/login', '/api/v1/auth/register', '/api/v1/pairing/redeem']) {
      const post = () => request(path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
      });
      for (let i = 0; i < 3; i++) assert.equal((await post()).status, 400, path);
      const blocked = await post();
      assert.equal(blocked.status, 429, path);
      assert.equal(blocked.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    }
  } finally {
    env.authRateLimitMax = previous;
    resetAuthRateLimit();
  }
});

test('snapshot and voice media endpoints enforce byte limits and device binding', async () => {
  const fs = await import('node:fs/promises');
  const image = Buffer.from([0xff,0xd8,0xff,0xd9]);
  const snapPath = `/api/v1/devices/${deviceId}/snapshots`;
  const upload = (bytes: Buffer, trigger?: string) => request(snapPath, { method:'POST', headers:{'content-type':'application/json','x-device-token':deviceToken}, body:JSON.stringify({imageBase64:bytes.toString('base64'),trigger}) });
  const created = await upload(image);
  assert.equal(created.status,201,JSON.stringify(created.body));
  assert.equal(created.body.data.sizeBytes,image.length);
  assert.equal((await upload(Buffer.from('not jpeg'))).status,400);
  assert.equal((await upload(Buffer.alloc(300*1024+1,0xff))).status,400);
  assert.equal((await upload(image,'preview')).body.data.mode,'preview');
  const [snapshotRows] = await pool.execute<mysql.RowDataPacket[]>('SELECT snapshot_id,file_name FROM instrument_snapshots WHERE instrument_id=? ORDER BY snapshot_id DESC LIMIT 1',[adminInstrumentId]);
  const imageResponse=await fetch(base+`/api/v1/instruments/${adminInstrumentId}/snapshots/${snapshotRows[0].snapshot_id}/image`,{headers:headers()});
  assert.equal(imageResponse.status,200); assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()),image);
  const previewResponse=await fetch(base+`/api/v1/instruments/${adminInstrumentId}/snapshots/preview`,{headers:headers()});
  assert.equal(previewResponse.status,200); assert.equal(previewResponse.headers.get('cache-control'),'no-store');
  await fs.unlink(new URL(`../uploads/snapshots/${snapshotRows[0].file_name}`,import.meta.url)).catch(()=>undefined);
  await pool.execute('DELETE FROM instrument_snapshots WHERE instrument_id=?',[adminInstrumentId]);

  const phoneId=`it-phone-${suffix}`, phoneToken=`phone-${suffix}`;
  const hash=createHash('sha256').update(phoneToken).digest('hex');
  await pool.execute(`INSERT INTO devices(device_id,name,hardware_model,firmware_version,board_profile,capabilities,device_token_hash,instrument_id,node_kind,control_mode,status,created_at,updated_at) VALUES(?,?,'test','test','MOBILE',JSON_ARRAY('voice_play'),?,?, 'phone','auto','online',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`,[phoneId,'Phone test',hash,adminInstrumentId]);
  try {
    const audio=Buffer.from('short voice packet');
    const voice=await request(`/api/v1/instruments/${adminInstrumentId}/voice`,{method:'POST',headers:headers(),body:JSON.stringify({audioBase64:audio.toString('base64'),mimeType:'audio/mpeg',durationMs:800})});
    assert.equal(voice.status,201,JSON.stringify(voice.body)); assert.equal(voice.body.data.command.actuatorKey,'voice_play');
    const fetched=await fetch(base+`/api/v1/devices/${phoneId}/voice/${voice.body.data.clipId}`,{headers:{'x-device-token':phoneToken}});
    assert.equal(fetched.status,200); assert.deepEqual(Buffer.from(await fetched.arrayBuffer()),audio);
  } finally {
    await pool.execute('DELETE FROM commands WHERE device_id=?',[phoneId]);
    await pool.execute('DELETE FROM devices WHERE device_id=?',[phoneId]);
  }
});

test('alarm debounce uses valid consecutive readings and cooldown suppresses reopen', async () => {
  const sensor='itest_'+suffix.slice(0,6), high=11, low=2;
  await pool.execute('INSERT INTO thresholds(device_id,sensor_key,high_value,hysteresis,debounce_samples,cooldown_seconds,enabled,version,updated_at) VALUES(?,?,10,1,2,3600,TRUE,1,UTC_TIMESTAMP(3))',[deviceId,sensor]);
  const push=async(value:number,quality='ok')=>request(`/api/v1/devices/${deviceId}/telemetry`,{method:'POST',headers:{'content-type':'application/json','x-device-token':deviceToken},body:JSON.stringify({sampleId:randomUUID(),bootId:'alarm-'+suffix,seq:Math.floor(Math.random()*1000000),boardProfile:'ENV',readings:[{sensorKey:sensor,value,unit:'x',quality}]})});
  try {
    assert.equal((await push(high)).status,201);
    assert.equal((await pool.execute<mysql.RowDataPacket[]>('SELECT alarm_id FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]).then(x=>x[0].length)),0);
    assert.equal((await push(high)).status,201);
    let [alarms]=await pool.execute<mysql.RowDataPacket[]>('SELECT alarm_id,state FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]);
    assert.equal(alarms.length,1); assert.equal(alarms[0].state,'open');
    await push(low,'invalid');
    [alarms]=await pool.execute<mysql.RowDataPacket[]>('SELECT alarm_id,state FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); assert.equal(alarms[0].state,'open');
    await push(low);
    [alarms]=await pool.execute<mysql.RowDataPacket[]>('SELECT alarm_id,state FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); assert.equal(alarms[0].state,'resolved');
    await push(high); await push(high);
    [alarms]=await pool.execute<mysql.RowDataPacket[]>('SELECT alarm_id FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); assert.equal(alarms.length,1);
  } finally { await pool.execute('DELETE FROM alarms WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); await pool.execute('DELETE FROM telemetry WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); await pool.execute('DELETE FROM thresholds WHERE device_id=? AND sensor_key=?',[deviceId,sensor]); }
});

test('pending commands redeliver after three seconds and terminal results stay immutable', async () => {
  const create=await request(`/api/v1/devices/${deviceId}/commands`,{method:'POST',headers:headers(),body:JSON.stringify({actuatorKey:'camera_snap',desiredState:{reason:'test'},ttlSec:120})});
  assert.equal(create.status,201,JSON.stringify(create.body)); const cmdId=create.body.data.cmdId;
  const pendingPath=`/api/v1/devices/${deviceId}/commands/pending`, deviceHeaders={'x-device-token':deviceToken};
  const first=await request(pendingPath,{headers:deviceHeaders}); assert.ok(first.body.data.some((x:any)=>x.cmdId===cmdId)); assert.ok(first.body.data.find((x:any)=>x.cmdId===cmdId).expiresAt);
  await pool.execute('UPDATE commands SET sent_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 4 SECOND) WHERE cmd_id=?',[cmdId]);
  const second=await request(pendingPath,{headers:deviceHeaders}); assert.ok(second.body.data.some((x:any)=>x.cmdId===cmdId));
  const resultPath=`/api/v1/devices/${deviceId}/commands/${cmdId}/result`;
  const callback=(status:string,resultCode:string,actualState:object)=>request(resultPath,{method:'POST',headers:{...deviceHeaders,'content-type':'application/json'},body:JSON.stringify({status,resultCode,actualState})});
  assert.equal((await callback('succeeded','OK',{done:true})).status,200);
  assert.equal((await callback('failed','LATE',{done:false})).status,200);
  const final=await request(`/api/v1/commands/${cmdId}`,{headers:headers()}); assert.equal(final.body.data.status,'succeeded'); assert.equal(final.body.data.resultCode,'OK'); assert.deepEqual(final.body.data.actualState,{done:true});
});

test('MQTT accepts Hi3861 float rawValue telemetry and ignores warming_up alarm evaluation', async () => {
  const sampleId = `b-1234567890abcdef12345678-42`;
  const client = mqtt.connect('mqtt://127.0.0.1:' + broker.port, {
    username: deviceId, password: deviceToken, reconnectPeriod: 0
  });
  try {
    await once(client, 'connect');
    const payload = {
      sampleId,
      bootId: 'b-1234567890abcdef12345678',
      seq: 42,
      boardProfile: 'ENV',
      readings: [
        { sensorKey: 'temp', value: 23.3, unit: 'C', rawValue: 23.3, quality: 'ok' },
        { sensorKey: 'humi', value: 26.8, unit: '%', rawValue: 26.8, quality: 'ok' },
        { sensorKey: 'smoke', value: 1800, unit: 'adc', rawValue: 1800, quality: 'warming_up' }
      ]
    };
    await new Promise<void>((resolve, reject) => {
      client.publish(`lab/v1/devices/${deviceId}/telemetry`, JSON.stringify(payload), { qos: 1 }, err => (err ? reject(err) : resolve()));
    });
    let rows: mysql.RowDataPacket[] = [];
    for (let i = 0; i < 20; i++) {
      [rows] = await pool.execute<mysql.RowDataPacket[]>(
        'SELECT sensor_key, `value`, raw_value, quality FROM telemetry WHERE sample_id=? ORDER BY sensor_key',
        [sampleId]
      );
      if (rows.length === 3) break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(rows.length, 3);
    assert.equal(rows.find(r => r.sensor_key === 'temp')?.raw_value, 23);
    assert.equal(rows.find(r => r.sensor_key === 'humi')?.raw_value, 27);
    const [devRows] = await pool.execute<mysql.RowDataPacket[]>('SELECT status FROM devices WHERE device_id=?', [deviceId]);
    assert.equal(devRows[0].status, 'online');
  } finally {
    client.end(true);
    await pool.execute('DELETE FROM telemetry WHERE sample_id=?', [sampleId]);
  }
});
