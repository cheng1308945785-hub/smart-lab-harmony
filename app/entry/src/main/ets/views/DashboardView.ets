import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, tabPageTransition } from '../common/motion';
import { Device, LatestTelemetry, Alarm, TelemetryPoint } from '../models/types';
import { fetchDevices, fetchLatest, fetchHistory } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';
import { THEME, Chip, sensorName, qualityLabel } from '../common/theme';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface SensorTile {
  key: string;
  model: string;
  color: string;
}

const SENSORS: SensorTile[] = [
  { key: 'temp', model: 'AHT20', color: THEME.warn },
  { key: 'humi', model: 'AHT20', color: THEME.primary },
  { key: 'smoke', model: 'MQ-2', color: THEME.secondary },
  { key: 'pir', model: 'PIR', color: THEME.safe },
  { key: 'light', model: '光敏', color: THEME.warn }
];

const COLORFUL_SENSORS: SensorTile[] = [SENSORS[4], SENSORS[3], SENSORS[0], SENSORS[1], SENSORS[2]];

@Component
export struct DashboardView {
  @StorageProp('appInForeground') foreground: boolean = true;
  @Prop @Watch('deviceChanged') selectedDevice: string = 'lab001';
  @Prop alarms: Alarm[] = [];
  @Prop alarmReady: boolean = false;
  onSelect: (id: string) => void = () => {};
  onRefresh: () => void = () => {};
  onNavigateTab: (key: string) => void = () => {};
  @StorageProp('networkOffline') @Watch('networkChanged') networkOffline: boolean = false;
  @State pressed: string = '';
  @State devices: Device[] = [];
  @State latest: LatestTelemetry[] = [];
  @State points: TelemetryPoint[] = [];
  @State loading: boolean = false;
  @State error: string = '';
  @State chartError: boolean = false;
  @State updated: string = '--';
  @State compact: boolean = true;
  private timer: number = -1;
  private generation: number = 0;

  aboutToAppear(): void {
    this.refresh();
    this.timer = setInterval(() => {
      if (this.foreground && !this.loading) this.refresh();
    }, 5000);
  }

  aboutToDisappear(): void {
    this.generation++;
    clearInterval(this.timer);
  }

  networkChanged(): void {
    // Index owns the backoff timer. Refresh immediately after a successful probe.
    if (!this.networkOffline && this.foreground && !this.loading) this.refresh();
  }

  private colorful(): boolean {
    const profile: string | undefined = this.device()?.boardProfile;
    return profile ? profile === 'COLORFUL' : this.selectedDevice === 'lab002';
  }

  deviceChanged(): void {
    this.generation++;
    this.loading = false;
    this.latest = [];
    this.points = [];
    this.updated = '--';
    this.error = '';
    this.chartError = false;
    this.refresh();
  }

  private async refresh(): Promise<void> {
    if (this.networkOffline) return;
    const id: string = this.selectedDevice;
    const seq: number = ++this.generation;
    this.loading = true;
    this.loadTrend(id, seq);
    try {
      const devices = await fetchDevices();
      if (seq !== this.generation) return;
      this.devices = devices.data ?? [];
      const latest = await fetchLatest(id);
      if (seq !== this.generation) return;
      this.latest = latest.data ?? [];
      this.updated = formatBeijingTime(new Date().toISOString()).slice(-8);
      this.error = '';
    } catch (error) {
      if (seq === this.generation) this.error = '刷新失败，已显示的数据可能过期';
    } finally {
      if (seq === this.generation) this.loading = false;
    }
  }

  private async loadTrend(id: string, seq: number): Promise<void> {
    try {
      const response = await fetchHistory(id, this.colorful() ? 'light' : 'temp', 30);
      if (seq !== this.generation) return;
      this.points = response.data ?? [];
      this.chartError = false;
    } catch (error) {
      if (seq === this.generation) this.chartError = true;
    }
  }

  private device(): Device | undefined {
    return this.devices.find((d: Device) => d.deviceId === this.selectedDevice);
  }

  private point(key: string): LatestTelemetry | undefined {
    return this.latest.find((p: LatestTelemetry) => p.sensorKey === key);
  }

  private formatReading(key: string, value?: number): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '--';
    if (key === 'temp' || key === 'humi') return value.toFixed(1);
    return String(Math.round(value));
  }

  private safe(): boolean {
    return !this.networkOffline && this.alarmReady && !this.error && this.device()?.status === 'online' &&
      this.latest.length > 0 && this.latest.every((p: LatestTelemetry) => p.quality === 'ok');
  }

  @Builder
  controls() {
    Row({ space: 6 }) {
      Scroll() {
        Row({ space: 6 }) {
          ForEach(this.devices, (d: Device) => {
            Button(d.deviceId + (d.status === 'online' ? ' 在线' : ' 离线'))
              .height(40).fontSize(13).padding({ left: 12, right: 12 })
              .backgroundColor(this.selectedDevice === d.deviceId ? THEME.primary : THEME.surface)
              .fontColor(this.selectedDevice === d.deviceId ? THEME.surface : THEME.secondary)
              .scale(pressScale('card', this.pressed === d.deviceId)).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, d.deviceId, this.pressed); })
              .onClick(() => {
                if (d.deviceId === this.selectedDevice) return;
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.onSelect(d.deviceId); });
              })
          })
        }
      }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).layoutWeight(1).align(Alignment.Start)
      Button('刷新').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).width(68).enabled(!this.loading && !this.networkOffline)
        .scale(pressScale('secondary', this.pressed === 'refresh')).animation(FAST_ANIM)
        .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'refresh', this.pressed); })
        .onClick(() => {
          this.onRefresh();
          this.refresh();
        })
    }.width(this.compact ? '100%' : 326)
  }

  @Builder
  hero() {
    if (this.alarms.length > 0) {
      Column({ space: 10 }) {
        Row({ space: 6 }) {
          Text(this.alarms.length + ' 条活跃告警').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).fontColor(THEME.critical).layoutWeight(1)
          Button('前往处理 →').fontSize(14).height(40).backgroundColor(THEME.critical).fontColor(THEME.surface)
            .scale(pressScale('card', this.pressed === 'hero')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'hero', this.pressed); })
            .onClick(() => { this.onNavigateTab('alarms'); })
        }.width('100%')
        Text((this.alarmReady ? '' : '上次同步 · ') + this.alarms[0].message).fontSize(13).fontColor(THEME.secondary).maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).backgroundColor(THEME.criticalTint)
        .borderRadius(THEME.card).onClick(() => { this.onNavigateTab('alarms'); })
    } else {
      Column({ space: 12 }) {
        Text(this.safe() ? '实验室环境安全 · 各项指标运行平稳' :
          (this.device()?.status === 'offline' ? '设备离线 · 仅显示历史读数' :
          (!this.alarmReady ? '告警状态待同步' : '暂无活跃告警 · 等待有效读数')))
          .fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).fontColor(this.safe() ? THEME.safe : THEME.secondary)
        Flex({ wrap: FlexWrap.Wrap }) {
          Chip(this.device()?.hardwareModel ?? '--', THEME.secondary, THEME.surface)
          Chip((this.device()?.boardProfile ?? '--') + ' 模式', THEME.secondary, THEME.surface)
          Chip('心跳 ' + formatBeijingTime(this.device()?.lastSeenAt ?? null).slice(-8), THEME.secondary, THEME.surface)
        }.width('100%')
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).borderRadius(THEME.card)
        .backgroundColor(this.safe() ? THEME.safeTint : THEME.surface)
    }
  }

  @Builder
  sensor(tile: SensorTile) {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Row().height(16).width(4).borderRadius(2).backgroundColor(tile.color)
        Text(sensorName(tile.key) + ' · ' + tile.model).fontSize(14).fontWeight(FontWeight.Medium)
          .fontColor(THEME.secondary).layoutWeight(1).maxLines(1).minFontSize(11).maxFontSize(14)
        if (this.point(tile.key)?.quality === 'ok') {
          Chip('正常', THEME.safe, THEME.safeTint)
        } else if (this.point(tile.key)) {
          Chip(qualityLabel(this.point(tile.key)?.quality ?? ''), THEME.warn, THEME.warnTint)
        } else {
          Chip('待接入', THEME.secondary, THEME.muted)
        }
      }.width('100%')
      Row({ space: 7 }) {
        Text(this.formatReading(tile.key, this.point(tile.key)?.value)).fontSize(36).fontWeight(FontWeight.Bold)
          .fontColor(THEME.ink).maxLines(1).minFontSize(22).maxFontSize(36)
        Text(this.point(tile.key)?.unit ?? '').fontSize(16).fontColor(THEME.quiet)
      }.height(46)
      Text(this.point(tile.key) ? formatBeijingTime(this.point(tile.key)?.receivedAt ?? null) : '等待传感器上报').fontSize(13).fontColor(THEME.secondary)
    }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).padding(22).alignItems(HorizontalAlign.Start)
  }

  @Builder
  shortcut(name: string, key: string) {
    Row() {
      Text(name).fontSize(14).fontColor(THEME.ink).layoutWeight(1)
      Text('›').fontSize(20).fontColor(THEME.primary)
    }.width('100%').height(64).padding(10).backgroundColor(THEME.muted).borderRadius(THEME.inner)
      .scale(pressScale('card', this.pressed === key)).animation(FAST_ANIM)
      .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, key, this.pressed); })
      .onClick(() => { this.onNavigateTab(key); })
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Column({ space: 6 }) {
            Text('实验室概览').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Row({ space: 7 }) {
              Row().width(8).height(8).borderRadius(4).backgroundColor(this.error ? THEME.warn : THEME.primary)
                .opacity(this.loading ? 0.35 : 1).animation({ duration: 350 })
              Text((this.networkOffline ? '离线快照  ·  ' : '每 5 秒刷新  ·  ') + this.updated).fontSize(13).fontColor(THEME.secondary)
            }
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          if (!this.compact) {
            this.controls()
          }
        }.width('100%')
        if (this.compact) {
          this.controls()
        }
        if (this.error) {
          Text(this.error).fontSize(13).fontColor(THEME.critical)
        }
        this.hero()
        GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 16,
          breakpoints: { value: ['0vp', '520vp', '810vp'], reference: BreakpointsReference.ComponentSize } }) {
          ForEach(this.colorful() ? COLORFUL_SENSORS : SENSORS, (tile: SensorTile) => {
            GridCol() {
              this.sensor(tile)
            }.transition(tabPageTransition())
          }, (tile: SensorTile) => this.selectedDevice + ':' + tile.key)
        }.width('100%')
        GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
          breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
          GridCol() {
            Column({ space: 14 }) {
              Row() {
                Text(this.colorful() ? '光照趋势' : '温度趋势').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
                Button('查看完整分析 →').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).onClick(() => { this.onNavigateTab('history'); })
              }.width('100%')
              if (this.chartError) {
                Text('趋势加载失败').fontSize(13).fontColor(THEME.secondary).height(140)
              } else {
                TrendChartCanvas({ points: this.points, chartHeight: 140 })
              }
            }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
          }
          GridCol() {
            Column({ space: 14 }) {
              Text('快捷操作').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).width('100%').height(40)
              GridRow({ columns: 2, gutter: 12 }) {
                GridCol() { this.shortcut('远程控制执行器', 'control') }
                GridCol() { this.shortcut('调整告警阈值', 'rules') }
                GridCol() { this.shortcut('查看系统审计', 'audit') }
                GridCol() { this.shortcut('多节点设备状态', 'account') }
              }.width('100%')
            }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
          }
        }.width('100%')
      }.width('100%').padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
      .onAreaChange((_old: Area, area: Area) => { this.compact = Number(area.width) < 590; })
  }
}
