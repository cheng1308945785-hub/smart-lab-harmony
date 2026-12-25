import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, tabPageTransition,
  panelExpandTransition, modalBackdropTransition, modalCardTransition } from '../common/motion';
import { Device, LatestTelemetry, Alarm, DeviceTelemetrySnapshot } from '../models/types';
import { formatBeijingTime, formatRefreshSeconds } from '../common/config';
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

const VIB_TILE: SensorTile = { key: 'vib', model: 'MEMS', color: THEME.critical };
const NOISE_TILE: SensorTile = { key: 'noise', model: '声学', color: THEME.primary };
const COLORFUL_SENSORS: SensorTile[] = [SENSORS[4], SENSORS[3], SENSORS[0], SENSORS[1], SENSORS[2]];
const MOBILE_SENSORS: SensorTile[] = [VIB_TILE, NOISE_TILE, SENSORS[0], SENSORS[1], SENSORS[2]];
const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

@Component
export struct DashboardView {
  @StorageProp('networkOffline') networkOffline: boolean = false;
  @Prop selectedDevice: string = '';
  @Prop devices: Device[] = [];
  @Prop snapshot: DeviceTelemetrySnapshot = { latest: [], points: [], updated: '--', error: '', chartError: false };
  @Prop alarms: Alarm[] = [];
  @Prop alarmReady: boolean = false;
  @Prop loading: boolean = false;
  @Prop refreshIntervalMs: number = 2500;
  onSelect: (id: string) => void = () => {};
  onRefresh: () => void = () => {};
  onNavigateTab: (key: string) => void = () => {};
  onSetRefreshInterval: (ms: number) => void = () => {};
  onSetDeviceOrder: (order: string[]) => void = () => {};
  @State pressed: string = '';
  @State compact: boolean = true;
  @State quickPicker: boolean = false;
  @State orderPicker: boolean = false;
  @State customSeconds: string = '2.5';

  private device(): Device | undefined {
    return this.devices.find((d: Device) => d.deviceId === this.selectedDevice);
  }

  private isMobile(): boolean {
    return this.device()?.boardProfile === 'MOBILE';
  }

  private colorful(): boolean {
    const profile: string | undefined = this.device()?.boardProfile;
    return profile ? profile === 'COLORFUL' : false;
  }

  private point(key: string): LatestTelemetry | undefined {
    return this.snapshot.latest.find((p: LatestTelemetry) => p.sensorKey === key);
  }

  private formatReading(key: string, value?: number): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '--';
    if (key === 'vib') return value.toFixed(2);
    if (key === 'temp' || key === 'humi') return value.toFixed(1);
    return String(Math.round(value));
  }

  private safe(): boolean {
    return !this.networkOffline && this.alarmReady && this.snapshot.error.length === 0 &&
      this.device()?.status === 'online' && this.snapshot.latest.length > 0 &&
      this.snapshot.latest.every((p: LatestTelemetry) => p.quality === 'ok');
  }

  private pinTop(deviceId: string): void {
    const order: string[] = this.devices.map((d: Device) => d.deviceId);
    const idx: number = order.indexOf(deviceId);
    if (idx > 0) {
      order.splice(idx, 1);
      order.unshift(deviceId);
      this.onSetDeviceOrder(order);
    }
  }

  private moveDevice(index: number, delta: number): void {
    const target: number = index + delta;
    const order: string[] = this.devices.map((d: Device) => d.deviceId);
    if (target < 0 || target >= order.length) return;
    const tmp: string = order[target];
    order[target] = order[index];
    order[index] = tmp;
    this.onSetDeviceOrder(order);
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
          }, (d: Device) => d.deviceId + ':' + d.status)
        }
      }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).layoutWeight(1).align(Alignment.Start)
      Button('排序').height(40).fontSize(13).fontColor(THEME.secondary).backgroundColor(THEME.surface)
        .padding({ left: 12, right: 12 })
        .scale(pressScale('secondary', this.pressed === 'order')).animation(FAST_ANIM)
        .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'order', this.pressed); })
        .onClick(() => { this.orderPicker = true; })
      Button('刷新').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).width(68)
        .enabled(!this.networkOffline)
        .scale(pressScale('secondary', this.pressed === 'refresh')).animation(FAST_ANIM)
        .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'refresh', this.pressed); })
        .onClick(() => { this.onRefresh(); })
    }.width(this.compact ? '100%' : 420)
  }

  @Builder
  refreshBar() {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        ForEach(REFRESH_PRESETS, (ms: number) => {
          Button(formatRefreshSeconds(ms) + '秒')
            .height(34).fontSize(13).layoutWeight(1).borderRadius(THEME.pill)
            .backgroundColor(this.refreshIntervalMs === ms ? THEME.primary : THEME.muted)
            .fontColor(this.refreshIntervalMs === ms ? THEME.surface : THEME.secondary)
            .onClick(() => {
              this.customSeconds = formatRefreshSeconds(ms);
              this.onSetRefreshInterval(ms);
              this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = false; });
            })
        }, (ms: number) => String(ms))
      }.width('100%')
      Row({ space: 8 }) {
        TextInput({ text: this.customSeconds, placeholder: '自定义 1~60 秒' })
          .type(InputType.Normal).height(38).fontSize(14).fontColor(THEME.ink)
          .backgroundColor(THEME.muted).borderRadius(THEME.inner).layoutWeight(1)
          .onChange((v: string) => { this.customSeconds = v; })
        Button('应用').height(38).fontSize(13).padding({ left: 16, right: 16 })
          .backgroundColor(THEME.primary).fontColor(THEME.surface).borderRadius(THEME.inner)
          .onClick(() => {
            const sec: number = Number(this.customSeconds.trim());
            if (Number.isFinite(sec) && sec >= 1 && sec <= 60) {
              this.onSetRefreshInterval(sec * 1000);
              this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = false; });
            }
          })
      }.width('100%')
    }.width('100%').constraintSize({ maxWidth: 420 }).padding(14)
      .backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
      .transition(panelExpandTransition())
  }

  @Builder
  hero() {
    if (this.alarms.length > 0) {
      Column({ space: 10 }) {
        Row({ space: 6 }) {
          Text(this.alarms.length + ' 条活跃告警').fontSize(17).fontWeight(FontWeight.Bold)
            .fontColor(THEME.critical).layoutWeight(1)
          Button('前往处理 →').fontSize(14).height(40).backgroundColor(THEME.critical).fontColor(THEME.surface)
            .scale(pressScale('card', this.pressed === 'hero')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'hero', this.pressed); })
            .onClick(() => { this.onNavigateTab('alarms'); })
        }.width('100%')
        Text((this.alarmReady ? '' : '上次同步 · ') + this.alarms[0].message).fontSize(13).fontColor(THEME.secondary)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).backgroundColor(THEME.criticalTint)
        .borderRadius(THEME.card).onClick(() => { this.onNavigateTab('alarms'); })
    } else {
      Column({ space: 12 }) {
        Text(this.safe() ? '高值仪器运行平稳 · 各项指标正常' :
          (this.device()?.status === 'offline' ? '设备离线 · 仅显示历史读数' :
          (!this.alarmReady ? '告警状态待同步' : '暂无活跃告警 · 等待有效读数')))
          .fontSize(17).fontWeight(FontWeight.Bold).fontColor(this.safe() ? THEME.safe : THEME.secondary)
        Flex({ wrap: FlexWrap.Wrap }) {
          Text(this.device()?.hardwareModel ?? '--')
            .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).borderRadius(THEME.pill)
          Text((this.device()?.boardProfile ?? '--') + ' 模式')
            .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).borderRadius(THEME.pill)
          Text('心跳 ' + formatBeijingTime(this.device()?.lastSeenAt ?? null).slice(-8))
            .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).borderRadius(THEME.pill)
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
      Text(this.point(tile.key) ? formatBeijingTime(this.point(tile.key)?.receivedAt ?? null) : '等待传感器上报')
        .fontSize(13).fontColor(THEME.secondary)
    }.width('100%').padding(22).backgroundColor(THEME.surface).borderRadius(THEME.card)
      .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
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

  @Builder
  orderModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition())
        .onClick(() => { this.orderPicker = false; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('实验室显示顺序').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text('调整后全端立即生效，且启动默认进入排在第一位的实验室。')
          .fontSize(13).fontColor(THEME.secondary)
        Column({ space: 8 }) {
          ForEach(this.devices, (d: Device, index: number) => {
            Row({ space: 6 }) {
              Column({ space: 2 }) {
                Text(d.deviceId).fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                Text(d.boardProfile + ' · ' + (d.status === 'online' ? '在线' : '离线'))
                  .fontSize(12).fontColor(d.status === 'online' ? THEME.safe : THEME.secondary)
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
              Button('置顶').height(34).fontSize(12).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.tint).fontColor(THEME.primary).enabled(index > 0)
                .onClick(() => { this.pinTop(d.deviceId); })
              Button('↑').height(34).fontSize(13).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).enabled(index > 0)
                .onClick(() => { this.moveDevice(index, -1); })
              Button('↓').height(34).fontSize(13).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).enabled(index < this.devices.length - 1)
                .onClick(() => { this.moveDevice(index, 1); })
            }.width('100%').padding(12).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          }, (d: Device, index: number) => d.deviceId + ':' + index)
        }.width('100%')
        Row({ space: 12 }) {
          Button('恢复默认').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary)
            .onClick(() => { this.onSetDeviceOrder([]); })
          Button('完成').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface)
            .onClick(() => { this.orderPicker = false; })
        }.width('100%').margin({ top: 4 })
      }.width('90%').constraintSize({ maxWidth: 440 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).shadow({ radius: 36, color: '#260F172A', offsetY: 12 })
        .onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Scroll() {
        Column({ space: 16 }) {
          Row() {
            Column({ space: 6 }) {
              Text('实验室概览').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Row({ space: 7 }) {
                Row().width(8).height(8).borderRadius(4)
                  .backgroundColor(this.snapshot.error.length > 0 ? THEME.warn : THEME.primary)
                  .opacity(this.loading ? 0.35 : 1).animation({ duration: 350 })
                Text((this.networkOffline ? '离线快照  ·  ' : `每 ${formatRefreshSeconds(this.refreshIntervalMs)} 秒刷新  ·  `) + this.snapshot.updated + ' ▾')
                  .fontSize(13).fontColor(THEME.secondary)
              }.padding({ top: 2, bottom: 2 }).onClick(() => {
                this.customSeconds = formatRefreshSeconds(this.refreshIntervalMs);
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = !this.quickPicker; });
              })
            }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            if (!this.compact) {
              this.controls()
            }
          }.width('100%')
          if (this.quickPicker) {
            this.refreshBar()
          }
          if (this.compact) {
            this.controls()
          }
          if (this.snapshot.error.length > 0) {
            Text(this.snapshot.error).fontSize(13).fontColor(THEME.critical)
          }
          this.hero()
          GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 16,
            breakpoints: { value: ['0vp', '520vp', '810vp'], reference: BreakpointsReference.ComponentSize } }) {
            ForEach(this.isMobile() ? MOBILE_SENSORS : (this.colorful() ? COLORFUL_SENSORS : SENSORS), (tile: SensorTile) => {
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
                  Text(this.isMobile() ? '仪器震动趋势' : (this.colorful() ? '光照趋势' : '温度趋势')).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
                  Button('查看完整分析 →').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint)
                    .onClick(() => { this.onNavigateTab('history'); })
                }.width('100%')
                if (this.snapshot.chartError) {
                  Text('趋势加载失败').fontSize(13).fontColor(THEME.secondary).height(140)
                } else {
                  TrendChartCanvas({ points: this.snapshot.points, chartHeight: 140 })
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
        }.width('100%').padding(20).alignItems(HorizontalAlign.Start)
      }.width('100%').height('100%').align(Alignment.Top)
        .onAreaChange((_old: Area, area: Area) => { this.compact = Number(area.width) < 640; })
      if (this.orderPicker) {
        this.orderModal()
      }
    }.width('100%').height('100%')
  }
}
