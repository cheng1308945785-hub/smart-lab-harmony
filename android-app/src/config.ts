import type { User } from './types';

export const PUBLIC_SERVER_URL = 'https://yd.frp-cat.com:51694';
export const LOCAL_SERVER_URL = 'http://127.0.0.1:3000';

const SERVER_URL_KEY = 'smart_lab_server_url';
const ACCESS_TOKEN_KEY = 'smart_lab_access_token';
const USER_PROFILE_KEY = 'smart_lab_user_profile';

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
  return key;
}

export function qualityLabel(value: string | undefined): string {
  if (!value) return '待接入';
  if (value === 'ok') return '正常';
  if (value.startsWith('warm')) return '预热中';
  return value;
}

export function formatSensorValue(key: string, value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '--';
  if (key === 'temp' || key === 'humi') return value.toFixed(1);
  return String(Math.round(value));
}
