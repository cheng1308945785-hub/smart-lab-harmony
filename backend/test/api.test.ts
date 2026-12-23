import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import mqtt from 'mqtt';
import { ensureSeedAdmin, pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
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

async function request(path: string, options: RequestInit = {}) {
  const r = await fetch(base + path, options);
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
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
  await ensureSeedAdmin();
  broker = await startMqttBroker({ host: '127.0.0.1', port: 0 });
  server = createServer(createApp());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  const hash = createHash('sha256').update(deviceToken).digest('hex');
  await pool.execute(
    'INSERT INTO devices(device_id,name,hardware_model,firmware_version,board_profile,capabilities,device_token_hash,control_mode,status,created_at,updated_at) VALUES(?,?,\'test\',\'test\',\'ENV\',JSON_ARRAY(\'temp\',\'humi\',\'buzzer\'),?,\'auto\',\'offline\',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',
    [deviceId, 'Integration test', hash]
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
  await pool.execute('DELETE FROM event_logs WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM alarms WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM telemetry WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM commands WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM thresholds WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM devices WHERE device_id=?', [deviceId]);
  if (userId) {
    await pool.execute('DELETE FROM event_logs WHERE actor_id=?', [String(userId)]);
    await pool.execute('DELETE FROM users WHERE user_id=?', [userId]);
  }
  server?.closeAllConnections?.();
  server?.close();
  await pool.end();
});

test('M1/M2 REST + Control Mode + Real TCP MQTT (QoS1, Non-Retained Command, LWT)', async () => {
  // 1. Health includes live MQTT status
  let r = await request('/api/v1/health');
  assert.equal(r.body.data.mode, 'mysql');
  assert.equal(r.body.data.db, 'up');
  assert.equal(r.body.data.mqtt.running, true);
  assert.equal(r.body.data.mqtt.port, broker.port);

  // 2. Auth register / login / me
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

  // 3. E3 Control mode toggle (auto -> manual -> auto)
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

  // 4. REST telemetry, duplicate 409, Day1 alias, alarm lifecycle, threshold version++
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
  assert.equal((await request(`/api/sensor/latest?deviceId=${deviceId}`)).body.deviceId, deviceId);
  assert.equal((await request('/api/v1/alarms', { headers: headers() })).body.data.some((x: any) => x.deviceId === deviceId && x.state === 'open'), true);
  r = await request(`/api/v1/alarms?deviceId=${deviceId}`, { headers: headers() });
  await request(`/api/v1/alarms/${r.body.data[0].alarmId}/ack`, { method: 'POST', headers: headers() });
  r = await request(`/api/v1/devices/${deviceId}/thresholds/temp`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify({ lowValue: 10, highValue: 32, hysteresis: 1, debounceSamples: 1, cooldownSeconds: 1, enabled: true })
  });
  assert.equal(r.body.data.version, 2);
  await request(`/api/v1/devices/${deviceId}/telemetry`, { method: 'POST', headers: deviceHeaders, body: JSON.stringify(telemetry(2, 20)) });
  assert.equal((await request(`/api/v1/alarms?deviceId=${deviceId}&state=resolved`, { headers: headers() })).body.data.length, 1);

  // 5. E1 Real TCP MQTT client: telemetry + Non-Retained command push + receipt + LWT offline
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

  // Publish telemetry via MQTT -> MySQL
  client.publish(`lab/v1/devices/${deviceId}/telemetry`, JSON.stringify(telemetry(3, 25.5)), { qos: 1, retain: false });
  await waitFor(async () => {
    const latest = await request(`/api/v1/devices/${deviceId}/telemetry/latest`, { headers: headers() });
    return latest.body.data.some((x: any) => x.sensorKey === 'temp' && Number(x.value) === 25.5);
  });

  // Trigger command via REST -> verify Non-Retained MQTT push -> reply receipt via MQTT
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
  // Conflict check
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

  // Abrupt TCP drop triggers LWT availability=offline -> MySQL devices.status='offline'
  (client.stream as any).destroy();
  await waitFor(async () => {
    const d = await request(`/api/v1/devices/${deviceId}`, { headers: headers() });
    return d.body.data.status === 'offline';
  });

  // Offline command guard
  assert.equal((await request(`/api/v1/devices/${deviceId}/commands`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ actuatorKey: 'buzzer', desiredState: { on: false }, ttlSec: 10 })
  })).body.error.code, 'DEVICE_OFFLINE');

  // Audit events + logout 401
  assert.ok((await request(`/api/v1/events?deviceId=${deviceId}`, { headers: headers() })).body.data.length > 0);
  assert.equal((await request('/api/v1/auth/logout', { method: 'POST', headers: headers(memberToken) })).status, 200);
  assert.equal((await request('/api/v1/auth/me', { headers: headers(memberToken) })).status, 401);
});
