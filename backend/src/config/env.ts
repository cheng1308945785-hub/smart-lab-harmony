import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../../.env') });
dotenv.config({ path: path.resolve(here, '../../.env'), override: false });

function numberValue(key: string, fallback: number): number {
  const value = process.env[key];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${key}`);
  return parsed;
}

function intRangeValue(key: string, fallback: number, min: number, max: number): number {
  const parsed = numberValue(key, fallback);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${key}: expected integer in [${min}, ${max}]`);
  }
  return parsed;
}

export const env = {
  host: process.env.HOST ?? '0.0.0.0',
  port: intRangeValue('PORT', 3000, 1, 65535),
  mqttEnabled: process.env.MQTT_ENABLED !== 'false',
  mqttHost: process.env.MQTT_HOST ?? '0.0.0.0',
  mqttPort: intRangeValue('MQTT_PORT', 1883, 1, 65535),
  publicMqttHost: process.env.PUBLIC_MQTT_HOST ?? 'frp-cat.com',
  publicMqttPort: intRangeValue('PUBLIC_MQTT_PORT', 44315, 1, 65535),
  dbHost: process.env.DB_HOST ?? '127.0.0.1',
  dbPort: intRangeValue('DB_PORT', 3306, 1, 65535),
  dbUser: process.env.DB_USER ?? 'root',
  dbPassword: process.env.DB_PASSWORD ?? '',
  dbName: process.env.DB_NAME ?? 'smart_lab',
  authRateLimitMax: intRangeValue('AUTH_RATE_LIMIT_MAX', 20, 1, 10000),
  authRateLimitWindowSec: intRangeValue('AUTH_RATE_LIMIT_WINDOW_SEC', 60, 1, 86400),
  jwtSecret: process.env.JWT_SECRET ?? 'change-this-development-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '24h',
  heartbeatTimeoutSec: intRangeValue('HEARTBEAT_TIMEOUT_SEC', 15, 5, 3600),
  telemetryRetentionDays: intRangeValue('TELEMETRY_RETENTION_DAYS', 7, 1, 3650),
  telemetryMaxRows: intRangeValue('TELEMETRY_MAX_ROWS', 200000, 1, 10000000),
  eventLogRetentionDays: intRangeValue('EVENT_LOG_RETENTION_DAYS', 14, 1, 3650),
  eventLogMaxRows: intRangeValue('EVENT_LOG_MAX_ROWS', 50000, 1, 10000000),
  commandRetentionDays: intRangeValue('COMMAND_RETENTION_DAYS', 30, 1, 3650),
  retentionSweepIntervalSec: intRangeValue('RETENTION_SWEEP_INTERVAL_SEC', 60, 5, 86400)
};
