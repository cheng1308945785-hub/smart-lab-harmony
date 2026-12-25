import { ModalRequest } from '../components/SmartModal';
import { HelpTip } from '../components/HelpTip';
import { FAST_ANIM, pressScale, touchKey, tabPageTransition } from '../common/motion';
import { CommandUiState, DesiredState, CommandCreate, InstrumentDetail, InstrumentNode } from '../models/types';
import { createCommand, fetchCommand, updateControlMode, HttpClientError } from '../services/HttpClient';
import { THEME, Chip, nodeKindLabel, roleLabel } from '../common/theme';

@Component
struct ActuatorCard {
  @Prop deviceId: string = '';
  @Prop nodeLabel: string = '';
  @Prop actuator: string = '';
  @Prop title: string = '';
  @Prop readOnly: boolean = false;
  @State pressed: string = '';
  onRequestModal: ModalRequest = () => {};
  @State phase: CommandUiState = 'idle';
  @State cmdId: string = '';
  @State message: string = '等待操作';
  @State draft: string = 'LAB SAFE';
  @State actionName: string = '';
  private timer: number = -1;
  private disposed: boolean = false;

  aboutToAppear(): void {
    if (this.actuator === 'voice_tts') {
      this.draft = '警告，仪器正在运行，请保持安全距离！';
    }
  }

  aboutToDisappear(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private confirm(on: boolean): void {
    if (this.readOnly) return;
    const isText: boolean = this.actuator === 'oled_msg' || this.actuator === 'voice_tts';
    const label: string = isText ? this.draft.trim() : (on ? '开启' : '关闭');
    const desired: DesiredState = {};
    if (this.actuator === 'oled_msg') {
      desired.text = label;
    } else if (this.actuator === 'voice_tts') {
      desired.text = label;
      desired.lang = 'zh-CN';
    } else {
      desired.on = on;
      if (this.actuator === 'rgb') desired.color = '#22C55E';
      if (this.actuator === 'alarm_strobe') {
        desired.color = '#E11D48';
        desired.torch = on;
      }
    }
    this.onRequestModal({
      title: '确认下发指令',
      message: `${this.deviceId} (${this.nodeLabel}) · ${this.title}\n${label}`,
      confirmText: '确认下发',
      cancelText: '取消',
      tone: (this.actuator === 'buzzer' || this.actuator === 'alarm_strobe') && on ? 'critical' : 'primary'
    }, () => { this.send(desired, label); });
  }

  private async send(desired: DesiredState, label: string): Promise<void> {
    if (this.phase === 'pending' || this.disposed || this.readOnly) return;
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
      this.message = '已入队，等待节点回执';
      this.query(15);
    } catch (error) {
      if (this.disposed) return;
      this.phase = 'failed';
      this.message = error instanceof HttpClientError ? error.apiError.message : '未获取指令编号，请核实节点状态';
    }
  }

  private async query(remaining: number): Promise<void> {
    this.phase = 'pending';
    try {
      const detail = (await fetchCommand(this.cmdId)).data;
      if (this.disposed) return;
      if (detail && detail.cmdId === this.cmdId && detail.deviceId === this.deviceId &&
        detail.actuatorKey === this.actuator) {
        if (detail.status === 'succeeded') {
          this.phase = 'succeeded';
          this.message = this.actionName + ' · ' + (detail.resultMessage || '节点已确认');
          return;
        }
        if (detail.status === 'failed') {
          this.phase = 'failed';
          this.message = detail.resultMessage || '节点执行失败';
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
        Column({ space: 3 }) {
          Text(this.title).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          Text(`${this.nodeLabel} · ${this.deviceId}`).fontSize(12).fontColor(THEME.secondary)
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        Text(this.label()).fontSize(12).fontWeight(FontWeight.Medium).fontColor(this.color())
          .padding({ left: 10, right: 10, top: 5, bottom: 5 }).backgroundColor(THEME.muted).borderRadius(THEME.pill)
      }.width('100%')
      if (this.actuator === 'oled_msg' || this.actuator === 'voice_tts') {
        TextInput({ text: this.draft, placeholder: this.actuator === 'voice_tts' ? '输入要现场大喇叭念出的中文内容' : '输入屏显警示短文本' })
          .type(InputType.Normal).height(48)
          .fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(this.actuator === 'voice_tts' ? 160 : 32).enabled(!this.readOnly).onChange((v: string) => { this.draft = v; })
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.actuator === 'voice_tts'
            ? ['警告，主轴震动偏高请立即核查', '高值仪器校准中，请勿靠近', '巡检正常，运行状态良好']
            : ['LAB SAFE', 'CHECK VIB', 'STOP MACHINE'], (preset: string) => {
            Button(preset.length > 14 ? `${preset.slice(0, 12)}…` : preset).height(36).fontSize(11).fontColor(THEME.primary).backgroundColor(THEME.tint)
              .padding({ left: 10, right: 10 }).margin({ right: 6, bottom: 6 }).enabled(!this.readOnly)
              .onClick(() => { this.draft = preset; })
          })
        }.width('100%')
        Button(this.actuator === 'voice_tts' ? '🗣️ 下发现场中文语音播报' : '下发屏显文本').height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary)
          .width('100%').enabled(!this.readOnly && this.phase !== 'pending' && this.draft.trim().length > 0)
          .scale(pressScale('primary', this.pressed === 'send')).animation(FAST_ANIM)
          .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'send', this.pressed); })
          .onClick(() => { this.confirm(true); })
      } else {
        Row({ space: 10 }) {
          Button('开启').height(44).fontSize(15).fontColor(THEME.surface).layoutWeight(1)
            .backgroundColor(this.actuator === 'buzzer' || this.actuator === 'alarm_strobe' ? THEME.critical : THEME.primary)
            .enabled(!this.readOnly && this.phase !== 'pending')
            .scale(pressScale('danger', this.pressed === 'on')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'on', this.pressed); })
            .onClick(() => { this.confirm(true); })
          Button('关闭').height(44).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).layoutWeight(1)
            .enabled(!this.readOnly && this.phase !== 'pending')
            .scale(pressScale('secondary', this.pressed === 'off')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'off', this.pressed); })
            .onClick(() => { this.confirm(false); })
        }.width('100%')
      }
      Row({ space: 6 }) {
        this.step('就绪', true, THEME.primary)
        this.step('下发中', this.phase !== 'idle', THEME.primary)
        this.step(this.phase === 'failed' || this.phase === 'timeout' ? this.label() : '硬件已回执',
          this.phase !== 'idle' && this.phase !== 'pending', this.color())
      }.width('100%')
      Text(this.readOnly ? '只读权限（Viewer）无法下发控制' : this.message).fontSize(13).fontColor(this.color()).width('100%')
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
  @Prop instrumentName: string = '';
  @Prop detail: InstrumentDetail | null = null;
  @StorageProp('networkOffline') networkOffline: boolean = false;
  @State busyDevice: string = '';
  @State modeError: string = '';
  onRequestModal: ModalRequest = () => {};
  onRefreshInstrument: () => void = () => {};

  private nodes(): InstrumentNode[] {
    return this.detail !== null ? this.detail.nodes : [];
  }

  private envNode(): InstrumentNode | undefined {
    return this.nodes().find((n: InstrumentNode) => n.nodeKind === 'hi3861');
  }

  private phoneNode(): InstrumentNode | undefined {
    return this.nodes().find((n: InstrumentNode) => n.nodeKind === 'phone');
  }

  private isReadOnly(): boolean {
    return (this.detail?.myRole ?? 'viewer') === 'viewer';
  }

  private confirmMode(node: InstrumentNode, target: string): void {
    if (this.isReadOnly() || this.busyDevice.length > 0 || node.controlMode === target) return;
    this.onRequestModal({
      title: target === 'auto' ? '切换到自动模式？' : '切换到手动模式？',
      message: `${node.deviceId} (${nodeKindLabel(node.nodeKind)}) · ${target === 'auto' ? '恢复常规自动联动。' : '暂停常规自动联动。'}\n自动模式下手动指令优先 60 秒；危险告警安全联动始终优先。`,
      confirmText: '确认切换',
      cancelText: '取消',
      tone: target === 'manual' ? 'warn' : 'primary'
    }, () => { this.saveMode(node.deviceId, target); });
  }

  private async saveMode(deviceId: string, target: string): Promise<void> {
    this.busyDevice = deviceId;
    this.modeError = '';
    try {
      await updateControlMode(deviceId, target);
      this.onRefreshInstrument();
    } catch (error) {
      this.modeError = error instanceof HttpClientError ? error.apiError.message : '模式切换失败';
    } finally {
      this.busyDevice = '';
    }
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Column({ space: 4 }) {
            Row({ space: 8 }) {
              Text('远程控制').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              HelpTip({
                title: '五态闭环控制与安全联锁',
                body: '• 每条指令分配唯一 cmdId 并严格经历「就绪 → 下发中 → 硬件已回执 / 失败 / 超时」，杜绝假控制；\n• 已终态指令受行锁保护，网络重传绝不覆写历史成功结果；\n• 自动模式 (AUTO) 下烟雾危急时板端会拒收远程误关（LOCAL_ALARM_ACTIVE）；\n• 手机节点开启声光警报会同步触发后置 LED 闪光灯爆闪与中文警报广播。',
                onOpenModal: this.onRequestModal
              })
            }.alignItems(VerticalAlign.Center)
            Text((this.instrumentName || '未选择仪器') + ' · 按节点路由执行器指令').fontSize(13).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Chip(roleLabel(this.detail?.myRole ?? 'viewer'), this.isReadOnly() ? THEME.secondary : THEME.primary,
            this.isReadOnly() ? THEME.muted : THEME.tint)
        }.width('100%')

        if (this.isReadOnly() && this.detail !== null) {
          Text('当前账号在该仪器上为只读权限（Viewer），不能切换模式或下发控制指令。')
            .fontSize(13).fontColor(THEME.critical)
        }

        if (this.nodes().length === 0) {
          Text('当前仪器尚未绑定任何传感/执行节点，请先在「概览」页完成绑定。')
            .fontSize(14).fontColor(THEME.secondary).width('100%').padding(24)
            .backgroundColor(THEME.surface).borderRadius(THEME.card)
        } else {
          GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
            breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
            ForEach(this.nodes(), (node: InstrumentNode) => {
              GridCol() {
                Column({ space: 12 }) {
                  Row() {
                    Column({ space: 3 }) {
                      Text(`${nodeKindLabel(node.nodeKind)} · 控制模式`).fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                      Text(node.deviceId).fontFamily('monospace').fontSize(12).fontColor(THEME.secondary)
                    }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                    Chip(node.status === 'online' ? '在线' : '离线',
                      node.status === 'online' ? THEME.safe : THEME.secondary,
                      node.status === 'online' ? THEME.safeTint : THEME.muted)
                  }.width('100%')
                  Row() {
                    Button('自动模式 (AUTO)').height(42).layoutWeight(1).fontSize(13).borderRadius(THEME.pill)
                      .backgroundColor(node.controlMode === 'auto' ? THEME.surface : Color.Transparent)
                      .fontColor(node.controlMode === 'auto' ? THEME.primary : THEME.secondary)
                      .enabled(!this.isReadOnly() && !this.networkOffline && this.busyDevice !== node.deviceId)
                      .onClick(() => { this.confirmMode(node, 'auto'); })
                    Button('手动模式 (MANUAL)').height(42).layoutWeight(1).fontSize(13).borderRadius(THEME.pill)
                      .backgroundColor(node.controlMode === 'manual' ? THEME.surface : Color.Transparent)
                      .fontColor(node.controlMode === 'manual' ? THEME.primary : THEME.secondary)
                      .enabled(!this.isReadOnly() && !this.networkOffline && this.busyDevice !== node.deviceId)
                      .onClick(() => { this.confirmMode(node, 'manual'); })
                  }.width('100%').padding(4).borderRadius(THEME.pill).backgroundColor(THEME.muted)
                }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
              }
            }, (node: InstrumentNode) => `${node.deviceId}:${node.controlMode}:${node.status}`)
          }.width('100%')

          if (this.modeError.length > 0) {
            Text(this.modeError).fontSize(13).fontColor(THEME.critical)
          }

          Text('仅在收到目标节点真实回执后显示指令成功').fontSize(13).fontColor(THEME.secondary)

          GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
            breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
            if (this.envNode() !== undefined) {
              GridCol() {
                ActuatorCard({
                  deviceId: this.envNode()?.deviceId ?? '',
                  nodeLabel: '环境盒 Hi3861',
                  actuator: 'buzzer',
                  title: 'PWM0 声光蜂鸣器',
                  readOnly: this.isReadOnly(),
                  onRequestModal: this.onRequestModal
                })
              }.transition(tabPageTransition())
              GridCol() {
                ActuatorCard({
                  deviceId: this.envNode()?.deviceId ?? '',
                  nodeLabel: '环境盒 Hi3861',
                  actuator: 'oled_msg',
                  title: 'I2C0 0.96寸 OLED 屏显',
                  readOnly: this.isReadOnly(),
                  onRequestModal: this.onRequestModal
                })
              }.transition(tabPageTransition())
            }
            if (this.phoneNode() !== undefined) {
              GridCol() {
                ActuatorCard({
                  deviceId: this.phoneNode()?.deviceId ?? '',
                  nodeLabel: '手机声振节点',
                  actuator: 'alarm_strobe',
                  title: '🔦 声光 + 后置闪光灯停机警报',
                  readOnly: this.isReadOnly(),
                  onRequestModal: this.onRequestModal
                })
              }.transition(tabPageTransition())
              GridCol() {
                ActuatorCard({
                  deviceId: this.phoneNode()?.deviceId ?? '',
                  nodeLabel: '手机声振节点',
                  actuator: 'voice_tts',
                  title: '🗣️ 远程中文语音喊话广播 (TTS)',
                  readOnly: this.isReadOnly(),
                  onRequestModal: this.onRequestModal
                })
              }.transition(tabPageTransition())
              GridCol() {
                ActuatorCard({
                  deviceId: this.phoneNode()?.deviceId ?? '',
                  nodeLabel: '手机声振节点',
                  actuator: 'oled_msg',
                  title: '移动端现场警示牌文字',
                  readOnly: this.isReadOnly(),
                  onRequestModal: this.onRequestModal
                })
              }.transition(tabPageTransition())
            }
          }.width('100%')
        }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
  }
}
