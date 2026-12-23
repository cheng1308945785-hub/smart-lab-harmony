import { AbilityConstant, ConfigurationConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { initConfig } from '../common/config';
import { logError, logInfo } from '../common/logger';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    initConfig(this.context);
    logInfo('EntryAbility started, Preferences initialized');
  }

  onDestroy(): void {
    logInfo('EntryAbility destroyed');
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    logInfo('Window stage created');
    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) {
        logError(`Failed to load page: ${JSON.stringify(err)}`);
        return;
      }
      logInfo('Index page loaded');
    });
    try {
      this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
    } catch (error) {
      logError(`Failed to set color mode: ${String(error)}`);
    }
  }

  onWindowStageDestroy(): void {
    logInfo('Window stage destroyed');
  }

  onForeground(): void {
    logInfo('EntryAbility foreground');
  }

  onBackground(): void {
    logInfo('EntryAbility background');
  }
}
