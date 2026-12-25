import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';
import { User, InstrumentSummary } from '../models/types';

export const PUBLIC_MQTT_ENDPOINT: string = 'frp-cat.com:44315';

const PREFERENCES_NAME: string = 'smart_lab_config';
const SERVER_URL_KEY: string = 'serverUrl';
const ACCESS_TOKEN_KEY: string = 'accessToken';
const USER_PROFILE_KEY: string = 'userProfile';
const DEFAULT_SERVER_URL: string = 'https://yd.frp-cat.com:51694';
const REFRESH_INTERVAL_KEY: string = 'refreshIntervalMs';
const INSTRUMENT_ORDER_KEY: string = 'instrumentOrder';
const DEFAULT_REFRESH_INTERVAL_MS: number = 2500;

let preferenceStore: preferences.Preferences | undefined = undefined;
let bundledCaPath: string = '';

export function initConfig(context: common.Context): void {
  try {
    preferenceStore = preferences.getPreferencesSync(context, { name: PREFERENCES_NAME });
  } catch (error) {
    preferenceStore = undefined;
  }
  try {
    if (context.resourceDir && context.resourceDir.length > 0) {
      bundledCaPath = `${context.resourceDir}/certs/yd.frp-cat.com.pem`;
    }
  } catch (error) {
    bundledCaPath = '';
  }
}

export function getBundledCaPath(): string {
  return bundledCaPath;
}

export function getServerUrl(): string {
  if (preferenceStore === undefined) {
    return DEFAULT_SERVER_URL;
  }
  try {
    return String(preferenceStore.getSync(SERVER_URL_KEY, DEFAULT_SERVER_URL));
  } catch (error) {
    return DEFAULT_SERVER_URL;
  }
}

export function setServerUrl(url: string): void {
  if (preferenceStore === undefined) {
    return;
  }
  try {
    preferenceStore.putSync(SERVER_URL_KEY, url);
    preferenceStore.flushSync();
  } catch (error) {
    // ignore storage write failure
  }
}

export function getAccessToken(): string {
  if (preferenceStore === undefined) {
    return '';
  }
  try {
    return String(preferenceStore.getSync(ACCESS_TOKEN_KEY, ''));
  } catch (error) {
    return '';
  }
}

export function setAccessToken(token: string): void {
  if (preferenceStore === undefined) {
    return;
  }
  try {
    preferenceStore.putSync(ACCESS_TOKEN_KEY, token);
    preferenceStore.flushSync();
  } catch (error) {
    // ignore storage write failure
  }
}

export function setUserProfile(profile: User): void {
  if (preferenceStore === undefined) {
    return;
  }
  try {
    preferenceStore.putSync(USER_PROFILE_KEY, JSON.stringify(profile));
    preferenceStore.flushSync();
  } catch (error) {
    // ignore storage write failure
  }
}

export function getUserProfile(): User | null {
  if (preferenceStore === undefined) {
    return null;
  }
  try {
    const raw: string = String(preferenceStore.getSync(USER_PROFILE_KEY, ''));
    return raw.length === 0 ? null : (JSON.parse(raw) as User);
  } catch (error) {
    return null;
  }
}

export function clearAuth(): void {
  if (preferenceStore === undefined) {
    return;
  }
  try {
    preferenceStore.deleteSync(ACCESS_TOKEN_KEY);
    preferenceStore.deleteSync(USER_PROFILE_KEY);
    preferenceStore.flushSync();
  } catch (error) {
    // ignore storage clear failure
  }
}

export function getRefreshIntervalMs(): number {
  if (preferenceStore === undefined) return DEFAULT_REFRESH_INTERVAL_MS;
  try {
    const value: number = Number(preferenceStore.getSync(REFRESH_INTERVAL_KEY, DEFAULT_REFRESH_INTERVAL_MS));
    return Math.max(1000, Math.min(60000, Number.isFinite(value) ? value : DEFAULT_REFRESH_INTERVAL_MS));
  } catch (error) {
    return DEFAULT_REFRESH_INTERVAL_MS;
  }
}

export function setRefreshIntervalMs(ms: number): void {
  if (preferenceStore === undefined) return;
  try {
    const value: number = Math.max(1000, Math.min(60000, Math.round(ms)));
    preferenceStore.putSync(REFRESH_INTERVAL_KEY, value);
    preferenceStore.flushSync();
  } catch (error) { }
}

export function formatRefreshSeconds(ms: number): string {
  const seconds: number = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

export function getInstrumentOrder(): number[] {
  if (preferenceStore === undefined) return [];
  try {
    const raw: string = String(preferenceStore.getSync(INSTRUMENT_ORDER_KEY, ''));
    if (raw.length === 0) return [];
    const parsed: number[] = JSON.parse(raw) as number[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

export function setInstrumentOrder(order: number[]): void {
  if (preferenceStore === undefined) return;
  try {
    preferenceStore.putSync(INSTRUMENT_ORDER_KEY, JSON.stringify(order));
    preferenceStore.flushSync();
  } catch (error) { }
}

export function sortInstrumentsByOrder(list: InstrumentSummary[], order: number[]): InstrumentSummary[] {
  const rank: Map<number, number> = new Map<number, number>();
  order.forEach((id: number, index: number) => rank.set(id, index));
  return list.slice().sort((a: InstrumentSummary, b: InstrumentSummary) => {
    const ar: number = rank.has(a.instrumentId) ? (rank.get(a.instrumentId) as number) : 999999;
    const br: number = rank.has(b.instrumentId) ? (rank.get(b.instrumentId) as number) : 999999;
    return ar - br;
  });
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

export function formatBeijingTime(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '--';
  }
  try {
    const ms: number = Date.parse(iso);
    if (Number.isNaN(ms)) {
      return iso;
    }
    const bj: Date = new Date(ms + 8 * 3600000);
    return `${bj.getUTCFullYear()}-${twoDigits(bj.getUTCMonth() + 1)}-${twoDigits(bj.getUTCDate())} ${twoDigits(bj.getUTCHours())}:${twoDigits(bj.getUTCMinutes())}:${twoDigits(bj.getUTCSeconds())}`;
  } catch (error) {
    return iso;
  }
}
