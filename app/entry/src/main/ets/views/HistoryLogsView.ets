import { TelemetryPoint, DailyTelemetry, EventLog, InstrumentDetail, InstrumentNode } from '../models/types';
import { fetchHistory, fetchDailyTelemetry, fetchEvents, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { THEME, Chip, sensorName, qualityLabel } from '../common/theme';
import { HelpTip } from '../components/HelpTip';
import { ModalRequest } from '../components/SmartModal';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface StatCell {
  label: string;
  value: string;
  accent: string;
}

const SENSOR_KEYS: string[] = ['temp', 'humi', 'smoke', 'vib', 'noise'];

@Component
export struct HistoryLogsView {
  @Prop @Watch('contextChanged') instrumentId: number = -1;
  @Prop instrumentName: string = '';
  @Prop @Watch('contextChanged') detail: InstrumentDetail | null = null;
  @Prop @Watch('auditPropChanged') audit: boolean = false;
  @Prop @Watch('initialSensorChanged') initialSensor: string = '';
  onOpenModal: ModalRequest = () => {};
  @State tab: string = 'sensor';
  @State sensor: string = 'temp';
  @State points: TelemetryPoint[] = [];
  @State daily: DailyTelemetry[] = [];
  @State events: EventLog[] = [];
  @State loading: boolean = false;
  @State error: string = '';
  private loadSeq: number = 0;
  private lastSig: string = '';

  aboutToAppear(): void {
    this.tab = this.audit ? 'events' : 'sensor';
    if (this.initialSensor.length > 0 && SENSOR_KEYS.includes(this.initialSensor)) {
      this.sensor = this.initialSensor;
    }
    this.load(true);
  }

  initialSensorChanged(): void {
    if (this.initialSensor.length > 0 && SENSOR_KEYS.includes(this.initialSensor)) {
      this.sensor = this.initialSensor;
      this.tab = 'sensor';
      this.load(true);
    }
  }

  contextChanged(): void {
    this.load(false);
  }

  auditPropChanged(): void {
    this.tab = this.audit ? 'events' : 'sensor';
    this.load(true);
  }

  private nodes(): InstrumentNode[] {
    return this.detail !== null ? this.detail.nodes : [];
  }

  private targetDeviceId(): string {
    const list: InstrumentNode[] = this.nodes();
    const envNode: InstrumentNode | undefined = list.find((n: InstrumentNode) => n.nodeKind === 'hi3861');
    const phoneNode: InstrumentNode | undefined = list.find((n: InstrumentNode) => n.nodeKind === 'phone');
    if (this.sensor === 'vib' || this.sensor === 'noise') {
      return phoneNode?.deviceId ?? envNode?.deviceId ?? '';
    }
    return envNode?.deviceId ?? phoneNode?.deviceId ?? '';
  }

  private formatMetric(value: number): string {
    if (this.sensor === 'vib') return value.toFixed(2);
    return (this.sensor === 'temp' || this.sensor === 'humi') ? value.toFixed(1) : String(Math.round(value));
  }

  private stats(): StatCell[] {
    if (this.points.length === 0) {
      return [
        { label: '最新读数', value: '--', accent: THEME.primary },
        { label: '区间最高', value: '--', accent: THEME.warn },
        { label: '区间均值', value: '--', accent: THEME.ink },
        { label: '区间最低', value: '--', accent: THEME.safe },
        { label: '样本条数', value: '0', accent: THEME.secondary }
      ];
    }
    const unit: string = this.points[0].unit;
    let min: number = this.points[0].value;
    let max: number = min;
    let sum: number = 0;
    this.points.forEach((p: TelemetryPoint) => {
      if (p.value < min) min = p.value;
      if (p.value > max) max = p.value;
      sum += p.value;
    });
    const avg: number = sum / this.points.length;
    return [
      { label: '最新读数', value: `${this.formatMetric(this.points[0].value)} ${unit}`, accent: THEME.primary },
      { label: '区间最高', value: `${this.formatMetric(max)} ${unit}`, accent: THEME.warn },
      { label: '区间均值', value: `${avg.toFixed(1)} ${unit}`, accent: THEME.ink },
      { label: '区间最低', value: `${this.formatMetric(min)} ${unit}`, accent: THEME.safe },
      { label: '样本条数', value: `${this.points.length}`, accent: THEME.secondary }
    ];
  }

  private dailyStats(): StatCell[] {
    let samples: number = 0;
    let highest: number = 0;
    let lowest: number = 0;
    if (this.daily.length > 0) {
      highest = this.daily[0].maxValue;
      lowest = this.daily[0].minValue;
      this.daily.forEach((item: DailyTelemetry) => {
        samples += item.sampleCount;
        if (item.maxValue > highest) highest = item.maxValue;
        if (item.minValue < lowest) lowest = item.minValue;
      });
    }
    return [
      { label: '统计天数', value: `${this.daily.length} 天`, accent: THEME.primary },
      { label: '累计样本', value: `${samples}`, accent: THEME.secondary },
      { label: '历史最高', value: this.daily.length > 0 ? this.formatMetric(highest) : '--', accent: THEME.warn },
      { label: '历史最低', value: this.daily.length > 0 ? this.formatMetric(lowest) : '--', accent: THEME.safe }
    ];
  }

  private dailySourceLabel(source: string): string {
    if (source === 'cold') return '冷归档';
    if (source === 'merged') return '冷热合并';
    return '当日实时';
  }

  private dailySourceColor(source: string): string {
    if (source === 'cold') return THEME.safe;
    if (source === 'merged') return THEME.primary;
    return THEME.secondary;
  }

  private dailySourceBg(source: string): string {
    if (source === 'cold') return THEME.safeTint;
    if (source === 'merged') return THEME.tint;
    return THEME.muted;
  }

  private eventChipColor(eventType: string): string {
    if (eventType.includes('ALARM')) return THEME.critical;
    if (eventType.includes('COMMAND')) return THEME.primary;
    if (eventType.includes('THRESHOLD') || eventType.includes('PAIR') || eventType.includes('UNBIND')) return THEME.warn;
    return THEME.safe;
  }

  private eventChipBg(eventType: string): string {
    if (eventType.includes('ALARM')) return THEME.criticalTint;
    if (eventType.includes('COMMAND')) return THEME.tint;
    if (eventType.includes('THRESHOLD') || eventType.includes('PAIR') || eventType.includes('UNBIND')) return THEME.warnTint;
    return THEME.safeTint;
  }

  @Builder
  sensorFilterPills() {
    Scroll() {
      Row({ space: 8 }) {
        ForEach(SENSOR_KEYS, (key: string) => {
          Button(`${sensorName(key)} (${key})`)
            .height(36).fontSize(13).padding({ left: 14, right: 14 }).borderRadius(THEME.pill)
            .backgroundColor(this.sensor === key ? THEME.primary : THEME.muted)
            .fontColor(this.sensor === key ? THEME.surface : THEME.secondary)
            .onClick(() => {
              this.sensor = key;
              this.load(true);
            });
        }, (key: string) => key);
      }
    }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).width('100%').align(Alignment.Start);
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row({ space: 12 }) {
          Column({ space: 4 }) {
            Row({ space: 8 }) {
              Text('趋势与审计').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink);
              HelpTip({
                title: '真实时间戳曲线与冷热分层',
                body: '• 实时曲线严格按采样真实毫秒时间戳比例绘制横轴，设备中途断线会如实断开并用虚线标出断档；\n• 热表默认最多保留 20 万行高频明细（超 7 天或超上限自动 500 行分批原子加权折叠进 daily_telemetry 冷表）；\n• 「冷数据日趋势」单快照无缝合并冷归档与当日热数据。',
                onOpenModal: this.onOpenModal
              });
            }.alignItems(VerticalAlign.Center);
            Text(`${this.instrumentName || '未选择仪器'} · 节点 ${this.targetDeviceId() || '未绑定'} · MySQL 8.0 20万行热表 + 冷日聚合`)
              .fontSize(13).fontColor(THEME.secondary);
          }.alignItems(HorizontalAlign.Start).layoutWeight(1);

          Button(this.loading ? '加载中…' : '刷新')
            .height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint)
            .borderRadius(THEME.pill).enabled(!this.loading).onClick(() => { this.load(true); });
        }.width('100%');

        Row({ space: 4 }) {
          Button('实时趋势').layoutWeight(1).height(40).fontSize(13).fontWeight(FontWeight.Medium)
            .backgroundColor(this.tab === 'sensor' ? THEME.surface : Color.Transparent)
            .fontColor(this.tab === 'sensor' ? THEME.ink : THEME.secondary).borderRadius(THEME.inner)
            .onClick(() => { this.tab = 'sensor'; this.load(true); });
          Button('冷数据日趋势').layoutWeight(1).height(40).fontSize(13).fontWeight(FontWeight.Medium)
            .backgroundColor(this.tab === 'daily' ? THEME.surface : Color.Transparent)
            .fontColor(this.tab === 'daily' ? THEME.ink : THEME.secondary).borderRadius(THEME.inner)
            .onClick(() => { this.tab = 'daily'; this.load(true); });
          Button('审计日志').layoutWeight(1).height(40).fontSize(13).fontWeight(FontWeight.Medium)
            .backgroundColor(this.tab === 'events' ? THEME.surface : Color.Transparent)
            .fontColor(this.tab === 'events' ? THEME.ink : THEME.secondary).borderRadius(THEME.inner)
            .onClick(() => { this.tab = 'events'; this.load(true); });
        }.padding(4).backgroundColor(THEME.muted).borderRadius(16).constraintSize({ maxWidth: 520 }).width('100%');

        if (this.error.length > 0) {
          Text(this.error).fontSize(13).fontColor(THEME.critical).backgroundColor(THEME.criticalTint)
            .padding(12).borderRadius(THEME.inner).width('100%');
        }

        if (this.tab === 'sensor') {
          Column({ space: 16 }) {
            this.sensorFilterPills();
            GridRow({ columns: { sm: 2, md: 3, lg: 5 }, gutter: 12 }) {
              ForEach(this.stats(), (item: StatCell) => {
                GridCol() {
                  Column({ space: 6 }) {
                    Text(item.label).fontSize(12).fontColor(THEME.secondary);
                    Text(item.value).fontSize(20).fontWeight(FontWeight.Bold).fontColor(item.accent);
                  }.alignItems(HorizontalAlign.Start).width('100%').padding(14)
                    .backgroundColor(THEME.canvas).borderRadius(THEME.inner);
                }
              }, (item: StatCell) => item.label);
            }.width('100%');
            TrendChartCanvas({ points: this.points, chartHeight: 220 });
            Column({ space: 0 }) {
              Row() {
                Text('北京时间').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(2);
                Text('采样值').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                Text('质量').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                Text('样本号 sampleId').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(2);
              }.padding({ left: 14, right: 14, top: 10, bottom: 10 }).backgroundColor(THEME.canvas)
                .borderRadius({ topLeft: 12, topRight: 12 }).width('100%');
              ForEach(this.points, (point: TelemetryPoint, idx: number) => {
                Row() {
                  Text(formatBeijingTime(point.receivedAt)).fontSize(13).fontColor(THEME.secondary).layoutWeight(2);
                  Text(`${this.formatMetric(point.value)} ${point.unit}`).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1);
                  Row() {
                    Chip(qualityLabel(point.quality), point.quality === 'ok' ? THEME.safe : THEME.warn,
                      point.quality === 'ok' ? THEME.safeTint : THEME.warnTint);
                  }.layoutWeight(1);
                  Text(point.sampleId).fontSize(12).fontColor(THEME.quiet).maxLines(1).layoutWeight(2);
                }.padding({ left: 14, right: 14, top: 11, bottom: 11 })
                  .backgroundColor(idx % 2 === 0 ? THEME.surface : '#FAFBFD')
                  .borderWidth({ top: 1 }).borderColor(THEME.line).width('100%');
              }, (point: TelemetryPoint) => `${point.sampleId}-${point.sensorKey}-${point.receivedAt}`);
            }.width('100%').border({ width: 1, color: THEME.line }).borderRadius(12).clip(true);
          }.padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).width('100%');
        } else if (this.tab === 'daily') {
          Column({ space: 16 }) {
            this.sensorFilterPills();
            Text('热表超过 7 天或 20 万行时自动原子折算入 daily_telemetry 冷表，此处展示冷热精准加权日统计。')
              .fontSize(13).fontColor(THEME.secondary).width('100%');
            GridRow({ columns: { sm: 2, lg: 4 }, gutter: 12 }) {
              ForEach(this.dailyStats(), (item: StatCell) => {
                GridCol() {
                  Column({ space: 6 }) {
                    Text(item.label).fontSize(12).fontColor(THEME.secondary);
                    Text(item.value).fontSize(20).fontWeight(FontWeight.Bold).fontColor(item.accent);
                  }.alignItems(HorizontalAlign.Start).width('100%').padding(14)
                    .backgroundColor(THEME.canvas).borderRadius(THEME.inner);
                }
              }, (item: StatCell) => item.label);
            }.width('100%');
            if (this.daily.length === 0) {
              Text('当前传感器暂无日聚合统计记录').fontSize(14).fontColor(THEME.quiet).padding(28).width('100%').textAlign(TextAlign.Center);
            } else {
              Column({ space: 0 }) {
                Row() {
                  Text('UTC 日期').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1.5);
                  Text('最低').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                  Text('均值').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                  Text('最高').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                  Text('样本数').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                  Text('来源').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1.3);
                }.padding({ left: 14, right: 14, top: 10, bottom: 10 }).backgroundColor(THEME.canvas)
                  .borderRadius({ topLeft: 12, topRight: 12 }).width('100%');
                ForEach(this.daily, (row: DailyTelemetry, idx: number) => {
                  Row() {
                    Text(row.day).fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink).layoutWeight(1.5);
                    Text(this.formatMetric(row.minValue)).fontSize(13).fontColor(THEME.safe).layoutWeight(1);
                    Text(row.avgValue.toFixed(1)).fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.primary).layoutWeight(1);
                    Text(this.formatMetric(row.maxValue)).fontSize(13).fontColor(THEME.warn).layoutWeight(1);
                    Text(`${row.sampleCount}`).fontSize(13).fontColor(THEME.secondary).layoutWeight(1);
                    Row() {
                      Chip(this.dailySourceLabel(row.source), this.dailySourceColor(row.source), this.dailySourceBg(row.source));
                    }.layoutWeight(1.3);
                  }.padding({ left: 14, right: 14, top: 11, bottom: 11 })
                    .backgroundColor(idx % 2 === 0 ? THEME.surface : '#FAFBFD')
                    .borderWidth({ top: 1 }).borderColor(THEME.line).width('100%');
                }, (row: DailyTelemetry) => `${row.day}-${row.sensorKey}-${row.sampleCount}`);
              }.width('100%').border({ width: 1, color: THEME.line }).borderRadius(12).clip(true);
            }
          }.padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).width('100%');
        } else {
          Column({ space: 10 }) {
            if (this.events.length === 0) {
              Text('暂无审计事件记录').fontSize(14).fontColor(THEME.quiet).padding(32).width('100%').textAlign(TextAlign.Center);
            } else {
              ForEach(this.events, (event: EventLog) => {
                Column({ space: 8 }) {
                  Row({ space: 8 }) {
                    Chip(event.eventType, this.eventChipColor(event.eventType), this.eventChipBg(event.eventType));
                    Chip(event.actorType, THEME.secondary, THEME.muted);
                    Blank();
                    Text(formatBeijingTime(event.occurredAt)).fontSize(12).fontColor(THEME.secondary);
                  }.width('100%');
                  Text(`${event.message}${event.deviceId !== null ? ` · 节点 ${event.deviceId}` : ''}`)
                    .fontSize(14).fontWeight(FontWeight.Medium).fontColor(THEME.ink).width('100%');
                  Text(`traceId: ${event.traceId}`).fontSize(11).fontColor(THEME.quiet).width('100%');
                }.padding(16).backgroundColor(THEME.surface).borderRadius(16)
                  .border({ width: 1, color: THEME.line }).shadow(THEME.shadow).width('100%');
              }, (event: EventLog) => `${event.eventId}`);
            }
          }.width('100%');
        }
      }.alignItems(HorizontalAlign.Start).width('100%').padding(20);
    }.width('100%').height('100%').backgroundColor(THEME.canvas).align(Alignment.Top);
  }

  private async load(force: boolean): Promise<void> {
    const devId: string = this.targetDeviceId();
    const list: InstrumentNode[] = this.nodes();
    const sig: string = `${this.instrumentId}:${this.tab}:${this.sensor}:${devId}:${list.map((n: InstrumentNode) => n.deviceId).join(',')}`;
    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;
    const seq: number = ++this.loadSeq;
    this.loading = true;
    this.error = '';
    try {
      if (this.tab === 'sensor') {
        if (devId.length === 0) {
          this.points = [];
          return;
        }
        const result = await fetchHistory(devId, this.sensor, 60);
        if (seq !== this.loadSeq) return;
        this.points = result.data ?? [];
      } else if (this.tab === 'daily') {
        if (devId.length === 0) {
          this.daily = [];
          return;
        }
        const result = await fetchDailyTelemetry(devId, this.sensor, 30);
        if (seq !== this.loadSeq) return;
        this.daily = result.data ?? [];
      } else {
        if (list.length === 0) {
          const res = await fetchEvents(undefined, 50);
          if (seq !== this.loadSeq) return;
          this.events = res.data ?? [];
          return;
        }
        const merged: EventLog[] = [];
        for (let i = 0; i < list.length; i++) {
          const res = await fetchEvents(list[i].deviceId, 40);
          const rows: EventLog[] = res.data ?? [];
          for (let j = 0; j < rows.length; j++) merged.push(rows[j]);
        }
        if (seq !== this.loadSeq) return;
        merged.sort((a: EventLog, b: EventLog) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
        this.events = merged.slice(0, 60);
      }
    } catch (error) {
      if (seq !== this.loadSeq) return;
      this.error = error instanceof HttpClientError
        ? `加载失败 [${error.apiError.code}]：${error.apiError.message}`
        : '数据加载失败，请检查网络连接';
    } finally {
      if (seq === this.loadSeq) this.loading = false;
    }
  }
}
