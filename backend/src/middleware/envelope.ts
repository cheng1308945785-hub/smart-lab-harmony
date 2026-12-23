import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, Response, NextFunction } from 'express';
export class AppError extends Error { constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); this.name = 'AppError'; } }
declare global { namespace Express { interface Request { traceId: string; user?: { userId: number; username: string; displayName: string; role: string }; bearerToken?: string } } }
export function attachTraceId(req: Request, res: Response, next: NextFunction): void { const incoming = req.header('x-trace-id'); req.traceId = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID(); res.locals.traceId = req.traceId; res.setHeader('X-Trace-Id', req.traceId); next(); }
export function sendOk(res: Response, status: number, data: unknown): void { res.status(status).json({ ok: true, data, error: null, traceId: res.locals.traceId, serverTime: new Date().toISOString() }); }
export const sendError: ErrorRequestHandler = (err, req, res, _next) => {
  const e = err instanceof AppError ? err : new AppError(500, 'INTERNAL_ERROR', 'Internal server error');
  res.status(e.status).json({ ok: false, data: null, error: { code: e.code, message: e.message, ...(e.details === undefined ? {} : { details: e.details }) }, traceId: req.traceId, serverTime: new Date().toISOString() });
};
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void { sendError(err, req, res, next); }
