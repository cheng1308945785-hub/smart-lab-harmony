import { formBindingData, formProvider } from '@kit.FormKit';
import { SmartModal, ModalRequest, ModalSpec } from '../components/SmartModal';
import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, opacityForPress,
  sceneTransition, tabPageTransition, bannerSlideTransition, panelExpandTransition } from '../common/motion';
import { getAccessToken, clearAuth, getUserProfile, formatBeijingTime,
  getRefreshIntervalMs, setRefreshIntervalMs, formatRefreshSeconds,
  getInstrumentOrder, setInstrumentOrder, sortInstrumentsByOrder,
  saveWidgetSummary, getWidgetFormIds, saveCsvToSandbox, copyTextToPasteboard } from '../common/config';
import { THEME, NAV_TABS, NavTabItem, BrandMark, Chip, roleLabel, nodeKindLabel } from '../common/theme';
import { setUnauthorizedHandler, checkHealth, logout, fetchInstruments,
  fetchInstrumentDetail, deleteInstrument, exportInstrumentReport, fetchHistory, HttpClientError } from '../services/HttpClient';
import { User, Alarm, InstrumentSummary, InstrumentDetail, InstrumentNode, InstrumentReading,
  TelemetryPoint, InstrumentSnapshot, WidgetSummaryData } from '../models/types';
import { LoginView, ServerPanel } from '../views/LoginView';
import { DashboardView } from '../views/DashboardView';
import { ControlView } from '../views/ControlView';
import { ThresholdsAlarmsView } from '../views/ThresholdsAlarmsView';
import { HistoryLogsView } from '../views/HistoryLogsView';

const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

function emptySnapshot(): InstrumentSnapshot {
  return { detail: null, points: [], trendSensorKey: 'temp', updated: '--', error: '', chartError: false };
}

@Component
struct AccountView {
  @Prop selectedInstrumentId: number = -1;
  @Prop instruments: InstrumentSummary[] = [];
  @Prop refreshIntervalMs: number = 2500;
  onRefresh: () => void = () => {};
  onSetRefreshInterval: (ms: number) => void = () => {};
  onSetInstrumentOrder: (order: number[]) => void = () => {};
  onDeleteInstrument: (id: number) => void = () => {};
  @State busy: boolean = false;
  @State pressed: string = '';
  @State refreshExpanded: boolean = false;
  @State customSeconds: string = formatRefreshSeconds(getRefreshIntervalMs());
  @State exportNotice: string = '';
  onOpenModal: ModalRequest = () => {};
  private user: User | null = getUserProfile();

  private pinTop(targetId: number): void {
    const order: number[] = this.instruments.map((i: InstrumentSummary) => i.instrumentId);
    const idx: number = order.indexOf(targetId);
    if (idx > 0) {
      order.splice(idx, 1);
      order.unshift(targetId);
      this.onSetInstrumentOrder(order);
    }
  }

  private moveInstrument(index: number, delta: number): void {
    const target: number = index + delta;
    const order: number[] = this.instruments.map((i: InstrumentSummary) => i.instrumentId);
    if (target < 0 || target >= order.length) return;
    const tmp: number = order[target];
    order[target] = order[index];
    order[index] = tmp;
    this.onSetInstrumentOrder(order);
  }

  private nodesText(inst: InstrumentSummary): string {
    if (inst.nodes.length === 0) return '尚未绑定传感节点';
    return inst.nodes.map((n: InstrumentNode) =>
      `${nodeKindLabel(n.nodeKind)}(${n.deviceId} · ${n.status === 'online' ? '在线' : '离线'} · ${formatBeijingTime(n.lastSeenAt).slice(-8)})`
    ).join(' / ');
  }

  private async quickExport(inst: InstrumentSummary): Promise<void> {
    this.busy = true;
    this.exportNotice = '';
    try {
      const res = await exportInstrumentReport(inst.instrumentId, 7);
      if (res.data !== null) {
        const saved: string = saveCsvToSandbox(res.data.filename, res.data.csv);
        copyTextToPasteboard(res.data.csv);
        this.exportNotice = `已导出 ${res.data.filename}（已复制剪贴板${saved.length > 0 ? '并落盘沙箱' : ''}）`;
      }
    } catch (error) {
      this.exportNotice = error instanceof HttpClientError ? error.apiError.message : '导出失败';
    } finally {
      this.busy = false;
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

  @Builder
  stickyTopBar() {
    Row({ space: 12 }) {
      Column({ space: 2 }) {
        Text('账号与设置').fontSize(22).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text(`${this.user?.displayName ?? '实验室成员'} · @${this.user?.username ?? '--'}`)
          .fontSize(12).fontColor(THEME.secondary)
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)

      Chip(this.user?.role ?? '--', THEME.primary, THEME.tint)

      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.arrow_clockwise')).fontSize(17).fontColor([THEME.primary])
      }.width(36).height(36).backgroundColor(THEME.tint).onClick(() => { this.onRefresh(); })

      Button('退出登录').height(34).fontSize(12).fontWeight(FontWeight.Medium).padding({ left: 12, right: 12 })
        .borderRadius(THEME.pill).fontColor(THEME.critical).backgroundColor(THEME.criticalTint)
        .enabled(!this.busy)
        .onClick(() => {
          this.onOpenModal({
            title: '退出当前登录？',
            message: '将仅注销本机当前会话令牌，不影响其他设备在线。',
            confirmText: '退出登录',
            cancelText: '取消',
            tone: 'critical'
          }, () => { this.signOut(); });
        })
    }
    .width('100%')
    .padding({ left: 22, right: 22, top: 12, bottom: 12 })
    .backgroundColor('#F7FFFFFF')
    .borderWidth({ bottom: 1 })
    .borderColor(THEME.line)
    .alignItems(VerticalAlign.Center)
  }

  build() {
    Column() {
      this.stickyTopBar()

      Scroll() {
        Column({ space: 14 }) {
          Row({ space: 14 }) {
            Text(this.user?.displayName.slice(0, 1) || 'S').fontSize(24).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
              .width(50).height(50).textAlign(TextAlign.Center).backgroundColor(THEME.tint).borderRadius(THEME.pill)
            Column({ space: 4 }) {
              Text(this.user?.displayName ?? '实验室成员').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Text('@' + (this.user?.username ?? '--') + ' · 多租户隔离账号').fontSize(13).fontColor(THEME.secondary)
            }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            Chip(this.user?.role ?? '--', THEME.primary, THEME.tint)
          }.width('100%').padding(18).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
            .borderRadius(THEME.card).shadow(THEME.shadow)

          // Collapsible Server Connection Panel
          Column() {
            ServerPanel({ signedIn: true, onOpenModal: this.onOpenModal })
          }.width('100%').padding({ left: 18, right: 18, top: 12, bottom: 12 }).backgroundColor(THEME.surface)
            .border({ width: 1, color: THEME.line }).borderRadius(THEME.card).shadow(THEME.shadow)

          // Collapsible Refresh Frequency Panel (consistent with ServerPanel!)
          Column({ space: 12 }) {
            Row({ space: 8 }) {
              Row().width(7).height(7).borderRadius(4).backgroundColor(THEME.primary)
              Text(`数据刷新频率 · 每 ${formatRefreshSeconds(this.refreshIntervalMs)} 秒刷新`)
                .fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
              Chip(this.refreshExpanded ? '收起 ⌃' : '展开 ⌄', THEME.primary, THEME.tint)
            }.width('100%').height(44)
              .onClick(() => {
                this.customSeconds = formatRefreshSeconds(this.refreshIntervalMs);
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.refreshExpanded = !this.refreshExpanded; });
              })

            if (this.refreshExpanded) {
              Column({ space: 10 }) {
                Text('选中高值仪器后持续保活刷新并同步桌面服务卡片，切换标签页零闪白。')
                  .fontSize(12).fontColor(THEME.secondary)
                Row({ space: 8 }) {
                  ForEach(REFRESH_PRESETS, (ms: number) => {
                    Button(formatRefreshSeconds(ms) + '秒')
                      .height(36).fontSize(13).layoutWeight(1).borderRadius(THEME.pill)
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
                    .type(InputType.Normal).height(42).fontSize(14).fontColor(THEME.ink)
                    .backgroundColor(THEME.muted).borderRadius(THEME.inner).layoutWeight(1)
                    .onChange((v: string) => { this.customSeconds = v; })
                  Button('应用').height(42).fontSize(14).padding({ left: 18, right: 18 })
                    .backgroundColor(THEME.primary).fontColor(THEME.surface).borderRadius(THEME.inner)
                    .onClick(() => {
                      const sec: number = Number(this.customSeconds.trim());
                      if (Number.isFinite(sec) && sec >= 1 && sec <= 60) {
                        this.onSetRefreshInterval(sec * 1000);
                        this.customSeconds = formatRefreshSeconds(sec * 1000);
                      }
                    })
                }.width('100%')
              }.width('100%').padding({ bottom: 6 }).alignItems(HorizontalAlign.Start).transition(panelExpandTransition())
            }
          }.width('100%').padding({ left: 18, right: 18, top: 12, bottom: 12 }).backgroundColor(THEME.surface)
            .border({ width: 1, color: THEME.line }).borderRadius(THEME.card).shadow(THEME.shadow)

          Column({ space: 14 }) {
            Row({ space: 8 }) {
              Text(`我的高值仪器与报表导出（${this.instruments.length}）`).fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
              if (this.instruments.length > 1) {
                Button('恢复默认').height(32).fontSize(12).fontColor(THEME.secondary).backgroundColor(THEME.muted)
                  .onClick(() => { this.onSetInstrumentOrder([]); })
              }
            }.width('100%')
            Text('Hi3861V100 + Android MEMS · 多租户隔离 · MySQL 8.0 · 桌面服务卡片').fontSize(12).fontColor(THEME.secondary)
            if (this.exportNotice.length > 0) {
              Chip(this.exportNotice, THEME.safe, THEME.safeTint)
            }
            if (this.instruments.length === 0) {
              Text('当前账号尚未创建或受邀任何高值仪器。').fontSize(13).fontColor(THEME.secondary)
            }
            ForEach(this.instruments, (inst: InstrumentSummary, index: number) => {
              Divider().color(THEME.line)
              Column({ space: 10 }) {
                Row({ space: 8 }) {
                  Column({ space: 4 }) {
                    Text(inst.name + (inst.instrumentId === this.selectedInstrumentId ? ' · 当前' : ''))
                      .fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                    Text(roleLabel(inst.myRole) + (inst.location.length > 0 ? ' · ' + inst.location : ''))
                      .fontSize(12).fontColor(THEME.secondary)
                    Text(this.nodesText(inst)).fontSize(12).fontColor(THEME.secondary)
                  }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                  Chip(inst.overallStatus === 'alarm' ? '告警中' : (inst.overallStatus === 'online' ? '在线' : '离线'),
                    inst.overallStatus === 'alarm' ? THEME.critical : (inst.overallStatus === 'online' ? THEME.safe : THEME.secondary),
                    inst.overallStatus === 'alarm' ? THEME.criticalTint : (inst.overallStatus === 'online' ? THEME.safeTint : THEME.muted))
                }.width('100%')
                Row({ space: 8 }) {
                  Button() {
                    Row({ space: 4 }) {
                      SymbolGlyph($r('sys.symbol.circle_and_arrow_down')).fontSize(13).fontColor([THEME.primary])
                      Text('导出 CSV').fontSize(12).fontColor(THEME.primary)
                    }.alignItems(VerticalAlign.Center)
                  }.height(32).padding({ left: 10, right: 11 }).borderRadius(THEME.pill)
                    .backgroundColor(THEME.tint).enabled(!this.busy)
                    .onClick(() => { this.quickExport(inst); })
                  if (this.instruments.length > 1) {
                    Button('置顶').height(32).fontSize(12).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                      .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(index > 0)
                      .onClick(() => { this.pinTop(inst.instrumentId); })
                    Button('上移').height(32).fontSize(12).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                      .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(index > 0)
                      .onClick(() => { this.moveInstrument(index, -1); })
                    Button('下移').height(32).fontSize(12).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                      .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(index < this.instruments.length - 1)
                      .onClick(() => { this.moveInstrument(index, 1); })
                  }
                  if (inst.myRole === 'owner') {
                    Button('删除机床').height(32).fontSize(12).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                      .backgroundColor(THEME.criticalTint).fontColor(THEME.critical)
                      .onClick(() => {
                        this.onOpenModal({
                          title: `删除「${inst.name}」？`,
                          message: '删除后将解绑该机床下所有节点并吊销其接入凭据，不可恢复。',
                          confirmText: '确认删除',
                          cancelText: '取消',
                          tone: 'critical'
                        }, () => { this.onDeleteInstrument(inst.instrumentId); });
                      })
                  }
                }.width('100%')
              }.width('100%').alignItems(HorizontalAlign.Start)
            }, (inst: InstrumentSummary, index: number) => `${inst.instrumentId}:${inst.overallStatus}:${index}`)
          }.width('100%').padding(18).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
            .borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
        }.width('100%').constraintSize({ maxWidth: 780 }).alignItems(HorizontalAlign.Start).padding(20)
      }.layoutWeight(1).width('100%').align(Alignment.Top)
    }.width('100%').height('100%')
  }
}

@Entry
@Component
struct Index {
  @StorageLink('authState') @Watch('sessionChanged') authState: string =
    getAccessToken().length > 0 ? 'authenticated' : 'unauthenticated';
  @StorageLink('pendingWidgetTab') @Watch('widgetRouteChanged') pendingWidgetTab: string = '';
  @StorageProp('appInForeground') foreground: boolean = true;
  @StorageProp('networkOffline') @Watch('networkChanged') networkOffline: boolean = false;
  @StorageProp('networkRetryCount') networkRetryCount: number = 0;
  @State activeModal: ModalSpec | null = null;
  @State pressed: string = '';
  @State probing: boolean = false;
  private confirmAction: () => void = () => {};
  private retryTimer: number = -1;
  private delayMs: number = 1000;
  private listReqGen: number = 0;
  private sessionGen: number = 0;
  private disposed: boolean = false;

  @State tab: string = 'dashboard';
  @State audit: boolean = false;
  @State rulesFirst: boolean = false;
  @State historySensor: string = '';
  @State toastText: string = '';
  @State toastTone: string = 'primary';
  private toastTimer: number = -1;
  @State isLandscape: boolean = false;
  @State user: User | null = getUserProfile();
  @State refreshIntervalMs: number = getRefreshIntervalMs();

  @State instruments: InstrumentSummary[] = [];
  @State instrumentsLoaded: boolean = false;
  @State selectedInstrumentId: number = -1;
  @State currentSnapshot: InstrumentSnapshot = emptySnapshot();
  @State openAlarmCount: number = 0;
  @State pollingNow: boolean = false;

  private timer: number = -1;
  private rawInstruments: InstrumentSummary[] = [];
  private instrumentOrder: number[] = getInstrumentOrder();
  private explicitSelect: boolean = false;
  private snapshotCache: Map<number, InstrumentSnapshot> = new Map<number, InstrumentSnapshot>();
  private inflightDetail: Set<number> = new Set<number>();

  aboutToAppear(): void {
    this.disposed = false;
    this.refreshIntervalMs = getRefreshIntervalMs();
    this.instrumentOrder = getInstrumentOrder();
    if (this.networkOffline) this.scheduleProbe();
    setUnauthorizedHandler(() => { this.authState = 'unauthenticated'; });
    this.widgetRouteChanged();
    if (this.authState === 'authenticated') {
      this.fullPoll();
      this.restartPolling();
    }
  }

  aboutToDisappear(): void {
    this.disposed = true;
    this.listReqGen++;
    this.sessionGen++;
    this.inflightDetail.clear();
    this.pollingNow = false;
    clearTimeout(this.retryTimer);
    clearInterval(this.timer);
  }

  widgetRouteChanged(): void {
    if (this.pendingWidgetTab.length === 0) return;
    const target: string = this.pendingWidgetTab;
    this.pendingWidgetTab = '';
    if (this.authState === 'authenticated') {
      this.onNavigateTab(target);
    }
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
    this.listReqGen++;
    this.sessionGen++;
    this.inflightDetail.clear();
    this.pollingNow = false;
    this.closeModal(false);
    this.tab = 'dashboard';
    this.user = getUserProfile();
    this.explicitSelect = false;
    this.selectedInstrumentId = -1;
    this.instruments = [];
    this.rawInstruments = [];
    this.instrumentsLoaded = false;
    this.snapshotCache.clear();
    this.currentSnapshot = emptySnapshot();
    this.openAlarmCount = 0;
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

  private setOrder(order: number[]): void {
    this.instrumentOrder = order;
    setInstrumentOrder(order);
    this.instruments = sortInstrumentsByOrder(this.rawInstruments, order);
  }

  private pushWidgetSnapshot(detail: InstrumentDetail, updatedTime: string): void {
    const findVal = (key: string): InstrumentReading | undefined =>
      detail.latestReadings.find((r: InstrumentReading) => r.sensorKey === key);
    const t: InstrumentReading | undefined = findVal('temp');
    const h: InstrumentReading | undefined = findVal('humi');
    const v: InstrumentReading | undefined = findVal('vib');
    const n: InstrumentReading | undefined = findVal('noise');
    const statusText: string = detail.overallStatus === 'alarm' ? '告警中'
      : (detail.overallStatus === 'online' ? '在线运行' : '离线');
    const summary: WidgetSummaryData = {
      instrumentId: detail.instrumentId,
      instrumentName: detail.name,
      location: detail.location || 'Smart Lab 高值仪器',
      overallStatus: detail.overallStatus,
      statusText,
      tempText: t !== undefined ? `${t.value.toFixed(1)}℃` : '--',
      humiText: h !== undefined ? `${h.value.toFixed(0)}%` : '--',
      vibText: v !== undefined ? `${v.value.toFixed(2)}` : '--',
      noiseText: n !== undefined ? `${Math.round(n.value)}dB` : '--',
      openAlarmCount: detail.openAlarms.filter((a: Alarm) => a.state === 'open').length,
      updatedAt: updatedTime
    };
    saveWidgetSummary(summary);
    const formIds: string[] = getWidgetFormIds();
    for (let i = 0; i < formIds.length; i++) {
      try {
        formProvider.updateForm(formIds[i], formBindingData.createFormBindingData(summary as Object)).catch(() => {});
      } catch (error) {
        // ignore detached card error
      }
    }
  }

  private async fullPoll(): Promise<void> {
    const gen: number = ++this.listReqGen;
    if (this.networkOffline || this.authState !== 'authenticated') return;
    await this.loadInstruments(gen);
    if (this.disposed || gen !== this.listReqGen) return;
    if (this.selectedInstrumentId > 0) {
      await this.fetchDetail(this.selectedInstrumentId);
    }
  }

  private async loadInstruments(gen: number): Promise<void> {
    try {
      const result = await fetchInstruments();
      if (this.disposed || gen !== this.listReqGen) return;
      this.rawInstruments = result.data ?? [];
      const ordered: InstrumentSummary[] = sortInstrumentsByOrder(this.rawInstruments, this.instrumentOrder);
      this.instruments = ordered;
      this.instrumentsLoaded = true;

      if (ordered.length === 0) {
        this.selectedInstrumentId = -1;
        this.currentSnapshot = emptySnapshot();
        this.openAlarmCount = 0;
        return;
      }
      const exists: boolean = ordered.some((i: InstrumentSummary) => i.instrumentId === this.selectedInstrumentId);
      if (!this.explicitSelect || this.selectedInstrumentId <= 0 || !exists) {
        const firstId: number = ordered[0].instrumentId;
        if (firstId !== this.selectedInstrumentId) {
          this.selectedInstrumentId = firstId;
          const cached: InstrumentSnapshot | undefined = this.snapshotCache.get(firstId);
          this.currentSnapshot = cached !== undefined ? cached : emptySnapshot();
          this.openAlarmCount = cached?.detail !== null && cached?.detail !== undefined
            ? cached.detail.openAlarms.filter((a: Alarm) => a.state === 'open').length
            : ordered[0].openAlarmCount;
        }
      }
    } catch (error) {
      // retain existing list on transient error
    }
  }

  private async fetchDetail(instrumentId: number): Promise<void> {
    if (this.inflightDetail.has(instrumentId) || instrumentId <= 0 || this.networkOffline) return;
    const session: number = this.sessionGen;
    this.inflightDetail.add(instrumentId);
    if (instrumentId === this.selectedInstrumentId) this.pollingNow = true;
    const old: InstrumentSnapshot = this.snapshotCache.get(instrumentId) ?? emptySnapshot();

    try {
      const detailRes = await fetchInstrumentDetail(instrumentId);
      if (this.disposed || session !== this.sessionGen || instrumentId !== this.selectedInstrumentId) return;
      const detail: InstrumentDetail | null = detailRes.data;
      if (detail === null || detail.instrumentId !== instrumentId) return;

      const envNode: InstrumentNode | undefined = detail.nodes.find((n: InstrumentNode) => n.nodeKind === 'hi3861');
      const phoneNode: InstrumentNode | undefined = detail.nodes.find((n: InstrumentNode) => n.nodeKind === 'phone');
      const trendNode: InstrumentNode | undefined = envNode ?? phoneNode ?? detail.nodes[0];
      const trendSensorKey: string = (trendNode?.nodeKind === 'phone' || trendNode?.boardProfile === 'MOBILE')
        ? 'vib'
        : (trendNode?.boardProfile === 'COLORFUL' ? 'light' : 'temp');

      let nextPoints: TelemetryPoint[] = [];
      let nextChartError: boolean = false;
      if (trendNode !== undefined) {
        try {
          const histRes = await fetchHistory(trendNode.deviceId, trendSensorKey, 30);
          nextPoints = histRes.data ?? [];
        } catch (error) {
          nextPoints = old.points;
          nextChartError = old.points.length === 0;
        }
      }

      if (this.disposed || session !== this.sessionGen || instrumentId !== this.selectedInstrumentId) return;
      const updatedTime: string = formatBeijingTime(new Date().toISOString()).slice(-8);
      const snap: InstrumentSnapshot = {
        detail,
        points: nextPoints,
        trendSensorKey,
        updated: updatedTime,
        error: '',
        chartError: nextChartError
      };
      this.snapshotCache.set(instrumentId, snap);
      this.currentSnapshot = snap;
      this.openAlarmCount = detail.openAlarms.filter((a: Alarm) => a.state === 'open').length;
      this.pushWidgetSnapshot(detail, updatedTime);
    } catch (error) {
      if (this.disposed || session !== this.sessionGen || instrumentId !== this.selectedInstrumentId) return;
      const errSnap: InstrumentSnapshot = {
        detail: old.detail,
        points: old.points,
        trendSensorKey: old.trendSensorKey,
        updated: old.updated,
        error: '刷新失败，当前保留缓存快照',
        chartError: old.chartError
      };
      this.snapshotCache.set(instrumentId, errSnap);
      this.currentSnapshot = errSnap;
    } finally {
      if (session === this.sessionGen) {
        this.inflightDetail.delete(instrumentId);
        if (instrumentId === this.selectedInstrumentId) this.pollingNow = false;
      }
    }
  }

  private selectInstrument(id: number): void {
    this.explicitSelect = true;
    this.selectedInstrumentId = id;
    const cached: InstrumentSnapshot | undefined = this.snapshotCache.get(id);
    this.currentSnapshot = cached !== undefined ? cached : emptySnapshot();
    const sum: InstrumentSummary | undefined = this.instruments.find((i: InstrumentSummary) => i.instrumentId === id);
    this.openAlarmCount = cached?.detail !== null && cached?.detail !== undefined
      ? cached.detail.openAlarms.filter((a: Alarm) => a.state === 'open').length
      : (sum?.openAlarmCount ?? 0);
    this.fetchDetail(id);
  }

  private handleInstrumentCreated(inst: InstrumentSummary): void {
    this.rawInstruments = this.rawInstruments.concat([inst]);
    this.instruments = sortInstrumentsByOrder(this.rawInstruments, this.instrumentOrder);
    this.instrumentsLoaded = true;
    this.selectInstrument(inst.instrumentId);
    this.fullPoll();
  }

  private async handleDeleteInstrument(instrumentId: number): Promise<void> {
    try {
      await deleteInstrument(instrumentId);
      this.snapshotCache.delete(instrumentId);
      if (this.selectedInstrumentId === instrumentId) {
        this.explicitSelect = false;
        this.selectedInstrumentId = -1;
      }
      await this.fullPoll();
    } catch (error) {
      if (error instanceof HttpClientError) {
        // swallow
      }
    }
  }

  private currentInstrumentName(): string {
    const found: InstrumentSummary | undefined = this.instruments.find((i: InstrumentSummary) => i.instrumentId === this.selectedInstrumentId);
    return found !== undefined ? found.name : '未创建机床';
  }

  private showToast(text: string, tone: string = 'primary'): void {
    clearTimeout(this.toastTimer);
    this.toastText = text;
    this.toastTone = tone;
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
    }, 2400);
  }

  private openSensorHistory(sensorKey: string): void {
    this.historySensor = sensorKey;
    this.audit = false;
    this.rulesFirst = false;
    this.getUIContext().animateTo(SPRING_ANIM, () => {
      this.tab = 'history';
    });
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
          instruments: this.instruments,
          instrumentsLoaded: this.instrumentsLoaded,
          selectedInstrumentId: this.selectedInstrumentId,
          snapshot: this.currentSnapshot,
          loading: this.pollingNow,
          refreshIntervalMs: this.refreshIntervalMs,
          onSelectInstrument: (id: number) => { this.selectInstrument(id); },
          onRefresh: () => { this.fullPoll(); },
          onSetRefreshInterval: (ms: number) => { this.setRefreshInterval(ms); },
          onSetInstrumentOrder: (order: number[]) => { this.setOrder(order); },
          onNavigateTab: (key: string) => { this.onNavigateTab(key); },
          onOpenSensorHistory: (sensorKey: string) => { this.openSensorHistory(sensorKey); },
          onOpenModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); },
          onToast: (text: string, tone: string) => { this.showToast(text, tone); },
          onInstrumentCreated: (inst: InstrumentSummary) => { this.handleInstrumentCreated(inst); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'control') {
      Column() {
        ControlView({
          instrumentName: this.currentInstrumentName(),
          detail: this.currentSnapshot.detail,
          onRequestModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); },
          onRefreshInstrument: () => { this.fullPoll(); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'alarms') {
      Column() {
        ThresholdsAlarmsView({
          instrumentId: this.selectedInstrumentId,
          instrumentName: this.currentInstrumentName(),
          detail: this.currentSnapshot.detail,
          rulesFirst: this.rulesFirst,
          onUpdate: () => { this.fullPoll(); },
          onOpenModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'history') {
      Column() {
        HistoryLogsView({
          instrumentId: this.selectedInstrumentId,
          instrumentName: this.currentInstrumentName(),
          detail: this.currentSnapshot.detail,
          audit: this.audit,
          initialSensor: this.historySensor,
          onOpenModal: (spec: ModalSpec, confirm: () => void) => { this.onOpenModal(spec, confirm); }
        })
      }.width('100%').height('100%').transition(tabPageTransition())
    } else if (this.tab === 'account') {
      Column() {
        AccountView({
          selectedInstrumentId: this.selectedInstrumentId,
          instruments: this.instruments,
          refreshIntervalMs: this.refreshIntervalMs,
          onRefresh: () => { this.fullPoll(); },
          onSetRefreshInterval: (ms: number) => { this.setRefreshInterval(ms); },
          onSetInstrumentOrder: (order: number[]) => { this.setOrder(order); },
          onDeleteInstrument: (id: number) => { this.handleDeleteInstrument(id); },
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
                Text(this.currentInstrumentName())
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
      if (this.toastText.length > 0) {
        Row({ space: 8 }) {
          Row().width(8).height(8).borderRadius(4)
            .backgroundColor(this.toastTone === 'safe' ? '#34D399' : (this.toastTone === 'critical' ? '#FB7185' : (this.toastTone === 'warn' ? '#FBBF24' : '#60A5FA')))
          Text(this.toastText).fontSize(13).fontWeight(FontWeight.Medium).fontColor('#F8FAFC').maxLines(2)
        }.constraintSize({ maxWidth: 440 }).margin({ top: 14 })
          .padding({ left: 16, right: 16, top: 10, bottom: 10 }).borderRadius(THEME.pill)
          .backgroundColor('#EB0F172A').shadow(THEME.shadow)
          .transition(bannerSlideTransition())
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
