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
  // Complete the cooling notification queued by the earlier overheat telemetry.
  await pool.execute("UPDATE commands SET status='succeeded',completed_at=UTC_TIMESTAMP(3) WHERE device_id=? AND actuator_key='oled_msg' AND status IN ('queued','sent','acknowledged')", [deviceId]);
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

test('v2.5 facility RBAC, E-stop interlock, diagnosis, schedules and device twin polling', async () => {
  const { evaluateInstrumentAutomation, runScheduledAutomationSweep } = await import('../src/services/automationService.js');
  const [version] = await pool.query<mysql.RowDataPacket[]>('SELECT VERSION() AS version');
  assert.match(String(version[0].version), /^8\.0\.45/);
  const login = await request('/api/v1/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `it${suffix}`, password: 'good-pass-123' })
  });
  assert.equal(login.status, 200);
  const sharedToken = login.body.data.accessToken as string;
  const created = await request('/api/v1/instruments', { method: 'POST', headers: headers(), body: JSON.stringify({ name: `Automation ${suffix}` }) });
  assert.equal(created.status, 201);
  const instrumentId = created.body.data.instrumentId as number;
  createdInstrumentIds.push(instrumentId);
  const path = `/api/v1/instruments/${instrumentId}`;
  const post = (url: string, body: object, token = adminToken) => request(url, { method: 'POST', headers: headers(token), body: JSON.stringify(body) });
  const config = (body: object, token = adminToken) => request(path + '/automation', { method: 'PATCH', headers: headers(token), body: JSON.stringify(body) });
  const simulate = (scenario: string) => post(path + '/automation/simulate', { scenario });
  const facility = (key: string, on: boolean, token = adminToken) => post(path + '/facilities/' + key, { on }, token);
  const state = async () => (await request(path, { headers: headers() })).body.data.automation;
  const hw = await post(path + '/pairing-codes', { nodeKind: 'hi3861' });
  assert.equal(hw.status, 201);
  const hwId = hw.body.data.deviceId as string;
  createdDeviceIds.push(hwId);
  const code = await post(path + '/pairing-codes', { nodeKind: 'phone' });
  const phone = await post('/api/v1/pairing/redeem', { pairingCode: code.body.data.pairingCode });
  assert.equal(phone.status, 201);
  const phoneId = phone.body.data.deviceId as string;
  createdDeviceIds.push(phoneId);
  const ids = [hwId, phoneId];
  const expireCommands = () => pool.execute("UPDATE commands SET status='expired' WHERE device_id IN (?,?) AND status IN ('queued','sent','acknowledged')", ids);
  const baseline = await state();
  assert.equal(Object.keys(baseline.facilities).length, 5);
  assert.deepEqual(baseline.schedules.map((s: any) => s.time), ['08:30', '12:00', '21:00']);
  assert.equal(baseline.facilities.power_breaker.on, true);
  assert.equal((await facility('lighting', false, sharedToken)).status, 403);
  assert.equal((await post(path + '/members', { username: `it${suffix}`, role: 'viewer' })).status, 201);
  assert.equal((await facility('lighting', false, sharedToken)).status, 403);
  assert.equal((await config({ scheduleEnabled: false }, sharedToken)).status, 403);
  assert.equal((await post(path + '/estop/reset', {}, sharedToken)).status, 403);
  assert.equal((await post(path + '/automation/simulate', { scenario: 'fire_estop' }, sharedToken)).status, 403);
  await post(path + '/members', { username: `it${suffix}`, role: 'operator' });
  assert.equal((await facility('lighting', false, sharedToken)).status, 200);
  assert.equal((await state()).facilities.lighting.on, false);
  assert.equal((await config({ autoLinkageEnabled: false }, sharedToken)).status, 403);
  assert.equal((await config({ autoLinkageEnabled: false })).status, 200);
  assert.equal((await config({ schedules: [{ ...baseline.schedules[0], melody: 'unknown' }] })).status, 400);
  assert.equal((await facility('unknown', true)).status, 400);

  const fire = await simulate('fire_estop');
  assert.equal(fire.status, 200);
  assert.equal(fire.body.data.virtualEstop, true);
  assert.equal(fire.body.data.facilities.power_breaker.locked, true);
  assert.equal(fire.body.data.facilities.power_breaker.on, false);
  assert.equal(fire.body.data.facilities.exhaust_fan.on, true);
  assert.equal(fire.body.data.activeDiagnosis.simulated, true);
  const offWhileLocked = await facility('power_breaker', false);
  assert.equal(offWhileLocked.status, 200);
  assert.equal(offWhileLocked.body.data.facilities.power_breaker.locked, true);
  const blocked = await facility('power_breaker', true);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'SAFETY_INTERLOCK_ACTIVE');
  const reset = await post(path + '/estop/reset', {}, sharedToken);
  assert.equal(reset.status, 200);
  assert.equal(reset.body.data.facilities.power_breaker.locked, false);
  assert.equal(reset.body.data.facilities.power_breaker.on, false);
  assert.equal(reset.body.data.activeDiagnosis, null);
  assert.equal((await facility('power_breaker', true, sharedToken)).status, 200);
  const cooling = await simulate('temp_cooling');
  assert.equal(cooling.status, 200);
  assert.equal(cooling.body.data.facilities.ac.on, true);
  assert.equal(cooling.body.data.facilities.exhaust_fan.on, true);

  const twinPath = `/api/v1/devices/${phoneId}/facility-twin`;
  assert.equal((await request(twinPath)).status, 403);
  assert.equal((await request(twinPath, { headers: { 'x-device-token': 'wrong' } })).status, 403);
  const twin = await request(twinPath, { headers: { 'x-device-token': phone.body.data.deviceToken } });
  assert.equal(twin.status, 200);
  assert.equal(twin.body.data.instrumentId, instrumentId);
  assert.equal(twin.body.data.facilities.ac.on, true);
  assert.equal(twin.body.data.activeDiagnosis.code, 'TEMP_OVERHEAT');
  const clearedDemo = await simulate('clear_demo');
  assert.equal(clearedDemo.body.data.facilities.ac.on, false);
  assert.equal(clearedDemo.body.data.facilities.lighting.on, true);
  assert.equal(clearedDemo.body.data.facilities.power_breaker.on, true);
  assert.equal(clearedDemo.body.data.facilities.power_breaker.locked, false);

  // Live smoke alarms on either bound device independently prevent energization.
  const [alarm] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO alarms(device_id,sensor_key,threshold_version,severity,state,trigger_value,message,opened_at,last_seen_at) VALUES(?,'smoke',1,'critical','open',900,'test smoke',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))", [phoneId]);
  assert.equal((await post(path + '/estop/reset', {})).status, 409);
  assert.equal((await facility('power_breaker', true)).status, 409);
  assert.equal((await simulate('clear_demo')).status, 409);
  await pool.execute("UPDATE alarms SET state='acked' WHERE alarm_id=?", [alarm.insertId]);
  assert.equal((await post(path + '/estop/reset', {})).status, 200);
  assert.equal((await state()).facilities.power_breaker.on, false);
  assert.equal((await facility('power_breaker', true)).status, 409);
  await pool.execute("UPDATE alarms SET state='resolved' WHERE alarm_id=?", [alarm.insertId]);
  assert.equal((await facility('power_breaker', true)).status, 200);

  await pool.execute("UPDATE devices SET status='online',last_seen_at=UTC_TIMESTAMP(3) WHERE device_id IN (?,?)", ids);
  const seed = async (values: Array<[string, string, number, string?]>, stale = false) => {
    await pool.execute('DELETE FROM telemetry WHERE device_id IN (?,?)', ids);
    for (const [device, sensor, value, quality = 'ok'] of values) {
      const timestamp = new Date(Date.now() - (stale ? 61_000 : 0));
      await pool.execute("INSERT INTO telemetry(sample_id,device_id,boot_id,seq,sensor_key,`value`,unit,quality,sampled_at,received_at) VALUES(?,?,'automation',1,?,?,'x',?,?,?)", [randomUUID(), device, sensor, value, quality, timestamp, timestamp]);
    }
    await evaluateInstrumentAutomation(hwId, suffix);
  };
  // P0 remains enabled when intelligent linkage is disabled and hardware is manual.
  await pool.execute("UPDATE devices SET control_mode='manual' WHERE device_id=?", [hwId]);
  await seed([[hwId, 'smoke', 900, 'warming_up']]);
  assert.equal((await state()).virtualEstop, false);
  await seed([[hwId, 'smoke', 900]], true);
  assert.equal((await state()).virtualEstop, false);
  await expireCommands();
  await seed([[hwId, 'smoke', 900]]);
  assert.equal((await state()).activeDiagnosis.code, 'FIRE_SMOKE_HAZARD');
  assert.equal((await state()).virtualEstop, true);
  const [commands] = await pool.execute<mysql.RowDataPacket[]>('SELECT actuator_key FROM commands WHERE device_id IN (?,?) AND status=\'queued\'', ids);
  for (const key of ['buzzer', 'oled_msg', 'alarm_strobe', 'voice_tts', 'camera_snap']) assert.ok(commands.some(c => c.actuator_key === key), key);
  const [beforeCooldown] = await pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM commands WHERE device_id IN (?,?)', ids);
  await expireCommands();
  await evaluateInstrumentAutomation(phoneId, suffix);
  const [afterCooldown] = await pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM commands WHERE device_id IN (?,?)', ids);
  assert.equal(afterCooldown[0].n, beforeCooldown[0].n);
  assert.equal((await simulate('clear_demo')).status, 409);
  await seed([[hwId, 'smoke', 0]]);
  assert.equal((await state()).virtualEstop, true);
  await post(path + '/estop/reset', {});
  await config({ autoLinkageEnabled: true, nightGuardEnabled: false });
  await pool.execute("UPDATE devices SET control_mode='auto' WHERE device_id=?", [hwId]);
  for (const [values, expected] of [
    [[[phoneId, 'vib', 8]], 'IMPACT_COLLISION'],
    [[[phoneId, 'vib', 4], [phoneId, 'noise', 85]], 'MECH_ABNORMAL'],
    [[[phoneId, 'vib', 4], [hwId, 'temp', 40]], 'OVERLOAD_FRICTION'],
    [[[hwId, 'temp', 40]], 'TEMP_OVERHEAT'],
    [[[hwId, 'humi', 90]], 'HUMI_CONDENSATION']
  ] as Array<[Array<[string, string, number]>, string]>) {
    await expireCommands();
    await seed(values);
    assert.equal((await state()).activeDiagnosis.code, expected);
  }
  assert.equal((await state()).facilities.dehumidifier.on, true);
  await seed([[hwId, 'temp', 23]]);
  assert.equal((await state()).activeDiagnosis, null);
  await pool.execute("UPDATE devices SET control_mode='manual' WHERE device_id=?", [hwId]);
  await seed([[hwId, 'temp', 40]]);
  assert.equal((await state()).activeDiagnosis, null);

  // Concurrent sweeps claim each Beijing-time routine only once per day.
  await pool.execute("UPDATE devices SET control_mode='auto' WHERE device_id=?", [hwId]);
  const nowBj = new Date(Date.now() + 8 * 3600_000).toISOString();
  const routine = { ...baseline.schedules[0], id: 'integration', time: nowBj.slice(11, 16), lightingOn: true };
  await config({ schedules: [routine], scheduleEnabled: true });
  await facility('lighting', false);
  await expireCommands();
  await Promise.all([runScheduledAutomationSweep(), runScheduledAutomationSweep()]);
  assert.equal((await state()).facilities.lighting.on, true);
  const [runs] = await pool.execute<mysql.RowDataPacket[]>('SELECT schedule_runs_json FROM instrument_automation WHERE instrument_id=?', [instrumentId]);
  const recorded = typeof runs[0].schedule_runs_json === 'string' ? JSON.parse(runs[0].schedule_runs_json) : runs[0].schedule_runs_json;
  assert.equal(recorded.integration, nowBj.slice(0, 10));
  const [events] = await pool.execute<mysql.RowDataPacket[]>("SELECT details FROM event_logs WHERE event_type='SCHEDULE_TRIGGERED' AND JSON_EXTRACT(details,'$.instrumentId')=?", [instrumentId]);
  assert.equal(events.length, 1);
  await facility('lighting', false);
  await runScheduledAutomationSweep();
  assert.equal((await state()).facilities.lighting.on, false);
  await post(path + '/estop/reset', {});
});

// Each safety case owns its instrument, thresholds, command queue and automation state.
function postJson(path: string, body: object, token?: string) {
  return request(path, {
    method: 'POST', body: JSON.stringify(body),
    headers: token ? { 'x-device-token': token, 'content-type': 'application/json' } : headers()
  });
}

async function safetyRig(kind: 'hi3861' | 'phone' = 'hi3861') {
  const created = await postJson('/api/v1/instruments', { name: `Safety ${randomUUID()}` });
  assert.equal(created.status, 201);
  const instrumentId = created.body.data.instrumentId as number;
  createdInstrumentIds.push(instrumentId);
  const path = `/api/v1/instruments/${instrumentId}`;
  const pairing = await postJson(path + '/pairing-codes', { nodeKind: kind });
  assert.equal(pairing.status, 201);
  const node = kind === 'phone'
    ? await postJson('/api/v1/pairing/redeem', { pairingCode: pairing.body.data.pairingCode })
    : pairing;
  assert.equal(node.status, 201);
  const { deviceId: id, deviceToken: token } = node.body.data as { deviceId: string; deviceToken: string };
  createdDeviceIds.push(id);
  await pool.execute("UPDATE devices SET status='online',last_seen_at=UTC_TIMESTAMP(3) WHERE device_id=?", [id]);
  const device = `/api/v1/devices/${id}`;
  let seq = 0;
  return {
    id, token, device, path,
    detail: async () => (await request(path, { headers: headers() })).body.data,
    simulate: (scenario: string) => postJson(path + '/automation/simulate', { scenario }),
    command: (actuatorKey: string, desiredState: object) =>
      postJson(device + '/commands', { actuatorKey, desiredState, ttlSec: 120 }),
    pending: () => request(device + '/commands/pending', { headers: { 'x-device-token': token } }),
    push: (value: number, quality = 'ok', sensorKey = 'smoke', sampledAt = new Date().toISOString()) => postJson(device + '/telemetry', {
      sampleId: randomUUID(), bootId: suffix, seq: ++seq, boardProfile: 'ENV', sampledAt,
      readings: [{ sensorKey, value, unit: 'adc', quality }]
    }, token)
  };
}

function assertBlocked(response: Awaited<ReturnType<typeof request>>, code = 'SAFETY_INTERLOCK_ACTIVE') {
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, code);
}

const commandDetail = async (id: string) => (await request('/api/v1/commands/' + id, { headers: headers() })).body.data;

const hazards = [
  ['hi3861', 'smoke', 900, 'FIRE_SMOKE_HAZARD'],
  ['phone', 'vib', 8, 'IMPACT_COLLISION']
] as const;

test('offline replay stores hazardous readings without live diagnosis, E-stop or breaker lock', async () => {
  const { evaluateInstrumentAutomation } = await import('../src/services/automationService.js');
  const sampledAt = new Date(Date.now() - 15 * 60_000).toISOString();
  for (const [kind, sensor, value] of hazards) {
    const rig = await safetyRig(kind);
    assert.equal((await rig.push(value, 'ok', sensor, sampledAt)).status, 201);
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT sampled_at, `value` FROM telemetry WHERE device_id=? AND sensor_key=?', [rig.id, sensor]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sampled_at.toISOString(), sampledAt);
    assert.equal(Number(rows[0].value), value);
    await evaluateInstrumentAutomation(rig.id, suffix);
    const { automation } = await rig.detail();
    assert.equal(automation.activeDiagnosis, null);
    assert.equal(automation.virtualEstop, false);
    if (sensor === 'smoke') assert.equal((await postJson(rig.path + '/facilities/power_breaker', { on: true })).status, 200);
  }
});

test('fresh smoke triggers fire and E-stop while fresh vibration triggers impact alone', async () => {
  for (const [kind, sensor, value, code] of hazards) {
    const rig = await safetyRig(kind);
    assert.equal((await rig.push(value, 'ok', sensor)).status, 201);
    await waitFor(async () => (await rig.detail()).automation.activeDiagnosis?.code === code);
    assert.equal((await rig.detail()).automation.virtualEstop, sensor === 'smoke');
  }
});

test('one live smoke reading blocks reset and breaker before three-sample debounce', async () => {
  const rig = await safetyRig();
  assert.equal((await rig.push(900)).status, 201);
  await waitFor(async () => (await rig.detail()).automation.virtualEstop);
  assert.equal((await rig.detail()).openAlarmCount, 0);
  assertBlocked(await postJson(rig.path + '/estop/reset', {}));
  assertBlocked(await postJson(rig.path + '/facilities/power_breaker', { on: true }));
  assert.equal((await rig.push(0)).status, 201);
  assert.equal((await postJson(rig.path + '/estop/reset', {})).status, 200);
  assert.equal((await rig.detail()).automation.facilities.power_breaker.on, false);
  // A new fire within the cooldown must replace the reset's silence command.
  assert.equal((await rig.push(900)).status, 201);
  await waitFor(async () => (await rig.detail()).automation.virtualEstop);
  assert.ok((await rig.pending()).body.data.some((c: any) => c.desiredState.melody === 'siren_dual'));
});

test('E-stop and open smoke alarms independently prevent manual silence of both local alarms', async () => {
  const rig = await safetyRig();
  assert.equal((await rig.simulate('fire_estop')).status, 200);
  for (const key of ['buzzer', 'alarm_strobe']) assertBlocked(await rig.command(key, { on: false }), 'LOCAL_ALARM_ACTIVE');
  const clear = await rig.simulate('clear_demo');
  assert.equal(clear.body.data.facilities.power_breaker.locked, false);
  assert.equal(clear.body.data.facilities.power_breaker.on, false);
  assert.equal(clear.body.data.facilities.power_breaker.mode, '演练已结束·待合闸');
  await pool.execute(
    "INSERT INTO alarms(device_id,sensor_key,threshold_version,severity,state,trigger_value,message,opened_at,last_seen_at) VALUES(?,'smoke',1,'critical','open',900,'smoke',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))", [rig.id]);
  for (const key of ['buzzer', 'alarm_strobe']) assertBlocked(await rig.command(key, { on: false }), 'LOCAL_ALARM_ACTIVE');
});

test('real and simulated fire replace sent buzzer and queued OLED commands', async () => {
  for (const simulated of [false, true]) {
    const rig = await safetyRig();
    const buzzer = await rig.command('buzzer', { on: true, melody: 'boot_ok' });
    assert.equal((await rig.pending()).body.data[0].cmdId, buzzer.body.data.cmdId);
    const oled = await rig.command('oled_msg', { text: 'routine' });
    if (simulated) assert.equal((await rig.simulate('fire_estop')).status, 200);
    else assert.equal((await rig.push(900)).status, 201);
    await waitFor(async () => (await rig.detail()).automation.virtualEstop);
    for (const old of [buzzer, oled]) {
      const result = await commandDetail(old.body.data.cmdId);
      assert.equal(result.status, 'failed');
      assert.equal(result.resultCode, 'SUPERSEDED_BY_SAFETY');
      assert.equal(result.resultMessage, 'Superseded by fire safety interlock');
      assert.ok(result.completedAt);
    }
    const pending = (await rig.pending()).body.data;
    assert.ok(pending.some((c: any) => c.desiredState.melody === 'siren_dual'));
    assert.ok(pending.some((c: any) => c.desiredState.text === '!! FIRE ESTOP !!'));
  }
});

test('12 concurrent telemetry requests and command traffic leave the 10-connection pool healthy', { timeout: 15000 }, async () => {
  const rig = await safetyRig();
  const responses = await Promise.all([
    ...Array.from({ length: 12 }, () => rig.push(0)),
    rig.command('camera_snap', { reason: 'load' }), rig.pending()
  ]);
  for (const response of responses.slice(0, -1)) assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(responses.at(-1)!.status, 200);
  assert.equal((await request('/api/v1/health')).status, 200);
});

test('demo cleanup preserves manual breaker OFF and demos cannot replace real mechanical diagnosis', async () => {
  const rig = await safetyRig('phone');
  assert.equal((await postJson(rig.path + '/facilities/power_breaker', { on: false })).status, 200);
  assert.equal((await rig.simulate('temp_cooling')).status, 200);
  const cleared = await rig.simulate('clear_demo');
  assert.equal(cleared.body.data.facilities.power_breaker.on, false);
  assert.equal(cleared.body.data.facilities.ac.on, false);
  assert.equal(cleared.body.data.facilities.exhaust_fan.on, false);
  assert.equal((await rig.push(4, 'ok', 'vib')).status, 201);
  assert.equal((await rig.push(85, 'ok', 'noise')).status, 201);
  await waitFor(async () => (await rig.detail()).automation.activeDiagnosis?.code === 'MECH_ABNORMAL');
  for (const scenario of ['fire_estop', 'temp_cooling', 'clear_demo']) assertBlocked(await rig.simulate(scenario));
  assert.equal((await rig.detail()).automation.activeDiagnosis.simulated, false);
});

test('device-token facility control toggles lighting and respects both E-stop and live smoke', async () => {
  const rig = await safetyRig();
  const control = (key: string, on: boolean) => postJson(rig.device + '/facilities/' + key, { on }, rig.token);
  for (const on of [false, true]) assert.equal((await control('lighting', on)).body.data.facilities.lighting.on, on);
  assert.equal((await rig.simulate('fire_estop')).status, 200);
  assertBlocked(await control('power_breaker', true));
  assert.equal((await rig.simulate('clear_demo')).status, 200);
  // Exercise the interval between ingestion commit and asynchronous E-stop evaluation.
  await pool.execute("INSERT INTO telemetry(sample_id,device_id,boot_id,seq,sensor_key,`value`,unit,quality,sampled_at,received_at) VALUES(?,?,'edge',1,'smoke',901,'adc','ok',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))", [randomUUID(), rig.id]);
  assert.equal((await rig.detail()).automation.virtualEstop, false);
  assertBlocked(await control('power_breaker', true));
  assertBlocked(await postJson(rig.path + '/facilities/power_breaker', { on: true }));
});

test('manual resolution clears openAlarmCount and a late ack cannot reopen the alarm', async () => {
  const rig = await safetyRig();
  for (let i = 0; i < 3; i++) assert.equal((await rig.push(40, 'ok', 'temp')).status, 201);
  const detail = await rig.detail();
  assert.equal(detail.openAlarmCount, 1);
  const [rows] = await pool.execute<mysql.RowDataPacket[]>("SELECT alarm_id FROM alarms WHERE device_id=? AND state='open'", [rig.id]);
  const path = '/api/v1/alarms/' + rows[0].alarm_id;
  const result = await postJson(path + '/resolve', {});
  assert.equal(result.status, 200);
  assert.equal(result.body.data.state, 'resolved');
  assert.equal((await postJson(path + '/ack', {})).body.data.state, 'resolved');
  assert.equal((await postJson(path + '/resolve', {})).body.data.closedAt, result.body.data.closedAt);
  assert.equal((await rig.detail()).openAlarmCount, 0);
});

test('command validation rejects breaker and unknown melody, accepts all 15 buzzer melodies', async () => {
  const { melodies } = await import('../src/services/automationService.js');
  const rig = await safetyRig();
  assert.equal((await rig.command('power_breaker', { on: true })).status, 400);
  assert.equal((await rig.command('buzzer', { on: true, melody: 'unknown' })).status, 400);
  assert.equal(new Set(melodies).size, 15);
  for (const melody of melodies) {
    const result = await rig.command('buzzer', { on: true, melody });
    assert.equal(result.status, 201, melody);
    assert.equal((await postJson(rig.device + '/commands/' + result.body.data.cmdId + '/result',
      { status: 'succeeded', resultCode: 'OK', actualState: { melody } }, rig.token)).status, 200);
  }
});

test('TCP MQTT ignores malformed command results and accepts the next valid result', async t => {
  const rig = await safetyRig();
  const { cmdId } = (await rig.command('buzzer', { on: true })).body.data;
  const client = mqtt.connect('mqtt://127.0.0.1:' + broker.port, {
    username: rig.id, password: rig.token, reconnectPeriod: 0
  });
  const topic = `lab/v1/devices/${rig.id}/command-results`;
  const publish = (payload: object) => client.publishAsync(topic, JSON.stringify(payload), { qos: 1 });
  const valid = { cmdId, status: 'succeeded', resultCode: 'OK', actualState: { on: true } };
  const originalError = console.error;
  let rejected = 0;
  t.mock.method(console, 'error', (...args: unknown[]) => {
    if (String(args[0]).includes(topic)) rejected++;
    else originalError(...args);
  });
  try {
    await once(client, 'connect');
    const invalid = [{ status: 'other' }, { actualState: [] }, { resultCode: '' }, { resultMessage: 'x'.repeat(256) }];
    for (const fields of invalid) await publish({ ...valid, ...fields });
    await waitFor(async () => rejected === invalid.length);
    assert.equal((await commandDetail(cmdId)).status, 'queued');
    await publish(valid);
    await waitFor(async () => (await commandDetail(cmdId)).status === 'succeeded');
    assert.deepEqual((await commandDetail(cmdId)).actualState, valid.actualState);
  } finally {
    await client.endAsync(true);
  }
});

test('warming_up smoke neither triggers fire nor contributes to three-sample debounce', async () => {
  const rig = await safetyRig();
  const { evaluateInstrumentAutomation } = await import('../src/services/automationService.js');
  for (let i = 0; i < 3; i++) assert.equal((await rig.push(900, 'warming_up')).status, 201);
  await evaluateInstrumentAutomation(rig.id, suffix);
  const detail = await rig.detail();
  assert.equal(detail.openAlarmCount, 0);
  assert.equal(detail.automation.virtualEstop, false);
  assert.equal((await postJson(rig.path + '/estop/reset', {})).status, 200);
  assert.equal((await rig.push(900)).status, 201);
  await waitFor(async () => (await rig.detail()).automation.virtualEstop);
  assert.equal((await rig.detail()).openAlarmCount, 0);
});
