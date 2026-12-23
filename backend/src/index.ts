import { createApp } from './app.js';
import { env } from './config/env.js';
import { ensureSeedAdmin, pool } from './db/pool.js';
import { sweepMaintenance } from './services/labService.js';
await ensureSeedAdmin();
const timer=setInterval(()=>{void sweepMaintenance().catch(err=>console.error('Maintenance sweep failed',err))},5000);timer.unref();
const server=createApp().listen(env.port,env.host,()=>console.log(`Smart Lab backend listening on ${env.host}:${env.port}`));
async function shutdown(){clearInterval(timer);server.close(()=>{void pool.end().finally(()=>process.exit(0))})}
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
