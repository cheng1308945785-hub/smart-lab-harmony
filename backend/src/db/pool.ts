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

async function schemaExists(kind: 'TABLE' | 'COLUMN' | 'INDEX' | 'CONSTRAINT', name: string, table: string): Promise<boolean> {
  if (kind === 'TABLE') {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?`, [table]);
    return rows.length > 0;
  }
  if (kind === 'COLUMN') {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?`, [table, name]);
    return rows.length > 0;
  }
  if (kind === 'INDEX') {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?`, [table, name]);
    return rows.length > 0;
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_NAME=?`, [table, name]);
  return rows.length > 0;
}

export async function ensureEnterpriseSchema(): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti CHAR(36) NOT NULL PRIMARY KEY, expires_at DATETIME(3) NOT NULL, KEY idx_revoked_expires (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await pool.query(`CREATE TABLE IF NOT EXISTS instruments (
    instrument_id BIGINT NOT NULL AUTO_INCREMENT, name VARCHAR(100) NOT NULL,
    location VARCHAR(120) NOT NULL DEFAULT '', owner_user_id BIGINT NOT NULL,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (instrument_id), KEY idx_instruments_owner (owner_user_id),
    CONSTRAINT fk_instruments_owner FOREIGN KEY (owner_user_id) REFERENCES users(user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await pool.query(`CREATE TABLE IF NOT EXISTS instrument_members (
    instrument_id BIGINT NOT NULL, user_id BIGINT NOT NULL,
    role ENUM('viewer','operator') NOT NULL DEFAULT 'viewer', created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (instrument_id,user_id), KEY idx_im_user (user_id),
    CONSTRAINT fk_im_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE CASCADE,
    CONSTRAINT fk_im_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await pool.query(`CREATE TABLE IF NOT EXISTS instrument_snapshots (
    snapshot_id BIGINT NOT NULL AUTO_INCREMENT, instrument_id BIGINT NOT NULL, device_id VARCHAR(64) NOT NULL,
    alarm_id BIGINT NULL, trigger_type ENUM('manual','alarm','preview') NOT NULL DEFAULT 'manual',
    file_name VARCHAR(128) NOT NULL, size_bytes INT NOT NULL, captured_at DATETIME(3) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY(snapshot_id),
    KEY idx_snap_inst_time (instrument_id,captured_at DESC)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pairing_codes (
    pairing_id BIGINT NOT NULL AUTO_INCREMENT, code_hash BINARY(32) NOT NULL,
    instrument_id BIGINT NOT NULL, node_kind ENUM('hi3861','phone') NOT NULL,
    created_by BIGINT NOT NULL, expires_at DATETIME(3) NOT NULL, consumed_at DATETIME(3) NULL,
    consumed_device_id VARCHAR(64) NULL, created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (pairing_id), UNIQUE KEY uq_pairing_code_hash (code_hash),
    KEY idx_pairing_instrument_expires (instrument_id,expires_at),
    CONSTRAINT fk_pairing_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE CASCADE,
    CONSTRAINT fk_pairing_creator FOREIGN KEY (created_by) REFERENCES users(user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  if (!(await schemaExists('COLUMN', 'instrument_id', 'devices'))) await pool.query(`ALTER TABLE devices ADD COLUMN instrument_id BIGINT NULL`);
  if (!(await schemaExists('COLUMN', 'node_kind', 'devices'))) await pool.query(`ALTER TABLE devices ADD COLUMN node_kind ENUM('hi3861','phone') NULL`);
  if (!(await schemaExists('INDEX', 'uq_devices_instrument_node', 'devices'))) await pool.query(`ALTER TABLE devices ADD UNIQUE KEY uq_devices_instrument_node (instrument_id,node_kind)`);
  if (!(await schemaExists('CONSTRAINT', 'fk_devices_instrument', 'devices'))) await pool.query(`ALTER TABLE devices ADD CONSTRAINT fk_devices_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE SET NULL`);

  await pool.query(`CREATE TABLE IF NOT EXISTS instrument_automation (
    instrument_id BIGINT NOT NULL PRIMARY KEY,
    auto_linkage_enabled TINYINT(1) NOT NULL DEFAULT 1,
    night_guard_enabled TINYINT(1) NOT NULL DEFAULT 1,
    schedule_enabled TINYINT(1) NOT NULL DEFAULT 1,
    schedules_json JSON NOT NULL,
    facilities_json JSON NOT NULL,
    virtual_estop TINYINT(1) NOT NULL DEFAULT 0,
    estop_reason VARCHAR(255) NULL,
    estop_at DATETIME(3) NULL,
    active_diagnosis_json JSON NULL,
    cooldowns_json JSON NOT NULL,
    schedule_runs_json JSON NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    CONSTRAINT fk_inst_auto FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  const [instCountRows] = await pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM instruments');
  if (Number(instCountRows[0]?.cnt ?? 0) > 0) return;
  const [adminRows] = await pool.query<mysql.RowDataPacket[]>('SELECT user_id FROM users WHERE username=? LIMIT 1', ['admin']);
  if (!adminRows[0]) return;
  const adminId = Number(adminRows[0].user_id);
  const [unboundLegacy] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT device_id FROM devices WHERE instrument_id IS NULL AND device_id IN ('lab001','lab002')`
  );
  if (unboundLegacy.length === 0) return;
  const nowStr = toUtcMysqlDateTime(new Date());
  const [result] = await pool.execute<mysql.ResultSetHeader>(
    'INSERT INTO instruments (name,location,owner_user_id,created_at,updated_at) VALUES (?,?,?,?,?)',
    ['1号高值仪器 (默认演示)', '核心实验室 A101', adminId, nowStr, nowStr]
  );
  const instrumentId = result.insertId;
  for (const [devId, kind] of [['lab001', 'hi3861'], ['lab002', 'phone']] as const) {
    if (!unboundLegacy.some(row => row.device_id === devId)) continue;
    await pool.execute(
      'UPDATE devices SET instrument_id=?, node_kind=? WHERE device_id=? AND instrument_id IS NULL',
      [instrumentId, kind, devId]
    );
  }
}
