import { SmartModal, ModalRequest, ModalSpec } from '../components/SmartModal';
import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, opacityForPress,
  sceneTransition, tabPageTransition, bannerSlideTransition } from '../common/motion';
import { getAccessToken, clearAuth, getUserProfile, formatBeijingTime } from '../common/config';
import { THEME, NAV_TABS, NavTabItem, BrandMark, Chip } from '../common/theme';
import { setUnauthorizedHandler, checkHealth, logout, fetchAlarms, fetchDevices } from '../services/HttpClient';
import { User, Device, Alarm } from '../models/types';
import { LoginView, ServerPanel } from '../views/LoginView';
import { DashboardView } from '../views/DashboardView';
import { ControlView } from '../views/ControlView';
import { ThresholdsAlarmsView } from '../views/ThresholdsAlarmsView';
import { HistoryLogsView } from '../views/HistoryLogsView';

@Component
struct AccountView {
  @Prop deviceId: string = '';
  @State devices: Device[] = [];
  @State error: string = '';
  @State busy: boolean = false;
  @State pressed: string = '';
  onOpenModal: ModalRequest = () => {};
  private user: User | null = getUserProfile();

  aboutToAppear(): void {
    this.load();
  }

  private async load(): Promise<void> {
    try {
      this.devices = (await fetchDevices()).data ?? [];
      this.error = '';
    } catch (error) {
      this.error = '无法获取节点状态';
    }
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
          Text(this.user?.displayName.slice(0, 1) || 'S').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink).fontColor(THEME.primary)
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
        Column({ space: 14 }) {
          Row() {
            Text('设备与系统架构').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
            Button('刷新').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).onClick(() => { this.load(); })
          }.width('100%')
          Text('Hi3861V100  /  Wi-Fi  /  API · MySQL  /  HarmonyOS').fontSize(13).fontColor(THEME.secondary)
          if (this.error) {
            Text(this.error).fontSize(13).fontColor(THEME.critical)
          }
          ForEach(this.devices, (d: Device) => {
            Divider().color(THEME.line)
            Row({ space: 8 }) {
              Column({ space: 6 }) {
                Text(d.deviceId + (d.deviceId === this.deviceId ? '  ·  当前设备' : '')).fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                Text(d.hardwareModel + '  ·  ' + d.boardProfile + '  ·  ' + d.firmwareVersion).fontSize(13).fontColor(THEME.secondary)
                Text('心跳  ' + formatBeijingTime(d.lastSeenAt)).fontSize(13).fontColor(THEME.secondary)
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
              if (d.status === 'online') {
                Chip('在线', THEME.safe, THEME.safeTint)
              } else {
                Chip('离线', THEME.secondary, THEME.muted)
              }
            }.width('100%')
          })
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        Column({ space: 12 }) {
          Text('扩展模块').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          ForEach(['报告导出'], (name: string) => {
            Divider().color(THEME.line)
            Row() {
              Text(name).fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
              Chip('Phase-2 · 规划中', THEME.secondary, THEME.muted)
            }.width('100%')
          })
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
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
  @State selectedDevice: string = 'lab001';
  @State isLandscape: boolean = false;
  @State user: User | null = getUserProfile();
  @State openAlarms: Alarm[] = [];
  @State alarmReady: boolean = false;
  @State openAlarmCount: number = 0;
  private timer: number = -1;
  private sequence: number = 0;

  aboutToAppear(): void {
    this.disposed = false;
    if (this.networkOffline) this.scheduleProbe();
    setUnauthorizedHandler(() => { this.authState = 'unauthenticated'; });
    this.refreshAlarms();
    this.timer = setInterval(() => {
      if (this.foreground) this.refreshAlarms();
    }, 5000);
  }

  aboutToDisappear(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.timer);
    this.sequence++;
  }

  networkChanged(): void {
    clearTimeout(this.retryTimer);
    this.delayMs = 1000;
    if (this.networkOffline) {
      this.scheduleProbe();
    } else if (this.foreground) {
      this.refreshAlarms();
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
    this.selectDevice('lab001');
  }

  private selectDevice(id: string): void {
    this.sequence++;
    this.selectedDevice = id;
    this.openAlarms = [];
    this.openAlarmCount = 0;
    this.alarmReady = false;
    this.refreshAlarms();
  }

  private async refreshAlarms(): Promise<void> {
    if (this.networkOffline || this.authState !== 'authenticated') return;
    const seq: number = ++this.sequence;
    try {
      const result = await fetchAlarms(this.selectedDevice, 'open');
      if (seq !== this.sequence) return;
      this.openAlarms = result.data ?? [];
      this.openAlarmCount = this.openAlarms.length;
      this.alarmReady = result.data !== null;
    } catch (error) {
      if (seq === this.sequence) this.alarmReady = false;
    }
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
          Text('智慧实验室').fontSize(13).fontColor(THEME.secondary)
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
        DashboardView({ selectedDevice: this.selectedDevice, alarms: this.openAlarms, alarmReady: this.alarmReady,
          onSelect: (id: string) => { this.selectDevice(id); },
          onRefresh: () => { this.refreshAlarms(); },
          onNavigateTab: (key: string) => { this.onNavigateTab(key); } })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'control') {
      Column() {
        ControlView({ deviceId: this.selectedDevice, onRequestModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); } })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'alarms') {
      Column() {
        ThresholdsAlarmsView({ deviceId: this.selectedDevice, rulesFirst: this.rulesFirst,
          onUpdate: () => { this.refreshAlarms(); } })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'history') {
      Column() {
        HistoryLogsView({ deviceId: this.selectedDevice, audit: this.audit })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'account') {
      Column() {
        AccountView({ deviceId: this.selectedDevice, onOpenModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); } })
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
                Chip(this.selectedDevice, THEME.primary, THEME.tint)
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
