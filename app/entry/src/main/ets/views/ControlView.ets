import { ModalRequest } from '../components/SmartModal';
import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, tabPageTransition } from '../common/motion';
import { CommandUiState, DesiredState, CommandCreate } from '../models/types';
import { createCommand, fetchCommand, fetchDevice, updateControlMode, HttpClientError } from '../services/HttpClient';
import { THEME, Chip } from '../common/theme';

@Component
struct ActuatorCard {
  @Prop deviceId: string = '';
  @Prop actuator: string = '';
  @Prop title: string = '';
  @Prop nativeBoard: boolean = false;
  @State pressed: string = '';
  onRequestModal: ModalRequest = () => {};
  @State phase: CommandUiState = 'idle';
  @State cmdId: string = '';
  @State message: string = '等待操作';
  @State draft: string = 'LAB SAFE';
  @State actionName: string = '';
  private timer: number = -1;
  private disposed: boolean = false;

  aboutToDisappear(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private confirm(on: boolean): void {
    const label: string = this.actuator === 'oled_msg' ? this.draft.trim() : (on ? '开启' : '关闭');
    const desired: DesiredState = {};
    if (this.actuator === 'oled_msg') {
      desired.text = label;
    } else {
      desired.on = on;
      if (this.actuator === 'rgb') desired.color = '#22C55E';
      if (this.actuator === 'alarm_strobe') desired.color = '#E11D48';
    }
    this.onRequestModal({
      title: '确认下发指令',
      message: this.deviceId + ' · ' + this.title + '\n' + label,
      confirmText: '确认下发', cancelText: '取消',
      tone: (this.actuator === 'buzzer' || this.actuator === 'alarm_strobe') && on ? 'critical' : 'primary'
    }, () => { this.send(desired, label); });
  }

  private async send(desired: DesiredState, label: string): Promise<void> {
    if (this.phase === 'pending' || this.disposed) return;
    this.phase = 'pending';
    this.actionName = label;
    this.message = '正在提交指令…';
    this.cmdId = '';
    const payload: CommandCreate = { actuatorKey: this.actuator, desiredState: desired, ttlSec: 15 };
    try {
      const result = await createCommand(this.deviceId, payload);
      if (this.disposed) return;
      if (!result.data?.cmdId) throw new Error();
      this.cmdId = result.data.cmdId;
      this.message = '已入队，等待板端回执';
      this.query(15);
    } catch (error) {
      if (this.disposed) return;
      this.phase = 'failed';
      this.message = error instanceof HttpClientError ? error.apiError.message : '未获取指令编号，请核实设备状态';
    }
  }

  // Recovery is read-only. Only an explicit, confirmed action creates a command.
  private async query(remaining: number): Promise<void> {
    this.phase = 'pending';
    try {
      const detail = (await fetchCommand(this.cmdId)).data;
      if (this.disposed) return;
      if (detail && detail.cmdId === this.cmdId && detail.deviceId === this.deviceId &&
        detail.actuatorKey === this.actuator) {
        if (detail.status === 'succeeded') {
          this.phase = 'succeeded';
          this.message = this.actionName + ' · ' + (detail.resultMessage || '板端已确认');
          return;
        }
        if (detail.status === 'failed') {
          this.phase = 'failed';
          this.message = detail.resultMessage || '板端执行失败';
          return;
        }
        if (detail.status === 'expired') remaining = 0;
      }
      if (remaining > 1) {
        this.timer = setTimeout(() => { this.query(remaining - 1); }, 1000);
        return;
      }
      this.message = '未收到最终回执，可刷新原指令状态';
    } catch (error) {
      if (this.disposed) return;
      this.message = '暂时无法查询回执，请刷新状态';
    }
    this.phase = 'timeout';
  }

  private color(): string {
    if (this.phase === 'succeeded') return THEME.safe;
    if (this.phase === 'failed') return THEME.critical;
    if (this.phase === 'timeout') return THEME.warn;
    return this.phase === 'idle' ? THEME.secondary : THEME.primary;
  }

  private label(): string {
    if (this.phase === 'succeeded') return '已回执';
    if (this.phase === 'failed') return '失败';
    if (this.phase === 'timeout') return '超时待查';
    return this.phase === 'idle' ? '就绪' : '下发中';
  }

  @Builder
  step(name: string, active: boolean, ink: string) {
    Column({ space: 7 }) {
      Row().height(4).width('100%').borderRadius(2).backgroundColor(active ? ink : THEME.line)
      Text(name).fontSize(12).fontColor(active ? ink : THEME.secondary)
    }.layoutWeight(1)
  }

  build() {
    Column({ space: 16 }) {
      Row({ space: 6 }) {
        Text(this.title).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
        Chip(this.nativeBoard ? '板载' : '非板载', this.nativeBoard ? THEME.primary : THEME.secondary,
          this.nativeBoard ? THEME.tint : THEME.muted)
        Chip(this.label(), this.color(), THEME.muted)
      }.width('100%')
      if (this.actuator === 'oled_msg') {
        TextInput({ text: this.draft, placeholder: '输入屏显短文本' }).type(InputType.Normal).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(32).onChange((v: string) => { this.draft = v; })
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(['LAB SAFE', 'CHECK VIB', 'STOP MACHINE'], (preset: string) => {
            Button(preset).height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).fontSize(11).padding({ left: 9, right: 9 }).margin({ right: 4, bottom: 4 })
              .onClick(() => { this.draft = preset; })
          })
        }.width('100%')
        Button('发送至 OLED').height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary).width('100%').enabled(this.phase !== 'pending' && this.draft.trim().length > 0)
          .scale(pressScale('primary', this.pressed === 'send')).animation(FAST_ANIM)
          .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'send', this.pressed); })
          .onClick(() => { this.confirm(true); })
      } else {
        Row({ space: 10 }) {
          Button('开启').height(44).fontSize(15).fontColor(THEME.surface).layoutWeight(1)
            .backgroundColor(this.actuator === 'buzzer' || this.actuator === 'alarm_strobe' ? THEME.critical : THEME.primary)
            .scale(pressScale(this.actuator === 'buzzer' || this.actuator === 'alarm_strobe' ? 'danger' : 'primary', this.pressed === 'on')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'on', this.pressed); })
            .onClick(() => { this.confirm(true); })
          Button('关闭').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).height(44).layoutWeight(1).scale(pressScale('secondary', this.pressed === 'off')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'off', this.pressed); })
            .onClick(() => { this.confirm(false); })
        }.width('100%').enabled(this.phase !== 'pending')
      }
      Row({ space: 6 }) {
        this.step('就绪', true, THEME.primary)
        this.step('下发中', this.phase !== 'idle', THEME.primary)
        this.step(this.phase === 'failed' || this.phase === 'timeout' ? this.label() : '硬件已回执',
          this.phase !== 'idle' && this.phase !== 'pending', this.color())
      }.width('100%')
      Text(this.message).fontSize(13).fontColor(this.color()).width('100%')
      Text('cmdId  ' + (this.cmdId || '—')).fontFamily('monospace').fontSize(11).fontColor(THEME.secondary)
        .padding(10).width('100%').backgroundColor(THEME.muted).borderRadius(THEME.inner).copyOption(CopyOptions.InApp)
      if (this.phase === 'timeout') {
        Button('刷新状态').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).onClick(() => { this.query(1); })
      }
    }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
  }
}

@Component
export struct ControlView {
  @Prop deviceId: string = 'lab001';
  @StorageProp('networkOffline') @Watch('networkChanged') networkOffline: boolean = false;
  @State mode: string = '';
  @State profile: string = '';
  @State busy: boolean = false;
  @State error: string = '';
  @State pressed: string = '';
  onRequestModal: ModalRequest = () => {};
  private disposed: boolean = false;

  aboutToAppear(): void {
    this.disposed = false;
    this.loadMode();
  }

  aboutToDisappear(): void {
    this.disposed = true;
  }

  networkChanged(): void {
    if (!this.networkOffline && !this.busy) this.loadMode();
  }

  private async loadMode(): Promise<void> {
    if (this.networkOffline || this.busy) return;
    this.busy = true;
    try {
      const device = (await fetchDevice(this.deviceId)).data;
      if (this.disposed) return;
      if (!device || device.deviceId !== this.deviceId) throw new Error();
      this.profile = device.boardProfile;
      this.mode = device.controlMode;
      this.error = '';
    } catch (error) {
      this.error = '无法读取设备模式';
    } finally {
      this.busy = false;
    }
  }

  private confirmMode(target: string): void {
    if (this.busy || target === this.mode || !this.mode) return;
    this.onRequestModal({
      title: target === 'auto' ? '切换到自动模式？' : '切换到手动模式？',
      message: this.deviceId + ' · ' + (target === 'auto' ? '恢复常规自动联动。' : '暂停常规自动联动。') +
        '\n自动模式下，手动指令优先 60 秒。烟雾达到危险阈值时，安全联动始终优先。',
      confirmText: '确认切换', cancelText: '取消', tone: target === 'manual' ? 'warn' : 'primary'
    }, () => { this.saveMode(target); });
  }

  private async saveMode(target: string): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    this.error = '';
    try {
      const device = (await updateControlMode(this.deviceId, target)).data;
      if (this.disposed) return;
      if (!device || device.deviceId !== this.deviceId || device.controlMode !== target) throw new Error();
      this.getUIContext().animateTo(SPRING_ANIM, () => { this.mode = target; });
    } catch (error) {
      this.mode = '';
      this.error = error instanceof HttpClientError ? error.apiError.message : '切换结果未确认，请重新读取';
    } finally {
      this.busy = false;
    }
  }

  @Builder
  segment(target: string, label: string) {
    Button(label).height(44).layoutWeight(1).fontSize(14).borderRadius(THEME.pill)
      .backgroundColor(this.mode === target ? THEME.surface : Color.Transparent)
      .fontColor(this.mode === target ? THEME.primary : THEME.secondary)
      .scale(pressScale('secondary', this.pressed === target)).animation(FAST_ANIM)
      .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, target, this.pressed); })
      .onClick(() => { this.confirmMode(target); })
  }

  @Builder
  modePanel() {
    Column({ space: 12 }) {
      Row() {
        Text('控制模式').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
        if (this.busy) {
          LoadingProgress().height(22).width(22).color(THEME.primary)
        } else if (this.error) {
          Button('重新读取').height(34).fontSize(13).fontColor(THEME.primary).backgroundColor(THEME.tint)
            .onClick(() => { this.loadMode(); })
        } else {
          Chip(this.profile || '待同步', THEME.secondary, THEME.muted)
        }
      }.width('100%').height(34)
      Row() {
        this.segment('auto', '自动模式 (AUTO)')
        this.segment('manual', '手动模式 (MANUAL)')
      }.width('100%').padding(4).borderRadius(THEME.pill).backgroundColor(THEME.muted)
        .enabled(!this.busy && !this.networkOffline && this.mode.length > 0)
      Text('自动模式下，手动指令优先 60 秒。危险烟雾告警在两种模式下均可抢占控制。')
        .fontSize(13).fontColor(THEME.secondary).lineHeight(20)
      if (this.error) {
        Text(this.error).fontSize(13).fontColor(THEME.critical)
      }
    }.width('100%').padding(20).alignItems(HorizontalAlign.Start)
      .backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
  }

  private isMobile(): boolean {
    return this.profile === 'MOBILE';
  }

  private colorful(): boolean {
    return this.profile === 'COLORFUL';
  }

  private actuatorTitle(key: string): string {
    if (key === 'alarm_strobe') return '移动端声光震动警报';
    if (key === 'rgb') return 'PWM 三色指示灯';
    if (key === 'buzzer') return 'PWM0 声光蜂鸣器';
    return this.isMobile() ? '终端屏显警示牌' : 'I2C0 0.96寸屏显';
  }

  private actuatorKeys(): string[] {
    if (this.isMobile()) return ['alarm_strobe', 'oled_msg', 'buzzer'];
    return this.colorful() ? ['rgb', 'buzzer', 'oled_msg'] : ['buzzer', 'oled_msg', 'rgb'];
  }

  private isNativeActuator(key: string): boolean {
    if (this.isMobile()) return key === 'alarm_strobe' || key === 'oled_msg';
    if (this.colorful()) return key === 'rgb';
    return key === 'buzzer' || key === 'oled_msg';
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Text('远程控制').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
          Chip(this.deviceId, THEME.primary, THEME.tint)
        }.width('100%')
        this.modePanel()
        Text('仅在收到开发板真实回执后显示指令成功').fontSize(13).fontColor(THEME.secondary)
        GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
          breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
          ForEach(this.actuatorKeys(), (key: string) => {
            GridCol() {
              ActuatorCard({ deviceId: this.deviceId, actuator: key, title: this.actuatorTitle(key),
                nativeBoard: this.isNativeActuator(key), onRequestModal: this.onRequestModal })
            }.transition(tabPageTransition())
          }, (key: string) => this.deviceId + ':' + key)
        }.width('100%')
      }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
  }
}
