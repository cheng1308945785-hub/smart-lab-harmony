import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';

const PREFERENCES_NAME: string = 'smart_lab_config';
const SERVER_URL_KEY: string = 'serverUrl';
const DEFAULT_SERVER_URL: string = 'http://10.135.12.68:3000';
let preferenceStore: preferences.Preferences | undefined = undefined;

export function initConfig(context: common.Context): void {
  preferenceStore = preferences.getPreferencesSync(context, { name: PREFERENCES_NAME });
}

export function getServerUrl(): string {
  if (preferenceStore === undefined) {
    return DEFAULT_SERVER_URL;
  }
  return preferenceStore.getSync(SERVER_URL_KEY, DEFAULT_SERVER_URL) as string;
}

export function setServerUrl(url: string): void {
  if (preferenceStore !== undefined) {
    preferenceStore.putSync(SERVER_URL_KEY, url);
    preferenceStore.flushSync();
  }
}
