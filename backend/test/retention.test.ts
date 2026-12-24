import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool } from '../src/db/pool.js';
import { runRetentionSweep } from '../src/services/retentionService.js';

const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const deviceId = `ret-${suffix}`;
const policy = {
  telemetryRetentionDays: 7,
  telemetryMaxRows: 50_000,
  eventLogRetentionDays: 14,
  eventLogMaxRows: 20_000,
  commandRetentionDays: 30,
  deviceId
};
let seq = 0;

async function insertTelemetry(value: number, receivedAt: string, sensor = 'temp') {
  const n = ++seq;
  await pool.execute(
    "INSERT INTO telemetry(sample_id,device_id,boot_id,seq,sensor_key,`value`,unit,quality,received_at) VALUES(?,?,?,?,?,?,?,'ok',?)",
    [randomUUID(), deviceId, 'retention-test', n, sensor, value, 'C', receivedAt]
  );
}

before(async () => {
  await pool.execute(
    "INSERT INTO devices(device_id,name,hardware_model,firmware_version,board_profile,capabilities,device_token_hash,control_mode,status,created_at,updated_at) VALUES(?,?,'test','test','ENV',JSON_ARRAY('temp'),'test','auto','offline',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))",
    [deviceId, 'Retention integration test']
  );
});

after(async () => {
  await pool.execute('DELETE FROM event_logs WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM daily_telemetry WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM telemetry WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM commands WHERE device_id=?', [deviceId]);
  await pool.execute('DELETE FROM devices WHERE device_id=?', [deviceId]);
  await pool.end();
});

test('TTL rolls old telemetry into accurate daily summaries and repeated sweeps stay idempotent', async () => {
  const day = '2020-01-02';
  await insertTelemetry(10, `${day} 01:00:00.000`);
  await insertTelemetry(20, `${day} 02:00:00.000`);
  await insertTelemetry(30, `${day} 03:00:00.000`);
  await runRetentionSweep({ ...policy, telemetryRetentionDays: 1 });

  const [summary] = await pool.execute<any[]>(
    "SELECT min_value,max_value,avg_value,sample_count FROM daily_telemetry WHERE device_id=? AND `day`=? AND sensor_key='temp'",
    [deviceId, day]
  );
  assert.equal(summary.length, 1);
  assert.equal(Number(summary[0].min_value), 10);
  assert.equal(Number(summary[0].max_value), 30);
  assert.equal(Number(summary[0].avg_value), 20);
  assert.equal(Number(summary[0].sample_count), 3);

  const [raw] = await pool.execute<any[]>('SELECT COUNT(*) AS n FROM telemetry WHERE device_id=?', [deviceId]);
  assert.equal(Number(raw[0].n), 0);

  await runRetentionSweep({ ...policy, telemetryRetentionDays: 1 });
  const [again] = await pool.execute<any[]>(
    "SELECT min_value,max_value,avg_value,sample_count FROM daily_telemetry WHERE device_id=? AND `day`=? AND sensor_key='temp'",
    [deviceId, day]
  );
  assert.equal(Number(again[0].sample_count), 3);
  assert.equal(Number(again[0].avg_value), 20);
});

test('partial-day max-row rollover preserves cumulative cold summary accurately across sweeps', async () => {
  const day = '2026-12-23';
  await insertTelemetry(10, `${day} 01:00:00.000`, 'humi');
  await insertTelemetry(20, `${day} 02:00:00.000`, 'humi');
  await insertTelemetry(30, `${day} 03:00:00.000`, 'humi');
  await runRetentionSweep({ ...policy, telemetryRetentionDays: 3650, telemetryMaxRows: 2 });

  // Oldest row (10) rolled into daily_telemetry; newest [20, 30] remain hot.
  const [rows1] = await pool.execute<any[]>(
    "SELECT `value` FROM telemetry WHERE device_id=? AND sensor_key='humi' ORDER BY received_at,sample_id",
    [deviceId]
  );
  assert.deepEqual(rows1.map(r => Number(r.value)), [20, 30]);

  // Second arrival pushes 20 into cold archive -> cumulative cold summary covers [10, 20] (min=10, max=20, avg=15, count=2).
  await insertTelemetry(40, `${day} 04:00:00.000`, 'humi');
  await runRetentionSweep({ ...policy, telemetryRetentionDays: 3650, telemetryMaxRows: 2 });

  const [summary] = await pool.execute<any[]>(
    "SELECT min_value,max_value,avg_value,sample_count FROM daily_telemetry WHERE device_id=? AND `day`=? AND sensor_key='humi'",
    [deviceId, day]
  );
  assert.equal(summary.length, 1);
  assert.equal(Number(summary[0].min_value), 10);
  assert.equal(Number(summary[0].max_value), 20);
  assert.equal(Number(summary[0].avg_value), 15);
  assert.equal(Number(summary[0].sample_count), 2);
});

test('event log cap removes oldest event IDs and keeps newest rows', async () => {
  const events = ['old', 'middle', 'new'];
  for (const message of events) {
    await pool.execute(
      "INSERT INTO event_logs(occurred_at,level,actor_type,device_id,trace_id,event_type,message) VALUES(UTC_TIMESTAMP(3),'info','device',?,UUID(),'TEST',?)",
      [deviceId, message]
    );
  }
  await runRetentionSweep({ ...policy, eventLogMaxRows: 2 });
  const [rows] = await pool.execute<any[]>('SELECT message FROM event_logs WHERE device_id=? ORDER BY event_id', [deviceId]);
  assert.deepEqual(rows.map(r => r.message), ['middle', 'new']);
});

test('in-flight commands and latest succeeded state-bearing command are preserved', async () => {
  for (const [status, actuator] of [['queued', 'q'], ['sent', 's'], ['acknowledged', 'a']] as const) {
    await pool.execute(
      'INSERT INTO commands(cmd_id,device_id,actuator_key,desired_state,status,created_at,expires_at) VALUES(?,?,?,JSON_OBJECT(),?,?,UTC_TIMESTAMP(3))',
      [randomUUID(), deviceId, actuator, status, '2020-01-01 00:00:00.000']
    );
  }
  // Two old succeeded commands for buzzer: older one should be pruned, newest state-bearing one must survive.
  const olderCmd = randomUUID();
  const latestCmd = randomUUID();
  await pool.execute(
    "INSERT INTO commands(cmd_id,device_id,actuator_key,desired_state,status,created_at,expires_at,completed_at,actual_state) VALUES(?,?,?,JSON_OBJECT(),'succeeded',?,UTC_TIMESTAMP(3),?,JSON_OBJECT('on',false))",
    [olderCmd, deviceId, 'buzzer', '2020-01-01 01:00:00.000', '2020-01-01 01:00:01.000']
  );
  await pool.execute(
    "INSERT INTO commands(cmd_id,device_id,actuator_key,desired_state,status,created_at,expires_at,completed_at,actual_state) VALUES(?,?,?,JSON_OBJECT(),'succeeded',?,UTC_TIMESTAMP(3),?,JSON_OBJECT('on',true))",
    [latestCmd, deviceId, 'buzzer', '2020-01-02 01:00:00.000', '2020-01-02 01:00:01.000']
  );

  await runRetentionSweep({ ...policy, commandRetentionDays: 1 });
  const [rows] = await pool.execute<any[]>('SELECT cmd_id, status FROM commands WHERE device_id=? ORDER BY actuator_key', [deviceId]);
  const ids = rows.map(r => String(r.cmd_id));
  assert.equal(ids.includes(olderCmd), false);
  assert.equal(ids.includes(latestCmd), true);
  assert.deepEqual(rows.map(r => r.status).sort(), ['acknowledged', 'queued', 'sent', 'succeeded']);
});

test('invalid retention policy values are rejected before touching database', async () => {
  await assert.rejects(() => runRetentionSweep({ ...policy, telemetryMaxRows: -1 }), /Invalid retention policy/);
  await assert.rejects(() => runRetentionSweep({ ...policy, telemetryRetentionDays: 0 }), /Invalid retention policy/);
});
