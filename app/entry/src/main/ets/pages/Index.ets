import { getAccessToken, clearAuth, getUserProfile, formatBeijingTime } from '../common/config';
import { THEME, NAV_TABS, NavTabItem, BrandMark, Chip } from '../common/theme';
import { setUnauthorizedHandler, logout, fetchAlarms, fetchDevices } from '../services/HttpClient';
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
          ServerPanel({ signedIn: true })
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
          ForEach(['MQTT 实时推送', '多节点协同', '报告导出'], (name: string) => {
            Divider().color(THEME.line)
            Row() {
              Text(name).fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
              Chip('Phase-2 · 规划中', THEME.secondary, THEME.muted)
            }.width('100%')
          })
        }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        Button('退出当前登录').width('100%').height(50).borderRadius(THEME.inner)
          .fontColor(THEME.critical).backgroundColor(THEME.criticalTint).enabled(!this.busy)
          .onClick(() => { this.signOut(); })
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
    setUnauthorizedHandler(() => { this.authState = 'unauthenticated'; });
    this.refreshAlarms();
    this.timer = setInterval(() => {
      if (this.foreground) this.refreshAlarms();
    }, 5000);
  }

  aboutToDisappear(): void {
    clearInterval(this.timer);
    this.sequence++;
  }

  sessionChanged(): void {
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
    if (this.authState !== 'authenticated') return;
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
    this.tab = this.audit ? 'history' : (this.rulesFirst ? 'alarms' : key);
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
    Path().commands(item.path).width(24).height(24).fillOpacity(0).strokeWidth(1.8)
      .stroke(this.tab === item.key ? THEME.primary : THEME.secondary)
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
          Text(item.title).fontSize(15).fontWeight(FontWeight.Medium).layoutWeight(1)
            .fontColor(this.tab === item.key ? THEME.primary : THEME.secondary)
          if (item.key === 'alarms') {
            this.badge()
          }
        }.width('100%').height(50).padding({ left: 16, right: 12 }).borderRadius(THEME.pill)
          .backgroundColor(this.tab === item.key ? THEME.tint : Color.Transparent)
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
        Column({ space: 3 }) {
          Row({ space: 2 }) {
            this.icon(item)
            if (item.key === 'alarms') {
              this.badge()
            }
          }.height(30).width('100%').constraintSize({ maxWidth: 62 }).justifyContent(FlexAlign.Center)
            .backgroundColor(this.tab === item.key ? THEME.tint : Color.Transparent).borderRadius(THEME.pill)
          Text(item.shortTitle).fontSize(12).fontColor(this.tab === item.key ? THEME.primary : THEME.secondary)
          Row().width(5).height(5).borderRadius(3).backgroundColor(this.tab === item.key ? THEME.primary : Color.Transparent)
        }.layoutWeight(1).onClick(() => { this.onNavigateTab(item.key); })
      }, (item: NavTabItem) => item.key)
    }.width('100%').height(72).backgroundColor(THEME.surface).borderWidth({ top: 1 }).borderColor(THEME.line)
  }

  @Builder
  content() {
    if (this.tab === 'dashboard') {
      DashboardView({ selectedDevice: this.selectedDevice, alarms: this.openAlarms, alarmReady: this.alarmReady,
        onSelect: (id: string) => { this.selectDevice(id); },
        onRefresh: () => { this.refreshAlarms(); },
        onNavigateTab: (key: string) => { this.onNavigateTab(key); } })
    } else if (this.tab === 'control') {
      ControlView({ deviceId: this.selectedDevice })
    } else if (this.tab === 'alarms') {
      ThresholdsAlarmsView({ deviceId: this.selectedDevice, rulesFirst: this.rulesFirst,
        onUpdate: () => { this.refreshAlarms(); } })
    } else if (this.tab === 'history') {
      HistoryLogsView({ deviceId: this.selectedDevice, audit: this.audit })
    } else if (this.tab === 'account') {
      AccountView({ deviceId: this.selectedDevice })
    }
  }

  build() {
    Column() {
      if (this.authState === 'unauthenticated') {
        LoginView({ onAuthenticated: () => { this.authState = 'authenticated'; } })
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
        }.width('100%').height('100%')
      }
    }.width('100%').height('100%').backgroundColor(THEME.canvas)
      .onAreaChange((_old: Area, area: Area) => {
        const w: number = Number(area.width);
        if (w > 0) this.isLandscape = w >= 760;
      })
  }
}
