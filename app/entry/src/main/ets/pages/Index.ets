import { SmartModal, ModalRequest, ModalSpec } from '../components/SmartModal';
import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, opacityForPress,
  sceneTransition, tabPageTransition, bannerSlideTransition } from '../common/motion';
import { getAccessToken, clearAuth, getUserProfile, formatBeijingTime,
  getRefreshIntervalMs, setRefreshIntervalMs, formatRefreshSeconds,
  getDeviceOrder, setDeviceOrder, sortDevicesByOrder } from '../common/config';
import { THEME, NAV_TABS, NavTabItem, BrandMark, Chip } from '../common/theme';
import { setUnauthorizedHandler, checkHealth, logout, fetchAlarms, fetchDevices,
  fetchLatest, fetchHistory } from '../services/HttpClient';
import { User, Device, Alarm, LatestTelemetry, TelemetryPoint, DeviceTelemetrySnapshot } from '../models/types';
import { LoginView, ServerPanel } from '../views/LoginView';
import { DashboardView } from '../views/DashboardView';
import { ControlView } from '../views/ControlView';
import { ThresholdsAlarmsView } from '../views/ThresholdsAlarmsView';
import { HistoryLogsView } from '../views/HistoryLogsView';

const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

function emptySnapshot(): DeviceTelemetrySnapshot {
  return { latest: [], points: [], updated: '--', error: '', chartError: false };
}

@Component
struct AccountView {
  @Prop deviceId: string = '';
  @Prop devices: Device[] = [];
  @Prop refreshIntervalMs: number = 2500;
  onRefresh: () => void = () => {};
  onSetRefreshInterval: (ms: number) => void = () => {};
  onSetDeviceOrder: (order: string[]) => void = () => {};
  @State busy: boolean = false;
  @State pressed: string = '';
  @State customSeconds: string = formatRefreshSeconds(getRefreshIntervalMs());
  onOpenModal: ModalRequest = () => {};
  private user: User | null = getUserProfile();

  private pinTop(targetId: string): void {
    const order: string[] = this.devices.map((d: Device) => d.deviceId);
    const idx: number = order.indexOf(targetId);
    if (idx > 0) {
      order.splice(idx, 1);
      order.unshift(targetId);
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

  private async signOut(): Promise<void> {
    this.busy = true;
    try {
      await logout();
    } catch (error) {
      // Local sign-out also works offline.
    } finally {
      clearAuth();
      AppStorage.setOrCreate<string>('authState', 'unauthenticated');
    }
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Text('账号与设置').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Row({ space: 14 }) {
          Text(this.user?.displayName.slice(0, 1) || 'S').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
            .width(54).height(54).textAlign(TextAlign.Center).backgroundColor(THEME.tint).borderRadius(THEME.pill)
          Column({ space: 5 }) {
            Text(this.user?.displayName ?? '实验室成员').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text(this.user?.username ?? '--').fontSize(13).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Chip(this.user?.role ?? '--', THEME.primary, THEME.tint)
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
        Column() {
          ServerPanel({ signedIn: true, onOpenModal: this.onOpenModal })
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
        Column({ space: 12 }) {
          Row() {
            Text('数据刷新频率').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
            Chip(`当前 ${formatRefreshSeconds(this.refreshIntervalMs)} 秒`, THEME.primary, THEME.tint)
          }.width('100%')
          Text('选中设备后将在后台持续保活刷新，切换标签页回概览无需重读。')
            .fontSize(13).fontColor(THEME.secondary)
          Row({ space: 8 }) {
            ForEach(REFRESH_PRESETS, (ms: number) => {
              Button(formatRefreshSeconds(ms) + '秒')
                .height(38).fontSize(13).layoutWeight(1).borderRadius(THEME.pill)
                .backgroundColor(this.refreshIntervalMs === ms ? THEME.primary : THEME.muted)
                .fontColor(this.refreshIntervalMs === ms ? THEME.surface : THEME.secondary)
                .onClick(() => {
                  this.customSeconds = formatRefreshSeconds(ms);
                  this.onSetRefreshInterval(ms);
                })
            }, (ms: number) => String(ms))
          }.width('100%')
          Row({ space: 8 }) {
            TextInput({ text: this.customSeconds, placeholder: '自定义 1~60 秒' })
              .type(InputType.Normal).height(44).fontSize(14).fontColor(THEME.ink)
              .backgroundColor(THEME.muted).borderRadius(THEME.inner).layoutWeight(1)
              .onChange((v: string) => { this.customSeconds = v; })
            Button('应用').height(44).fontSize(14).padding({ left: 18, right: 18 })
              .backgroundColor(THEME.primary).fontColor(THEME.surface).borderRadius(THEME.inner)
              .onClick(() => {
                const sec: number = Number(this.customSeconds.trim());
                if (Number.isFinite(sec) && sec >= 1 && sec <= 60) {
                  this.onSetRefreshInterval(sec * 1000);
                  this.customSeconds = formatRefreshSeconds(sec * 1000);
                }
              })
          }.width('100%')
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        Column({ space: 14 }) {
          Row({ space: 8 }) {
            Text('设备与系统架构').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
            Button('恢复默认').height(36).fontSize(13).fontColor(THEME.secondary).backgroundColor(THEME.muted)
              .onClick(() => { this.onSetDeviceOrder([]); })
            Button('刷新').height(36).fontSize(13).fontColor(THEME.primary).backgroundColor(THEME.tint)
              .onClick(() => { this.onRefresh(); })
          }.width('100%')
          Text('Hi3861V100  /  Wi-Fi · MQTT  /  API · MySQL  /  HarmonyOS').fontSize(13).fontColor(THEME.secondary)
          ForEach(this.devices, (d: Device, index: number) => {
            Divider().color(THEME.line)
            Column({ space: 10 }) {
              Row({ space: 8 }) {
                Column({ space: 6 }) {
                  Text(d.deviceId + (d.deviceId === this.deviceId ? '  ·  当前设备' : ''))
                    .fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                  Text(d.hardwareModel + '  ·  ' + d.boardProfile + '  ·  ' + d.firmwareVersion)
                    .fontSize(13).fontColor(THEME.secondary)
                  Text('心跳  ' + formatBeijingTime(d.lastSeenAt)).fontSize(13).fontColor(THEME.secondary)
                }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                if (d.status === 'online') {
                  Chip('在线', THEME.safe, THEME.safeTint)
                } else {
                  Chip('离线', THEME.secondary, THEME.muted)
                }
              }.width('100%')
              Row({ space: 8 }) {
                Button('置顶').height(32).fontSize(12).padding({ left: 12, right: 12 })
                  .backgroundColor(THEME.tint).fontColor(THEME.primary).enabled(index > 0)
                  .onClick(() => { this.pinTop(d.deviceId); })
                Button('↑ 上移').height(32).fontSize(12).padding({ left: 12, right: 12 })
                  .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(index > 0)
                  .onClick(() => { this.moveDevice(index, -1); })
                Button('↓ 下移').height(32).fontSize(12).padding({ left: 12, right: 12 })
                  .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(index < this.devices.length - 1)
                  .onClick(() => { this.moveDevice(index, 1); })
              }.width('100%')
            }.width('100%').alignItems(HorizontalAlign.Start)
          }, (d: Device, index: number) => d.deviceId + ':' + d.status + ':' + index)
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        Column({ space: 12 }) {
          Text('扩展模块').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          ForEach(['报告导出'], (name: string) => {
            Divider().color(THEME.line)
            Row() {
              Text(name).fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
              Chip('Phase-2 · 规划中', THEME.secondary, THEME.muted)
            }.width('100%')
          })
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card)
          .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        Button('退出当前登录').width('100%').height(50).borderRadius(THEME.inner)
          .fontColor(THEME.critical).backgroundColor(THEME.criticalTint).enabled(!this.busy)
          .scale(pressScale('danger', this.pressed === 'logout')).animation(FAST_ANIM)
          .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'logout', this.pressed); })
          .onClick(() => {
            this.onOpenModal({ title: '退出当前登录？', message: '退出后需重新登录才能查看和控制设备。',
              confirmText: '退出登录', cancelText: '取消', tone: 'critical' }, () => { this.signOut(); });
          })
      }.width('100%').constraintSize({ maxWidth: 740 }).alignItems(HorizontalAlign.Start).padding(20)
    }.width('100%').height('100%').align(Alignment.Top)
  }
}

@Entry
@Component
struct Index {
  @StorageLink('authState') @Watch('sessionChanged') authState: string =
    getAccessToken().length > 0 ? 'authenticated' : 'unauthenticated';
  @StorageProp('appInForeground') foreground: boolean = true;
  @StorageProp('networkOffline') @Watch('networkChanged') networkOffline: boolean = false;
  @StorageProp('networkRetryCount') networkRetryCount: number = 0;
  @State activeModal: ModalSpec | null = null;
  @State pressed: string = '';
  @State probing: boolean = false;
  private confirmAction: () => void = () => {};
  private retryTimer: number = -1;
  private delayMs: number = 1000;
  private disposed: boolean = false;
  @State tab: string = 'dashboard';
  @State audit: boolean = false;
  @State rulesFirst: boolean = false;
  @State selectedDevice: string = '';
  @State isLandscape: boolean = false;
  @State user: User | null = getUserProfile();
  @State openAlarms: Alarm[] = [];
  @State alarmReady: boolean = false;
  @State openAlarmCount: number = 0;
  @State refreshIntervalMs: number = getRefreshIntervalMs();
  @State devices: Device[] = [];
  @State currentSnapshot: DeviceTelemetrySnapshot = emptySnapshot();
  @State pollingNow: boolean = false;
  private timer: number = -1;
  private rawDevices: Device[] = [];
  private deviceOrder: string[] = getDeviceOrder();
  private explicitDevice: boolean = false;
  private telemetryCache: Map<string, DeviceTelemetrySnapshot> = new Map<string, DeviceTelemetrySnapshot>();
  private alarmCache: Map<string, Alarm[]> = new Map<string, Alarm[]>();
  private inflight: Set<string> = new Set<string>();

  aboutToAppear(): void {
    this.disposed = false;
    this.refreshIntervalMs = getRefreshIntervalMs();
    this.deviceOrder = getDeviceOrder();
    if (this.networkOffline) this.scheduleProbe();
    setUnauthorizedHandler(() => { this.authState = 'unauthenticated'; });
    if (this.authState === 'authenticated') {
      this.fullPoll();
      this.restartPolling();
    }
  }

  aboutToDisappear(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.timer);
  }

  networkChanged(): void {
    clearTimeout(this.retryTimer);
    this.delayMs = 1000;
    if (this.networkOffline) {
      this.scheduleProbe();
    } else if (this.foreground && this.authState === 'authenticated') {
      this.fullPoll();
    }
  }

  // One read-only probe for all tabs. Never replay a command or a mode change.
  private scheduleProbe(): void {
    clearTimeout(this.retryTimer);
    if (!this.networkOffline || this.disposed) return;
    this.retryTimer = setTimeout(() => {
      if (this.foreground) this.retryNow();
      else this.scheduleProbe();
    }, this.delayMs);
  }

  private async retryNow(): Promise<void> {
    if (this.probing || !this.networkOffline) return;
    clearTimeout(this.retryTimer);
    this.probing = true;
    try {
      await checkHealth();
    } catch (error) {
      this.delayMs = Math.min(this.delayMs * 2, 30000);
    } finally {
      this.probing = false;
      this.scheduleProbe();
    }
  }

  private onOpenModal(spec: ModalSpec, confirm: () => void): void {
    if (this.activeModal !== null) return;
    this.confirmAction = confirm;
    this.activeModal = spec;
  }

  private closeModal(confirmed: boolean): void {
    const action: () => void = this.confirmAction;
    this.confirmAction = () => {};
    this.activeModal = null;
    if (confirmed) action();
  }

  onBackPress(): boolean {
    if (this.activeModal === null) return false;
    this.closeModal(false);
    return true;
  }

  sessionChanged(): void {
    this.closeModal(false);
    this.tab = 'dashboard';
    this.user = getUserProfile();
    this.explicitDevice = false;
    this.selectedDevice = '';
    this.currentSnapshot = emptySnapshot();
    this.openAlarms = [];
    this.openAlarmCount = 0;
    this.alarmReady = false;
    if (this.authState === 'authenticated') {
      this.fullPoll();
      this.restartPolling();
    } else {
      clearInterval(this.timer);
    }
  }

  private restartPolling(): void {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.foreground && !this.networkOffline && this.authState === 'authenticated') {
        this.fullPoll();
      }
    }, this.refreshIntervalMs);
  }

  private setRefreshInterval(ms: number): void {
    const clamped: number = Math.max(1000, Math.min(60000, Math.round(ms)));
    this.refreshIntervalMs = clamped;
    setRefreshIntervalMs(clamped);
    this.restartPolling();
  }

  private setOrder(order: string[]): void {
    this.deviceOrder = order;
    setDeviceOrder(order);
    this.devices = sortDevicesByOrder(this.rawDevices, order);
  }

  private async fullPoll(): Promise<void> {
    if (this.networkOffline || this.authState !== 'authenticated') return;
    await this.loadDevices();
    const id: string = this.selectedDevice;
    if (id.length > 0) {
      this.fetchTelemetry(id);
      this.fetchOpenAlarms(id);
    }
  }

  private async loadDevices(): Promise<void> {
    try {
      const result = await fetchDevices();
      if (this.disposed) return;
      this.rawDevices = result.data ?? [];
      const ordered: Device[] = sortDevicesByOrder(this.rawDevices, this.deviceOrder);
      this.devices = ordered;
      const exists: boolean = this.rawDevices.some((d: Device) => d.deviceId === this.selectedDevice);
      if ((!this.explicitDevice || this.selectedDevice.length === 0 || !exists) && ordered.length > 0) {
        const firstId: string = ordered[0].deviceId;
        if (firstId !== this.selectedDevice) {
          this.selectedDevice = firstId;
          const snap: DeviceTelemetrySnapshot | undefined = this.telemetryCache.get(firstId);
          this.currentSnapshot = snap !== undefined ? snap : emptySnapshot();
          const cachedAlarms: Alarm[] | undefined = this.alarmCache.get(firstId);
          if (cachedAlarms !== undefined) {
            this.openAlarms = cachedAlarms;
            this.openAlarmCount = cachedAlarms.length;
            this.alarmReady = true;
          }
        }
      }
    } catch (error) {
      // Keep existing device list on transient failure.
    }
  }

  private async fetchTelemetry(id: string): Promise<void> {
    if (this.inflight.has(id) || id.length === 0 || this.networkOffline) return;
    this.inflight.add(id);
    if (id === this.selectedDevice) this.pollingNow = true;
    const old: DeviceTelemetrySnapshot = this.telemetryCache.get(id) ?? emptySnapshot();
    const dev: Device | undefined = this.devices.find((d: Device) => d.deviceId === id);
    const sensorKey: string = dev?.boardProfile === 'MOBILE' ? 'vib' : ((dev ? dev.boardProfile === 'COLORFUL' : id === 'lab002') ? 'light' : 'temp');

    let nextLatest: LatestTelemetry[] = old.latest;
    let nextUpdated: string = old.updated;
    let nextError: string = '';
    try {
      const latestResult = await fetchLatest(id);
      nextLatest = latestResult.data ?? [];
      nextUpdated = formatBeijingTime(new Date().toISOString()).slice(-8);
    } catch (error) {
      nextError = '刷新失败，已显示的数据可能过期';
    }

    let nextPoints: TelemetryPoint[] = old.points;
    let nextChartError: boolean = false;
    try {
      const historyResult = await fetchHistory(id, sensorKey, 30);
      nextPoints = historyResult.data ?? [];
    } catch (error) {
      nextChartError = old.points.length === 0;
    }

    const updatedSnap: DeviceTelemetrySnapshot = {
      latest: nextLatest,
      points: nextPoints,
      updated: nextUpdated,
      error: nextError,
      chartError: nextChartError
    };
    this.telemetryCache.set(id, updatedSnap);
    if (!this.disposed && id === this.selectedDevice) {
      this.currentSnapshot = updatedSnap;
      this.pollingNow = false;
    }
    this.inflight.delete(id);
  }

  private async fetchOpenAlarms(id: string): Promise<void> {
    if (id.length === 0 || this.networkOffline) return;
    try {
      const result = await fetchAlarms(id, 'open');
      if (this.disposed) return;
      const alarms: Alarm[] = result.data ?? [];
      this.alarmCache.set(id, alarms);
      if (id === this.selectedDevice) {
        this.openAlarms = alarms;
        this.openAlarmCount = alarms.length;
        this.alarmReady = result.data !== null;
      }
    } catch (error) {
      if (!this.disposed && id === this.selectedDevice && !this.alarmCache.has(id)) {
        this.alarmReady = false;
      }
    }
  }

  private selectDevice(id: string): void {
    this.explicitDevice = true;
    this.selectedDevice = id;
    const cachedSnap: DeviceTelemetrySnapshot | undefined = this.telemetryCache.get(id);
    this.currentSnapshot = cachedSnap !== undefined ? cachedSnap : emptySnapshot();
    const cachedAlarms: Alarm[] | undefined = this.alarmCache.get(id);
    if (cachedAlarms !== undefined) {
      this.openAlarms = cachedAlarms;
      this.openAlarmCount = cachedAlarms.length;
      this.alarmReady = true;
    } else {
      this.openAlarms = [];
      this.openAlarmCount = 0;
      this.alarmReady = false;
    }
    this.fetchTelemetry(id);
    this.fetchOpenAlarms(id);
  }

  private async refreshAlarms(): Promise<void> {
    if (this.selectedDevice.length > 0) await this.fetchOpenAlarms(this.selectedDevice);
  }

  private onNavigateTab(key: string): void {
    this.audit = key === 'audit';
    this.rulesFirst = key === 'rules';
    this.getUIContext().animateTo(SPRING_ANIM, () => {
      this.tab = this.audit ? 'history' : (this.rulesFirst ? 'alarms' : key);
    });
  }

  @Builder
  badge() {
    if (this.openAlarmCount > 0) {
      Text(this.openAlarmCount > 99 ? '99+' : String(this.openAlarmCount)).fontSize(11).fontColor(THEME.surface)
        .height(18).constraintSize({ minWidth: 18 }).textAlign(TextAlign.Center).padding({ left: 4, right: 4 })
        .backgroundColor(THEME.critical).borderRadius(THEME.pill)
    }
  }

  @Builder
  icon(item: NavTabItem) {
    Stack({ alignContent: Alignment.Center }) {
      SymbolGlyph(this.tab === item.key ? item.activeSymbol : item.symbol)
        .fontSize(21)
        .fontColor([this.tab === item.key ? THEME.primary : THEME.secondary])
        .fontWeight(this.tab === item.key ? FontWeight.Medium : FontWeight.Regular)
        .renderingStrategy(SymbolRenderingStrategy.SINGLE)
    }.width(24).height(24)
  }

  @Builder
  sidebar() {
    Column({ space: 10 }) {
      Row({ space: 12 }) {
        BrandMark()
        Column({ space: 3 }) {
          Text('Smart Lab').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          Text('高值仪器状态监测').fontSize(13).fontColor(THEME.secondary)
        }.alignItems(HorizontalAlign.Start)
      }.width('100%').padding({ left: 10, bottom: 24, top: 12 })
      ForEach(NAV_TABS, (item: NavTabItem) => {
        Row({ space: 12 }) {
          this.icon(item)
          Text(item.title).fontSize(15)
            .fontWeight(this.tab === item.key ? FontWeight.Bold : FontWeight.Medium)
            .layoutWeight(1)
            .fontColor(this.tab === item.key ? THEME.primary : THEME.secondary)
          if (item.key === 'alarms') {
            this.badge()
          }
        }.width('100%').height(50).padding({ left: 16, right: 12 }).borderRadius(THEME.pill)
          .alignItems(VerticalAlign.Center)
          .backgroundColor(this.tab === item.key ? THEME.tint : Color.Transparent)
          .scale(pressScale('tab', this.pressed === item.key)).opacity(opacityForPress('tab', this.pressed === item.key))
          .animation(FAST_ANIM)
          .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, item.key, this.pressed); })
          .onClick(() => { this.onNavigateTab(item.key); })
      }, (item: NavTabItem) => item.key)
      Blank()
      Row({ space: 10 }) {
        Column({ space: 4 }) {
          Text(this.user?.displayName ?? '实验室成员').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).maxLines(1)
          Text(this.user?.username ?? '--').fontSize(13).fontColor(THEME.secondary).maxLines(1)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Text('›').fontSize(22).fontColor(THEME.secondary)
      }.width('100%').padding(14).backgroundColor(THEME.muted).borderRadius(THEME.inner)
        .onClick(() => { this.onNavigateTab('account'); })
    }.width(232).height('100%').padding(16).backgroundColor('#F5FFFFFF')
      .borderWidth({ right: 1 }).borderColor(THEME.line)
  }

  @Builder
  bottomBar() {
    Row() {
      ForEach(NAV_TABS, (item: NavTabItem) => {
        Column({ space: 4 }) {
          Stack({ alignContent: Alignment.Center }) {
            Row().height(30).width(this.tab === item.key ? 56 : 30).borderRadius(THEME.pill)
              .backgroundColor(THEME.tint).opacity(this.tab === item.key ? 1 : 0).animation(SPRING_ANIM)
            this.icon(item)
            if (item.key === 'alarms' && this.openAlarmCount > 0) {
              Row() { this.badge() }.position({ x: 34, y: -3 })
            }
          }.width(56).height(30).clip(false)
          Text(item.shortTitle).fontSize(12).lineHeight(16)
            .fontWeight(this.tab === item.key ? FontWeight.Medium : FontWeight.Regular)
            .fontColor(this.tab === item.key ? THEME.primary : THEME.secondary)
            .textAlign(TextAlign.Center)
        }.layoutWeight(1).height('100%').justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center)
          .scale(pressScale('tab', this.pressed === item.key)).opacity(opacityForPress('tab', this.pressed === item.key))
          .animation(FAST_ANIM)
          .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, item.key, this.pressed); })
          .onClick(() => { this.onNavigateTab(item.key); })
      }, (item: NavTabItem) => item.key)
    }.width('100%').height(72).backgroundColor(THEME.surface).borderWidth({ top: 1 }).borderColor(THEME.line)
  }

  @Builder
  content() {
    if (this.tab === 'dashboard') {
      Column() {
        DashboardView({
          selectedDevice: this.selectedDevice,
          devices: this.devices,
          snapshot: this.currentSnapshot,
          alarms: this.openAlarms,
          alarmReady: this.alarmReady,
          loading: this.pollingNow,
          refreshIntervalMs: this.refreshIntervalMs,
          onSelect: (id: string) => { this.selectDevice(id); },
          onRefresh: () => { this.fullPoll(); },
          onSetRefreshInterval: (ms: number) => { this.setRefreshInterval(ms); },
          onSetDeviceOrder: (order: string[]) => { this.setOrder(order); },
          onNavigateTab: (key: string) => { this.onNavigateTab(key); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'control') {
      Column() {
        ControlView({
          deviceId: this.selectedDevice || 'lab001',
          onRequestModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'alarms') {
      Column() {
        ThresholdsAlarmsView({
          deviceId: this.selectedDevice || 'lab001',
          rulesFirst: this.rulesFirst,
          onUpdate: () => { this.refreshAlarms(); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'history') {
      Column() {
        HistoryLogsView({ deviceId: this.selectedDevice || 'lab001', audit: this.audit })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'account') {
      Column() {
        AccountView({
          deviceId: this.selectedDevice,
          devices: this.devices,
          refreshIntervalMs: this.refreshIntervalMs,
          onRefresh: () => { this.fullPoll(); },
          onSetRefreshInterval: (ms: number) => { this.setRefreshInterval(ms); },
          onSetDeviceOrder: (order: string[]) => { this.setOrder(order); },
          onOpenModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    }
  }

  @Builder
  offlineBanner() {
    Row({ space: 10 }) {
      Row().width(8).height(8).borderRadius(4).backgroundColor(THEME.critical)
      Text('网络连接异常 · 已自动退避重试（第 ' + this.networkRetryCount + ' 次）')
        .fontSize(13).fontColor('#92400E').layoutWeight(1)
      Button(this.probing ? '重试中…' : '立即重试').height(38).fontSize(13)
        .backgroundColor('#92400E').fontColor(THEME.surface).enabled(!this.probing)
        .scale(pressScale('secondary', this.pressed === 'retry')).animation(FAST_ANIM)
        .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'retry', this.pressed); })
        .onClick(() => { this.retryNow(); })
    }.width('94%').constraintSize({ maxWidth: 460 }).margin({ top: 10 })
      .padding({ left: 16, right: 6, top: 6, bottom: 6 }).borderRadius(THEME.pill)
      .backgroundBlurStyle(BlurStyle.Thin).backgroundColor('#E6FFFBEB').shadow(THEME.shadow)
      .transition(bannerSlideTransition())
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      if (this.authState === 'unauthenticated') {
        Column() {
          LoginView({ onAuthenticated: () => { this.authState = 'authenticated'; } })
        }.width('100%').height('100%').transition(sceneTransition())
      } else {
        Row() {
          if (this.isLandscape) {
            this.sidebar()
          }
          Column() {
            if (!this.isLandscape) {
              Row({ space: 10 }) {
                BrandMark()
                Text('Smart Lab').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
                Text(this.selectedDevice.length > 0 ? this.selectedDevice : '--')
                  .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
                  .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                  .backgroundColor(THEME.tint).borderRadius(THEME.pill)
              }.width('100%').height(60).padding({ left: 18, right: 18 }).backgroundColor(THEME.surface)
            }
            Column() {
              this.content()
            }.layoutWeight(1).width('100%').constraintSize({ maxWidth: 1360 })
            if (!this.isLandscape) {
              this.bottomBar()
            }
          }.layoutWeight(1).height('100%')
        }.width('100%').height('100%').transition(sceneTransition())
      }
      if (this.networkOffline) {
        this.offlineBanner()
      }
      if (this.activeModal !== null) {
        SmartModal({ spec: this.activeModal, onCancel: () => { this.closeModal(false); },
          onConfirm: () => { this.closeModal(true); } })
      }
    }.width('100%').height('100%').backgroundColor(THEME.canvas)
      .onAreaChange((_old: Area, area: Area) => {
        const w: number = Number(area.width);
        const h: number = Number(area.height);
        if (w > 0 && h > 0) this.isLandscape = w >= 760 && w > h;
      })
  }
}
