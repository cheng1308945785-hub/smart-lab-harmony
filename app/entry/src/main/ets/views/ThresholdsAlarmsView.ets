import { Threshold, ThresholdUpdate, Alarm, InstrumentDetail, InstrumentNode } from '../models/types';
import { fetchThresholds, updateThreshold, fetchAlarms, ackAlarm, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { THEME, Chip, sensorName, nodeKindLabel, roleLabel } from '../common/theme';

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
  private lastSig: string = '';

  aboutToAppear(): void {
    this.load(true);
  }

  contextChanged(): void {
    this.load(false);
  }

  private nodes(): InstrumentNode[] {
    return this.detail !== null ? this.detail.nodes : [];
  }

  private isReadOnly(): boolean {
    return (this.detail?.myRole ?? 'viewer') === 'viewer';
  }

  private async load(force: boolean): Promise<void> {
    const list: InstrumentNode[] = this.nodes();
    const sig: string = `${this.instrumentId}:${this.filter}:${list.map((n: InstrumentNode) => n.deviceId).join(',')}`;
    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;
    if (list.length === 0) {
      this.thresholds = [];
      this.alarms = [];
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
        const tRes = await fetchThresholds(node.deviceId);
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
      this.onUpdate();
    } catch (error) {
      this.message = '同步失败，请检查服务器连接';
      this.failed = true;
    } finally {
      this.busy = false;
    }
  }

  private async ack(id: number): Promise<void> {
    if (this.isReadOnly()) return;
    this.busy = true;
    try {
      await ackAlarm(id);
      await this.load(true);
      if (!this.failed) this.message = '告警 #' + id + ' 已确认';
    } catch (error) {
      this.message = error instanceof HttpClientError ? error.apiError.message : '确认失败，请刷新后重试';
      this.failed = true;
    } finally {
      this.busy = false;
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
    this.busy = true;
    try {
      const result = await updateThreshold(item.deviceId, item.rule.sensorKey, payload);
      this.editKey = '';
      await this.load(true);
      if (!this.failed) this.message = `规则已保存 · ${item.deviceId} v${result.data?.version ?? '--'}`;
    } catch (error) {
      this.validation = error instanceof HttpClientError ? error.apiError.message : '保存失败，请重试';
    } finally {
      this.busy = false;
    }
  }

  private label(state: string): string {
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
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
      }, (item: BoundThreshold) => `${item.deviceId}:${item.rule.sensorKey}:${item.rule.version}`)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  center() {
    Column({ space: 12 }) {
      Row() {
        ForEach(['all', 'open', 'acked', 'resolved'], (key: string) => {
          Button(this.label(key)).layoutWeight(1).height(36).padding(0).fontSize(13).borderRadius(11)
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
      }.width('100%').padding(4).backgroundColor(THEME.line).borderRadius(THEME.inner).enabled(!this.busy)
      if (this.alarms.length === 0 && !this.failed) {
        Text(this.busy ? '正在同步…' : '当前筛选下暂无告警').fontSize(13).fontColor(THEME.secondary)
          .textAlign(TextAlign.Center).width('100%').padding(20).backgroundColor(THEME.surface)
          .borderRadius(THEME.card).shadow(THEME.shadow)
      }
      ForEach(this.alarms, (alarm: Alarm) => {
        Column({ space: 10 }) {
          Row({ space: 8 }) {
            Text(sensorName(alarm.sensorKey)).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Chip(alarm.deviceId, THEME.secondary, THEME.muted)
            Blank()
            Text(this.label(alarm.state)).fontSize(13).fontColor(this.color(alarm.state))
            Chip('×' + alarm.occurrenceCount, this.color(alarm.state), THEME.muted)
          }.width('100%')
          Text(alarm.message).fontSize(15).fontColor(THEME.ink)
          Text(alarm.severity.toUpperCase() + '   ·   触发值 ' + alarm.triggerValue).fontSize(13).fontColor(THEME.secondary)
          Divider().color(THEME.line)
          Text('首次  ' + formatBeijingTime(alarm.openedAt)).fontSize(13).fontColor(THEME.secondary)
          Text('最近  ' + formatBeijingTime(alarm.lastSeenAt)).fontSize(13).fontColor(THEME.secondary)
          if (alarm.closedAt) {
            Text('恢复  ' + formatBeijingTime(alarm.closedAt)).fontSize(13).fontColor(THEME.secondary)
          }
          if (alarm.state === 'open' && !this.isReadOnly()) {
            Button('确认 Ack').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint)
              .enabled(!this.busy).onClick(() => { this.ack(alarm.alarmId); })
          }
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start).borderWidth({ left: 4 }).borderColor(this.color(alarm.state))
      }, (alarm: Alarm) => `${alarm.alarmId}:${alarm.state}:${alarm.occurrenceCount}`)
    }.width('100%')
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Column({ space: 5 }) {
            Text('告警中心').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text(`${this.instrumentName || '未选择仪器'}  ·  ${roleLabel(this.detail?.myRole ?? 'viewer')}  ·  北京时间`)
              .fontSize(13).fontColor(THEME.secondary)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Button('刷新').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint)
            .enabled(!this.busy && this.editKey.length === 0).onClick(() => { this.load(true); })
        }.width('100%')
        if (this.message.length > 0) {
          Chip(this.message, this.failed ? THEME.critical : THEME.safe, this.failed ? THEME.criticalTint : THEME.safeTint)
        }
        GridRow({ columns: { sm: 1, lg: 2 }, gutter: 18,
          breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
          GridCol({ order: this.split || this.rulesFirst ? 0 : 1 }) { this.rules() }
          GridCol({ order: this.split || this.rulesFirst ? 1 : 0 }) { this.center() }
        }.width('100%').onAreaChange((_old: Area, area: Area) => { this.split = Number(area.width) >= 760; })
      }.width('100%').padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
  }
}
