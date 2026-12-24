import { TelemetryPoint, EventLog } from '../models/types';
import { fetchHistory, fetchEvents, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { THEME, Chip, sensorName, qualityLabel } from '../common/theme';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface StatCell {
  label: string;
  value: string;
  accent: string;
}

@Component
export struct HistoryLogsView {
  @Prop @Watch('contextChanged') deviceId: string = 'lab001';
  @Prop @Watch('auditPropChanged') audit: boolean = false;
  @State tab: string = 'sensor';
  @State sensor: string = 'temp';
  @State points: TelemetryPoint[] = [];
  @State events: EventLog[] = [];
  @State loading: boolean = false;
  @State error: string = '';

  aboutToAppear(): void {
    this.tab = this.audit ? 'events' : 'sensor';
    this.load();
  }

  contextChanged(): void {
    this.load();
  }

  auditPropChanged(): void {
    this.tab = this.audit ? 'events' : 'sensor';
    this.load();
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
      { label: '最新读数', value: `${this.points[0].value.toFixed(1)} ${unit}`, accent: THEME.primary },
      { label: '区间最高', value: `${max.toFixed(1)} ${unit}`, accent: THEME.warn },
      { label: '区间均值', value: `${avg.toFixed(1)} ${unit}`, accent: THEME.ink },
      { label: '区间最低', value: `${min.toFixed(1)} ${unit}`, accent: THEME.safe },
      { label: '样本条数', value: `${this.points.length}`, accent: THEME.secondary }
    ];
  }

  private eventChipColor(eventType: string): string {
    if (eventType.includes('ALARM')) return THEME.critical;
    if (eventType.includes('COMMAND')) return THEME.primary;
    if (eventType.includes('THRESHOLD')) return THEME.warn;
    return THEME.safe;
  }

  private eventChipBg(eventType: string): string {
    if (eventType.includes('ALARM')) return THEME.criticalTint;
    if (eventType.includes('COMMAND')) return THEME.tint;
    if (eventType.includes('THRESHOLD')) return THEME.warnTint;
    return THEME.safeTint;
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row({ space: 12 }) {
          Column({ space: 4 }) {
            Text('趋势与审计')
              .fontSize(27)
              .fontWeight(FontWeight.Bold)
              .fontColor(THEME.ink);
            Text(`当前节点 ${this.deviceId} · MySQL 8.0 UTC 权威时间戳（东八区渲染）`)
              .fontSize(13)
              .fontColor(THEME.secondary);
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1);

          Button(this.loading ? '加载中…' : '刷新')
            .height(40)
            .fontSize(14)
            .fontColor(THEME.primary)
            .backgroundColor(THEME.tint)
            .borderRadius(THEME.pill)
            .enabled(!this.loading)
            .onClick(() => {
              this.load();
            });
        }
        .width('100%');

        // Apple-style segmented control
        Row({ space: 6 }) {
          Button('传感器历史趋势')
            .layoutWeight(1)
            .height(40)
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .backgroundColor(this.tab === 'sensor' ? THEME.surface : Color.Transparent)
            .fontColor(this.tab === 'sensor' ? THEME.ink : THEME.secondary)
            .borderRadius(THEME.inner)
            .onClick(() => {
              this.tab = 'sensor';
              this.load();
            });
          Button('系统审计日志')
            .layoutWeight(1)
            .height(40)
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .backgroundColor(this.tab === 'events' ? THEME.surface : Color.Transparent)
            .fontColor(this.tab === 'events' ? THEME.ink : THEME.secondary)
            .borderRadius(THEME.inner)
            .onClick(() => {
              this.tab = 'events';
              this.load();
            });
        }
        .padding(4)
        .backgroundColor(THEME.muted)
        .borderRadius(16)
        .constraintSize({ maxWidth: 420 })
        .width('100%');

        if (this.error.length > 0) {
          Text(this.error)
            .fontSize(13)
            .fontColor(THEME.critical)
            .backgroundColor(THEME.criticalTint)
            .padding(12)
            .borderRadius(THEME.inner)
            .width('100%');
        }

        if (this.tab === 'sensor') {
          Column({ space: 16 }) {
            // Sensor filter pills
            Row({ space: 8 }) {
              ForEach(['temp', 'humi', 'smoke'], (key: string) => {
                Button(`${sensorName(key)} (${key})`)
                  .height(36)
                  .fontSize(13)
                  .padding({ left: 14, right: 14 })
                  .borderRadius(THEME.pill)
                  .backgroundColor(this.sensor === key ? THEME.primary : THEME.muted)
                  .fontColor(this.sensor === key ? THEME.surface : THEME.secondary)
                  .onClick(() => {
                    this.sensor = key;
                    this.load();
                  });
              }, (key: string) => key);
            }
            .width('100%');

            // Summary KPI strip
            GridRow({ columns: { sm: 2, md: 3, lg: 5 }, gutter: 12 }) {
              ForEach(this.stats(), (item: StatCell) => {
                GridCol() {
                  Column({ space: 6 }) {
                    Text(item.label).fontSize(12).fontColor(THEME.secondary);
                    Text(item.value).fontSize(20).fontWeight(FontWeight.Bold).fontColor(item.accent);
                  }
                  .alignItems(HorizontalAlign.Start)
                  .width('100%')
                  .padding(14)
                  .backgroundColor(THEME.canvas)
                  .borderRadius(THEME.inner);
                }
              }, (item: StatCell) => item.label);
            }
            .width('100%');

            TrendChartCanvas({ points: this.points, chartHeight: 220 });

            // Clean telemetry data table
            Column({ space: 0 }) {
              Row() {
                Text('北京时间').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(2);
                Text('采样值').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                Text('质量').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(1);
                Text('样本号 sampleId').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary).layoutWeight(2);
              }
              .padding({ left: 14, right: 14, top: 10, bottom: 10 })
              .backgroundColor(THEME.canvas)
              .borderRadius({ topLeft: 12, topRight: 12 })
              .width('100%');

              ForEach(this.points, (point: TelemetryPoint, idx: number) => {
                Row() {
                  Text(formatBeijingTime(point.receivedAt)).fontSize(13).fontColor(THEME.secondary).layoutWeight(2);
                  Text(`${(this.sensor === 'temp' || this.sensor === 'humi') ? point.value.toFixed(1) : Math.round(point.value)} ${point.unit}`).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1);
                  Row() {
                    Chip(qualityLabel(point.quality), point.quality === 'ok' ? THEME.safe : THEME.warn, point.quality === 'ok' ? THEME.safeTint : THEME.warnTint);
                  }
                  .layoutWeight(1);
                  Text(point.sampleId).fontSize(12).fontColor(THEME.quiet).maxLines(1).layoutWeight(2);
                }
                .padding({ left: 14, right: 14, top: 11, bottom: 11 })
                .backgroundColor(idx % 2 === 0 ? THEME.surface : '#FAFBFD')
                .borderWidth({ top: 1 })
                .borderColor(THEME.line)
                .width('100%');
              }, (point: TelemetryPoint) => `${point.sampleId}-${point.sensorKey}-${point.receivedAt}`);
            }
            .width('100%')
            .border({ width: 1, color: THEME.line })
            .borderRadius(12)
            .clip(true);
          }
          .padding(20)
          .backgroundColor(THEME.surface)
          .borderRadius(THEME.card)
          .shadow(THEME.shadow)
          .width('100%');
        } else {
          Column({ space: 10 }) {
            if (this.events.length === 0) {
              Text('暂无审计事件记录')
                .fontSize(14)
                .fontColor(THEME.quiet)
                .padding(32)
                .width('100%')
                .textAlign(TextAlign.Center);
            } else {
              ForEach(this.events, (event: EventLog) => {
                Column({ space: 8 }) {
                  Row({ space: 8 }) {
                    Chip(event.eventType, this.eventChipColor(event.eventType), this.eventChipBg(event.eventType));
                    Chip(event.actorType, THEME.secondary, THEME.muted);
                    Blank();
                    Text(formatBeijingTime(event.occurredAt))
                      .fontSize(12)
                      .fontColor(THEME.secondary);
                  }
                  .width('100%');

                  Text(`${event.message}${event.deviceId !== null ? ` · 设备 ${event.deviceId}` : ''}`)
                    .fontSize(14)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(THEME.ink)
                    .width('100%');

                  Text(`traceId: ${event.traceId}`)
                    .fontSize(11)
                    .fontColor(THEME.quiet)
                    .width('100%');
                }
                .padding(16)
                .backgroundColor(THEME.surface)
                .borderRadius(16)
                .border({ width: 1, color: THEME.line })
                .shadow(THEME.shadow)
                .width('100%');
              }, (event: EventLog) => `${event.eventId}`);
            }
          }
          .width('100%');
        }
      }
      .alignItems(HorizontalAlign.Start)
      .width('100%')
      .padding(20);
    }
    .width('100%')
    .height('100%')
    .backgroundColor(THEME.canvas)
    .align(Alignment.Top);
  }

  private async load(): Promise<void> {
    this.loading = true;
    this.error = '';
    try {
      if (this.tab === 'sensor') {
        const result = await fetchHistory(this.deviceId, this.sensor, 60);
        this.points = result.data ?? [];
      } else {
        const result = await fetchEvents(this.deviceId, 50);
        this.events = result.data ?? [];
      }
    } catch (error) {
      this.error = error instanceof HttpClientError
        ? `加载失败 [${error.apiError.code}]：${error.apiError.message}`
        : '数据加载失败，请检查网络连接';
    } finally {
      this.loading = false;
    }
  }
}
