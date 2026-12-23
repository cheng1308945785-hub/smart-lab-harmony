import { createApp } from './app.js';
import { env } from './config/env.js';
import { ensureSeedAdmin, pool } from './db/pool.js';
import { sweepMaintenance } from './services/labService.js';
import { startMqttBroker, type MqttBroker } from './mqtt/brokerAndBridge.js';
await ensureSeedAdmin();
let mqttBroker: MqttBroker | undefined;
if (env.mqttEnabled) {
  mqttBroker = await startMqttBroker({ host: env.mqttHost, port: env.mqttPort });
  console.log(`Smart Lab MQTT broker listening on ${env.mqttHost}:${mqttBroker.port}`);
}
const timer=setInterval(()=>{void sweepMaintenance().catch(err=>console.error('Maintenance sweep failed',err))},5000);timer.unref();
const server=createApp().listen(env.port,env.host,()=>console.log(`Smart Lab backend listening on ${env.host}:${env.port}`));
let shuttingDown=false;
async function shutdown(){if(shuttingDown)return;shuttingDown=true;clearInterval(timer);try{await mqttBroker?.close()}catch(error){console.error('MQTT broker shutdown failed',error)}server.close(()=>{void pool.end().finally(()=>process.exit(0))})}
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
