import type { InstrumentRole, InstrumentSummary, User } from './types';

export const PUBLIC_SERVER_URL = 'https://yd.frp-cat.com:51694';
export const LOCAL_SERVER_URL = 'http://127.0.0.1:3000';
export const PUBLIC_MQTT_ENDPOINT = 'frp-cat.com:44315';

const SERVER_URL_KEY = 'smart_lab_server_url';
const ACCESS_TOKEN_KEY = 'smart_lab_access_token';
const USER_PROFILE_KEY = 'smart_lab_user_profile';
const REFRESH_INTERVAL_KEY = 'smart_lab_refresh_interval_ms';
const INSTRUMENT_ORDER_KEY = 'smart_lab_instrument_order';
const NODE_CONFIG_KEY = 'smart_lab_node_config';
const OFFLINE_QUEUE_KEY = 'smart_lab_offline_queue';
export const MAX_OFFLINE_QUEUE = 50;

export interface QueuedTelemetryItem {
  deviceId: string;
  payload: {
    sampleId: string;
    bootId: string;
    seq: number;
    boardProfile: string;
    sampledAt?: string;
    readings: Array<{
      sensorKey: string;
      value: number;
      unit: string;
      rawValue?: number;
      quality?: string;
    }>;
  };
}

export function getOfflineQueue(): QueuedTelemetryItem[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as QueuedTelemetryItem[]).slice(-MAX_OFFLINE_QUEUE) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: QueuedTelemetryItem[]): QueuedTelemetryItem[] {
  const bounded = items.slice(-MAX_OFFLINE_QUEUE);
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(bounded));
  } catch {
    // ignore storage quota errors
  }
  return bounded;
}

export interface NodeConfig {
  deviceId: string;
  deviceToken: string;
  intervalMs: number;
  instrumentName?: string;
  pairedAt?: string;
}

const DEFAULT_NODE_CONFIG: NodeConfig = {
  deviceId: 'lab002',
  deviceToken: 'demo-device-token-lab002',
  intervalMs: 2500,
};

export function getNodeConfig(): NodeConfig {
  try {
    const raw = localStorage.getItem(NODE_CONFIG_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<NodeConfig>) : {};
    return {
      deviceId: typeof value.deviceId === 'string' && value.deviceId.trim() ? value.deviceId.trim() : DEFAULT_NODE_CONFIG.deviceId,
      deviceToken: typeof value.deviceToken === 'string' && value.deviceToken.trim() ? value.deviceToken.trim() : DEFAULT_NODE_CONFIG.deviceToken,
      intervalMs: Number.isFinite(value.intervalMs) && Number(value.intervalMs) >= 1000
        ? Math.min(60000, Math.round(Number(value.intervalMs)))
        : DEFAULT_NODE_CONFIG.intervalMs,
      instrumentName: typeof value.instrumentName === 'string' && value.instrumentName.trim() ? value.instrumentName.trim() : undefined,
      pairedAt: typeof value.pairedAt === 'string' && value.pairedAt.trim() ? value.pairedAt.trim() : undefined,
    };
  } catch {
    return { ...DEFAULT_NODE_CONFIG };
  }
}

export function setNodeConfig(config: Partial<NodeConfig>): NodeConfig {
  const current = getNodeConfig();
  const next: NodeConfig = {
    deviceId: config.deviceId?.trim() || current.deviceId,
    deviceToken: config.deviceToken?.trim() || current.deviceToken,
    intervalMs: Number.isFinite(config.intervalMs)
      ? Math.min(60000, Math.max(1000, Math.round(Number(config.intervalMs))))
      : current.intervalMs,
    instrumentName: 'instrumentName' in config ? (config.instrumentName?.trim() || undefined) : current.instrumentName,
    pairedAt: 'pairedAt' in config ? (config.pairedAt?.trim() || undefined) : current.pairedAt,
  };
  try {
    localStorage.setItem(NODE_CONFIG_KEY, JSON.stringify(next));
  } catch {
    // ignore storage write failure
  }
  return next;
}

export function getRefreshIntervalMs(): number {
  try {
    const value = Number(localStorage.getItem(REFRESH_INTERVAL_KEY));
    return Number.isFinite(value) && value >= 1000 && value <= 60000 ? value : 2500;
  } catch {
    return 2500;
  }
}

export function setRefreshIntervalMs(ms: number): void {
  const value = Math.min(60000, Math.max(1000, Math.round(ms)));
  try {
    localStorage.setItem(REFRESH_INTERVAL_KEY, String(value));
  } catch {
    // ignore
  }
}

export function getInstrumentOrder(): number[] {
  try {
    const raw = localStorage.getItem(INSTRUMENT_ORDER_KEY);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.filter((id): id is number => typeof id === 'number' && Number.isFinite(id)) : [];
  } catch {
    return [];
  }
}

export function setInstrumentOrder(order: number[]): void {
  try {
    localStorage.setItem(INSTRUMENT_ORDER_KEY, JSON.stringify(order));
  } catch {
    // ignore
  }
}

export function sortInstrumentsByOrder(list: InstrumentSummary[], order: number[]): InstrumentSummary[] {
  const ranks = new Map(order.map((id, index) => [id, index]));
  return [...list].sort(
    (a, b) => (ranks.get(a.instrumentId) ?? Number.MAX_SAFE_INTEGER) - (ranks.get(b.instrumentId) ?? Number.MAX_SAFE_INTEGER),
  );
}

export function formatRefreshSeconds(ms: number): string {
  return String(Number((ms / 1000).toFixed(1)));
}

export function getServerUrl(): string {
  try {
    return localStorage.getItem(SERVER_URL_KEY) || PUBLIC_SERVER_URL;
  } catch {
    return PUBLIC_SERVER_URL;
  }
}

export function setServerUrl(url: string): boolean {
  try {
    const clean = url.trim().replace(/\/$/, '');
    localStorage.setItem(SERVER_URL_KEY, clean);
    return true;
  } catch {
    return false;
  }
}

export function getAccessToken(): string {
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAccessToken(token: string): void {
  try {
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
  } catch {
    // ignore storage write failure
  }
}

export function getUserProfile(): User | null {
  try {
    const raw = localStorage.getItem(USER_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function setUserProfile(profile: User): void {
  try {
    localStorage.setItem(USER_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage write failure
  }
}

export function clearAuth(): void {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(USER_PROFILE_KEY);
  } catch {
    // ignore
  }
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

export function formatBeijingTime(iso: string | null | undefined): string {
  if (!iso) return '--';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const bj = new Date(ms + 8 * 3600000);
  return `${bj.getUTCFullYear()}-${twoDigits(bj.getUTCMonth() + 1)}-${twoDigits(bj.getUTCDate())} ${twoDigits(bj.getUTCHours())}:${twoDigits(bj.getUTCMinutes())}:${twoDigits(bj.getUTCSeconds())}`;
}

export function sensorName(key: string): string {
  if (key === 'temp') return '温度';
  if (key === 'humi') return '湿度';
  if (key === 'smoke') return '烟雾';
  if (key === 'pir') return '人体红外';
  if (key === 'light') return '光照';
  if (key === 'vib') return '仪器震动';
  if (key === 'noise') return '运行噪音';
  return key;
}

export function roleLabel(role: InstrumentRole | string | undefined): string {
  if (role === 'owner') return '拥有者 Owner';
  if (role === 'operator') return '操作员 Operator';
  if (role === 'viewer') return '只读 Viewer';
  return role || '--';
}

export function nodeKindLabel(kind: string | null | undefined): string {
  if (kind === 'hi3861') return '环境盒 Hi3861';
  if (kind === 'phone') return '手机声振节点';
  return '传感节点';
}

export function qualityLabel(value: string | undefined): string {
  if (!value) return '待接入';
  if (value === 'ok') return '正常';
  if (value.startsWith('warm')) return '预热中';
  return value;
}

export function formatSensorValue(key: string, value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '--';
  if (key === 'vib') return value.toFixed(2);
  if (key === 'temp' || key === 'humi') return value.toFixed(1);
  return String(Math.round(value));
}
