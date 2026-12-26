import { runScheduledAutomationSweep } from './services/automationService.js';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { ensureEnterpriseSchema, ensureSeedAdmin, pool } from './db/pool.js';
import { sweepMaintenance } from './services/labService.js';
import { drainRetentionSweep, runRetentionSweep } from './services/retentionService.js';
import { startMqttBroker, type MqttBroker } from './mqtt/brokerAndBridge.js';

await ensureEnterpriseSchema();
await ensureSeedAdmin();
let mqttBroker: MqttBroker | undefined;
if (env.mqttEnabled) {
  mqttBroker = await startMqttBroker({ host: env.mqttHost, port: env.mqttPort });
  console.log(`Smart Lab MQTT broker listening on ${env.mqttHost}:${mqttBroker.port}`);
}
const timer = setInterval(() => {
  void sweepMaintenance().catch(err => console.error('Maintenance sweep failed', err));
}, 5000);
timer.unref();

const retentionTimer = setInterval(() => {
  void runRetentionSweep().catch(err => console.error('Retention sweep failed', err));
}, env.retentionSweepIntervalSec * 1000);
retentionTimer.unref();

const automationTimer = setInterval(() => {
  void runScheduledAutomationSweep().catch(error => console.error('Automation sweep failed', error));
}, 30_000);
automationTimer.unref();

const server = createApp().listen(env.port, env.host, () =>
  console.log(`Smart Lab backend listening on ${env.host}:${env.port}`)
);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  clearInterval(automationTimer);
  clearInterval(retentionTimer);
  try {
    await mqttBroker?.close();
  } catch (error) {
    console.error('MQTT broker shutdown failed', error);
  }
  await new Promise<void>(resolve => server.close(() => resolve()));
  await drainRetentionSweep();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
