import { Device, LatestTelemetry, Alarm } from '../models/types';
import { fetchDevices, fetchLatest, fetchAlarms, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';

@Component
export struct DashboardView {
  @StorageProp('appInForeground') appInForeground: boolean = true;
  @Link selectedDevice: string;
  @State devices: Device[] = [];
  @State latest: LatestTelemetry[] = [];
  @State alarms: Alarm[] = [];
  @State loading: boolean = false;
  @State error: string = '';
  @State lastUpdated: string = '--';
  private pollTimer: number = -1;

  aboutToAppear(): void {
    this.refresh();
    this.pollTimer = setInterval(() => {
      if (this.appInForeground) {
        this.refresh();
      }
    }, 5000);
  }

  aboutToDisappear(): void {
    if (this.pollTimer !== -1) {
      clearInterval(this.pollTimer);
      this.pollTimer = -1;
    }
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row({ space: 12 }) {
          Column({ space: 4 }) {
            Text('实时监测驾驶舱')
              .fontSize(26)
              .fontWeight(FontWeight.Bold)
              .fontColor('#0F172A');
            Text(`自动 5 秒轮询 · 最近刷新：${this.lastUpdated}`)
              .fontSize(12)
              .fontColor('#64748B');
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1);

          Button(this.loading ? '刷新中…' : '立即刷新')
            .backgroundColor('#0A59F7')
            .enabled(!this.loading)
            .onClick(() => {
              this.refresh();
            });
        }
        .width('100%');

        // Device selector strip
        Scroll() {
          Row({ space: 10 }) {
            ForEach(this.devices, (device: Device) => {
              Button(`${device.deviceId} · ${device.name} (${device.status === 'online' ? '在线' : '离线'})`)
                .backgroundColor(this.selectedDevice === device.deviceId ? '#0A59F7' : '#FFFFFF')
                .fontColor(this.selectedDevice === device.deviceId ? '#FFFFFF' : '#334155')
                .border({ width: 1, color: this.selectedDevice === device.deviceId ? '#0A59F7' : '#CBD5E1' })
                .onClick(() => {
                  this.selectedDevice = device.deviceId;
                  this.refresh();
                });
            }, (device: Device) => `${device.deviceId}-${device.status}`);
          }
          .padding({ right: 8 });
        }
        .scrollable(ScrollDirection.Horizontal)
        .width('100%');

        if (this.getSelectedDeviceObj() !== undefined) {
          Row({ space: 16 }) {
            Text(`型号：${this.getSelectedDeviceObj()?.hardwareModel ?? '--'}`).fontSize(13).fontColor('#475569');
            Text(`板型：${this.getSelectedDeviceObj()?.boardProfile ?? '--'}`).fontSize(13).fontColor('#475569');
            Text(`模式：${this.getSelectedDeviceObj()?.controlMode ?? '--'}`).fontSize(13).fontColor('#475569');
            Text(`最近心跳：${formatBeijingTime(this.getSelectedDeviceObj()?.lastSeenAt ?? null)}`).fontSize(13).fontColor('#475569');
          }
          .width('100%')
          .padding(14)
          .backgroundColor('#FFFFFF')
          .borderRadius(14);
        }

        if (this.alarms.length > 0) {
          Row({ space: 10 }) {
            Text(`⚠ 当前有 ${this.alarms.length} 条活跃告警：${this.alarms[0].sensorKey.toUpperCase()} — ${this.alarms[0].message}`)
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor('#9A3412')
              .layoutWeight(1);
          }
          .width('100%')
          .padding(14)
          .backgroundColor('#FFEDD5')
          .borderRadius(12);
        }

        GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 14 }) {
          ForEach(['temp', 'humi', 'smoke', 'pir', 'light'], (key: string) => {
            GridCol() {
              this.sensorCard(key);
            }
          }, (key: string) => key);
        }
        .width('100%');

        if (this.error.length > 0) {
          Text(this.error)
            .fontSize(13)
            .fontColor('#B42318')
            .backgroundColor('#FEF3F2')
            .padding(12)
            .borderRadius(10)
            .width('100%');
        }
      }
      .width('100%')
      .padding(20);
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F8FAFC');
  }

  @Builder
  sensorCard(key: string) {
    Column({ space: 8 }) {
      Row() {
        Text(this.sensorLabel(key))
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor('#475569')
          .layoutWeight(1);
        Text(this.sensorQuality(key))
          .fontSize(11)
          .fontColor(this.sensorQuality(key) === 'ok' ? '#15803D' : '#64748B')
          .backgroundColor(this.sensorQuality(key) === 'ok' ? '#DCFCE7' : '#F1F5F9')
          .padding({ left: 8, right: 8, top: 2, bottom: 2 })
          .borderRadius(99);
      }
      .width('100%');

      Text(this.sensorValue(key))
        .fontSize(32)
        .fontWeight(FontWeight.Bold)
        .fontColor('#0F172A')
        .width('100%');

      Text(this.sensorTime(key))
        .fontSize(12)
        .fontColor('#64748B')
        .width('100%');
    }
    .padding(18)
    .backgroundColor('#FFFFFF')
    .borderRadius(16)
    .width('100%');
  }

  private getSelectedDeviceObj(): Device | undefined {
    return this.devices.find((d: Device) => d.deviceId === this.selectedDevice);
  }

  private sensorLabel(key: string): string {
    if (key === 'temp') return '环境温度 (AHT20)';
    if (key === 'humi') return '相对湿度 (AHT20)';
    if (key === 'smoke') return '烟雾气体 (MQ-2)';
    if (key === 'pir') return '人体红外 (PIR)';
    if (key === 'light') return '环境光照 (光敏)';
    return key.toUpperCase();
  }

  private sensorValue(key: string): string {
    const point: LatestTelemetry | undefined = this.latest.find((p: LatestTelemetry) => p.sensorKey === key);
    return point === undefined ? '--' : `${point.value} ${point.unit}`;
  }

  private sensorQuality(key: string): string {
    const point: LatestTelemetry | undefined = this.latest.find((p: LatestTelemetry) => p.sensorKey === key);
    return point === undefined ? '未上报' : point.quality;
  }

  private sensorTime(key: string): string {
    const point: LatestTelemetry | undefined = this.latest.find((p: LatestTelemetry) => p.sensorKey === key);
    return point === undefined ? '等待传感器上报' : `采集时间：${formatBeijingTime(point.receivedAt)}`;
  }

  private async refresh(): Promise<void> {
    if (this.loading) {
      return;
    }
    this.loading = true;
    try {
      const devicesRes = await fetchDevices();
      this.devices = devicesRes.data ?? [];
      const latestRes = await fetchLatest(this.selectedDevice);
      this.latest = latestRes.data ?? [];
      const alarmsRes = await fetchAlarms(this.selectedDevice, 'open');
      this.alarms = alarmsRes.data ?? [];
      this.lastUpdated = formatBeijingTime(new Date().toISOString());
      this.error = '';
    } catch (error) {
      this.error = error instanceof HttpClientError
        ? `数据加载失败 [${error.apiError.code}]：${error.apiError.message}`
        : '数据加载失败，请检查后端连接';
    } finally {
      this.loading = false;
    }
  }
}
