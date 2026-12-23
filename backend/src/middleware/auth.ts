import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { AppError } from './envelope.js';
const revoked = new Set<string>();
export function signToken(user: { userId: number; username: string; displayName: string; role: string }): { accessToken: string; expiresInSec: number } {
  const expiresInSec = env.jwtExpiresIn.endsWith('h') ? Number(env.jwtExpiresIn.slice(0, -1)) * 3600 : env.jwtExpiresIn.endsWith('d') ? Number(env.jwtExpiresIn.slice(0, -1)) * 86400 : Number(env.jwtExpiresIn.replace(/\D/g, '')) || 86400;
  return { accessToken: jwt.sign({ sub: String(user.userId), username: user.username, displayName: user.displayName, role: user.role }, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'] }), expiresInSec };
}
export function logoutToken(token: string): void { revoked.add(token); }
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  try { const value = req.header('authorization'); if (!value?.startsWith('Bearer ')) throw new Error(); const token = value.slice(7); if (revoked.has(token)) throw new Error(); const payload = jwt.verify(token, env.jwtSecret) as jwt.JwtPayload & { username: string; displayName: string; role: string }; req.bearerToken = token; req.user = { userId: Number(payload.sub), username: payload.username, displayName: payload.displayName, role: payload.role }; next(); }
  catch { next(new AppError(401, 'AUTH_REQUIRED', 'Authentication required')); }
}
export async function verifyDeviceToken(deviceId: string, rawToken: string | undefined): Promise<void> {
  if (!rawToken) throw new AppError(403, 'FORBIDDEN', 'Invalid device token');
  const [rows] = await pool.execute('SELECT device_token_hash FROM devices WHERE device_id=?', [deviceId]) as [Array<{device_token_hash: string}>, unknown];
  if (!rows.length) throw new AppError(404, 'DEVICE_NOT_FOUND', 'Device not found');
  const expected = Buffer.from(rows[0].device_token_hash, 'hex'); const actual = createHash('sha256').update(rawToken).digest();
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new AppError(403, 'FORBIDDEN', 'Invalid device token');
}
