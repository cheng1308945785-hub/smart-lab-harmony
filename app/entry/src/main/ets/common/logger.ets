import { hilog } from '@kit.PerformanceAnalysisKit';

const DOMAIN: number = 0x2026;
const TAG: string = 'LAB_APP';

export function logInfo(message: string): void {
  hilog.info(DOMAIN, TAG, '%{public}s', message);
}

export function logError(message: string): void {
  hilog.error(DOMAIN, TAG, '%{public}s', message);
}
