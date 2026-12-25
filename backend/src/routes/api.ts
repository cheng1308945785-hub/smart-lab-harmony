import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError, sendOk } from '../middleware/envelope.js';
import { authenticate as auth, authRateLimit, requireRole, signToken, verifyDeviceToken } from '../middleware/auth.js';
import * as lab from '../services/labService.js';
import { getStorageStats } from '../services/retentionService.js';
const router = Router();
type ApiRequest = Request<Record<string, string>>;

function wrap(fn: (req: ApiRequest) => Promise<unknown>, status = 200): RequestHandler<Record<string, string>> {
  return async (req, res) => {
    sendOk(res, status, await fn(req));
  };
}
const id = z.string().min(1).max(64);
const obj = z.record(z.string(), z.unknown());

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', r.error.flatten());
  return r.data;
}
const admin = requireRole('admin');
const authorizeCommand: RequestHandler = (req, res, next) => {
  if (req.body?.actuatorKey === 'buzzer' || req.body?.actuatorKey === 'alarm_strobe')
    return admin(req, res, next);
  next();
};
const deviceAuth = async (req: ApiRequest) => verifyDeviceToken(req.params.deviceId, req.header('x-device-token'));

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

router.get('/devices', auth, wrap(() => lab.listDevices()));

router.get('/devices/:deviceId', auth, wrap(req => lab.getDeviceDetail(parse(id, req.params.deviceId))));

router.patch('/devices/:deviceId/mode', auth, admin, wrap(req => {
  const body = parse(z.object({ controlMode: z.enum(['auto', 'manual']) }), req.body);
  return lab.updateDeviceControlMode(parse(id, req.params.deviceId), body.controlMode, req.user!.userId, req.traceId);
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
        rawValue: z.number().int().optional(),
        quality: z.string().min(1).max(16).default('ok')
      })).min(1)
    }), req.body);
    sendOk(res, 201, await lab.ingestTelemetry(req.params.deviceId, body, req.traceId));
  } catch (e) {
    next(e);
  }
});

router.get('/devices/:deviceId/telemetry/latest', auth, wrap(req => lab.getLatestTelemetry(parse(id, req.params.deviceId))));

router.get('/devices/:deviceId/telemetry', auth, wrap(req => lab.queryTelemetryHistory(req.params.deviceId, parse(z.object({
  sensor: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
}), req.query))));
const day = z.union([z.iso.date(), z.iso.datetime()]).transform(value => value.slice(0, 10));
const dailyQuery = z.object({
  sensor: z.string().optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(365).default(30)
});

router.get('/devices/:deviceId/telemetry/daily', auth, wrap(req => lab.queryDailyTelemetry(parse(id, req.params.deviceId), parse(dailyQuery, req.query))));

router.get('/devices/:deviceId/thresholds', auth, wrap(req => lab.listThresholds(req.params.deviceId)));

router.put('/devices/:deviceId/thresholds/:sensorKey', auth, admin, wrap(req => {
  const body = parse(z.object({
    lowValue: z.number().nullable().optional(),
    highValue: z.number().nullable().optional(),
    hysteresis: z.number().nonnegative(),
    debounceSamples: z.number().int().min(1).max(100),
    cooldownSeconds: z.number().int().nonnegative(),
    enabled: z.boolean()
  }), req.body);
  return lab.upsertThreshold(req.params.deviceId, req.params.sensorKey, body, req.user!.userId, req.traceId);
}));

router.get('/alarms', auth, wrap(req => lab.listAlarms(parse(z.object({
  deviceId: z.string().optional(),
  state: z.enum(['open', 'acked', 'resolved']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
}), req.query))));

router.post('/alarms/:alarmId/ack', auth, wrap(req => lab.ackAlarm(parse(z.coerce.number().int().positive(), req.params.alarmId), req.traceId, req.user!.userId)));

router.post('/devices/:deviceId/commands', auth, authorizeCommand, wrap(req => {
  const body = parse(z.object({
    actuatorKey: z.string().min(1).max(32),
    desiredState: obj,
    ttlSec: z.number().int().min(1).max(3600)
  }), req.body);
  return lab.createCommand(req.params.deviceId, body, req.user!.userId, req.traceId);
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

router.get('/commands/:cmdId', auth, wrap(req => lab.getCommandById(req.params.cmdId)));

router.get('/events', auth, wrap(req => lab.listEvents(parse(z.object({
  deviceId: z.string().optional(),
  traceId: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
}), req.query))));
export default router;
