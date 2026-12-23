import { TelemetryPoint, EventLog } from '../models/types';
import { fetchHistory, fetchEvents } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

@Component
export struct HistoryLogsView {
  @Prop deviceId: string = 'lab001';
  @State tab: string = 'sensor';
  @State sensor: string = 'temp';
  @State points: TelemetryPoint[] = [];
  @State events: EventLog[] = [];

  build() {
    Scroll() {
      Column({ space: 14 }) {
        Row() {
          Text(`历史趋势与系统审计 · ${this.deviceId}`)
            .fontSize(26)
            .fontWeight(FontWeight.Bold)
            .fontColor('#0F172A')
            .layoutWeight(1);
          Button('刷新')
            .backgroundColor('#0A59F7')
            .onClick(() => {
              this.load();
            });
        }
        .width('100%');

        Row({ space: 10 }) {
          Button('传感器历史趋势')
            .backgroundColor(this.tab === 'sensor' ? '#0A59F7' : '#E2E8F0')
            .fontColor(this.tab === 'sensor' ? '#FFFFFF' : '#334155')
            .onClick(() => {
              this.tab = 'sensor';
              this.load();
            });
          Button('系统审计日志 (event_logs)')
            .backgroundColor(this.tab === 'events' ? '#0A59F7' : '#E2E8F0')
            .fontColor(this.tab === 'events' ? '#FFFFFF' : '#334155')
            .onClick(() => {
              this.tab = 'events';
              this.load();
            });
        }
        .width('100%');

        if (this.tab === 'sensor') {
          Column({ space: 12 }) {
            Row({ space: 8 }) {
              ForEach(['temp', 'humi', 'smoke'], (key: string) => {
                Button(this.sensorTitle(key))
                  .backgroundColor(this.sensor === key ? '#0F172A' : '#E2E8F0')
                  .fontColor(this.sensor === key ? '#FFFFFF' : '#334155')
                  .onClick(() => {
                    this.sensor = key;
                    this.load();
                  });
              }, (key: string) => key);
            }
            .width('100%');

            TrendChartCanvas({ points: this.points });

            Column({ space: 6 }) {
              Row() {
                Text('采样时间（北京时间）').fontSize(12).fontWeight(FontWeight.Bold).fontColor('#475569').layoutWeight(2);
                Text('数值').fontSize(12).fontWeight(FontWeight.Bold).fontColor('#475569').layoutWeight(1);
                Text('质量').fontSize(12).fontWeight(FontWeight.Bold).fontColor('#475569').layoutWeight(1);
                Text('样本号').fontSize(12).fontWeight(FontWeight.Bold).fontColor('#475569').layoutWeight(2);
              }
              .padding({ left: 10, right: 10, top: 8, bottom: 8 })
              .backgroundColor('#E2E8F0')
              .borderRadius(8)
              .width('100%');

              ForEach(this.points, (point: TelemetryPoint) => {
                Row() {
                  Text(formatBeijingTime(point.receivedAt)).fontSize(12).fontColor('#334155').layoutWeight(2);
                  Text(`${point.value} ${point.unit}`).fontSize(13).fontWeight(FontWeight.Medium).fontColor('#0F172A').layoutWeight(1);
                  Text(point.quality).fontSize(12).fontColor('#15803D').layoutWeight(1);
                  Text(point.sampleId).fontSize(11).fontColor('#64748B').layoutWeight(2);
                }
                .padding({ left: 10, right: 10, top: 10, bottom: 10 })
                .backgroundColor('#FFFFFF')
                .borderRadius(8)
                .width('100%');
              }, (point: TelemetryPoint) => `${point.sampleId}-${point.sensorKey}-${point.receivedAt}`);
            }
            .width('100%');
          }
          .padding(16)
          .backgroundColor('#FFFFFF')
          .borderRadius(16)
          .width('100%');
        } else {
          Column({ space: 8 }) {
            if (this.events.length === 0) {
              Text('暂无审计日志').fontSize(14).fontColor('#94A3B8').padding(20);
            } else {
              ForEach(this.events, (event: EventLog) => {
                Column({ space: 4 }) {
                  Row() {
                    Text(event.eventType)
                      .fontSize(14)
                      .fontWeight(FontWeight.Bold)
                      .fontColor('#0F172A')
                      .layoutWeight(1);
                    Text(formatBeijingTime(event.occurredAt))
                      .fontSize(12)
                      .fontColor('#64748B');
                  }
                  .width('100%');
                  Text(`${event.actorType} · 设备 ${event.deviceId ?? '--'} · ${event.message}`)
                    .fontSize(13)
                    .fontColor('#475569')
                    .width('100%');
                  Text(`traceId: ${event.traceId}`)
                    .fontSize(11)
                    .fontColor('#94A3B8')
                    .width('100%');
                }
                .padding(14)
                .backgroundColor('#FFFFFF')
                .borderRadius(12)
                .width('100%');
              }, (event: EventLog) => `${event.eventId}`);
            }
          }
          .width('100%');
        }
      }
      .width('100%')
      .padding(20);
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F8FAFC')
    .onAppear(() => {
      this.load();
    });
  }

  private sensorTitle(key: string): string {
    if (key === 'temp') return '温度 (temp)';
    if (key === 'humi') return '湿度 (humi)';
    return '烟雾 (smoke)';
  }

  private async load(): Promise<void> {
    try {
      if (this.tab === 'sensor') {
        const result = await fetchHistory(this.deviceId, this.sensor, 60);
        this.points = result.data ?? [];
      } else {
        const result = await fetchEvents(this.deviceId, 50);
        this.events = result.data ?? [];
      }
    } catch (error) {
      // keep previous list on transient network error
    }
  }
}
