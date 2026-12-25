import { AbilityConstant, ConfigurationConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { initConfig } from '../common/config';
import { hilog } from '@kit.PerformanceAnalysisKit';

export default class EntryAbility extends UIAbility {
  private applyWidgetRoute(want: Want): void {
    const params = want.parameters;
    if (!params) return;
    const rawParams = params['params'];
    if (typeof rawParams === 'string' && rawParams.length > 0) {
      try {
        const parsed = JSON.parse(rawParams) as Record<string, Object>;
        const tabVal = parsed['targetTab'];
        if (typeof tabVal === 'string' && tabVal.length > 0) {
          AppStorage.setOrCreate<string>('pendingWidgetTab', tabVal);
        }
      } catch (error) {
        // ignore malformed widget params
      }
    } else if (typeof params['targetTab'] === 'string') {
      AppStorage.setOrCreate<string>('pendingWidgetTab', String(params['targetTab']));
    }
  }

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    initConfig(this.context);
    this.applyWidgetRoute(want);
    hilog.info(0x0000, 'LAB_APP', 'EntryAbility created');
  }

  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.applyWidgetRoute(want);
    hilog.info(0x0000, 'LAB_APP', 'EntryAbility onNewWant');
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', () => {});
    try {
      this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
    } catch (error) { }
  }

  onForeground(): void {
    AppStorage.setOrCreate<boolean>('appInForeground', true);
  }

  onBackground(): void {
    AppStorage.setOrCreate<boolean>('appInForeground', false);
  }
}
