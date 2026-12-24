import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';
import { User } from '../models/types';

const PREFERENCES_NAME: string = 'smart_lab_config';
const SERVER_URL_KEY: string = 'serverUrl';
const ACCESS_TOKEN_KEY: string = 'accessToken';
const USER_PROFILE_KEY: string = 'userProfile';
const DEFAULT_SERVER_URL: string = 'http://127.0.0.1:3000';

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
