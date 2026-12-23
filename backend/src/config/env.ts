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
export const env = {
  host: process.env.HOST ?? '0.0.0.0', port: numberValue('PORT', 3000),
  mqttEnabled: process.env.MQTT_ENABLED !== 'false', mqttHost: process.env.MQTT_HOST ?? '0.0.0.0', mqttPort: numberValue('MQTT_PORT', 1883),
  dbHost: process.env.DB_HOST ?? '127.0.0.1', dbPort: numberValue('DB_PORT', 3306),
  dbUser: process.env.DB_USER ?? 'root', dbPassword: process.env.DB_PASSWORD ?? '',
  dbName: process.env.DB_NAME ?? 'smart_lab', jwtSecret: process.env.JWT_SECRET ?? 'change-this-development-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '24h', heartbeatTimeoutSec: numberValue('HEARTBEAT_TIMEOUT_SEC', 15)
};
