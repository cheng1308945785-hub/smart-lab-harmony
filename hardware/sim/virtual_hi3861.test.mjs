import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTelemetry, rememberCommand } from './virtual_hi3861.mjs';

test('telemetry payload follows the ENV contract', () => {
  const payload = buildTelemetry({ seq: 12 });
  assert.equal(payload.boardProfile, 'ENV');
  assert.equal(payload.seq, 12);
  assert.match(payload.sampleId, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(payload.readings.map((reading) => reading.sensorKey), ['temp', 'humi', 'smoke']);
});

test('command dedup ring accepts 16 unique ids and evicts oldest', () => {
  const ring = [];
  for (let i = 0; i < 16; i += 1) assert.equal(rememberCommand(`c${i}`, ring), true);
  assert.equal(rememberCommand('c0', ring), false);
  assert.equal(rememberCommand('c16', ring), true);
  assert.equal(ring.length, 16);
  assert.equal(rememberCommand('c0', ring), true);
});

test('telemetry generator is bounded and changes smoothly', () => {
  const first = buildTelemetry({ seq: 1 });
  const second = buildTelemetry({ seq: 2 });
  const [t1, h1, s1] = first.readings;
  const [t2, h2, s2] = second.readings;
  assert.ok(t1.value >= 25.5 && t1.value <= 27.5);
  assert.ok(h1.value >= 50 && h1.value <= 58);
  assert.ok(s1.value >= 155 && s1.value <= 195);
  assert.ok(Math.abs(t2.value - t1.value) < 1);
  assert.ok(Math.abs(h2.value - h1.value) < 2);
  assert.ok(Math.abs(s2.value - s1.value) < 10);
});
