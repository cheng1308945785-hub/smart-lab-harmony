import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type mysql from 'mysql2/promise';
import { pool, toUtcMysqlDateTime } from '../db/pool.js';
import { AppError } from '../middleware/envelope.js';

const uploads = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads/snapshots');
export const previewFrames = new Map<number, { buffer: Buffer; capturedAt: string; deviceId: string; expiresAt: number }>();
interface VoiceClip { instrumentId: number; buffer: Buffer; mimeType: string; expiresAt: number; durationMs?: number }
const clips = new Map<string, VoiceClip>();
const allowedMime = new Set(['audio/mp4','audio/m4a','audio/webm','audio/ogg','audio/wav','audio/mpeg']);
const filenamePattern = /^snap_\d+_\d{13}_[a-f0-9]{12}\.jpg$/;
const iso = (d: Date) => d.toISOString();
function decodeBase64(value: string, maxBytes: number): Buffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid base64 media');
  const b = Buffer.from(value, 'base64');
  if (b.length > maxBytes) throw new AppError(400, 'VALIDATION_ERROR', 'Media exceeds size limit');
  return b;
}
function validateJpeg(buffer: Buffer) {
  if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) throw new AppError(400, 'VALIDATION_ERROR', 'Image must be JPEG');
}
function cleanMemory() {
  const now = Date.now();
  for (const [id, frame] of previewFrames) if (frame.expiresAt <= now) previewFrames.delete(id);
  for (const [id, clip] of clips) if (clip.expiresAt <= now) clips.delete(id);
}
export async function saveSnapshot(deviceId: string, instrumentId: number, input: { imageBase64: string; trigger?: 'manual'|'alarm'|'preview'; alarmId?: number; capturedAt?: string }) {
  const buffer = decodeBase64(input.imageBase64, 300 * 1024); validateJpeg(buffer); cleanMemory();
  const capturedAt = input.capturedAt ? iso(new Date(input.capturedAt)) : iso(new Date());
  if ((input.trigger ?? 'manual') === 'preview') {
    previewFrames.set(instrumentId, { buffer, capturedAt, deviceId, expiresAt: Date.now() + 15000 });
    return { mode: 'preview', capturedAt, sizeBytes: buffer.length };
  }
  await mkdir(uploads, { recursive: true });
  const fileName = `snap_${instrumentId}_${Date.now()}_${randomBytes(6).toString('hex')}.jpg`;
  if (!filenamePattern.test(fileName)) throw new AppError(500, 'INTERNAL_ERROR', 'Invalid generated filename');
  await writeFile(path.join(uploads, fileName), buffer, { flag: 'wx' });
  try {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      `INSERT INTO instrument_snapshots(instrument_id,device_id,alarm_id,trigger_type,file_name,size_bytes,captured_at)
       VALUES(?,?,?,?,?,?,?)`, [instrumentId,deviceId,input.alarmId ?? null,input.trigger ?? 'manual',fileName,buffer.length,toUtcMysqlDateTime(new Date(capturedAt))]);
    const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT snapshot_id,file_name FROM instrument_snapshots WHERE instrument_id=? ORDER BY captured_at DESC,snapshot_id DESC', [instrumentId]);
    for (const old of rows.slice(50)) await removeSnapshot(Number(old.snapshot_id), String(old.file_name));
    const [all] = await pool.execute<mysql.RowDataPacket[]>('SELECT snapshot_id,file_name FROM instrument_snapshots ORDER BY captured_at DESC,snapshot_id DESC');
    for (const old of all.slice(100)) await removeSnapshot(Number(old.snapshot_id), String(old.file_name));
    return { snapshotId: result.insertId, instrumentId, deviceId, alarmId: input.alarmId ?? null, triggerType: input.trigger ?? 'manual', sizeBytes: buffer.length, capturedAt, imageUrl: `/api/v1/instruments/${instrumentId}/snapshots/${result.insertId}/image` };
  } catch (error) { await unlink(path.join(uploads,fileName)).catch(()=>undefined); throw error; }
}
async function removeSnapshot(id: number, name: string) { if (filenamePattern.test(name)) await unlink(path.join(uploads,name)).catch(()=>undefined); await pool.execute('DELETE FROM instrument_snapshots WHERE snapshot_id=?',[id]); }
export async function listSnapshots(instrumentId: number, limit = 20) {
  cleanMemory(); const [rows] = await pool.execute<mysql.RowDataPacket[]>(`SELECT snapshot_id snapshotId,instrument_id instrumentId,device_id deviceId,alarm_id alarmId,trigger_type triggerType,size_bytes sizeBytes,captured_at capturedAt FROM instrument_snapshots WHERE instrument_id=? ORDER BY captured_at DESC,snapshot_id DESC LIMIT ${Math.min(20,Math.max(1,limit))}`,[instrumentId]);
  const frame=previewFrames.get(instrumentId); return { snapshots: rows.map(r=>({...r,capturedAt:iso(new Date(r.capturedAt))})), previewAvailable:!!frame, previewCapturedAt:frame?.capturedAt ?? null };
}
export async function getSnapshotImage(instrumentId:number,snapshotId:number) {
  const [rows]=await pool.execute<mysql.RowDataPacket[]>('SELECT instrument_id,file_name FROM instrument_snapshots WHERE snapshot_id=?',[snapshotId]); const r=rows[0];
  if(!r || Number(r.instrument_id)!==instrumentId) throw new AppError(404,'VALIDATION_ERROR','Snapshot not found'); const name=String(r.file_name);
  if(!filenamePattern.test(name)) throw new AppError(404,'VALIDATION_ERROR','Snapshot not found'); return readFile(path.join(uploads,name));
}
export function getPreview(instrumentId:number) { cleanMemory(); const frame=previewFrames.get(instrumentId); if(!frame) throw new AppError(404,'VALIDATION_ERROR','Preview unavailable'); return frame.buffer; }
export function storeVoice(instrumentId:number,audioBase64:string,mimeType:string,durationMs?:number) {
  cleanMemory(); if(!allowedMime.has(mimeType)) throw new AppError(400,'VALIDATION_ERROR','Unsupported audio MIME type'); const buffer=decodeBase64(audioBase64,250*1024); if(!buffer.length) throw new AppError(400,'VALIDATION_ERROR','Audio is empty');
  while(clips.size>=20) clips.delete(clips.keys().next().value!); const clipId=randomBytes(16).toString('hex'); const expiresAt=Date.now()+300000; clips.set(clipId,{instrumentId,buffer,mimeType,expiresAt,durationMs}); return {clipId,mimeType,sizeBytes:buffer.length,expiresAt:iso(new Date(expiresAt))};
}
export function getVoice(deviceInstrumentId:number,clipId:string) { cleanMemory(); const clip=clips.get(clipId); if(!clip) throw new AppError(404,'VALIDATION_ERROR','Voice clip not found'); if(clip.instrumentId!==deviceInstrumentId) throw new AppError(403,'FORBIDDEN','Voice clip belongs to another instrument'); return clip; }
