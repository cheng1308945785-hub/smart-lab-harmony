import * as automation from '../services/automationService.js';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError, sendOk } from '../middleware/envelope.js';
import { authenticate as auth, authRateLimit, signToken, verifyDeviceToken } from '../middleware/auth.js';
import * as lab from '../services/labService.js';
import * as instruments from '../services/instrumentService.js';
import { getStorageStats } from '../services/retentionService.js';
import * as media from '../services/mediaService.js';
import { pool } from '../db/pool.js';

const router = Router();
type ApiRequest = Request<Record<string, string>>;

function wrap(fn: (req: ApiRequest) => Promise<unknown>, status = 200): RequestHandler<Record<string, string>> {
  return async (req, res) => {
    sendOk(res, status, await fn(req));
  };
}

const id = z.string().min(1).max(64);
const posInt = z.coerce.number().int().positive();
const obj = z.record(z.string(), z.unknown());

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', r.error.flatten());
  return r.data;
}

const deviceAuth = async (req: ApiRequest) => verifyDeviceToken(req.params.deviceId, req.header('x-device-token'));

router.post('/devices/:deviceId/snapshots', async (req, res, next) => {
  try {
    await deviceAuth(req);
    const body = parse(z.object({ imageBase64: z.string(), trigger: z.enum(['manual','alarm','preview']).optional(), alarmId: posInt.optional(), capturedAt: z.string().datetime().optional() }), req.body);
    const [rows] = await pool.execute<any[]>('SELECT instrument_id FROM devices WHERE device_id=?', [req.params.deviceId]);
    if (!rows[0]?.instrument_id) throw new AppError(403,'FORBIDDEN','Device is not bound to an instrument');
    sendOk(res, 201, await media.saveSnapshot(req.params.deviceId, Number(rows[0].instrument_id), body));
  } catch(e) { next(e); }
});

router.get('/instruments/:instrumentId/snapshots', auth, wrap(async req => {
  const instrumentId=parse(posInt,req.params.instrumentId); await instruments.assertInstrumentRole(req.user!.userId,instrumentId,'viewer');
  const q=parse(z.object({limit:z.coerce.number().int().min(1).max(20).default(20)}),req.query); return media.listSnapshots(instrumentId,q.limit);
}));
router.get('/instruments/:instrumentId/snapshots/preview', auth, async(req,res,next)=>{ try { const instrumentId=parse(posInt,req.params.instrumentId); await instruments.assertInstrumentRole(req.user!.userId,instrumentId,'viewer'); res.setHeader('Content-Type','image/jpeg');res.setHeader('Cache-Control','no-store');res.send(media.getPreview(instrumentId)); } catch(e){next(e);} });
router.get('/instruments/:instrumentId/snapshots/:snapshotId/image', auth, async(req,res,next)=>{ try { const instrumentId=parse(posInt,req.params.instrumentId); await instruments.assertInstrumentRole(req.user!.userId,instrumentId,'viewer'); const image=await media.getSnapshotImage(instrumentId,parse(posInt,req.params.snapshotId));res.setHeader('Content-Type','image/jpeg');res.setHeader('Cache-Control','private, max-age=300');res.send(image); } catch(e){next(e);} });

router.post('/instruments/:instrumentId/voice', auth, wrap(async req=>{
  const instrumentId=parse(posInt,req.params.instrumentId); await instruments.assertInstrumentRole(req.user!.userId,instrumentId,'operator');
  const body=parse(z.object({audioBase64:z.string(),mimeType:z.string(),durationMs:z.number().int().positive().optional()}),req.body);
  const [rows]=await pool.execute<any[]>('SELECT device_id,status FROM devices WHERE instrument_id=? AND node_kind=\'phone\' LIMIT 1',[instrumentId]);
  if(!rows[0]) throw new AppError(409,'DEVICE_OFFLINE','No phone node is bound to this instrument'); if(rows[0].status!=='online') throw new AppError(409,'DEVICE_OFFLINE','Phone node is offline');
  const clip=media.storeVoice(instrumentId,body.audioBase64,body.mimeType,body.durationMs);
  const command=await lab.createCommand(String(rows[0].device_id),{actuatorKey:'voice_play',desiredState:{clipId:clip.clipId,mimeType:clip.mimeType,durationMs:body.durationMs},ttlSec:300},req.user!.userId,req.traceId);
  return {...clip,command};
},201));
router.get('/devices/:deviceId/voice/:clipId', async(req,res,next)=>{ try { await deviceAuth(req as ApiRequest); const [rows]=await pool.execute<any[]>('SELECT instrument_id FROM devices WHERE device_id=?',[req.params.deviceId]); if(!rows[0]?.instrument_id) throw new AppError(403,'FORBIDDEN','Device is not bound to an instrument'); const clip=media.getVoice(Number(rows[0].instrument_id),req.params.clipId);res.setHeader('Content-Type',clip.mimeType);res.send(clip.buffer); }catch(e){next(e);} });

router.get('/health', wrap(async () => ({ ...await lab.health(), storage: await getStorageStats() })));

router.post('/auth/register', authRateLimit, wrap(async (req) => {
  const body = parse(z.object({
    username: z.string().min(3).max(64),
    password: z.string().min(8).max(128),
    displayName: z.string().min(1).max(80)
  }), req.body);
  return lab.registerUser(body, req.traceId);
}, 201));

router.post('/auth/login', authRateLimit, wrap(async (req) => {
  const body = parse(z.object({ username: z.string().min(1), password: z.string().min(1) }), req.body);
  const user = await lab.loginUser(body.username, body.password);
  const token = signToken(user);
  return { ...token, tokenType: 'Bearer', user };
}));

router.post('/auth/logout', auth, wrap(async (req) => {
  await lab.logoutToken(req.bearerToken!);
  return { loggedOut: true };
}));

router.get('/auth/me', auth, wrap(req => lab.getUserById(req.user!.userId)));

// Instrument automation and device facility twins
const scheduleSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), name: z.string().trim().min(1).max(100),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), enabled: z.boolean(),
  melody: z.enum(automation.melodies), tts: z.string().trim().min(1).max(160), lightingOn: z.boolean().nullable()
}).strict();
router.patch('/instruments/:instrumentId/automation', auth, wrap(async req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  await instruments.assertInstrumentRole(req.user!.userId, instrumentId, 'owner');
  const patch = parse(z.object({
    autoLinkageEnabled: z.boolean().optional(), nightGuardEnabled: z.boolean().optional(), scheduleEnabled: z.boolean().optional(),
    schedules: z.array(scheduleSchema).max(32).refine(items => new Set(items.map(item => item.id)).size === items.length, 'Duplicate schedule IDs').optional()
  }).strict().refine(value => Object.keys(value).length > 0), req.body);
  return automation.updateAutomationConfig(instrumentId, req.user!.userId, patch, req.traceId);
}));
router.post('/instruments/:instrumentId/facilities/:facilityKey', auth, wrap(async req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  await instruments.assertInstrumentRole(req.user!.userId, instrumentId, 'operator');
  const key = parse(z.enum(automation.facilityKeys), req.params.facilityKey);
  const body = parse(z.object({ on: z.boolean(), mode: z.string().trim().min(1).max(100).optional() }).strict(), req.body);
  return automation.controlFacility(instrumentId, key, body, req.user!.userId, req.traceId);
}));
router.post('/instruments/:instrumentId/estop/reset', auth, wrap(async req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  return automation.resetVirtualEstop(instrumentId, req.user!.userId, req.traceId);
}));
router.post('/instruments/:instrumentId/automation/simulate', auth, wrap(async req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  await instruments.assertInstrumentRole(req.user!.userId, instrumentId, 'owner');
  const body = parse(z.object({ scenario: z.enum(['fire_estop','temp_cooling','impact_collision','night_intrusion','clear_demo']) }).strict(), req.body);
  return automation.triggerSimulatedScenario(instrumentId, body.scenario, req.user!.userId, req.traceId);
}));
router.get('/devices/:deviceId/facility-twin', wrap(async req => {
  await deviceAuth(req);
  return automation.getDeviceFacilityTwin(req.params.deviceId);
}));
router.post('/devices/:deviceId/facilities/:facilityKey', wrap(async req => {
  await deviceAuth(req);
  const key = parse(z.enum(automation.facilityKeys), req.params.facilityKey);
  const body = parse(z.object({ on: z.boolean(), mode: z.string().trim().min(1).max(100).optional() }).strict(), req.body);
  return automation.controlFacilityByDevice(req.params.deviceId, key, body, req.traceId);
}));

// Enterprise Multi-Tenant Instruments & Self-Service Pairing
router.get('/instruments', auth, wrap(req => instruments.listInstruments(req.user!.userId)));

router.post('/instruments', auth, wrap(req => {
  const body = parse(z.object({
    name: z.string().trim().min(1).max(100),
    location: z.string().trim().max(120).optional()
  }), req.body);
  return instruments.createInstrument(req.user!.userId, body, req.traceId);
}, 201));

router.get('/instruments/:instrumentId', auth, wrap(req =>
  instruments.getInstrumentDetail(req.user!.userId, parse(posInt, req.params.instrumentId))
));

router.patch('/instruments/:instrumentId', auth, wrap(req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  const body = parse(z.object({
    name: z.string().trim().min(1).max(100).optional(),
    location: z.string().trim().max(120).optional()
  }).refine(value => value.name !== undefined || value.location !== undefined), req.body);
  return instruments.updateInstrument(req.user!.userId, instrumentId, body, req.traceId);
}));

router.get('/instruments/:instrumentId/export', auth, async (req, res, next) => {
  try {
    const instrumentId = parse(posInt, req.params.instrumentId);
    const query = parse(z.object({
      format: z.enum(['csv', 'json']).default('csv'),
      days: z.coerce.number().int().min(1).max(90).default(7)
    }), req.query);
    const report = await instruments.exportInstrumentReport(req.user!.userId, instrumentId, query.days);
    if (query.format === 'json') {
      sendOk(res, 200, report);
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"; filename*=UTF-8''${encodeURIComponent(report.filename)}`);
    res.send(report.csv);
  } catch (e) {
    next(e);
  }
});

router.delete('/instruments/:instrumentId', auth, wrap(req =>
  instruments.deleteInstrument(req.user!.userId, parse(posInt, req.params.instrumentId), req.traceId)
));

router.post('/instruments/:instrumentId/pairing-codes', auth, wrap(req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  const body = parse(z.object({
    nodeKind: z.enum(['phone', 'hi3861']),
    deviceName: z.string().trim().min(1).max(100).optional()
  }), req.body);
  return instruments.createPairingOrProvision(req.user!.userId, instrumentId, body, req.traceId);
}, 201));

router.post('/pairing/redeem', authRateLimit, wrap(req => {
  const body = parse(z.object({
    pairingCode: z.string().regex(/^\d{6}$/),
    deviceName: z.string().trim().min(1).max(100).optional()
  }), req.body);
  return instruments.redeemPairingCode(body, req.traceId);
}, 201));

router.delete('/instruments/:instrumentId/nodes/:nodeKind', auth, wrap(req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  const nodeKind = parse(z.enum(['hi3861', 'phone']), req.params.nodeKind);
  return instruments.unbindNode(req.user!.userId, instrumentId, nodeKind, req.traceId);
}));

router.post('/instruments/:instrumentId/members', auth, wrap(req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  const body = parse(z.object({
    username: z.string().trim().min(1).max(64),
    role: z.enum(['viewer', 'operator'])
  }), req.body);
  return instruments.upsertInstrumentMember(req.user!.userId, instrumentId, body, req.traceId);
}, 201));

router.delete('/instruments/:instrumentId/members/:userId', auth, wrap(req => {
  const instrumentId = parse(posInt, req.params.instrumentId);
  const targetUserId = parse(posInt, req.params.userId);
  return instruments.removeInstrumentMember(req.user!.userId, instrumentId, targetUserId, req.traceId);
}));

// Tenant-isolated Device Endpoints
router.get('/devices', auth, wrap(req => lab.listDevices(req.user!.userId)));

router.get('/devices/:deviceId', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'viewer');
  return lab.getDeviceDetail(deviceId);
}));

router.patch('/devices/:deviceId/mode', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'operator');
  const body = parse(z.object({ controlMode: z.enum(['auto', 'manual']) }), req.body);
  return lab.updateDeviceControlMode(deviceId, body.controlMode, req.user!.userId, req.traceId);
}));

router.post('/devices/:deviceId/telemetry', async (req, res, next) => {
  try {
    await deviceAuth(req);
    const body = parse(z.object({
      sampleId: z.string().min(1).max(36),
      bootId: z.string().min(1).max(64),
      seq: z.number().int().nonnegative(),
      boardProfile: z.string().min(1).max(32),
      sampledAt: z.string().datetime().optional(),
      readings: z.array(z.object({
        sensorKey: z.string().min(1).max(32),
        value: z.number().finite(),
        unit: z.string().min(1).max(16),
        rawValue: z.number().finite().min(-2147483648).max(2147483647).nullable().optional().transform(v => (v == null ? undefined : Math.round(v))),
        quality: z.string().min(1).max(16).default('ok')
      })).min(1)
    }), req.body);
    sendOk(res, 201, await lab.ingestTelemetry(req.params.deviceId, body, req.traceId));
  } catch (e) {
    next(e);
  }
});

router.get('/devices/:deviceId/telemetry/latest', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'viewer');
  return lab.getLatestTelemetry(deviceId);
}));

router.get('/devices/:deviceId/telemetry', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'viewer');
  return lab.queryTelemetryHistory(deviceId, parse(z.object({
    sensor: z.string().optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional()
  }), req.query));
}));

const day = z.union([z.iso.date(), z.iso.datetime()]).transform(value => value.slice(0, 10));
const dailyQuery = z.object({
  sensor: z.string().optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(365).default(30)
});

router.get('/devices/:deviceId/telemetry/daily', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'viewer');
  return lab.queryDailyTelemetry(deviceId, parse(dailyQuery, req.query));
}));

router.get('/devices/:deviceId/thresholds', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'viewer');
  return lab.listThresholds(deviceId);
}));

router.put('/devices/:deviceId/thresholds/:sensorKey', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'operator');
  const body = parse(z.object({
    lowValue: z.number().nullable().optional(),
    highValue: z.number().nullable().optional(),
    hysteresis: z.number().nonnegative(),
    debounceSamples: z.number().int().min(1).max(100),
    cooldownSeconds: z.number().int().nonnegative(),
    enabled: z.boolean()
  }), req.body);
  return lab.upsertThreshold(deviceId, req.params.sensorKey, body, req.user!.userId, req.traceId);
}));

router.get('/alarms', auth, wrap(req => lab.listAlarms(parse(z.object({
  deviceId: z.string().optional(),
  state: z.enum(['open', 'acked', 'resolved']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
}), req.query), req.user!.userId)));

router.post('/alarms/:alarmId/ack', auth, wrap(async req => {
  const alarmId = parse(posInt, req.params.alarmId);
  await instruments.assertAlarmRole(req.user!.userId, alarmId, 'operator');
  return lab.ackAlarm(alarmId, req.traceId, req.user!.userId);
}));

router.post('/alarms/:alarmId/resolve', auth, wrap(async req => {
  const alarmId = parse(posInt, req.params.alarmId);
  await instruments.assertAlarmRole(req.user!.userId, alarmId, 'operator');
  return lab.resolveAlarm(alarmId, req.traceId, req.user!.userId);
}));

router.post('/devices/:deviceId/commands', auth, wrap(async req => {
  const deviceId = parse(id, req.params.deviceId);
  await instruments.assertDeviceRole(req.user!.userId, deviceId, 'operator');
  const base = z.object({
    actuatorKey: z.enum(['buzzer', 'oled_msg', 'rgb', 'alarm_strobe', 'camera_snap', 'voice_tts', 'voice_play']),
    desiredState: obj,
    ttlSec: z.number().int().min(1).max(3600)
  });
  const body = parse(base.superRefine((v, ctx) => {
    const s=v.desiredState;
    if(v.actuatorKey==='buzzer') {
      const melodies=['siren_dual','boot_ok','resolved','c4_bomb','mario','imperial','coffin','faded','megalovania','guyongzhe','qifengle','qingtian','daoxiang','bad_apple','kanon_rock'];
      if(typeof s.on!=='boolean') ctx.addIssue({code:'custom',message:'Invalid buzzer on state'});
      if(s.duty!==undefined&&(typeof s.duty!=='number'||!Number.isInteger(s.duty)||s.duty<1||s.duty>99)) ctx.addIssue({code:'custom',message:'Invalid buzzer duty'});
      if(s.melody!==undefined&&(typeof s.melody!=='string'||!melodies.includes(s.melody))) ctx.addIssue({code:'custom',message:'Invalid buzzer melody'});
    }
    if(v.actuatorKey==='camera_snap') { if(s.reason!==undefined && (typeof s.reason!=='string'||s.reason.length>120)) ctx.addIssue({code:'custom',message:'Invalid reason'}); }
    if(v.actuatorKey==='voice_tts') { if(typeof s.text!=='string'||s.text.length<1||s.text.length>160) ctx.addIssue({code:'custom',message:'Invalid text'}); if(s.lang!==undefined&&(typeof s.lang!=='string'||s.lang.length>16)) ctx.addIssue({code:'custom',message:'Invalid lang'}); }
    if(v.actuatorKey==='voice_play' && (typeof s.clipId!=='string'||s.clipId.length<1||s.clipId.length>64)) ctx.addIssue({code:'custom',message:'Invalid clipId'});
    if(v.actuatorKey==='alarm_strobe' && s.torch!==undefined&&typeof s.torch!=='boolean') ctx.addIssue({code:'custom',message:'Invalid torch'});
  }), req.body);
  return lab.createCommand(deviceId, body, req.user!.userId, req.traceId);
}, 201));

router.get('/devices/:deviceId/commands/pending', async (req, res, next) => {
  try {
    await deviceAuth(req);
    sendOk(res, 200, await lab.pullPendingCommands(req.params.deviceId, req.traceId));
  } catch (e) {
    next(e);
  }
});

router.post('/devices/:deviceId/commands/:cmdId/result', async (req, res, next) => {
  try {
    await deviceAuth(req);
    const body = parse(z.object({
      status: z.enum(['succeeded', 'failed']),
      resultCode: z.string().min(1).max(32),
      resultMessage: z.string().max(255).optional(),
      actualState: obj
    }), req.body);
    sendOk(res, 200, await lab.submitCommandResult(req.params.deviceId, req.params.cmdId, body, req.traceId));
  } catch (e) {
    next(e);
  }
});

router.get('/commands/:cmdId', auth, wrap(async req => {
  await instruments.assertCommandRole(req.user!.userId, req.params.cmdId, 'viewer');
  return lab.getCommandById(req.params.cmdId);
}));

router.get('/events', auth, wrap(req => lab.listEvents(parse(z.object({
  deviceId: z.string().optional(),
  traceId: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
}), req.query), req.user!.userId)));

export default router;
