CREATE DATABASE IF NOT EXISTS smart_lab CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smart_lab;

CREATE TABLE IF NOT EXISTS users (
  user_id BIGINT NOT NULL AUTO_INCREMENT,
  username VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'member',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (user_id), UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti CHAR(36) NOT NULL PRIMARY KEY,
  expires_at DATETIME(3) NOT NULL,
  KEY idx_revoked_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS instruments (
  instrument_id BIGINT NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  location VARCHAR(120) NOT NULL DEFAULT '',
  owner_user_id BIGINT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (instrument_id),
  KEY idx_instruments_owner (owner_user_id),
  CONSTRAINT fk_instruments_owner FOREIGN KEY (owner_user_id) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS instrument_automation (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS instrument_members (
  instrument_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  role ENUM('viewer', 'operator') NOT NULL DEFAULT 'viewer',
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (instrument_id, user_id),
  KEY idx_im_user (user_id),
  CONSTRAINT fk_im_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE CASCADE,
  CONSTRAINT fk_im_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS instrument_snapshots (
  snapshot_id BIGINT NOT NULL AUTO_INCREMENT,
  instrument_id BIGINT NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  alarm_id BIGINT NULL,
  trigger_type ENUM('manual','alarm','preview') NOT NULL DEFAULT 'manual',
  file_name VARCHAR(128) NOT NULL,
  size_bytes INT NOT NULL,
  captured_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (snapshot_id),
  KEY idx_snap_inst_time (instrument_id, captured_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS pairing_codes (
  pairing_id BIGINT NOT NULL AUTO_INCREMENT,
  code_hash BINARY(32) NOT NULL,
  instrument_id BIGINT NOT NULL,
  node_kind ENUM('hi3861', 'phone') NOT NULL,
  created_by BIGINT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed_at DATETIME(3) NULL,
  consumed_device_id VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (pairing_id),
  UNIQUE KEY uq_pairing_code_hash (code_hash),
  KEY idx_pairing_instrument_expires (instrument_id, expires_at),
  CONSTRAINT fk_pairing_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE CASCADE,
  CONSTRAINT fk_pairing_creator FOREIGN KEY (created_by) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS devices (
  device_id VARCHAR(64) NOT NULL,
  name VARCHAR(100) NOT NULL,
  hardware_model VARCHAR(64) NOT NULL,
  firmware_version VARCHAR(32) NOT NULL,
  board_profile VARCHAR(32) NOT NULL,
  capabilities JSON NOT NULL,
  device_token_hash VARCHAR(255) NOT NULL,
  instrument_id BIGINT NULL,
  node_kind ENUM('hi3861', 'phone') NULL,
  control_mode VARCHAR(16) NOT NULL DEFAULT 'auto',
  status VARCHAR(16) NOT NULL DEFAULT 'offline',
  last_seen_at DATETIME(3) NULL,
  boot_id VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (device_id),
  KEY idx_devices_status_last_seen (status, last_seen_at),
  UNIQUE KEY uq_devices_instrument_node (instrument_id, node_kind),
  CONSTRAINT fk_devices_instrument FOREIGN KEY (instrument_id) REFERENCES instruments(instrument_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS telemetry (
  sample_id CHAR(36) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  boot_id VARCHAR(64) NOT NULL,
  seq BIGINT UNSIGNED NOT NULL,
  sensor_key VARCHAR(32) NOT NULL,
  `value` DOUBLE NOT NULL,
  unit VARCHAR(16) NOT NULL,
  raw_value INT NULL,
  quality VARCHAR(16) NOT NULL,
  sampled_at DATETIME(3) NULL,
  received_at DATETIME(3) NOT NULL,
  PRIMARY KEY (sample_id, sensor_key),
  CONSTRAINT fk_telemetry_device FOREIGN KEY (device_id) REFERENCES devices(device_id),
  UNIQUE KEY uq_telemetry_boot_seq_sensor (device_id, boot_id, seq, sensor_key),
  KEY idx_telemetry_device_sensor_received (device_id, sensor_key, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS thresholds (
  threshold_id BIGINT NOT NULL AUTO_INCREMENT,
  device_id VARCHAR(64) NOT NULL,
  sensor_key VARCHAR(32) NOT NULL,
  low_value DOUBLE NULL,
  high_value DOUBLE NULL,
  hysteresis DOUBLE NOT NULL DEFAULT 0,
  debounce_samples SMALLINT NOT NULL DEFAULT 1,
  cooldown_seconds INT NOT NULL DEFAULT 60,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  version INT NOT NULL DEFAULT 1,
  updated_by BIGINT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (threshold_id),
  CONSTRAINT fk_threshold_device FOREIGN KEY (device_id) REFERENCES devices(device_id),
  CONSTRAINT fk_threshold_user FOREIGN KEY (updated_by) REFERENCES users(user_id),
  UNIQUE KEY uq_threshold_device_sensor (device_id, sensor_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alarms (
  alarm_id BIGINT NOT NULL AUTO_INCREMENT,
  device_id VARCHAR(64) NOT NULL,
  sensor_key VARCHAR(32) NOT NULL,
  sample_id CHAR(36) NULL,
  threshold_version INT NOT NULL,
  severity VARCHAR(16) NOT NULL,
  state VARCHAR(16) NOT NULL,
  trigger_value DOUBLE NOT NULL,
  message VARCHAR(255) NOT NULL,
  opened_at DATETIME(3) NOT NULL,
  last_seen_at DATETIME(3) NOT NULL,
  closed_at DATETIME(3) NULL,
  occurrence_count INT NOT NULL DEFAULT 1,
  PRIMARY KEY (alarm_id),
  CONSTRAINT fk_alarm_device FOREIGN KEY (device_id) REFERENCES devices(device_id),
  KEY idx_alarms_device_opened (device_id, opened_at), KEY idx_alarms_state_opened (state, opened_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS commands (
  cmd_id CHAR(36) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  actuator_key VARCHAR(32) NOT NULL,
  desired_state JSON NOT NULL,
  source_user_id BIGINT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'user',
  status VARCHAR(16) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  result_code VARCHAR(32) NULL,
  result_message VARCHAR(255) NULL,
  actual_state JSON NULL,
  PRIMARY KEY (cmd_id),
  CONSTRAINT fk_command_device FOREIGN KEY (device_id) REFERENCES devices(device_id),
  CONSTRAINT fk_command_user FOREIGN KEY (source_user_id) REFERENCES users(user_id),
  KEY idx_commands_device_created (device_id, created_at), KEY idx_commands_status_expires (status, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_logs (
  event_id BIGINT NOT NULL AUTO_INCREMENT,
  occurred_at DATETIME(3) NOT NULL,
  level VARCHAR(12) NOT NULL,
  actor_type VARCHAR(16) NOT NULL,
  actor_id VARCHAR(64) NULL,
  device_id VARCHAR(64) NULL,
  trace_id CHAR(36) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  message VARCHAR(255) NOT NULL,
  details JSON NULL,
  PRIMARY KEY (event_id),
  KEY idx_events_occurred (occurred_at), KEY idx_events_device_occurred (device_id, occurred_at), KEY idx_events_trace (trace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS daily_telemetry (
  `day` DATE NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  sensor_key VARCHAR(32) NOT NULL,
  min_value DOUBLE NOT NULL,
  max_value DOUBLE NOT NULL,
  avg_value DOUBLE NOT NULL,
  sample_count INT NOT NULL,
  PRIMARY KEY (`day`, device_id, sensor_key),
  CONSTRAINT fk_daily_device FOREIGN KEY (device_id) REFERENCES devices(device_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Demo only. Replace this placeholder with a real bcrypt hash before production use.
INSERT IGNORE INTO users (user_id, username, password_hash, display_name, role, is_active, created_at)
VALUES (1, 'admin', '$2b$10$DEMO_ONLY_PLACEHOLDER_BCRYPT_HASH_NOT_VALID', '实验室管理员', 'admin', TRUE, UTC_TIMESTAMP(3));
INSERT IGNORE INTO instruments (instrument_id, name, location, owner_user_id, created_at, updated_at)
VALUES (1, '1号高值仪器 (默认演示)', '核心实验室 A101', 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
INSERT IGNORE INTO devices (device_id, name, hardware_model, firmware_version, board_profile, capabilities, device_token_hash, instrument_id, node_kind, control_mode, status, created_at, updated_at)
VALUES
('lab001', '高值仪器机箱环境节点 (Hi3861)', 'Hi3861V100', '1.0.0', 'ENV', JSON_ARRAY('temp','humi','smoke','buzzer','oled_msg'), SHA2('demo-device-token-lab001', 256), 1, 'hi3861', 'auto', 'online', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
('lab002', '高值仪器声振边缘节点 (MEMS)', 'Android-MEMS / Hi3861', '1.0.0', 'MOBILE', JSON_ARRAY('vib','noise','alarm_strobe','oled_msg','light','pir','rgb'), SHA2('demo-device-token-lab002', 256), 1, 'phone', 'auto', 'offline', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
INSERT IGNORE INTO thresholds (device_id, sensor_key, low_value, high_value, hysteresis, debounce_samples, cooldown_seconds, enabled, version, updated_by, updated_at)
VALUES
('lab001','temp',10,32,1,3,60,TRUE,1,1,UTC_TIMESTAMP(3)),
('lab001','humi',20,80,2,3,60,TRUE,1,1,UTC_TIMESTAMP(3)),
('lab001','smoke',NULL,300,20,3,60,TRUE,1,1,UTC_TIMESTAMP(3)),
('lab002','vib',NULL,3.5,0.5,2,30,TRUE,1,1,UTC_TIMESTAMP(3)),
('lab002','noise',NULL,75,5,2,30,TRUE,1,1,UTC_TIMESTAMP(3));
