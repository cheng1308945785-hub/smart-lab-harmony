import { CommandUiState, DesiredState, CommandCreate } from '../models/types';
import { createCommand, fetchCommand, fetchDevice, HttpClientError } from '../services/HttpClient';
import { THEME, Chip } from '../common/theme';

@Component
struct ActuatorCard {
  @Prop deviceId: string = '';
  @Prop actuator: string = '';
  @Prop title: string = '';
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
    }
    this.getUIContext().showAlertDialog({
      title: '确认下发指令',
      message: this.deviceId + ' · ' + this.title + '\n' + label,
      primaryButton: { value: '确认下发', action: () => { this.send(desired, label); } },
      secondaryButton: { value: '取消', action: () => {} }
    });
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
        Chip(this.label(), this.color(), THEME.muted)
      }.width('100%')
      if (this.actuator === 'oled_msg') {
        TextInput({ text: this.draft, placeholder: '输入屏显短文本' }).type(InputType.Normal).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(32).onChange((v: string) => { this.draft = v; })
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(['LAB SAFE', 'VENTILATE', 'ALARM CLEAR'], (preset: string) => {
            Button(preset).height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).fontSize(11).padding({ left: 9, right: 9 }).margin({ right: 4, bottom: 4 })
              .onClick(() => { this.draft = preset; })
          })
        }.width('100%')
        Button('发送至 OLED').height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary).width('100%').enabled(this.phase !== 'pending' && this.draft.trim().length > 0)
          .onClick(() => { this.confirm(true); })
      } else {
        Row({ space: 10 }) {
          Button('开启').height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary).layoutWeight(1).onClick(() => { this.confirm(true); })
          Button('关闭').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).height(44).layoutWeight(1).onClick(() => { this.confirm(false); })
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
  @State mode: string = '读取中';

  aboutToAppear(): void {
    this.loadMode();
  }

  private async loadMode(): Promise<void> {
    try {
      this.mode = (await fetchDevice(this.deviceId)).data?.controlMode.toUpperCase() ?? '--';
    } catch (error) {
      this.mode = '无法获取';
    }
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Text('远程控制').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
          Chip(this.deviceId, THEME.primary, THEME.tint)
        }.width('100%')
        Chip('硬件闭环确认：仅在收到开发板真实回执后显示成功', THEME.secondary, THEME.tint)
        GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
          breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
          GridCol() {
            ActuatorCard({ deviceId: this.deviceId, actuator: 'buzzer', title: 'PWM0 声光蜂鸣器' })
          }
          GridCol() {
            ActuatorCard({ deviceId: this.deviceId, actuator: 'rgb', title: 'PWM 三色指示灯' })
          }
          GridCol() {
            ActuatorCard({ deviceId: this.deviceId, actuator: 'oled_msg', title: 'I2C0 0.96寸屏显' })
          }
          GridCol() {
            Column({ space: 18 }) {
              Text('自动化与安全策略').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Row() {
                Text('当前控制模式').fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
                Chip(this.mode, THEME.primary, THEME.tint)
              }.width('100%')
              Divider().color(THEME.line)
              Text('断网/烟雾爆表优先本地声光联动').fontSize(13).fontColor(THEME.secondary)
              Chip('Phase-2  ·  AUTO / MANUAL 切换', THEME.secondary, THEME.muted)
            }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
          }
        }.width('100%')
      }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
  }
}
