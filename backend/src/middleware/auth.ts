import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { env } from '../config/env.js';
import { pool, toUtcMysqlDateTime } from '../db/pool.js';
import { AppError } from './envelope.js';
export function signToken(user: { userId: number; username: string; displayName: string; role: string }): { accessToken: string; expiresInSec: number } {
  const expiresInSec = env.jwtExpiresIn.endsWith('h') ? Number(env.jwtExpiresIn.slice(0, -1)) * 3600 : env.jwtExpiresIn.endsWith('d') ? Number(env.jwtExpiresIn.slice(0, -1)) * 86400 : Number(env.jwtExpiresIn.replace(/\D/g, '')) || 86400;
  return { accessToken: jwt.sign({ jti: randomUUID(), sub: String(user.userId), username: user.username, displayName: user.displayName, role: user.role }, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'] }), expiresInSec };
}
export async function logoutToken(token: string): Promise<void> {
  const payload = jwt.verify(token, env.jwtSecret) as jwt.JwtPayload;
  if (!payload.jti || !payload.exp) return;
  await pool.execute('INSERT IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)', [payload.jti, toUtcMysqlDateTime(new Date(payload.exp * 1000))]);
}
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const value = req.header('authorization');
    if (!value?.startsWith('Bearer ')) throw new Error();
    const token = value.slice(7);
    const payload = jwt.verify(token, env.jwtSecret) as jwt.JwtPayload & { jti?: string; username: string; displayName: string; role: string };
    if (!payload.jti) throw new Error();
    const [rows] = await pool.execute('SELECT 1 FROM revoked_tokens WHERE jti=?', [payload.jti]);
    if ((rows as unknown[]).length) throw new Error();
    req.bearerToken = token;
    req.user = { userId: Number(payload.sub), username: payload.username, displayName: payload.displayName, role: payload.role };
    next();
  } catch { next(new AppError(401, 'AUTH_REQUIRED', 'Authentication required')); }
}
export async function verifyDeviceToken(deviceId: string, rawToken: string | undefined): Promise<void> {
  if (!rawToken) throw new AppError(403, 'FORBIDDEN', 'Invalid device token');
  const [rows] = await pool.execute('SELECT device_token_hash, instrument_id FROM devices WHERE device_id=?', [deviceId]) as [Array<{device_token_hash: string; instrument_id: number | null}>, unknown];
  if (!rows.length) throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
  if (rows[0].instrument_id === null) throw new AppError(403, 'FORBIDDEN', 'Device is not bound to an instrument');
  const expected = Buffer.from(rows[0].device_token_hash, 'hex'); const actual = createHash('sha256').update(rawToken).digest();
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new AppError(403, 'FORBIDDEN', 'Invalid device token');
}

export function requireRole(...roles: string[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'Admin permission required'));
    }
    next();
  };
}

const buckets = new Map<string, number[]>();
const maxBuckets = 10000;

export function resetAuthRateLimit(): void {
  buckets.clear();
}

export const authRateLimit: RequestHandler = (req, res, next) => {
  const now = Date.now();
  const windowMs = env.authRateLimitWindowSec * 1000;
  const cutoff = now - windowMs;
  const key = req.ip + ':' + req.route.path;

  // Reinsertion on acceptance keeps buckets ordered by last accepted request.
  for (const [ipRoute, times] of buckets) {
    if (times[times.length - 1] > cutoff) break;
    buckets.delete(ipRoute);
  }

  const timestamps = buckets.get(key) ?? [];
  while (timestamps.length && timestamps[0] <= cutoff) timestamps.shift();

  if (timestamps.length >= env.authRateLimitMax || (!timestamps.length && buckets.size >= maxBuckets)) {
    const retryMs = timestamps.length ? timestamps[0] + windowMs - now : windowMs;
    res.setHeader('Retry-After', Math.ceil(retryMs / 1000));
    return next(new AppError(429, 'RATE_LIMITED', 'Too many authentication requests'));
  }

  timestamps.push(now);
  buckets.delete(key);
  buckets.set(key, timestamps);
  next();
};
