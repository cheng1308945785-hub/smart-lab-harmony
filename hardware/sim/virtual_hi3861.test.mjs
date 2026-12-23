import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CmdDedupRing,
  buildTelemetryPayload,
  createTelemetryGenerator,
  executeActuator
} from './virtual_hi3861.mjs';

test('ENV and COLORFUL telemetry payloads follow contract', () => {
  const envPayload = buildTelemetryPayload({
    bootId: 'boot-env',
    seq: 1,
    boardProfile: 'ENV',
    values: { temp: 26.5, humi: 55, smoke: 180 },
    sampleId: 's-env-1'
  });
  assert.equal(envPayload.readings.length, 3);
  assert.deepEqual(envPayload.readings.map(r => r.sensorKey), ['temp', 'humi', 'smoke']);

  const colPayload = buildTelemetryPayload({
    bootId: 'boot-col',
    seq: 1,
    boardProfile: 'COLORFUL',
    values: { light: 430, pir: 1 },
    sampleId: 's-col-1'
  });
  assert.equal(colPayload.readings.length, 2);
  assert.deepEqual(colPayload.readings.map(r => r.sensorKey), ['light', 'pir']);
});

test('command dedup ring accepts 16 unique ids and evicts oldest', () => {
  const ring = new CmdDedupRing(16);
  for (let i = 1; i <= 16; i++) assert.equal(ring.remember(`cmd-${i}`), true);
  assert.equal(ring.remember('cmd-1'), false);
  assert.equal(ring.remember('cmd-17'), true);
  assert.equal(ring.seen('cmd-1'), false);
  assert.equal(ring.seen('cmd-2'), true);
});

test('telemetry generators stay bounded and actuator execution returns receipt', () => {
  const nextEnv = createTelemetryGenerator('ENV');
  for (let i = 0; i < 10; i++) {
    const v = nextEnv();
    assert.ok(v.temp >= 25.5 && v.temp <= 27.5);
    assert.ok(v.humi >= 50 && v.humi <= 58);
    assert.ok(v.smoke >= 155 && v.smoke <= 195);
  }
  const nextCol = createTelemetryGenerator('COLORFUL');
  for (let i = 0; i < 6; i++) {
    const v = nextCol();
    assert.ok(v.light >= 320 && v.light <= 560);
    assert.ok(v.pir === 0 || v.pir === 1);
  }
  const receipt = executeActuator({ actuators: {} }, { cmdId: 'c1', actuatorKey: 'buzzer', desiredState: { on: true } });
  assert.equal(receipt.status, 'succeeded');
  assert.equal(receipt.actualState.on, true);
});
