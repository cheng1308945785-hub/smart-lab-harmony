import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
export const pool = mysql.createPool({ host: env.dbHost, port: env.dbPort, user: env.dbUser, password: env.dbPassword, database: env.dbName, timezone: 'Z', charset: 'utf8mb4', connectionLimit: 10, dateStrings: false, allowPublicKeyRetrieval: true });
export async function checkDb(): Promise<void> { await pool.query('SELECT 1'); }
export function toUtcMysqlDateTime(date: Date): string { return date.toISOString().replace('T', ' ').replace('Z', '').slice(0, 23); }
export async function ensureSeedAdmin(): Promise<void> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT password_hash FROM users WHERE username=?', ['admin']);
  if (rows[0]?.password_hash === '$2b$10$DEMO_ONLY_PLACEHOLDER_BCRYPT_HASH_NOT_VALID') {
    await pool.execute('UPDATE users SET password_hash=? WHERE username=? AND password_hash=?', [await bcrypt.hash('lab123456', 10), 'admin', '$2b$10$DEMO_ONLY_PLACEHOLDER_BCRYPT_HASH_NOT_VALID']);
  }
}
