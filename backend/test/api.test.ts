import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { ensureSeedAdmin, pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';

const suffix=randomUUID().slice(0,8), deviceId=`it-${suffix}`, deviceToken=`integration-${suffix}`;
let server:Server, base='', adminToken='', memberToken='', userId=0;
async function request(path:string, options:RequestInit={}) { const r=await fetch(base+path,options); const text=await r.text();return {status:r.status,body:text?JSON.parse(text):null}; }
function headers(token=adminToken){return {authorization:`Bearer ${token}`,'content-type':'application/json'};}
before(async()=>{await ensureSeedAdmin();server=createServer(createApp());server.listen(0,'127.0.0.1');await once(server,'listening');base=`http://127.0.0.1:${(server.address() as any).port}`;const hash=createHash('sha256').update(deviceToken).digest('hex');await pool.execute('INSERT INTO devices(device_id,name,hardware_model,firmware_version,board_profile,capabilities,device_token_hash,control_mode,status,created_at,updated_at) VALUES(?,?,\'test\',\'test\',\'ENV\',JSON_ARRAY(\'temp\',\'humi\',\'buzzer\'),?,\'auto\',\'offline\',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',[deviceId,'Integration test',hash]);const l=await request('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',password:'lab123456'})});assert.equal(l.status,200);adminToken=l.body.data.accessToken;});
after(async()=>{await pool.execute('DELETE FROM event_logs WHERE device_id=?',[deviceId]);await pool.execute('DELETE FROM alarms WHERE device_id=?',[deviceId]);await pool.execute('DELETE FROM telemetry WHERE device_id=?',[deviceId]);await pool.execute('DELETE FROM commands WHERE device_id=?',[deviceId]);await pool.execute('DELETE FROM thresholds WHERE device_id=?',[deviceId]);await pool.execute('DELETE FROM devices WHERE device_id=?',[deviceId]);if(userId){await pool.execute('DELETE FROM event_logs WHERE actor_id=?',[String(userId)]);await pool.execute('DELETE FROM users WHERE user_id=?',[userId]);}server?.closeAllConnections?.();server?.close();await pool.end();});
test('M1/M2 production API integration',async()=>{
 let r=await request('/api/v1/health');assert.equal(r.body.data.mode,'mysql');assert.equal(r.body.data.db,'up');
 r=await request('/api/v1/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:`it${suffix}`,password:'good-pass-123',displayName:'Integration'})});assert.equal(r.status,201);userId=r.body.data.userId;
 r=await request('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:`it${suffix}`,password:'good-pass-123'})});memberToken=r.body.data.accessToken;assert.ok(memberToken);
 assert.equal((await request('/api/v1/auth/me',{headers:headers(memberToken)})).body.data.username,`it${suffix}`);
 assert.equal((await request('/api/v1/devices',{headers:headers()})).body.data.some((x:any)=>x.deviceId===deviceId),true);
 const telemetry=(seq:number,value:number)=>({sampleId:`${suffix}-${seq}`,bootId:'boot-it',seq,boardProfile:'ENV',readings:[{sensorKey:'temp',value,unit:'C'},{sensorKey:'humi',value:54,unit:'%'}]});
 const deviceHeaders={'x-device-token':deviceToken,'content-type':'application/json'};
 await pool.execute('INSERT INTO thresholds(device_id,sensor_key,low_value,high_value,hysteresis,debounce_samples,cooldown_seconds,enabled,version,updated_at) VALUES(?,?,10,32,1,1,1,TRUE,1,UTC_TIMESTAMP(3))',[deviceId,'temp']);
 r=await request(`/api/v1/devices/${deviceId}/telemetry`,{method:'POST',headers:deviceHeaders,body:JSON.stringify(telemetry(1,40))});assert.equal(r.status,201);
 r=await request(`/api/v1/devices/${deviceId}/telemetry`,{method:'POST',headers:deviceHeaders,body:JSON.stringify(telemetry(1,40))});assert.equal(r.body.error.code,'DUPLICATE_SAMPLE');
 assert.equal((await request(`/api/sensor/latest?deviceId=${deviceId}`)).body.deviceId,deviceId);
 assert.equal((await request('/api/v1/alarms',{headers:headers()})).body.data.some((x:any)=>x.deviceId===deviceId&&x.state==='open'),true);
 r=await request(`/api/v1/alarms?deviceId=${deviceId}`,{headers:headers()});await request(`/api/v1/alarms/${r.body.data[0].alarmId}/ack`,{method:'POST',headers:headers()});
 r=await request(`/api/v1/devices/${deviceId}/thresholds/temp`,{method:'PUT',headers:headers(),body:JSON.stringify({lowValue:10,highValue:32,hysteresis:1,debounceSamples:1,cooldownSeconds:1,enabled:true})});assert.equal(r.body.data.version,2);
 await request(`/api/v1/devices/${deviceId}/telemetry`,{method:'POST',headers:deviceHeaders,body:JSON.stringify(telemetry(2,20))});assert.equal((await request(`/api/v1/alarms?deviceId=${deviceId}&state=resolved`,{headers:headers()})).body.data.length,1);
 const cmd=await request(`/api/v1/devices/${deviceId}/commands`,{method:'POST',headers:headers(),body:JSON.stringify({actuatorKey:'buzzer',desiredState:{on:true},ttlSec:30})});assert.equal(cmd.status,201);
 assert.equal((await request(`/api/v1/devices/${deviceId}/commands`,{method:'POST',headers:headers(),body:JSON.stringify({actuatorKey:'buzzer',desiredState:{on:false},ttlSec:30})})).body.error.code,'COMMAND_CONFLICT');
 const pending=await request(`/api/v1/devices/${deviceId}/commands/pending`,{headers:deviceHeaders});assert.equal(pending.body.data[0].status,'sent');
 await request(`/api/v1/devices/${deviceId}/commands/${cmd.body.data.cmdId}/result`,{method:'POST',headers:deviceHeaders,body:JSON.stringify({status:'succeeded',resultCode:'OK',actualState:{on:true}})});
 assert.equal((await request(`/api/v1/commands/${cmd.body.data.cmdId}`,{headers:headers()})).body.data.status,'succeeded');
 await pool.execute('UPDATE devices SET status=\'offline\' WHERE device_id=?',[deviceId]);assert.equal((await request(`/api/v1/devices/${deviceId}/commands`,{method:'POST',headers:headers(),body:JSON.stringify({actuatorKey:'buzzer',desiredState:{on:false},ttlSec:10})})).body.error.code,'DEVICE_OFFLINE');
 assert.ok((await request(`/api/v1/events?deviceId=${deviceId}`,{headers:headers()})).body.data.length>0);
 assert.equal((await request('/api/v1/auth/logout',{method:'POST',headers:headers(memberToken)})).status,200);assert.equal((await request('/api/v1/auth/me',{headers:headers(memberToken)})).status,401);
});
