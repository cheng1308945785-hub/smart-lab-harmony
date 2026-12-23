import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

export const DEFAULT_BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3000';
export const DEVICE_ID = process.env.DEVICE_ID ?? 'lab001';
export const DEVICE_TOKEN = process.env.DEVICE_TOKEN ?? 'demo-device-token-lab001';
export const bootId = `sim-${randomUUID()}`;
const seenCmdIds = [];
let sequence = 0;
let phase = Math.random() * Math.PI * 2;
let smokeSpikePending = false;

export function buildTelemetry({ seq = ++sequence, spikeSmoke = false } = {}) {
  phase += 0.31;
  const temp = 26.5 + Math.sin(phase) * 0.65 + Math.sin(phase * 0.37) * 0.18;
  const humi = 54 + Math.sin(phase * 0.71 + 1.2) * 3.1;
  const smoke = spikeSmoke ? 420 : Math.round(175 + Math.sin(phase * 0.53) * 17 + Math.sin(phase * 1.7) * 3);
  return {
    sampleId: randomUUID(), bootId, seq, boardProfile: 'ENV',
    readings: [
      { sensorKey: 'temp', value: Number(temp.toFixed(2)), unit: 'C', quality: 'ok' },
      { sensorKey: 'humi', value: Number(humi.toFixed(2)), unit: '%', quality: 'ok' },
      { sensorKey: 'smoke', value: smoke, unit: 'adc', rawValue: smoke, quality: 'ok' },
    ],
  };
}

export function rememberCommand(cmdId, ring = seenCmdIds) {
  if (ring.includes(cmdId)) return false;
  ring.push(cmdId);
  if (ring.length > 16) ring.shift();
  return true;
}

function parseArgs(argv) {
  return { once: argv.includes('--once'), spikeSmoke: argv.includes('--spike-smoke') };
}

async function request(path, options = {}) {
  const response = await fetch(`${DEFAULT_BASE_URL.replace(/\/$/, '')}/api/v1${path}`, {
    ...options,
    headers: { 'X-Device-Token': DEVICE_TOKEN, 'Content-Type': 'application/json', ...options.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) throw new Error(`${response.status} ${body.error?.message ?? response.statusText}`);
  return body.data ?? body;
}

async function publishTelemetry() {
  const payload = buildTelemetry({ spikeSmoke: smokeSpikePending });
  smokeSpikePending = false;
  try {
    await request(`/devices/${encodeURIComponent(DEVICE_ID)}/telemetry`, { method: 'POST', body: JSON.stringify(payload) });
    console.log(`[telemetry] seq=${payload.seq} temp=${payload.readings[0].value}C humi=${payload.readings[1].value}% smoke=${payload.readings[2].value}`);
  } catch (error) { console.error(`[telemetry] ${error.message}`); }
}

function actionFor(command) {
  const key = command.actuatorKey;
  const desired = command.desiredState ?? {};
  if (key === 'buzzer') return { message: `buzzer ${desired.on ? 'on' : 'off'}`, state: { ...desired, on: Boolean(desired.on) } };
  if (key === 'rgb') return { message: `rgb ${desired.on ? 'on' : 'off'}`, state: { ...desired, on: Boolean(desired.on) } };
  if (key === 'oled_msg') return { message: `oled_msg ${String(desired.message ?? '')}`, state: { ...desired, on: true } };
  return { message: `${String(key ?? 'unknown')} command applied`, state: { ...desired } };
}

export async function processCommand(command) {
  if (!command?.cmdId || !rememberCommand(command.cmdId)) return false;
  const action = actionFor(command);
  console.log(`[actuator] cmdId=${command.cmdId} ${action.message}`);
  try {
    await request(`/devices/${encodeURIComponent(DEVICE_ID)}/commands/${encodeURIComponent(command.cmdId)}/result`, {
      method: 'POST', body: JSON.stringify({ status: 'succeeded', resultCode: 'OK', resultMessage: action.message, actualState: action.state }),
    });
    console.log(`[receipt] cmdId=${command.cmdId} succeeded`);
  } catch (error) { console.error(`[receipt] cmdId=${command.cmdId} ${error.message}`); }
  return true;
}

async function pollCommands() {
  try {
    const result = await request(`/devices/${encodeURIComponent(DEVICE_ID)}/commands/pending`);
    const commands = Array.isArray(result) ? result : result.commands ?? [];
    for (const command of commands) await processCommand(command);
  } catch (error) { console.error(`[commands] ${error.message}`); }
}

export async function main(argv = process.argv.slice(2)) {
  const { once, spikeSmoke } = parseArgs(argv);
  console.log('LAB_BOOT v0.2.0 board=Hi3861V100 profile=ENV');
  console.log(`[sim] device=${DEVICE_ID} base=${DEFAULT_BASE_URL} bootId=${bootId}`);
  smokeSpikePending = spikeSmoke;
  if (once) { await publishTelemetry(); await pollCommands(); return; }
  await publishTelemetry();
  await pollCommands();
  const telemetryTimer = setInterval(publishTelemetry, 5000);
  const commandTimer = setInterval(pollCommands, 1500);
  if (process.stdin.isTTY) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    console.log('Commands: spike-smoke, sample, quit');
    input.on('line', (line) => {
      if (line.trim() === 'spike-smoke') smokeSpikePending = true;
      else if (line.trim() === 'sample') void publishTelemetry();
      else if (line.trim() === 'quit') { clearInterval(telemetryTimer); clearInterval(commandTimer); input.close(); process.exit(0); }
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
