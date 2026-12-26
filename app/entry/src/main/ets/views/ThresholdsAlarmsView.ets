import { Threshold, ThresholdUpdate, Alarm, InstrumentDetail, InstrumentNode } from '../models/types';
import { fetchThresholds, updateThreshold, fetchAlarms, ackAlarm, resolveAlarm, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { THEME, Chip, sensorName, nodeKindLabel, roleLabel } from '../common/theme';
import { HelpTip } from '../components/HelpTip';
import { ModalRequest } from '../components/SmartModal';
import { modalBackdropTransition, modalCardTransition } from '../common/motion';

interface BoundThreshold {
  deviceId: string;
  nodeLabel: string;
  rule: Threshold;
}

@Component
export struct ThresholdsAlarmsView {
  @Prop @Watch('contextChanged') instrumentId: number = -1;
  @Prop instrumentName: string = '';
  @Prop @Watch('contextChanged') detail: InstrumentDetail | null = null;
  @Prop rulesFirst: boolean = false;
  onUpdate: () => void = () => {};
  onOpenModal: ModalRequest = () => {};
  @State thresholds: BoundThreshold[] = [];
  @State alarms: Alarm[] = [];
  @State filter: string = 'all';
  @State message: string = '';
  @State failed: boolean = false;
  @State busy: boolean = false;
  @State editKey: string = '';
  @State low: string = '';
  @State high: string = '';
  @State band: string = '';
  @State active: boolean = true;
  @State validation: string = '';
  @State split: boolean = false;
  @State selectedAlarm: Alarm | null = null;
  private contextSig: string = '';
  private contextGen: number = 0;
  private loadGen: number = 0;

  aboutToAppear(): void {
    this.load(true);
  }

  contextChanged(): void {
    this.load(false);
  }

  private nodes(): InstrumentNode[] {
    return this.detail !== null && this.detail.instrumentId === this.instrumentId ? this.detail.nodes : [];
  }

  private isReadOnly(): boolean {
    return (this.detail?.myRole ?? 'viewer') === 'viewer';
  }

  private thresholdRangeText(alarm: Alarm): string {
    const lo: number | null = alarm.thresholdLow !== undefined ? alarm.thresholdLow : null;
    const hi: number | null = alarm.thresholdHigh !== undefined ? alarm.thresholdHigh : null;
    if (lo === null && hi === null) return '未配置限值';
    if (lo !== null && hi !== null) return `${lo} ~ ${hi}`;
    if (hi !== null) return `上限 ≤ ${hi}`;
    return `下限 ≥ ${lo}`;
  }

  private async load(force: boolean): Promise<void> {
    const list: InstrumentNode[] = this.nodes();
    const sig: string = `${this.instrumentId}:${list.map((n: InstrumentNode) => n.nodeKind + ':' + n.deviceId).sort().join(',')}`;
    if (sig !== this.contextSig) {
      this.contextSig = sig;
      this.contextGen++;
      this.editKey = '';
      this.low = '';
      this.high = '';
      this.band = '';
      this.active = true;
      this.validation = '';
      this.selectedAlarm = null;
      this.message = '';
      this.failed = false;
      this.thresholds = [];
      this.alarms = [];
    } else if (!force) {
      return;
    }
    const gen: number = ++this.loadGen;
    if (list.length === 0) {
      this.busy = false;
      return;
    }
    this.busy = true;
    this.failed = false;
    try {
      const mergedAlarms: Alarm[] = [];
      const mergedRules: BoundThreshold[] = [];
      for (let i = 0; i < list.length; i++) {
        const node: InstrumentNode = list[i];
        const aRes = await fetchAlarms(node.deviceId, this.filter === 'all' ? undefined : this.filter);
        if (gen !== this.loadGen) return;
        const tRes = await fetchThresholds(node.deviceId);
        if (gen !== this.loadGen) return;
        const aList: Alarm[] = aRes.data ?? [];
        const tList: Threshold[] = tRes.data ?? [];
        for (let j = 0; j < aList.length; j++) mergedAlarms.push(aList[j]);
        const nLabel: string = nodeKindLabel(node.nodeKind);
        for (let k = 0; k < tList.length; k++) {
          mergedRules.push({ deviceId: node.deviceId, nodeLabel: nLabel, rule: tList[k] });
        }
      }
      mergedAlarms.sort((a: Alarm, b: Alarm) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
      this.alarms = mergedAlarms;
      this.thresholds = mergedRules;
      if (this.selectedAlarm !== null) {
        const found: Alarm | undefined = mergedAlarms.find((a: Alarm) => a.alarmId === this.selectedAlarm?.alarmId);
        if (found !== undefined) this.selectedAlarm = found;
      }
      this.onUpdate();
    } catch (error) {
      if (gen !== this.loadGen) return;
      this.message = '同步失败，请检查服务器连接';
      this.failed = true;
    } finally {
      if (gen === this.loadGen) this.busy = false;
    }
  }

  private async ack(id: number): Promise<void> {
    if (this.isReadOnly()) return;
    const context: number = this.contextGen;
    this.busy = true;
    try {
      await ackAlarm(id);
      if (context !== this.contextGen) return;
      await this.load(true);
      if (context !== this.contextGen) return;
      if (!this.failed) this.message = '告警 #' + id + ' 已确认，首页红标已清除';
    } catch (error) {
      if (context !== this.contextGen) return;
      this.message = error instanceof HttpClientError ? error.apiError.message : '确认失败，请刷新后重试';
      this.failed = true;
    } finally {
      if (context === this.contextGen) this.busy = false;
    }
  }

  private confirmResolve(alarm: Alarm): void {
    if (this.isReadOnly() || this.busy) return;
    const context: number = this.contextGen;
    this.onOpenModal({
      title: `手动解除告警 #${alarm.alarmId}？`,
      message: `${sensorName(alarm.sensorKey)} (${alarm.deviceId})\n解除后告警立即归档为「已恢复」，若节点后续仍持续超限将重新触发。`,
      confirmText: '确认解除',
      cancelText: '取消',
      tone: 'primary'
    }, () => { if (context === this.contextGen) this.doResolve(alarm.alarmId); });
  }

  private async doResolve(id: number): Promise<void> {
    if (this.isReadOnly()) return;
    const context: number = this.contextGen;
    this.busy = true;
    try {
      await resolveAlarm(id);
      if (context !== this.contextGen) return;
      if (this.selectedAlarm?.alarmId === id) this.selectedAlarm = null;
      await this.load(true);
      if (context !== this.contextGen) return;
      if (!this.failed) this.message = '告警 #' + id + ' 已手动解除';
    } catch (error) {
      if (context !== this.contextGen) return;
      this.message = error instanceof HttpClientError ? error.apiError.message : '解除失败，请刷新后重试';
      this.failed = true;
    } finally {
      if (context === this.contextGen) this.busy = false;
    }
  }

  private edit(item: BoundThreshold): void {
    if (this.isReadOnly()) return;
    this.low = String(item.rule.lowValue ?? '');
    this.high = String(item.rule.highValue ?? '');
    this.band = String(item.rule.hysteresis);
    this.active = item.rule.enabled;
    this.validation = '';
    this.editKey = `${item.deviceId}:${item.rule.sensorKey}`;
  }

  private async save(item: BoundThreshold): Promise<void> {
    if (this.isReadOnly()) return;
    const lowVal: number | null = this.low.trim() ? Number(this.low) : null;
    const highVal: number | null = this.high.trim() ? Number(this.high) : null;
    const bandVal: number = Number(this.band);
    if ((lowVal !== null && !Number.isFinite(lowVal)) || (highVal !== null && !Number.isFinite(highVal)) ||
      !this.band.trim() || !Number.isFinite(bandVal) || bandVal < 0) {
      this.validation = '请输入有效数值，回差不能为负';
      return;
    }
    if (lowVal !== null && highVal !== null && lowVal >= highVal) {
      this.validation = '上限必须大于下限';
      return;
    }
    if (this.active && lowVal === null && highVal === null) {
      this.validation = '启用时请至少设置一个限值';
      return;
    }
    const payload: ThresholdUpdate = {
      lowValue: lowVal,
      highValue: highVal,
      hysteresis: bandVal,
      debounceSamples: item.rule.debounceSamples,
      cooldownSeconds: item.rule.cooldownSeconds,
      enabled: this.active
    };
    const context: number = this.contextGen;
    this.busy = true;
    try {
      const result = await updateThreshold(item.deviceId, item.rule.sensorKey, payload);
      if (context !== this.contextGen) return;
      this.editKey = '';
      await this.load(true);
      if (context !== this.contextGen) return;
      if (!this.failed) this.message = `规则已保存 · ${item.deviceId} v${result.data?.version ?? '--'}`;
    } catch (error) {
      if (context !== this.contextGen) return;
      this.validation = error instanceof HttpClientError ? error.apiError.message : '保存失败，请重试';
    } finally {
      if (context === this.contextGen) this.busy = false;
    }
  }

  private label(state: string): string {
    if (state === 'open') return '活跃未处理';
    if (state === 'acked') return '已确认处置';
    if (state === 'resolved') return '已自动恢复';
    return '全部';
  }

  private shortLabel(state: string): string {
    if (state === 'open') return '活跃';
    if (state === 'acked') return '已确认';
    if (state === 'resolved') return '已恢复';
    return '全部';
  }

  private color(state: string): string {
    if (state === 'open') return THEME.critical;
    return state === 'acked' ? THEME.warn : THEME.safe;
  }

  @Builder
  field(name: string, value: string, change: (v: string) => void) {
    Row() {
      Text(name).fontSize(13).fontColor(THEME.secondary).width(64)
      TextInput({ text: value, placeholder: '未设置' }).type(InputType.Normal).height(44)
        .fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.surface).borderRadius(THEME.inner)
        .layoutWeight(1).onChange(change)
    }.width('100%')
  }

  @Builder
  editor(item: BoundThreshold) {
    Column({ space: 10 }) {
      this.field('下限', this.low, (v: string) => { this.low = v; })
      this.field('上限', this.high, (v: string) => { this.high = v; })
      this.field('回差', this.band, (v: string) => { this.band = v; })
      Row() {
        Text('启用告警').fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.active }).selectedColor(THEME.primary)
          .onChange((v: boolean) => { this.active = v; })
      }.width('100%')
      if (this.validation.length > 0) {
        Text(this.validation).fontSize(13).fontColor(THEME.critical)
      }
      Row({ space: 10 }) {
        Button('取消').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).layoutWeight(1)
          .onClick(() => { this.editKey = ''; })
        Button('保存').height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary).layoutWeight(1)
          .onClick(() => { this.save(item); })
      }.width('100%')
    }.width('100%').padding(14).borderRadius(THEME.inner).backgroundColor(THEME.muted).enabled(!this.busy)
  }

  @Builder
  rules() {
    Column({ space: 12 }) {
      Text('仪器阈值规则（跨节点聚合）').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).height(44)
      if (this.thresholds.length === 0 && !this.busy && !this.failed) {
        Text('暂无绑定节点或阈值规则').fontSize(13).fontColor(THEME.secondary)
      }
      ForEach(this.thresholds, (item: BoundThreshold) => {
        Column({ space: 12 }) {
          Row({ space: 8 }) {
            Row().width(8).height(8).borderRadius(4).backgroundColor(item.rule.enabled ? THEME.safe : THEME.quiet)
            Text(sensorName(item.rule.sensorKey)).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Chip(item.nodeLabel, THEME.secondary, THEME.muted)
            Chip('v' + item.rule.version, THEME.secondary, THEME.muted)
            Blank()
            if (!this.isReadOnly()) {
              Button('编辑').height(36).fontSize(13).fontColor(THEME.primary).backgroundColor(THEME.tint)
                .enabled(!this.busy && this.editKey.length === 0).onClick(() => { this.edit(item); })
            }
          }.width('100%')
          Row({ space: 8 }) {
            Chip('下限 ' + (item.rule.lowValue ?? '—'), THEME.primary, THEME.tint)
            Chip('上限 ' + (item.rule.highValue ?? '—'), THEME.primary, THEME.tint)
          }
          Text(`${item.deviceId}  ·  ${item.rule.enabled ? '已启用' : '已停用'}  ·  回差 ${item.rule.hysteresis}`)
            .fontSize(13).fontColor(THEME.secondary)
          if (this.editKey === `${item.deviceId}:${item.rule.sensorKey}`) {
            this.editor(item)
          }
        }.width('100%').padding(20).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
          .borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
      }, (item: BoundThreshold) => `${item.deviceId}:${item.rule.sensorKey}:${item.rule.version}`)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  center() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Text(`告警记录（${this.alarms.length}）`).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Blank()
        Chip(this.shortLabel(this.filter), THEME.primary, THEME.tint)
      }.width('100%').height(36)
      if (this.alarms.length === 0 && !this.failed) {
        Text(this.busy ? '正在同步…' : '当前筛选下暂无告警').fontSize(13).fontColor(THEME.secondary)
          .textAlign(TextAlign.Center).width('100%').padding(24).backgroundColor(THEME.surface)
          .borderRadius(THEME.card).shadow(THEME.shadow)
      }
      ForEach(this.alarms, (alarm: Alarm) => {
        Column({ space: 10 }) {
          Row({ space: 8 }) {
            Text(sensorName(alarm.sensorKey)).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Chip(alarm.severity.toUpperCase(), alarm.severity === 'critical' ? THEME.critical : THEME.warn,
              alarm.severity === 'critical' ? THEME.criticalTint : THEME.warnTint)
            Chip(alarm.deviceId, THEME.secondary, THEME.muted)
            Blank()
            Text(this.shortLabel(alarm.state)).fontSize(13).fontColor(this.color(alarm.state))
            Chip('×' + alarm.occurrenceCount, this.color(alarm.state), THEME.muted)
          }.width('100%')
          Text(alarm.message).fontSize(15).fontColor(THEME.ink)
          Text(`触发值 ${alarm.triggerValue}  ·  阈值 ${this.thresholdRangeText(alarm)}  ·  点击查看详情 ›`)
            .fontSize(13).fontColor(THEME.secondary)
          Divider().color(THEME.line)
          Row({ space: 8 }) {
            Text('最近  ' + formatBeijingTime(alarm.lastSeenAt)).fontSize(12).fontColor(THEME.secondary).layoutWeight(1)
            if (alarm.state === 'open' && !this.isReadOnly()) {
              Button('确认 Ack').height(34).fontSize(13).fontColor(THEME.primary).backgroundColor(THEME.tint)
                .enabled(!this.busy).onClick(() => { this.ack(alarm.alarmId); })
            }
            if ((alarm.state === 'open' || alarm.state === 'acked') && !this.isReadOnly()) {
              Button('手动解除').height(34).fontSize(13).fontColor(THEME.safe).backgroundColor(THEME.safeTint)
                .enabled(!this.busy).onClick(() => { this.confirmResolve(alarm); })
            }
          }.width('100%')
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start).borderWidth({ left: 4 }).borderColor(this.color(alarm.state))
          .onClick(() => { this.selectedAlarm = alarm; })
      }, (alarm: Alarm) => `${alarm.alarmId}:${alarm.state}:${alarm.occurrenceCount}`)
    }.width('100%')
  }

  @Builder
  alarmDetailModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.selectedAlarm = null; })
      Column({ space: 12 }) {
        Row().width(36).height(5).borderRadius(THEME.pill)
          .backgroundColor(this.selectedAlarm?.severity === 'critical' ? THEME.critical : THEME.warn)
        Row() {
          Text(`告警详情 #${this.selectedAlarm?.alarmId ?? ''}`).fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
          Chip((this.selectedAlarm?.severity ?? '').toUpperCase(),
            this.selectedAlarm?.severity === 'critical' ? THEME.critical : THEME.warn,
            this.selectedAlarm?.severity === 'critical' ? THEME.criticalTint : THEME.warnTint)
        }.width('100%')
        Text(this.selectedAlarm?.message ?? '').fontSize(15).fontColor(THEME.ink)
        Row({ space: 8 }) {
          Column({ space: 4 }) {
            Text('触发值').fontSize(11).fontColor(THEME.secondary)
            Text(String(this.selectedAlarm?.triggerValue ?? '--')).fontSize(18).fontWeight(FontWeight.Bold).fontColor(THEME.critical)
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
          Column({ space: 4 }) {
            Text('生效阈值').fontSize(11).fontColor(THEME.secondary)
            Text(this.selectedAlarm !== null ? this.thresholdRangeText(this.selectedAlarm) : '--').fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
          Column({ space: 4 }) {
            Text('处置状态').fontSize(11).fontColor(THEME.secondary)
            Text(this.label(this.selectedAlarm?.state ?? '')).fontSize(13).fontWeight(FontWeight.Bold).fontColor(this.color(this.selectedAlarm?.state ?? ''))
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
        }.width('100%')
        Column({ space: 6 }) {
          Text(`所属节点：${this.selectedAlarm?.deviceName || nodeKindLabel(this.selectedAlarm?.nodeKind)} (${this.selectedAlarm?.deviceId ?? ''})`).fontSize(12).fontColor(THEME.ink)
          Text(`传感器与阈值版本：${sensorName(this.selectedAlarm?.sensorKey ?? '')} · v${this.selectedAlarm?.thresholdVersion ?? 1}`).fontSize(12).fontColor(THEME.secondary)
          Text(`累计触发：${this.selectedAlarm?.occurrenceCount ?? 1} 次`).fontSize(12).fontColor(THEME.secondary)
          Text(`sampleId：${this.selectedAlarm?.sampleId || '--'}`).fontFamily('monospace').fontSize(11).fontColor(THEME.secondary)
          Text(`首次触发：${formatBeijingTime(this.selectedAlarm?.openedAt ?? null)}`).fontSize(12).fontColor(THEME.secondary)
          Text(`最近持续：${formatBeijingTime(this.selectedAlarm?.lastSeenAt ?? null)}`).fontSize(12).fontColor(THEME.secondary)
          if (this.selectedAlarm?.closedAt) {
            Text(`恢复时间：${formatBeijingTime(this.selectedAlarm?.closedAt ?? null)}`).fontSize(12).fontColor(THEME.safe)
          }
        }.width('100%').padding(14).backgroundColor(THEME.muted).borderRadius(14).alignItems(HorizontalAlign.Start)
        Row({ space: 10 }) {
          Button('关闭').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.selectedAlarm = null; })
          if (this.selectedAlarm?.state === 'open' && !this.isReadOnly()) {
            Button(this.busy ? '处理中…' : '确认 Ack').layoutWeight(1).height(44).borderRadius(THEME.pill)
              .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.busy)
              .onClick(() => {
                if (this.selectedAlarm !== null) this.ack(this.selectedAlarm.alarmId);
              })
          }
          if ((this.selectedAlarm?.state === 'open' || this.selectedAlarm?.state === 'acked') && !this.isReadOnly()) {
            Button('手动解除').layoutWeight(1).height(44).borderRadius(THEME.pill)
              .backgroundColor(THEME.safeTint).fontColor(THEME.safe).enabled(!this.busy)
              .onClick(() => {
                if (this.selectedAlarm !== null) this.confirmResolve(this.selectedAlarm);
              })
          }
        }.width('100%')
      }.width('92%').constraintSize({ maxWidth: 480 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  stickyTopBar() {
    Row({ space: 12 }) {
      Column({ space: 2 }) {
        Row({ space: 8 }) {
          Text('阈值与告警').fontSize(22).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          HelpTip({
            title: '连续防抖、回差与冷却规则',
            body: '• 连续防抖：仅当最近连续 N 次有效读数全部超限时才触发告警，自动过滤预热/无效采样与偶发毛刺；\n• 回差恢复：读数须回落至「上限 - 回差」以下才自动恢复，防止边界来回抖动；\n• 冷却防刷屏：告警恢复后冷却期内不重复开启同类告警；\n• 每次保存版本号递增，设备重连时中台自动下发最新规则。',
            onOpenModal: this.onOpenModal
          })
        }.alignItems(VerticalAlign.Center)
        Text(`${this.instrumentName || '未选择仪器'} · ${roleLabel(this.detail?.myRole ?? 'viewer')} · 北京时间`)
          .fontSize(12).fontColor(THEME.secondary).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)

      Row({ space: 2 }) {
        ForEach(['all', 'open', 'acked', 'resolved'], (key: string) => {
          Button(this.shortLabel(key)).height(32).padding({ left: 10, right: 10 }).fontSize(12).borderRadius(10)
            .backgroundColor(this.filter === key ? THEME.surface : Color.Transparent)
            .fontColor(this.filter === key ? THEME.ink : THEME.secondary)
            .onClick(() => {
              if (this.filter !== key) {
                this.filter = key;
                this.alarms = [];
                this.load(true);
              }
            })
        })
      }.padding(3).backgroundColor(THEME.muted).borderRadius(13).enabled(!this.busy)

      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.arrow_clockwise'))
          .fontSize(17)
          .fontColor([THEME.primary])
      }
      .width(36).height(36).backgroundColor(THEME.tint)
      .enabled(!this.busy && this.editKey.length === 0).onClick(() => { this.load(true); })
    }
    .width('100%')
    .padding({ left: 22, right: 22, top: 12, bottom: 12 })
    .backgroundColor('#F7FFFFFF')
    .borderWidth({ bottom: 1 })
    .borderColor(THEME.line)
    .alignItems(VerticalAlign.Center)
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        this.stickyTopBar()
        Scroll() {
          Column({ space: 16 }) {
            if (this.message.length > 0) {
              Chip(this.message, this.failed ? THEME.critical : THEME.safe, this.failed ? THEME.criticalTint : THEME.safeTint)
            }
            GridRow({ columns: { sm: 1, lg: 2 }, gutter: 18,
              breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
              GridCol({ order: this.split || this.rulesFirst ? 0 : 1 }) { this.rules() }
              GridCol({ order: this.split || this.rulesFirst ? 1 : 0 }) { this.center() }
            }.width('100%').onAreaChange((_old: Area, area: Area) => { this.split = Number(area.width) >= 760; })
          }.width('100%').padding(20)
        }.layoutWeight(1).width('100%').align(Alignment.Top)
      }.width('100%').height('100%')

      if (this.selectedAlarm !== null) {
        this.alarmDetailModal()
      }
    }.width('100%').height('100%')
  }
}
