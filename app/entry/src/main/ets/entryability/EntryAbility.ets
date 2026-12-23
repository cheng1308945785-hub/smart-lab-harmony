import { AbilityConstant, ConfigurationConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { initConfig } from '../common/config';
import { hilog } from '@kit.PerformanceAnalysisKit';
export default class EntryAbility extends UIAbility { onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void { initConfig(this.context); hilog.info(0x0000, 'LAB_APP', 'EntryAbility created'); } onWindowStageCreate(windowStage: window.WindowStage): void { windowStage.loadContent('pages/Index', () => {}); try { this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET); } catch (error) {} } onForeground(): void { AppStorage.setOrCreate<boolean>('appInForeground', true); } onBackground(): void { AppStorage.setOrCreate<boolean>('appInForeground', false); } }
