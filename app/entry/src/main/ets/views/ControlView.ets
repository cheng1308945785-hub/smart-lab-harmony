import { ModalRequest } from '../components/SmartModal';
import { HelpTip } from '../components/HelpTip';
import { FAST_ANIM, pressScale, touchKey, tabPageTransition } from '../common/motion';
import { CommandUiState, DesiredState, CommandCreate, InstrumentDetail, InstrumentNode, AutomationState, AutomationConfigPatch, ScheduleRule } from '../models/types';
import { createCommand, fetchCommand, updateControlMode, updateAutomationConfig, triggerSimulatedScenario, HttpClientError } from '../services/HttpClient';
import { THEME, Chip, nodeKindLabel, roleLabel } from '../common/theme';

interface MelodyOption {
  id: string;
  label: string;
  cat: string;
  danger?: boolean;
}

interface MelodyCategory {
  key: string;
  label: string;
}

const MELODY_CATEGORIES: MelodyCategory[] = [
  { key: 'industrial', label: '工业' },
  { key: 'classic', label: '整活' },
  { key: 'edm', label: '电音' },
  { key: 'pop', label: '热歌' }
];

const BUZZER_MELODIES: MelodyOption[] = [
  { id: 'siren_dual', label: '双音警笛', cat: 'industrial', danger: true },
  { id: 'boot_ok', label: '开机和弦', cat: 'industrial' },
  { id: 'resolved', label: '解除确认', cat: 'industrial' },
  { id: 'c4_bomb', label: 'C4 炸弹', cat: 'classic', danger: true },
  { id: 'mario', label: '超级马里奥', cat: 'classic' },
  { id: 'imperial', label: '帝国进行曲', cat: 'classic' },
  { id: 'coffin', label: '黑人抬棺', cat: 'edm' },
  { id: 'faded', label: 'Faded', cat: 'edm' },
  { id: 'megalovania', label: '传说之下', cat: 'edm' },
  { id: 'bad_apple', label: 'Bad Apple', cat: 'edm' },
  { id: 'kanon_rock', label: '摇滚卡农', cat: 'edm' },
  { id: 'guyongzhe', label: '孤勇者', cat: 'pop' },
  { id: 'qifengle', label: '起风了', cat: 'pop' },
  { id: 'qingtian', label: '晴天', cat: 'pop' },
  { id: 'daoxiang', label: '稻香', cat: 'pop' }
];

@Component
struct ActuatorTile {
  @Prop deviceId: string = '';
  @Prop nodeLabel: string = '';
  @Prop actuator: string = '';
  @Prop title: string = '';
  @Prop subtitle: string = '';
  @Prop readOnly: boolean = false;
  @State pressed: string = '';
  onRequestModal: ModalRequest = () => {};
  @State phase: CommandUiState = 'idle';
  @State cmdId: string = '';
  @State message: string = '等待下发';
  @State draft: string = 'LAB SAFE';
  @State actionName: string = '';
  @State showCmdId: boolean = false;
  @State melodyCat: string = 'industrial';
  @State selectedMelody: string = 'siren_dual';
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

  private isTextActuator(): boolean {
    return this.actuator === 'oled_msg' || this.actuator === 'voice_tts';
  }

  private isDanger(): boolean {
    return this.actuator === 'buzzer' || this.actuator === 'alarm_strobe';
  }

  private iconSymbol(): Resource {
    if (this.actuator === 'buzzer') return $r('sys.symbol.bell_fill');
    if (this.actuator === 'alarm_strobe') return $r('sys.symbol.flashlight_on_fill');
    if (this.actuator === 'voice_tts') return $r('sys.symbol.speaker_wave_3');
    return $r('sys.symbol.display');
  }

  private iconColor(): string {
    if (this.isDanger()) return THEME.critical;
    if (this.actuator === 'voice_tts') return '#0EA5E9';
    return THEME.primary;
  }

  private iconBg(): string {
    if (this.isDanger()) return THEME.criticalTint;
    if (this.actuator === 'voice_tts') return '#E0F2FE';
    return THEME.tint;
  }

  private findMelody(id: string): MelodyOption {
    const found = BUZZER_MELODIES.find((item: MelodyOption) => item.id === id);
    return found !== undefined ? found : BUZZER_MELODIES[0];
  }

  private filteredMelodies(): MelodyOption[] {
    return BUZZER_MELODIES.filter((item: MelodyOption) => item.cat === this.melodyCat);
  }

  private confirm(on: boolean, melodyOverride?: MelodyOption): void {
    if (this.readOnly) return;
    const isText: boolean = this.isTextActuator();
    const activeMelody: MelodyOption = melodyOverride !== undefined ? melodyOverride : this.findMelody(this.selectedMelody);
    const label: string = isText ? this.draft.trim() : (this.actuator === 'buzzer' && on ? `播放「${activeMelody.label}」` : (on ? '开启' : '关闭'));
    const desired: DesiredState = {};
    if (this.actuator === 'oled_msg') {
      desired.text = label;
    } else if (this.actuator === 'voice_tts') {
      desired.text = label;
      desired.lang = 'zh-CN';
    } else {
      desired.on = on;
      if (this.actuator === 'buzzer' && on) {
        desired.duty = 50;
        desired.melody = activeMelody.id;
      }
      if (this.actuator === 'rgb') desired.color = '#22C55E';
      if (this.actuator === 'alarm_strobe') {
        desired.color = '#E11D48';
        desired.torch = on;
      }
    }
    this.onRequestModal({
      title: '确认下发控制指令',
      message: `${this.deviceId} (${this.nodeLabel}) · ${this.title}\n执行动作：${label}`,
      confirmText: '确认下发',
      cancelText: '取消',
      tone: (this.isDanger() && on && (this.actuator !== 'buzzer' || activeMelody.danger === true)) ? 'critical' : 'primary'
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
      this.message = '已入队，等待硬件回执';
      this.query(15);
    } catch (error) {
      if (this.disposed) return;
      this.phase = 'failed';
      this.message = error instanceof HttpClientError ? error.apiError.message : '提交失败，请核实节点在线状态';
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
          this.message = `${this.actionName} · ${detail.resultMessage || '硬件已确认'}`;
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
      this.message = '等待回执超时，可点重试查询';
    } catch (error) {
      if (this.disposed) return;
      this.message = '网络异常，请点击重试查询';
    }
    this.phase = 'timeout';
  }

  private statusColor(): string {
    if (this.phase === 'succeeded') return THEME.safe;
    if (this.phase === 'failed') return THEME.critical;
    if (this.phase === 'timeout') return THEME.warn;
    return this.phase === 'idle' ? THEME.secondary : THEME.primary;
  }

  private statusBg(): string {
    if (this.phase === 'succeeded') return THEME.safeTint;
    if (this.phase === 'failed') return THEME.criticalTint;
    if (this.phase === 'timeout') return THEME.warnTint;
    return this.phase === 'idle' ? THEME.muted : THEME.tint;
  }

  private statusLabel(): string {
    if (this.phase === 'succeeded') return '已回执';
    if (this.phase === 'failed') return '失败';
    if (this.phase === 'timeout') return '超时';
    return this.phase === 'idle' ? '就绪' : '下发中';
  }

  build() {
    Column({ space: 12 }) {
      // Header row with clean vector icon badge
      Row({ space: 10 }) {
        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph(this.iconSymbol())
            .fontSize(18)
            .fontColor([this.iconColor()])
            .renderingStrategy(SymbolRenderingStrategy.SINGLE)
        }.width(36).height(36).borderRadius(11).backgroundColor(this.iconBg())

        Column({ space: 2 }) {
          Text(this.title).fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.subtitle).fontSize(12).fontColor(THEME.secondary)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)

        Text(this.statusLabel()).fontSize(11).fontWeight(FontWeight.Medium).fontColor(this.statusColor())
          .padding({ left: 9, right: 9, top: 4, bottom: 4 }).backgroundColor(this.statusBg()).borderRadius(THEME.pill)
      }.width('100%').alignItems(VerticalAlign.Center)

      // Control Body (strict uniform visual rhythm)
      if (this.isTextActuator()) {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            TextInput({ text: this.draft, placeholder: this.actuator === 'voice_tts' ? '输入中文语音喊话内容…' : '输入屏显短文本…' })
              .type(InputType.Normal).height(40).fontSize(13).fontColor(THEME.ink)
              .backgroundColor(THEME.muted).borderRadius(11).layoutWeight(1)
              .maxLength(this.actuator === 'voice_tts' ? 160 : 32).enabled(!this.readOnly)
              .onChange((v: string) => { this.draft = v; })
            Button(this.actuator === 'voice_tts' ? '播报' : '发送')
              .height(40).fontSize(13).fontWeight(FontWeight.Medium).padding({ left: 16, right: 16 })
              .fontColor(THEME.surface).backgroundColor(THEME.primary).borderRadius(11)
              .enabled(!this.readOnly && this.phase !== 'pending' && this.draft.trim().length > 0)
              .scale(pressScale('primary', this.pressed === 'send')).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'send', this.pressed); })
              .onClick(() => { this.confirm(true); })
          }.width('100%')

          Scroll() {
            Row({ space: 6 }) {
              ForEach(this.actuator === 'voice_tts'
                ? ['主轴震动偏高请立即核查', '高值仪器校准中请勿靠近', '巡检正常请保持状态']
                : ['LAB SAFE', 'CHECK VIB', 'STOP NOW'], (preset: string) => {
                Button(preset).height(28).fontSize(11).fontColor(THEME.secondary).backgroundColor(THEME.canvas)
                  .border({ width: 1, color: THEME.line }).borderRadius(THEME.pill)
                  .padding({ left: 10, right: 10 }).enabled(!this.readOnly)
                  .onClick(() => { this.draft = preset; })
              }, (preset: string) => preset)
            }
          }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).width('100%').align(Alignment.Start)
        }.width('100%').padding({ top: 4, bottom: 4 })
      } else {
        Column({ space: 10 }) {
          Row({ space: 10 }) {
            Button(this.actuator === 'buzzer' ? `播放 · ${this.findMelody(this.selectedMelody).label}` : '开启警示')
              .height(42).fontSize(14).fontWeight(FontWeight.Medium).fontColor(THEME.surface)
              .layoutWeight(1).borderRadius(12)
              .backgroundColor(this.isDanger() ? THEME.critical : THEME.primary)
              .enabled(!this.readOnly && this.phase !== 'pending')
              .scale(pressScale('danger', this.pressed === 'on')).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'on', this.pressed); })
              .onClick(() => { this.confirm(true); })
            Button(this.actuator === 'buzzer' ? '静音停止' : '关闭').height(42).fontSize(14).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
              .backgroundColor(THEME.muted).layoutWeight(1).borderRadius(12)
              .enabled(!this.readOnly && this.phase !== 'pending')
              .scale(pressScale('secondary', this.pressed === 'off')).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'off', this.pressed); })
              .onClick(() => { this.confirm(false); })
          }.width('100%')

          if (this.actuator === 'buzzer') {
            Column({ space: 8 }) {
              Row({ space: 8 }) {
                Text('PWM0 曲库 · 15 首').fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1)
                Row({ space: 2 }) {
                  ForEach(MELODY_CATEGORIES, (cat: MelodyCategory) => {
                    Button(cat.label).height(24).fontSize(11).padding({ left: 9, right: 9 }).borderRadius(8)
                      .backgroundColor(this.melodyCat === cat.key ? THEME.surface : Color.Transparent)
                      .fontColor(this.melodyCat === cat.key ? THEME.primary : THEME.secondary)
                      .fontWeight(this.melodyCat === cat.key ? FontWeight.Medium : FontWeight.Regular)
                      .onClick(() => { this.melodyCat = cat.key; })
                  }, (cat: MelodyCategory) => cat.key)
                }.padding(2).backgroundColor(THEME.muted).borderRadius(10)
              }.width('100%').alignItems(VerticalAlign.Center)

              Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
                ForEach(this.filteredMelodies(), (m: MelodyOption) => {
                  Button() {
                    Row({ space: 4 }) {
                      SymbolGlyph(m.danger === true ? $r('sys.symbol.bell_fill') : $r('sys.symbol.speaker_wave_3'))
                        .fontSize(12)
                        .fontColor([this.selectedMelody === m.id ? (m.danger === true ? THEME.critical : THEME.primary) : THEME.secondary])
                      Text(m.label).fontSize(12)
                        .fontColor(this.selectedMelody === m.id ? (m.danger === true ? THEME.critical : THEME.primary) : THEME.ink)
                        .fontWeight(this.selectedMelody === m.id ? FontWeight.Medium : FontWeight.Regular)
                    }
                  }
                  .height(30).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                  .margin({ right: 6, bottom: 6 })
                  .backgroundColor(this.selectedMelody === m.id ? (m.danger === true ? THEME.criticalTint : THEME.tint) : THEME.canvas)
                  .border({ width: 1, color: this.selectedMelody === m.id ? (m.danger === true ? '#FDA4AF' : '#93C5FD') : THEME.line })
                  .enabled(!this.readOnly && this.phase !== 'pending')
                  .onClick(() => {
                    this.selectedMelody = m.id;
                    this.confirm(true, m);
                  })
                }, (m: MelodyOption) => m.id)
              }.width('100%')
            }.width('100%').padding({ top: 10 }).borderWidth({ top: 1 }).borderColor(THEME.line)
          }

          // Minimal 3-dot progress line
          Row({ space: 6 }) {
            Row().height(3).layoutWeight(1).borderRadius(2).backgroundColor(THEME.primary)
            Row().height(3).layoutWeight(1).borderRadius(2).backgroundColor(this.phase !== 'idle' ? THEME.primary : THEME.line)
            Row().height(3).layoutWeight(1).borderRadius(2).backgroundColor(this.phase !== 'idle' && this.phase !== 'pending' ? this.statusColor() : THEME.line)
          }.width('100%').margin({ top: 2 })
        }.width('100%').padding({ top: 4, bottom: 2 })
      }

      // Clean compact footer receipt bar (cmdId collapsed by default)
      Row({ space: 6 }) {
        Text(this.readOnly ? '只读权限无法下发' : this.message)
          .fontSize(12).fontColor(this.statusColor()).layoutWeight(1)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        if (this.phase === 'timeout') {
          Text('重试查询').fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
            .padding({ left: 8, right: 8, top: 3, bottom: 3 }).backgroundColor(THEME.tint).borderRadius(THEME.pill)
            .onClick(() => { this.query(1); })
        }
        if (this.cmdId.length > 0) {
          Text(this.showCmdId ? '收起ID' : '回执ID').fontSize(11).fontColor(THEME.secondary)
            .padding({ left: 8, right: 8, top: 3, bottom: 3 }).backgroundColor(THEME.muted).borderRadius(THEME.pill)
            .onClick(() => { this.showCmdId = !this.showCmdId; })
        }
      }.width('100%').alignItems(VerticalAlign.Center)

      if (this.showCmdId && this.cmdId.length > 0) {
        Text(`cmdId: ${this.cmdId}`).fontFamily('monospace').fontSize(11).fontColor(THEME.secondary)
          .padding({ left: 10, right: 10, top: 6, bottom: 6 }).width('100%')
          .backgroundColor(THEME.canvas).borderRadius(8).copyOption(CopyOptions.InApp)
      }
    }
    .width('100%')
    .constraintSize({ minHeight: 192 })
    .justifyContent(FlexAlign.SpaceBetween)
    .padding(18)
    .backgroundColor(THEME.surface)
    .border({ width: 1, color: THEME.line })
    .borderRadius(THEME.card)
    .shadow(THEME.shadow)
    .alignItems(HorizontalAlign.Start)
  }
}

@Component
export struct ControlView {
  @Prop instrumentName: string = '';
  @Prop detail: InstrumentDetail | null = null;
  @StorageProp('networkOffline') networkOffline: boolean = false;
  @State busyDevice: string = '';
  @State modeError: string = '';
  @State autoBusy: boolean = false;
  @State autoNotice: string = '';
  onRequestModal: ModalRequest = () => {};
  onRefreshInstrument: () => void = () => {};

  private isOwner(): boolean {
    return (this.detail?.myRole ?? 'viewer') === 'owner';
  }

  private automationState(): AutomationState | undefined {
    return this.detail?.automation;
  }

  private melodyLabel(id: string): string {
    const found = BUZZER_MELODIES.find((m: MelodyOption) => m.id === id);
    return found !== undefined ? found.label : id;
  }

  private nextMelodyId(current: string): string {
    const idx: number = BUZZER_MELODIES.findIndex((m: MelodyOption) => m.id === current);
    const nextIdx: number = idx < 0 ? 0 : (idx + 1) % BUZZER_MELODIES.length;
    return BUZZER_MELODIES[nextIdx].id;
  }

  private async patchAuto(patch: AutomationConfigPatch, okText: string): Promise<void> {
    if (this.detail === null || !this.isOwner() || this.autoBusy) return;
    this.autoBusy = true;
    this.autoNotice = '';
    this.modeError = '';
    try {
      await updateAutomationConfig(this.detail.instrumentId, patch);
      this.autoNotice = okText;
      this.onRefreshInstrument();
    } catch (error) {
      this.modeError = error instanceof HttpClientError ? error.apiError.message : '更新智能联动策略失败';
    } finally {
      this.autoBusy = false;
    }
  }

  private toggleSchedule(auto: AutomationState, targetId: string): void {
    const next: ScheduleRule[] = auto.schedules.map((s: ScheduleRule): ScheduleRule => ({
      id: s.id,
      name: s.name,
      time: s.time,
      enabled: s.id === targetId ? !s.enabled : s.enabled,
      melody: s.melody,
      tts: s.tts,
      lightingOn: s.lightingOn
    }));
    const hit = auto.schedules.find((s: ScheduleRule) => s.id === targetId);
    this.patchAuto({ schedules: next }, `「${hit?.name ?? targetId}」已${hit?.enabled ? '停用' : '启用'}`);
  }

  private cycleScheduleMelody(auto: AutomationState, targetId: string): void {
    const next: ScheduleRule[] = auto.schedules.map((s: ScheduleRule): ScheduleRule => ({
      id: s.id,
      name: s.name,
      time: s.time,
      enabled: s.enabled,
      melody: s.id === targetId ? this.nextMelodyId(s.melody) : s.melody,
      tts: s.tts,
      lightingOn: s.lightingOn
    }));
    const updated = next.find((s: ScheduleRule) => s.id === targetId);
    this.patchAuto({ schedules: next }, `已切换曲目为「${this.melodyLabel(updated?.melody ?? '')}」`);
  }

  private confirmSimulate(scenario: string, label: string): void {
    if (this.detail === null || !this.isOwner() || this.autoBusy) return;
    const instId: number = this.detail.instrumentId;
    this.onRequestModal({
      title: `执行模拟演练：${label}？`,
      message: '将走真实后端规则引擎并向在线硬件下发联动指令（蜂鸣器/语音/抓拍/数字孪生设施变更），诊断卡片与日志均显式标注「模拟演练」。',
      confirmText: '立即演练',
      cancelText: '取消',
      tone: scenario === 'fire_estop' ? 'critical' : 'primary'
    }, () => { this.doSimulate(instId, scenario, label); });
  }

  private async doSimulate(instId: number, scenario: string, label: string): Promise<void> {
    this.autoBusy = true;
    this.autoNotice = '';
    this.modeError = '';
    try {
      await triggerSimulatedScenario(instId, { scenario });
      this.autoNotice = `演练已触发：${label}`;
      this.onRefreshInstrument();
    } catch (error) {
      this.modeError = error instanceof HttpClientError ? error.apiError.message : '演练触发失败';
    } finally {
      this.autoBusy = false;
    }
  }

  @Builder
  automationPanel(auto: AutomationState) {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Text('智能故障联动 · 定时作息 · 演练剧本').fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        HelpTip({
          title: '多源自动联动与作息调度',
          body: '• 仅拥有者 (Owner) 可修改自动化策略与发起演练，操作员/只读成员可查看；\n• P0 烟雾火情永远最高优先级并自动锁止主电闸；\n• 夜间安防（22:00-07:00）自动静默日常音乐并对异常扰动抓拍威慑。',
          onOpenModal: this.onRequestModal
        })
        Blank()
        Chip(this.isOwner() ? 'Owner 可配置' : '策略只读',
          this.isOwner() ? THEME.primary : THEME.secondary,
          this.isOwner() ? THEME.tint : THEME.muted)
      }.width('100%').alignItems(VerticalAlign.Center)

      if (this.autoNotice.length > 0) {
        Chip(this.autoNotice, THEME.safe, THEME.safeTint)
      }

      GridRow({ columns: { sm: 1, md: 3, lg: 3 }, gutter: 10,
        breakpoints: { value: ['0vp', '560vp', '820vp'], reference: BreakpointsReference.ComponentSize } }) {
        GridCol() {
          Row() {
            Text('多源自动联动').fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink).layoutWeight(1)
            Text(auto.autoLinkageEnabled ? '已开启' : '已暂停')
              .fontSize(12).fontWeight(FontWeight.Medium)
              .fontColor(auto.autoLinkageEnabled ? THEME.primary : THEME.secondary)
          }
          .width('100%').padding(12).borderRadius(13)
          .backgroundColor(auto.autoLinkageEnabled ? THEME.tint : THEME.canvas)
          .border({ width: 1, color: auto.autoLinkageEnabled ? '#93C5FD' : THEME.line })
          .onClick(() => {
            if (this.isOwner() && !this.autoBusy && !this.networkOffline) {
              this.patchAuto({ autoLinkageEnabled: !auto.autoLinkageEnabled },
                `多源自动联动已${auto.autoLinkageEnabled ? '关闭' : '开启'}`);
            }
          })
        }
        GridCol() {
          Row() {
            Text('夜间安防 (22-07点)').fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink).layoutWeight(1)
            Text(auto.nightGuardEnabled ? '已开启' : '已关闭')
              .fontSize(12).fontWeight(FontWeight.Medium)
              .fontColor(auto.nightGuardEnabled ? THEME.primary : THEME.secondary)
          }
          .width('100%').padding(12).borderRadius(13)
          .backgroundColor(auto.nightGuardEnabled ? THEME.tint : THEME.canvas)
          .border({ width: 1, color: auto.nightGuardEnabled ? '#93C5FD' : THEME.line })
          .onClick(() => {
            if (this.isOwner() && !this.autoBusy && !this.networkOffline) {
              this.patchAuto({ nightGuardEnabled: !auto.nightGuardEnabled },
                `夜间安防已${auto.nightGuardEnabled ? '关闭' : '开启'}`);
            }
          })
        }
        GridCol() {
          Row() {
            Text('定时曲库作息').fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink).layoutWeight(1)
            Text(auto.scheduleEnabled ? '已开启' : '已关闭')
              .fontSize(12).fontWeight(FontWeight.Medium)
              .fontColor(auto.scheduleEnabled ? THEME.primary : THEME.secondary)
          }
          .width('100%').padding(12).borderRadius(13)
          .backgroundColor(auto.scheduleEnabled ? THEME.tint : THEME.canvas)
          .border({ width: 1, color: auto.scheduleEnabled ? '#93C5FD' : THEME.line })
          .onClick(() => {
            if (this.isOwner() && !this.autoBusy && !this.networkOffline) {
              this.patchAuto({ scheduleEnabled: !auto.scheduleEnabled },
                `定时曲库作息已${auto.scheduleEnabled ? '关闭' : '开启'}`);
            }
          })
        }
      }.width('100%')

      Column({ space: 8 }) {
        ForEach(auto.schedules, (sch: ScheduleRule) => {
          Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center }) {
            Column({ space: 2 }) {
              Text(`${sch.time} · ${sch.name}`).fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(`曲目：${this.melodyLabel(sch.melody)}${sch.lightingOn === true ? ' · 开照明' : (sch.lightingOn === false ? ' · 关照明' : '')}`)
                .fontSize(11).fontColor(THEME.secondary)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            }.alignItems(HorizontalAlign.Start).margin({ right: 8, top: 2, bottom: 2 })

            Row({ space: 6 }) {
              if (this.isOwner()) {
                Button(`换歌 · ${this.melodyLabel(sch.melody)}`)
                  .height(30).fontSize(11).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                  .backgroundColor(THEME.surface).fontColor(THEME.ink).border({ width: 1, color: THEME.line })
                  .enabled(!this.autoBusy && !this.networkOffline)
                  .onClick(() => { this.cycleScheduleMelody(auto, sch.id); })
              }
              Button(sch.enabled ? '启用中' : '已停用')
                .height(30).fontSize(11).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                .backgroundColor(sch.enabled ? THEME.tint : THEME.muted)
                .fontColor(sch.enabled ? THEME.primary : THEME.secondary)
                .enabled(this.isOwner() && !this.autoBusy && !this.networkOffline)
                .onClick(() => { this.toggleSchedule(auto, sch.id); })
            }.margin({ top: 2, bottom: 2 })
          }.width('100%').padding(11).backgroundColor(THEME.canvas).borderRadius(13)
        }, (sch: ScheduleRule) => `${sch.id}:${sch.enabled}:${sch.melody}`)
      }.width('100%')

      if (this.isOwner()) {
        Column({ space: 8 }) {
          Text('答辩一键演练剧本（走真实硬件联动，日志标注 [模拟演练]）').fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
          Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
            Button('火情软急停').height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .margin({ right: 8, bottom: 6 }).backgroundColor(THEME.criticalTint).fontColor(THEME.critical)
              .enabled(!this.autoBusy && !this.networkOffline)
              .onClick(() => { this.confirmSimulate('fire_estop', '火情烟雾软急停'); })
            Button('高温自动制冷').height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .margin({ right: 8, bottom: 6 }).backgroundColor(THEME.tint).fontColor(THEME.primary)
              .enabled(!this.autoBusy && !this.networkOffline)
              .onClick(() => { this.confirmSimulate('temp_cooling', '高温自动开空调'); })
            Button('碰撞抓拍取证').height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .margin({ right: 8, bottom: 6 }).backgroundColor(THEME.warnTint).fontColor(THEME.warn)
              .enabled(!this.autoBusy && !this.networkOffline)
              .onClick(() => { this.confirmSimulate('impact_collision', '剧烈碰撞抓拍取证'); })
            Button('夜间安防威慑').height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .margin({ right: 8, bottom: 6 }).backgroundColor(THEME.muted).fontColor(THEME.ink)
              .enabled(!this.autoBusy && !this.networkOffline)
              .onClick(() => { this.confirmSimulate('night_intrusion', '夜间安防强光威慑'); })
            Button('一键恢复正常').height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .margin({ right: 8, bottom: 6 }).backgroundColor(THEME.safeTint).fontColor(THEME.safe)
              .enabled(!this.autoBusy && !this.networkOffline)
              .onClick(() => { this.confirmSimulate('clear_demo', '清除演练恢复正常'); })
          }.width('100%')
        }.width('100%').padding({ top: 10 }).borderWidth({ top: 1 }).borderColor(THEME.line).alignItems(HorizontalAlign.Start)
      }
    }
    .width('100%').padding(18).backgroundColor(THEME.surface)
    .border({ width: 1, color: THEME.line }).borderRadius(THEME.card).shadow(THEME.shadow)
    .alignItems(HorizontalAlign.Start)
  }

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

  @Builder
  nodeSectionHeader(node: InstrumentNode, title: string, icon: Resource) {
    Row({ space: 10 }) {
      Stack({ alignContent: Alignment.Center }) {
        SymbolGlyph(icon)
          .fontSize(16)
          .fontColor([node.status === 'online' ? THEME.primary : THEME.secondary])
      }.width(32).height(32).borderRadius(10).backgroundColor(node.status === 'online' ? THEME.tint : THEME.muted)

      Column({ space: 2 }) {
        Row({ space: 8 }) {
          Text(title).fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          Row({ space: 5 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(node.status === 'online' ? THEME.safe : THEME.quiet)
            Text(node.status === 'online' ? '在线' : '离线')
              .fontSize(11).fontWeight(FontWeight.Medium)
              .fontColor(node.status === 'online' ? THEME.safe : THEME.secondary)
          }.padding({ left: 8, right: 8, top: 2, bottom: 2 })
            .backgroundColor(node.status === 'online' ? THEME.safeTint : THEME.muted).borderRadius(THEME.pill)
        }.alignItems(VerticalAlign.Center)
        Text(node.deviceId).fontFamily('monospace').fontSize(11).fontColor(THEME.secondary)
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)

      // Inline compact AUTO / MANUAL segmented toggle (replaces bulky mode cards)
      Row({ space: 2 }) {
        Button('自动 AUTO').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(9)
          .backgroundColor(node.controlMode === 'auto' ? THEME.surface : Color.Transparent)
          .fontColor(node.controlMode === 'auto' ? THEME.primary : THEME.secondary)
          .enabled(!this.isReadOnly() && !this.networkOffline && this.busyDevice !== node.deviceId)
          .onClick(() => { this.confirmMode(node, 'auto'); })
        Button('手动 MANUAL').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(9)
          .backgroundColor(node.controlMode === 'manual' ? THEME.surface : Color.Transparent)
          .fontColor(node.controlMode === 'manual' ? THEME.warn : THEME.secondary)
          .enabled(!this.isReadOnly() && !this.networkOffline && this.busyDevice !== node.deviceId)
          .onClick(() => { this.confirmMode(node, 'manual'); })
      }.padding(3).backgroundColor(THEME.muted).borderRadius(12)
    }
    .width('100%')
    .padding({ left: 14, right: 14, top: 10, bottom: 10 })
    .backgroundColor(THEME.surface)
    .border({ width: 1, color: THEME.line })
    .borderRadius(16)
    .alignItems(VerticalAlign.Center)
  }

  @Builder
  stickyTopBar() {
    Row({ space: 12 }) {
      Column({ space: 2 }) {
        Row({ space: 8 }) {
          Text('远程控制').fontSize(22).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          HelpTip({
            title: '五态闭环控制与安全联锁',
            body: '• 每条指令分配唯一 cmdId 并严格经历「就绪 → 下发中 → 硬件已回执 / 失败 / 超时」，杜绝假控制；\n• 已终态指令受行锁保护，网络重传绝不覆写历史成功结果；\n• 自动模式 (AUTO) 下烟雾危急时板端会拒收远程误关（LOCAL_ALARM_ACTIVE）；\n• 手机节点开启声光警报会同步触发后置 LED 闪光灯爆闪与中文警报广播。',
            onOpenModal: this.onRequestModal
          })
        }.alignItems(VerticalAlign.Center)
        Text(`${this.instrumentName || '未选择仪器'} · 按物理节点分区路由执行器`)
          .fontSize(12).fontColor(THEME.secondary).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)

      Chip(roleLabel(this.detail?.myRole ?? 'viewer'), this.isReadOnly() ? THEME.secondary : THEME.primary,
        this.isReadOnly() ? THEME.muted : THEME.tint)

      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.arrow_clockwise'))
          .fontSize(17)
          .fontColor([THEME.primary])
      }
      .width(36).height(36).backgroundColor(THEME.tint)
      .enabled(!this.networkOffline).onClick(() => { this.onRefreshInstrument(); })
    }
    .width('100%')
    .padding({ left: 22, right: 22, top: 12, bottom: 12 })
    .backgroundColor('#F7FFFFFF')
    .borderWidth({ bottom: 1 })
    .borderColor(THEME.line)
    .alignItems(VerticalAlign.Center)
  }

  build() {
    Column() {
      this.stickyTopBar()

      Scroll() {
        Column({ space: 18 }) {
          if (this.isReadOnly() && this.detail !== null) {
            Text('当前账号在该仪器上为只读权限（Viewer），不能切换模式或下发控制指令。')
              .fontSize(13).fontColor(THEME.critical).width('100%')
              .padding(12).backgroundColor(THEME.criticalTint).borderRadius(12)
          }

          if (this.modeError.length > 0) {
            Text(this.modeError).fontSize(13).fontColor(THEME.critical).width('100%')
              .padding(12).backgroundColor(THEME.criticalTint).borderRadius(12)
          }

          if (this.nodes().length === 0) {
            Column({ space: 8 }) {
              SymbolGlyph($r('sys.symbol.dot_radiowaves_left_and_right'))
                .fontSize(32).fontColor([THEME.quiet])
              Text('当前仪器尚未绑定任何执行节点').fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Text('请先在「实验室概览 → 硬件管理」绑定环境盒或手机节点。').fontSize(13).fontColor(THEME.secondary)
            }.width('100%').padding(36).backgroundColor(THEME.surface).borderRadius(THEME.card)
              .border({ width: 1, color: THEME.line })
          } else {
            // Section 1: Hi3861 Environment Box (uniform 2-col row)
            if (this.envNode() !== undefined) {
              Column({ space: 12 }) {
                this.nodeSectionHeader(this.envNode()!, '机箱环境盒 (Hi3861)', $r('sys.symbol.dot_radiowaves_left_and_right'))
                GridRow({ columns: { sm: 1, md: 2, lg: 2 }, gutter: 14,
                  breakpoints: { value: ['0vp', '560vp', '820vp'], reference: BreakpointsReference.ComponentSize } }) {
                  GridCol() {
                    ActuatorTile({
                      deviceId: this.envNode()?.deviceId ?? '',
                      nodeLabel: '环境盒 Hi3861',
                      actuator: 'buzzer',
                      title: 'PWM0 声光蜂鸣器',
                      subtitle: '物理蜂鸣告警 · 自动模式安全联锁',
                      readOnly: this.isReadOnly(),
                      onRequestModal: this.onRequestModal
                    })
                  }.transition(tabPageTransition())
                  GridCol() {
                    ActuatorTile({
                      deviceId: this.envNode()?.deviceId ?? '',
                      nodeLabel: '环境盒 Hi3861',
                      actuator: 'oled_msg',
                      title: '0.96 寸 OLED 屏显',
                      subtitle: 'I2C0 实时刷新板载状态标语',
                      readOnly: this.isReadOnly(),
                      onRequestModal: this.onRequestModal
                    })
                  }.transition(tabPageTransition())
                }.width('100%')
              }.width('100%')
            }

            // Section 2: Mobile MEMS Edge Node (uniform 2/3-col grid)
            if (this.phoneNode() !== undefined) {
              Column({ space: 12 }) {
                this.nodeSectionHeader(this.phoneNode()!, '声振边缘节点 (手机 MEMS)', $r('sys.symbol.waveform'))
                GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 14,
                  breakpoints: { value: ['0vp', '560vp', '920vp'], reference: BreakpointsReference.ComponentSize } }) {
                  GridCol() {
                    ActuatorTile({
                      deviceId: this.phoneNode()?.deviceId ?? '',
                      nodeLabel: '手机声振节点',
                      actuator: 'alarm_strobe',
                      title: '声光 + LED 闪光灯警报',
                      subtitle: '红蓝爆闪 + 后置手电筒 + 警报音',
                      readOnly: this.isReadOnly(),
                      onRequestModal: this.onRequestModal
                    })
                  }.transition(tabPageTransition())
                  GridCol() {
                    ActuatorTile({
                      deviceId: this.phoneNode()?.deviceId ?? '',
                      nodeLabel: '手机声振节点',
                      actuator: 'voice_tts',
                      title: '现场中文语音喊话 (TTS)',
                      subtitle: '大喇叭实时念出文字 · 自动防啸叫',
                      readOnly: this.isReadOnly(),
                      onRequestModal: this.onRequestModal
                    })
                  }.transition(tabPageTransition())
                  GridCol() {
                    ActuatorTile({
                      deviceId: this.phoneNode()?.deviceId ?? '',
                      nodeLabel: '手机声振节点',
                      actuator: 'oled_msg',
                      title: '移动端现场警示牌',
                      subtitle: '在传感手机主屏置顶显示警示文字',
                      readOnly: this.isReadOnly(),
                      onRequestModal: this.onRequestModal
                    })
                  }.transition(tabPageTransition())
                }.width('100%')
              }.width('100%')
            }

            if (this.automationState() !== undefined) {
              this.automationPanel(this.automationState()!)
            }
          }
        }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
      }.layoutWeight(1).width('100%').align(Alignment.Top)
    }.width('100%').height('100%')
  }
}
