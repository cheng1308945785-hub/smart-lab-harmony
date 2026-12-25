import { FAST_ANIM, SPRING_ANIM, pressScale, touchKey, tabPageTransition,
  panelExpandTransition, modalBackdropTransition, modalCardTransition } from '../common/motion';
import { ModalRequest } from '../components/SmartModal';
import {
  InstrumentSummary,
  InstrumentDetail,
  InstrumentNode,
  InstrumentReading,
  InstrumentMember,
  InstrumentSnapshot,
  InstrumentSnapshotMeta,
  InstrumentCreateRequest,
  InstrumentUpdateRequest,
  InstrumentExportReport,
  MemberUpsertRequest,
  PhonePairingCodeResponse,
  Hi3861ProvisionResponse,
  CommandCreate
} from '../models/types';
import {
  PUBLIC_MQTT_ENDPOINT,
  copyTextToPasteboard,
  formatBeijingTime,
  formatRefreshSeconds,
  saveCsvToSandbox
} from '../common/config';
import {
  HttpClientError,
  createInstrument,
  updateInstrument,
  exportInstrumentReport,
  createPhonePairingCode,
  provisionHi3861Node,
  unbindInstrumentNode,
  upsertInstrumentMember,
  removeInstrumentMember,
  createCommand,
  fetchSnapshotImageDataUrl,
  fetchPreviewImageDataUrl
} from '../services/HttpClient';
import { THEME, Chip, sensorName, qualityLabel, roleLabel, nodeKindLabel } from '../common/theme';
import { HelpTip } from '../components/HelpTip';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface PanoramaTile {
  key: string;
  model: string;
  color: string;
  slot: string;
  min: number;
  max: number;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', model: 'AHT20 · 环境盒', color: THEME.warn, slot: 'hi3861', min: 0, max: 50 },
  { key: 'humi', model: 'AHT20 · 环境盒', color: THEME.primary, slot: 'hi3861', min: 0, max: 100 },
  { key: 'smoke', model: 'MQ-2 · 环境盒', color: THEME.secondary, slot: 'hi3861', min: 0, max: 500 },
  { key: 'vib', model: 'MEMS · 手机节点', color: THEME.critical, slot: 'phone', min: 0, max: 8 },
  { key: 'noise', model: '相对声压估算（未标定）', color: '#0EA5E9', slot: 'phone', min: 30, max: 100 }
];

const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

@Component
export struct DashboardView {
  @StorageProp('networkOffline') networkOffline: boolean = false;
  @Prop instruments: InstrumentSummary[] = [];
  @Prop instrumentsLoaded: boolean = false;
  @Prop selectedInstrumentId: number = -1;
  @Prop @Watch('onSnapshotChanged') snapshot: InstrumentSnapshot = { detail: null, points: [], trendSensorKey: 'temp', updated: '--', error: '', chartError: false };
  @Prop loading: boolean = false;
  @Prop refreshIntervalMs: number = 2500;
  onSelectInstrument: (id: number) => void = () => {};
  onRefresh: () => void = () => {};
  onNavigateTab: (key: string) => void = () => {};
  onOpenSensorHistory: (sensorKey: string) => void = () => {};
  onSetRefreshInterval: (ms: number) => void = () => {};
  onSetInstrumentOrder: (order: number[]) => void = () => {};
  onOpenModal: ModalRequest = () => {};
  onToast: (text: string, tone: string) => void = () => {};
  onInstrumentCreated: (inst: InstrumentSummary) => void = () => {};

  @State pressed: string = '';
  @State compact: boolean = true;
  @State quickPicker: boolean = false;
  @State orderPicker: boolean = false;
  @State customSeconds: string = '2.5';

  @State createOpen: boolean = false;
  @State newName: string = '';
  @State newLocation: string = '';
  @State createBusy: boolean = false;
  @State createErr: string = '';

  @State editOpen: boolean = false;
  @State editName: string = '';
  @State editLocation: string = '';
  @State editBusy: boolean = false;
  @State editErr: string = '';

  @State exportInfo: InstrumentExportReport | null = null;
  @State exportSavedPath: string = '';
  @State exportBusy: boolean = false;
  @State copyFeedback: string = '';

  @State phoneCodeInfo: PhonePairingCodeResponse | null = null;
  @State hwProvisionInfo: Hi3861ProvisionResponse | null = null;
  @State membersOpen: boolean = false;
  @State inviteUser: string = '';
  @State inviteRole: string = 'viewer';
  @State memberBusy: boolean = false;
  @State memberErr: string = '';
  @State actionBusy: boolean = false;
  @State actionFeedback: string = '';
  @State hardwareOpen: boolean = false;
  @State snapBusy: boolean = false;
  @State previewOn: boolean = false;
  @State snapImgUrl: string = '';
  @State snapImgLabel: string = '';
  @State lightboxOpen: boolean = false;
  @State intercomOpen: boolean = false;
  @State ttsDraft: string = '请注意，高值仪器正在巡检，请勿靠近主轴。';
  @State ttsBusy: boolean = false;
  private lastLoadedSnapId: number = 0;
  private previewTimer: number = -1;
  private previewStopTimer: number = -1;

  aboutToDisappear(): void {
    this.stopPreviewTimers();
  }

  private stopPreviewTimers(): void {
    clearInterval(this.previewTimer);
    clearTimeout(this.previewStopTimer);
    this.previewTimer = -1;
    this.previewStopTimer = -1;
  }

  onSnapshotChanged(): void {
    if (this.previewOn || this.selectedInstrumentId <= 0) return;
    const snaps: InstrumentSnapshotMeta[] = this.currentDetail()?.latestSnapshots ?? [];
    if (snaps.length === 0) return;
    const newest: InstrumentSnapshotMeta = snaps[0];
    if (newest.snapshotId === this.lastLoadedSnapId) return;
    this.lastLoadedSnapId = newest.snapshotId;
    this.loadSnapshotImage(this.selectedInstrumentId, newest);
  }

  private async loadSnapshotImage(instrumentId: number, meta: InstrumentSnapshotMeta): Promise<void> {
    try {
      const url: string = await fetchSnapshotImageDataUrl(instrumentId, meta.snapshotId);
      if (instrumentId === this.selectedInstrumentId && !this.previewOn) {
        this.snapImgUrl = url;
        this.snapImgLabel = `${meta.triggerType === 'alarm' ? '告警自动抓拍' : '现场抓拍'} · ${formatBeijingTime(meta.capturedAt).slice(-8)}`;
      }
    } catch (error) {
      // ignore transient snapshot fetch failure
    }
  }

  private ageSec(iso?: string | null): number {
    if (!iso) return -1;
    const t: number = Date.parse(iso);
    if (Number.isNaN(t)) return -1;
    return Math.max(0, Math.floor((Date.now() - t) / 1000));
  }

  private formatAge(sec: number): string {
    if (sec < 0) return '暂无上报';
    if (sec < 5) return '刚刚';
    if (sec < 60) return `${sec}秒前`;
    if (sec < 3600) return `${Math.floor(sec / 60)}分钟前`;
    return `${Math.floor(sec / 3600)}小时前`;
  }

  private canControl(): boolean {
    const r: string = this.myRole();
    return r === 'owner' || r === 'operator';
  }

  private healthLevel(): string {
    if (this.openAlarmCount() > 0) return 'alarm';
    const nodes: InstrumentNode[] = this.currentNodes();
    if (nodes.length === 0 || this.onlineNodeCount() === 0) return 'offline';
    const hasOfflineNode: boolean = nodes.some((n: InstrumentNode) => n.status !== 'online');
    const readings: InstrumentReading[] = this.currentDetail()?.latestReadings ?? [];
    const hasStale: boolean = readings.some((r: InstrumentReading) => {
      const a: number = this.ageSec(r.receivedAt);
      return a > 60;
    });
    if (hasOfflineNode || hasStale || readings.length === 0) return 'degraded';
    return 'safe';
  }

  private offlineNodeNames(): string {
    return this.currentNodes()
      .filter((n: InstrumentNode) => n.status !== 'online')
      .map((n: InstrumentNode) => nodeKindLabel(n.nodeKind))
      .join('、');
  }

  private async triggerManualSnap(): Promise<void> {
    const phone: InstrumentNode | undefined = this.nodeByKind('phone');
    if (phone === undefined || phone.status !== 'online') {
      this.onToast('手机声振节点未在线，无法远程抓拍', 'warn');
      return;
    }
    if (this.snapBusy) return;
    this.snapBusy = true;
    try {
      const payload: CommandCreate = { actuatorKey: 'camera_snap', desiredState: { reason: 'manual' }, ttlSec: 20 };
      await createCommand(phone.deviceId, payload);
      this.onToast('📸 抓拍指令已下发，约 2 秒后自动出图', 'primary');
      setTimeout(() => { this.onRefresh(); }, 2400);
      setTimeout(() => { this.onRefresh(); }, 4800);
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '抓拍指令下发失败', 'critical');
    } finally {
      this.snapBusy = false;
    }
  }

  private async toggleLivePreview(): Promise<void> {
    const phone: InstrumentNode | undefined = this.nodeByKind('phone');
    if (phone === undefined || phone.status !== 'online') {
      this.onToast('手机声振节点未在线，无法开启看护画面', 'warn');
      return;
    }
    const next: boolean = !this.previewOn;
    try {
      const payload: CommandCreate = { actuatorKey: 'camera_snap', desiredState: { reason: next ? 'preview_on' : 'preview_off' }, ttlSec: 20 };
      await createCommand(phone.deviceId, payload);
      this.previewOn = next;
      this.stopPreviewTimers();
      if (next) {
        this.onToast('👁 已开启 1fps 准实时看护（60 秒自动关闭省电）', 'safe');
        const instId: number = this.selectedInstrumentId;
        const pull = async () => {
          if (!this.previewOn || instId !== this.selectedInstrumentId) return;
          try {
            const url: string = await fetchPreviewImageDataUrl(instId);
            if (this.previewOn && instId === this.selectedInstrumentId) {
              this.snapImgUrl = url;
              this.snapImgLabel = `1fps 准实时看护 · ${formatBeijingTime(new Date().toISOString()).slice(-8)}`;
            }
          } catch (e) {
            // wait for first frame
          }
        };
        pull();
        this.previewTimer = setInterval(() => { pull(); }, 1500);
        this.previewStopTimer = setTimeout(() => {
          this.previewOn = false;
          this.stopPreviewTimers();
        }, 62000);
      } else {
        this.onToast('已停止准实时看护', 'warn');
      }
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '切换看护模式失败', 'critical');
    }
  }

  private triggerQuickEmergency(): void {
    const phone: InstrumentNode | undefined = this.nodeByKind('phone');
    const env: InstrumentNode | undefined = this.nodeByKind('hi3861');
    const target: InstrumentNode | undefined = (phone !== undefined && phone.status === 'online')
      ? phone
      : ((env !== undefined && env.status === 'online') ? env : undefined);
    if (target === undefined) {
      this.onToast('当前无在线节点可触发应急声光', 'warn');
      return;
    }
    const isPhone: boolean = target.nodeKind === 'phone';
    this.onOpenModal({
      title: '触发一键应急声光警示？',
      message: isPhone
        ? `将立即向 ${target.deviceId} 下发全屏红蓝爆闪 + 后置闪光灯爆闪 + 中文警报广播。`
        : `将立即拉响 ${target.deviceId}（Hi3861）板载蜂鸣器警示。`,
      confirmText: '立即触发',
      cancelText: '取消',
      tone: 'critical'
    }, () => {
      const payload: CommandCreate = isPhone
        ? { actuatorKey: 'alarm_strobe', desiredState: { on: true, color: '#E11D48', torch: true }, ttlSec: 15 }
        : { actuatorKey: 'buzzer', desiredState: { on: true }, ttlSec: 15 };
      createCommand(target.deviceId, payload)
        .then(() => { this.onToast('🚨 应急声光指令已下发', 'critical'); })
        .catch((err: Error) => {
          this.onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical');
        });
    });
  }

  private async submitTtsShout(): Promise<void> {
    const phone: InstrumentNode | undefined = this.nodeByKind('phone');
    if (phone === undefined || phone.status !== 'online' || this.ttsDraft.trim().length === 0 || this.ttsBusy) return;
    this.ttsBusy = true;
    try {
      const payload: CommandCreate = { actuatorKey: 'voice_tts', desiredState: { text: this.ttsDraft.trim(), lang: 'zh-CN' }, ttlSec: 30 };
      await createCommand(phone.deviceId, payload);
      this.onToast('🗣️ 中文语音喊话已送达现场手机大喇叭', 'safe');
      this.intercomOpen = false;
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '语音喊话发送失败', 'critical');
    } finally {
      this.ttsBusy = false;
    }
  }

  private currentSummary(): InstrumentSummary | undefined {
    return this.instruments.find((i: InstrumentSummary) => i.instrumentId === this.selectedInstrumentId);
  }

  private currentDetail(): InstrumentDetail | null {
    return this.snapshot.detail;
  }

  private currentNodes(): InstrumentNode[] {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d !== null) return d.nodes;
    const s: InstrumentSummary | undefined = this.currentSummary();
    return s !== undefined ? s.nodes : [];
  }

  private nodeByKind(kind: string): InstrumentNode | undefined {
    return this.currentNodes().find((n: InstrumentNode) => n.nodeKind === kind);
  }

  private myRole(): string {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d !== null) return d.myRole;
    const s: InstrumentSummary | undefined = this.currentSummary();
    return s !== undefined ? s.myRole : 'viewer';
  }

  private isOwner(): boolean {
    return this.myRole() === 'owner';
  }

  private readingByKey(key: string): InstrumentReading | undefined {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d === null) return undefined;
    return d.latestReadings.find((r: InstrumentReading) => r.sensorKey === key);
  }

  private formatReading(key: string, value?: number): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '--';
    if (key === 'vib') return value.toFixed(2);
    if (key === 'temp' || key === 'humi') return value.toFixed(1);
    return String(Math.round(value));
  }

  private gaugePercent(tile: PanoramaTile): number {
    const r: InstrumentReading | undefined = this.readingByKey(tile.key);
    if (r === undefined || Number.isNaN(r.value)) return 0;
    const raw: number = ((r.value - tile.min) / (tile.max - tile.min)) * 100;
    return Math.max(4, Math.min(100, Math.round(raw)));
  }

  private anyNodeOnline(): boolean {
    return this.currentNodes().some((n: InstrumentNode) => n.status === 'online');
  }

  private onlineNodeCount(): number {
    return this.currentNodes().filter((n: InstrumentNode) => n.status === 'online').length;
  }

  private openAlarmCount(): number {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d !== null) return d.openAlarms.length;
    const s: InstrumentSummary | undefined = this.currentSummary();
    return s !== undefined ? s.openAlarmCount : 0;
  }

  private isSafe(): boolean {
    const d: InstrumentDetail | null = this.currentDetail();
    return !this.networkOffline && this.snapshot.error.length === 0 && this.openAlarmCount() === 0 &&
      this.anyNodeOnline() && d !== null && d.latestReadings.length > 0 &&
      d.latestReadings.every((r: InstrumentReading) => r.quality === 'ok');
  }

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

  private async submitCreate(): Promise<void> {
    const cleanName: string = this.newName.trim();
    if (cleanName.length === 0) {
      this.createErr = '请输入高值仪器或机床名称';
      return;
    }
    this.createBusy = true;
    this.createErr = '';
    try {
      const payload: InstrumentCreateRequest = { name: cleanName, location: this.newLocation.trim() };
      const res = await createInstrument(payload);
      if (res.data !== null) {
        this.createOpen = false;
        this.newName = '';
        this.newLocation = '';
        this.onInstrumentCreated(res.data);
      }
    } catch (error) {
      this.createErr = error instanceof HttpClientError ? error.apiError.message : '创建失败，请重试';
    } finally {
      this.createBusy = false;
    }
  }

  private openEdit(): void {
    const s: InstrumentSummary | undefined = this.currentSummary();
    if (s === undefined) return;
    this.editName = s.name;
    this.editLocation = s.location;
    this.editErr = '';
    this.editOpen = true;
  }

  private async submitEdit(): Promise<void> {
    if (this.selectedInstrumentId <= 0) return;
    const cleanName: string = this.editName.trim();
    if (cleanName.length === 0) {
      this.editErr = '仪器名称不能为空';
      return;
    }
    this.editBusy = true;
    this.editErr = '';
    try {
      const payload: InstrumentUpdateRequest = { name: cleanName, location: this.editLocation.trim() };
      await updateInstrument(this.selectedInstrumentId, payload);
      this.editOpen = false;
      this.actionFeedback = '机床信息已更新';
      this.onRefresh();
    } catch (error) {
      this.editErr = error instanceof HttpClientError ? error.apiError.message : '更新失败，请重试';
    } finally {
      this.editBusy = false;
    }
  }

  private async exportCsv(): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.exportBusy) return;
    this.exportBusy = true;
    this.actionFeedback = '';
    this.copyFeedback = '';
    try {
      const res = await exportInstrumentReport(this.selectedInstrumentId, 7);
      if (res.data !== null) {
        this.exportSavedPath = saveCsvToSandbox(res.data.filename, res.data.csv);
        this.exportInfo = res.data;
      }
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : '导出 CSV 报表失败';
    } finally {
      this.exportBusy = false;
    }
  }

  private async generatePhoneCode(): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.actionBusy) return;
    this.actionBusy = true;
    this.actionFeedback = '';
    try {
      const res = await createPhonePairingCode(this.selectedInstrumentId);
      if (res.data !== null) this.phoneCodeInfo = res.data;
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : '生成配对码失败';
    } finally {
      this.actionBusy = false;
    }
  }

  private async provisionHi3861(): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.actionBusy) return;
    this.actionBusy = true;
    this.actionFeedback = '';
    try {
      const res = await provisionHi3861Node(this.selectedInstrumentId);
      if (res.data !== null) {
        this.hwProvisionInfo = res.data;
        this.onRefresh();
      }
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : '签发环境盒凭据失败';
    } finally {
      this.actionBusy = false;
    }
  }

  private confirmUnbind(kind: string, devId: string): void {
    const instId: number = this.selectedInstrumentId;
    if (instId <= 0) return;
    this.onOpenModal({
      title: `解绑${kind === 'hi3861' ? '环境盒 (Hi3861)' : '手机声振节点'}？`,
      message: `将立即吊销 ${devId} 的接入凭据并断开在线通道，历史遥测数据完整保留。`,
      confirmText: '确认解绑',
      cancelText: '取消',
      tone: 'critical'
    }, () => {
      this.executeUnbind(instId, kind, devId);
    });
  }

  private async executeUnbind(instId: number, kind: string, devId: string): Promise<void> {
    this.actionBusy = true;
    try {
      await unbindInstrumentNode(instId, kind);
      this.actionFeedback = `已解绑节点 ${devId}`;
      this.onRefresh();
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : '解绑失败';
    } finally {
      this.actionBusy = false;
    }
  }

  private async submitInvite(): Promise<void> {
    const target: string = this.inviteUser.trim();
    if (this.selectedInstrumentId <= 0 || target.length === 0 || this.memberBusy) return;
    this.memberBusy = true;
    this.memberErr = '';
    try {
      const payload: MemberUpsertRequest = { username: target, role: this.inviteRole };
      await upsertInstrumentMember(this.selectedInstrumentId, payload);
      this.inviteUser = '';
      this.onRefresh();
    } catch (error) {
      this.memberErr = error instanceof HttpClientError ? error.apiError.message : '添加协作者失败';
    } finally {
      this.memberBusy = false;
    }
  }

  private async removeMember(targetUserId: number): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.memberBusy) return;
    this.memberBusy = true;
    this.memberErr = '';
    try {
      await removeInstrumentMember(this.selectedInstrumentId, targetUserId);
      this.onRefresh();
    } catch (error) {
      this.memberErr = error instanceof HttpClientError ? error.apiError.message : '移除成员失败';
    } finally {
      this.memberBusy = false;
    }
  }

  @Builder
  controls() {
    Row({ space: 6 }) {
      Scroll() {
        Row({ space: 6 }) {
          ForEach(this.instruments, (inst: InstrumentSummary) => {
            Button(inst.name + (inst.openAlarmCount > 0 ? ` (${inst.openAlarmCount})` : ''))
              .height(40).fontSize(13).padding({ left: 12, right: 12 })
              .backgroundColor(this.selectedInstrumentId === inst.instrumentId ? THEME.primary : THEME.surface)
              .fontColor(this.selectedInstrumentId === inst.instrumentId ? THEME.surface : THEME.secondary)
              .scale(pressScale('card', this.pressed === String(inst.instrumentId))).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, String(inst.instrumentId), this.pressed); })
              .onClick(() => {
                if (inst.instrumentId === this.selectedInstrumentId) return;
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.onSelectInstrument(inst.instrumentId); });
              })
          }, (inst: InstrumentSummary) => `${inst.instrumentId}:${inst.name}:${inst.overallStatus}:${inst.openAlarmCount}`)
        }
      }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).layoutWeight(1).align(Alignment.Start)
      Button('+ 机床').height(40).fontSize(13).fontColor(THEME.surface).backgroundColor(THEME.primary)
        .padding({ left: 12, right: 12 }).enabled(!this.networkOffline)
        .onClick(() => { this.createErr = ''; this.createOpen = true; })
      if (this.instruments.length > 1) {
        Button('排序').height(40).fontSize(13).fontColor(THEME.secondary).backgroundColor(THEME.surface)
          .padding({ left: 12, right: 12 })
          .onClick(() => { this.orderPicker = true; })
      }
      Button('刷新').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).width(64)
        .enabled(!this.networkOffline)
        .onClick(() => { this.onRefresh(); })
    }.width(this.compact ? '100%' : 520)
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
  slotCard(kind: string, title: string, subtitle: string) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Row().width(8).height(8).borderRadius(4)
          .backgroundColor(this.nodeByKind(kind)?.status === 'online' ? THEME.safe : (this.nodeByKind(kind) !== undefined ? THEME.quiet : THEME.warn))
        Column({ space: 3 }) {
          Text(title).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          Text(subtitle).fontSize(12).fontColor(THEME.secondary)
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        Text(this.nodeByKind(kind) ? (this.nodeByKind(kind)?.status === 'online' ? '在线' : '离线') : '未绑定')
          .fontSize(12).fontWeight(FontWeight.Medium)
          .fontColor(this.nodeByKind(kind) ? (this.nodeByKind(kind)?.status === 'online' ? THEME.safe : THEME.secondary) : THEME.warn)
          .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          .backgroundColor(this.nodeByKind(kind) ? (this.nodeByKind(kind)?.status === 'online' ? THEME.safeTint : THEME.muted) : THEME.warnTint)
          .borderRadius(THEME.pill)
      }.width('100%')

      if (this.nodeByKind(kind) !== undefined) {
        Row({ space: 8 }) {
          Text(this.nodeByKind(kind)?.deviceId ?? '--').fontFamily('monospace').fontSize(12).fontColor(THEME.ink).layoutWeight(1)
          Text('心跳 ' + formatBeijingTime(this.nodeByKind(kind)?.lastSeenAt ?? null).slice(-8))
            .fontSize(12).fontColor(THEME.secondary)
        }.width('100%')
      } else {
        Text(kind === 'hi3861' ? '签发一次性设备凭据，在 192.168.5.1 配网' : '生成 6 位配对码，在备用安卓手机一键入网')
          .fontSize(12).fontColor(THEME.secondary)
      }

      if (this.isOwner()) {
        Row({ space: 8 }) {
          if (kind === 'hi3861') {
            Button(this.nodeByKind(kind) !== undefined ? '重新签发凭据' : '+ 签发环境盒凭据')
              .height(34).fontSize(12).padding({ left: 12, right: 12 })
              .backgroundColor(THEME.tint).fontColor(THEME.primary).enabled(!this.actionBusy && !this.networkOffline)
              .onClick(() => { this.provisionHi3861(); })
          } else {
            Button(this.nodeByKind(kind) !== undefined ? '换绑新手机' : '+ 生成6位配对码')
              .height(34).fontSize(12).padding({ left: 12, right: 12 })
              .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.actionBusy && !this.networkOffline)
              .onClick(() => { this.generatePhoneCode(); })
          }
          if (this.nodeByKind(kind) !== undefined) {
            Button('解绑').height(34).fontSize(12).padding({ left: 12, right: 12 })
              .backgroundColor(THEME.muted).fontColor(THEME.secondary).enabled(!this.actionBusy && !this.networkOffline)
              .onClick(() => {
                const n: InstrumentNode | undefined = this.nodeByKind(kind);
                if (n !== undefined) this.confirmUnbind(kind, n.deviceId);
              })
          }
        }.width('100%')
      }
    }.width('100%').padding(16)
      .backgroundColor(this.nodeByKind(kind)?.status === 'online' ? '#F4FDF8' : THEME.canvas)
      .borderRadius(THEME.inner)
      .border({ width: 1, color: this.nodeByKind(kind)?.status === 'online' ? '#A7F3D0' : THEME.line })
      .alignItems(HorizontalAlign.Start)
  }

  @Builder
  hero() {
    if (this.openAlarmCount() > 0) {
      Column({ space: 10 }) {
        Row({ space: 6 }) {
          Text(`${this.currentSummary()?.name ?? ''} · ${this.openAlarmCount()} 条活跃告警`)
            .fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.critical).layoutWeight(1)
          Button('前往处理 →').fontSize(14).height(38).backgroundColor(THEME.critical).fontColor(THEME.surface)
            .onClick(() => { this.onNavigateTab('alarms'); })
        }.width('100%')
        if (this.currentDetail() !== null && (this.currentDetail()?.openAlarms.length ?? 0) > 0) {
          Text(`[${this.currentDetail()?.openAlarms[0].deviceId}] ${this.currentDetail()?.openAlarms[0].message}`)
            .fontSize(13).fontColor(THEME.secondary).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        Flex({ wrap: FlexWrap.Wrap }) {
          if (this.isOwner()) {
            Button('✎ 编辑机床').height(32).fontSize(12).padding({ left: 12, right: 12 }).margin({ right: 8, bottom: 6 })
              .backgroundColor(THEME.surface).fontColor(THEME.ink).onClick(() => { this.openEdit(); })
          }
          Button(this.exportBusy ? '导出中…' : '↓ 导出 CSV').height(32).fontSize(12).padding({ left: 12, right: 12 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).fontColor(THEME.primary).enabled(!this.exportBusy && !this.networkOffline)
            .onClick(() => { this.exportCsv(); })
          if (this.isOwner()) {
            Button(`成员共享 (${this.currentDetail()?.members.length ?? 0})`)
              .height(32).fontSize(12).padding({ left: 12, right: 12 }).margin({ bottom: 6 })
              .backgroundColor(THEME.tint).fontColor(THEME.primary)
              .onClick(() => { this.memberErr = ''; this.membersOpen = true; })
          }
        }.width('100%')
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).backgroundColor(THEME.criticalTint)
        .border({ width: 1, color: '#FECDD3' }).borderRadius(THEME.card)
    } else {
      Column({ space: 12 }) {
        Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center }) {
          Text(this.healthLevel() === 'safe' ? `${this.currentSummary()?.name ?? ''} · 全节点在线平稳` :
            (this.healthLevel() === 'degraded'
              ? `${this.currentSummary()?.name ?? ''} · 监测不完整（${this.offlineNodeNames().length > 0 ? this.offlineNodeNames() + '离线' : '存在陈旧读数'}）`
              : (this.currentNodes().length === 0 ? `${this.currentSummary()?.name ?? ''} · 待接入传感节点` :
                `${this.currentSummary()?.name ?? ''} · 所有节点离线（展示历史读数）`)))
            .fontSize(17).fontWeight(FontWeight.Bold)
            .fontColor(this.healthLevel() === 'safe' ? THEME.safe : (this.healthLevel() === 'degraded' ? THEME.warn : THEME.secondary)).margin({ bottom: 6 })
          Row({ space: 6 }) {
            Text(roleLabel(this.myRole()))
              .fontSize(12).fontWeight(FontWeight.Medium)
              .fontColor(this.isOwner() ? THEME.primary : THEME.secondary)
              .padding({ left: 10, right: 10, top: 5, bottom: 5 })
              .backgroundColor(this.isOwner() ? THEME.tint : THEME.muted).borderRadius(THEME.pill)
            if (this.isOwner()) {
              Button('✎ 编辑').height(32).fontSize(12).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).onClick(() => { this.openEdit(); })
            }
            Button(this.exportBusy ? '导出中…' : '↓ CSV 报表').height(32).fontSize(12).padding({ left: 10, right: 10 })
              .backgroundColor(THEME.surface).fontColor(THEME.primary).enabled(!this.exportBusy && !this.networkOffline)
              .onClick(() => { this.exportCsv(); })
            if (this.isOwner()) {
              Button(`成员共享 (${this.currentDetail()?.members.length ?? 0})`)
                .height(32).fontSize(12).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.tint).fontColor(THEME.primary)
                .onClick(() => { this.memberErr = ''; this.membersOpen = true; })
            }
          }
        }.width('100%')
        Flex({ wrap: FlexWrap.Wrap }) {
          if ((this.currentSummary()?.location.length ?? 0) > 0) {
            Text('位置：' + (this.currentSummary()?.location ?? ''))
              .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
              .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
              .backgroundColor(THEME.surface).borderRadius(THEME.pill)
          }
          Text(`已绑节点 ${this.currentNodes().length} / 2`)
            .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).borderRadius(THEME.pill)
          Text(`在线 ${this.onlineNodeCount()} 台`)
            .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 }).margin({ right: 8, bottom: 6 })
            .backgroundColor(THEME.surface).borderRadius(THEME.pill)
        }.width('100%')
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).borderRadius(THEME.card)
        .backgroundColor(this.healthLevel() === 'safe' ? THEME.safeTint : (this.healthLevel() === 'degraded' ? THEME.warnTint : THEME.surface))
        .border({ width: 1, color: this.healthLevel() === 'safe' ? '#A7F3D0' : (this.healthLevel() === 'degraded' ? '#FDE68A' : THEME.line) })
    }
  }

  @Builder
  sensor(tile: PanoramaTile) {
    Column({ space: 11 }) {
      Row({ space: 8 }) {
        Row().height(16).width(4).borderRadius(2).backgroundColor(tile.color)
        Text(sensorName(tile.key) + ' · ' + tile.model).fontSize(14).fontWeight(FontWeight.Medium)
          .fontColor(THEME.secondary).layoutWeight(1).maxLines(1).minFontSize(11).maxFontSize(14)
        Text(this.nodeByKind(tile.slot) === undefined ? '未绑节点' :
          (this.readingByKey(tile.key) !== undefined
            ? (this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60
              ? `陈旧 ${this.formatAge(this.ageSec(this.readingByKey(tile.key)?.receivedAt))}`
              : qualityLabel(this.readingByKey(tile.key)?.quality ?? ''))
            : '待上报'))
          .fontSize(12).fontWeight(FontWeight.Medium)
          .fontColor(this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60 ? THEME.warn :
            (this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safe : (this.readingByKey(tile.key) !== undefined ? THEME.warn : THEME.secondary)))
          .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          .backgroundColor(this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60 ? THEME.warnTint :
            (this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safeTint : (this.readingByKey(tile.key) !== undefined ? THEME.warnTint : THEME.muted)))
          .borderRadius(THEME.pill)
      }.width('100%')
      Row({ space: 7 }) {
        Text(this.formatReading(tile.key, this.readingByKey(tile.key)?.value)).fontSize(36).fontWeight(FontWeight.Bold)
          .fontColor(THEME.ink).maxLines(1).minFontSize(22).maxFontSize(36)
        Text(this.readingByKey(tile.key)?.unit ?? '').fontSize(16).fontColor(THEME.quiet)
      }.height(44)
      Stack({ alignContent: Alignment.Start }) {
        Row().width('100%').height(6).borderRadius(3).backgroundColor(THEME.muted)
        Row().width(`${this.gaugePercent(tile)}%`).height(6).borderRadius(3).backgroundColor(tile.color)
      }.width('100%')
      Text(this.nodeByKind(tile.slot) === undefined ? '点上方「⚙ 硬件管理」完成绑定' :
        (this.readingByKey(tile.key) !== undefined
          ? `${this.readingByKey(tile.key)?.deviceId} · ${this.formatAge(this.ageSec(this.readingByKey(tile.key)?.receivedAt))} · 点击看曲线 ›`
          : `${this.nodeByKind(tile.slot)?.deviceId} · 等待传感器上报`))
        .fontSize(12).fontColor(THEME.secondary)
    }.width('100%').padding(20)
      .backgroundColor(this.nodeByKind(tile.slot) === undefined ? '#FAFBFD' : THEME.surface)
      .border({ width: 1, color: THEME.line })
      .borderRadius(THEME.card).shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
      .onClick(() => { this.onOpenSensorHistory(tile.key); })
  }

  @Builder
  shortcut(name: string, key: string) {
    Row() {
      Text(name).fontSize(14).fontColor(THEME.ink).layoutWeight(1)
      Text('›').fontSize(20).fontColor(THEME.primary)
    }.width('100%').height(64).padding(12).backgroundColor(THEME.muted).borderRadius(THEME.inner)
      .onClick(() => { this.onNavigateTab(key); })
  }

  @Builder
  createModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.createOpen = false; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('新增高值仪器 / 机床').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text('创建后你即为该仪器拥有者，可自主绑定 Hi3861 环境盒与手机声振节点。').fontSize(13).fontColor(THEME.secondary)
        TextInput({ text: this.newName, placeholder: '仪器名称（如：2号五轴数控机床）' })
          .height(46).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(100).onChange((v: string) => { this.newName = v; })
        TextInput({ text: this.newLocation, placeholder: '所在位置（选填，如：工训楼 B202）' })
          .height(46).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(120).onChange((v: string) => { this.newLocation = v; })
        if (this.createErr.length > 0) {
          Text(this.createErr).fontSize(13).fontColor(THEME.critical)
        }
        Row({ space: 12 }) {
          Button('取消').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.createOpen = false; })
          Button(this.createBusy ? '创建中…' : '确认创建').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.createBusy)
            .onClick(() => { this.submitCreate(); })
        }.width('100%')
      }.width('90%').constraintSize({ maxWidth: 440 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  editModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.editOpen = false; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('编辑高值仪器信息').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text('仅拥有者可修改名称与工位位置，已绑定节点与历史遥测不受影响。').fontSize(13).fontColor(THEME.secondary)
        TextInput({ text: this.editName, placeholder: '仪器名称' })
          .height(46).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(100).onChange((v: string) => { this.editName = v; })
        TextInput({ text: this.editLocation, placeholder: '所在实验室 / 工位' })
          .height(46).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .maxLength(120).onChange((v: string) => { this.editLocation = v; })
        if (this.editErr.length > 0) {
          Text(this.editErr).fontSize(13).fontColor(THEME.critical)
        }
        Row({ space: 12 }) {
          Button('取消').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.editOpen = false; })
          Button(this.editBusy ? '保存中…' : '保存修改').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.editBusy)
            .onClick(() => { this.submitEdit(); })
        }.width('100%')
      }.width('90%').constraintSize({ maxWidth: 440 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  exportModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.exportInfo = null; })
      Column({ space: 12 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('巡检数据 CSV 报表已生成').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text(`文件名：${this.exportInfo?.filename ?? ''}（UTF-8 BOM · 防公式注入）`)
          .fontSize(12).fontColor(THEME.secondary)
        Row({ space: 8 }) {
          Column({ space: 4 }) {
            Text('热采样').fontSize(11).fontColor(THEME.secondary)
            Text(String(this.exportInfo?.stats.telemetryCount ?? 0)).fontSize(18).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
          Column({ space: 4 }) {
            Text('冷热日汇总').fontSize(11).fontColor(THEME.secondary)
            Text(String(this.exportInfo?.stats.dailyCount ?? 0)).fontSize(18).fontWeight(FontWeight.Bold).fontColor(THEME.safe)
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
          Column({ space: 4 }) {
            Text('历史告警').fontSize(11).fontColor(THEME.secondary)
            Text(String(this.exportInfo?.stats.alarmCount ?? 0)).fontSize(18).fontWeight(FontWeight.Bold).fontColor(THEME.warn)
          }.layoutWeight(1).padding(10).backgroundColor(THEME.canvas).borderRadius(12)
        }.width('100%')
        if (this.exportSavedPath.length > 0) {
          Text('已落盘至沙箱：' + this.exportSavedPath).fontFamily('monospace').fontSize(11).fontColor(THEME.safe)
            .copyOption(CopyOptions.InApp)
        }
        Scroll() {
          Text((this.exportInfo?.csv ?? '').slice(0, 620))
            .fontFamily('monospace').fontSize(11).fontColor('#E2E8F0').width('100%')
        }.height(140).width('100%').padding(10).backgroundColor('#0F172A').borderRadius(12)
        if (this.copyFeedback.length > 0) {
          Chip(this.copyFeedback, THEME.safe, THEME.safeTint)
        }
        Row({ space: 10 }) {
          Button('一键复制完整 CSV').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface)
            .onClick(() => {
              const ok: boolean = copyTextToPasteboard(this.exportInfo?.csv ?? '');
              this.copyFeedback = ok ? '完整 CSV 已复制到剪贴板 ✓' : '复制失败，请长按预览文本';
            })
          Button('关闭').width(96).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.exportInfo = null; })
        }.width('100%')
      }.width('92%').constraintSize({ maxWidth: 500 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  phoneCodeModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.phoneCodeInfo = null; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('备用手机 6 位配对码').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Row() {
          Text((this.phoneCodeInfo?.pairingCode ?? '').slice(0, 3) + ' ' + (this.phoneCodeInfo?.pairingCode ?? '').slice(3))
            .fontFamily('monospace').fontSize(34).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
            .copyOption(CopyOptions.InApp)
        }.width('100%').justifyContent(FlexAlign.Center).padding(18).backgroundColor(THEME.tint).borderRadius(16)
        Text('1. 在备用安卓手机打开 Smart Lab，进入「边缘传感节点模式」。\n2. 输入上方 6 位配对码并点「一键配对接入」。\n有效时间 10 分钟（一次性核销，点击下方按钮可一键复制）。')
          .fontSize(13).fontColor(THEME.secondary).lineHeight(20)
        Row({ space: 10 }) {
          Button('复制配对码').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.tint).fontColor(THEME.primary)
            .onClick(() => {
              copyTextToPasteboard(this.phoneCodeInfo?.pairingCode ?? '');
              this.actionFeedback = '6 位配对码已复制';
            })
          Button('完成').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface)
            .onClick(() => { this.phoneCodeInfo = null; this.onRefresh(); })
        }.width('100%')
      }.width('90%').constraintSize({ maxWidth: 440 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  hwProvisionModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.hwProvisionInfo = null; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.warn)
        Text('Hi3861 环境盒一次性凭据').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text(`请在板端 SoftAP 配网页面（http://${this.hwProvisionInfo?.softApHint ?? '192.168.5.1'}）填入以下信息，Token 仅展示这一次：`)
          .fontSize(13).fontColor(THEME.secondary).lineHeight(20)
        Column({ space: 10 }) {
          Text('deviceId: ' + (this.hwProvisionInfo?.deviceId ?? '')).fontFamily('monospace').fontSize(13).fontColor(THEME.ink).copyOption(CopyOptions.InApp)
          Text('Token: ' + (this.hwProvisionInfo?.deviceToken ?? '')).fontFamily('monospace').fontSize(12).fontColor(THEME.ink).copyOption(CopyOptions.InApp)
          Text('MQTT: ' + (this.hwProvisionInfo?.mqttEndpoint ?? PUBLIC_MQTT_ENDPOINT)).fontFamily('monospace').fontSize(12).fontColor(THEME.secondary).copyOption(CopyOptions.InApp)
        }.width('100%').padding(14).backgroundColor(THEME.muted).borderRadius(14).alignItems(HorizontalAlign.Start)
        Button('我已保存，关闭').width('100%').height(44).borderRadius(THEME.pill)
          .backgroundColor(THEME.primary).fontColor(THEME.surface).onClick(() => { this.hwProvisionInfo = null; })
      }.width('90%').constraintSize({ maxWidth: 460 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  membersModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.membersOpen = false; })
      Column({ space: 12 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('仪器协作成员共享').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        TextInput({ text: this.inviteUser, placeholder: '输入同学/导师账号（username）' })
          .height(44).fontSize(14).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          .onChange((v: string) => { this.inviteUser = v; })
        Row({ space: 8 }) {
          Button('只读 Viewer').layoutWeight(1).height(38).fontSize(13)
            .backgroundColor(this.inviteRole === 'viewer' ? THEME.primary : THEME.muted)
            .fontColor(this.inviteRole === 'viewer' ? THEME.surface : THEME.secondary)
            .onClick(() => { this.inviteRole = 'viewer'; })
          Button('操作员 Operator').layoutWeight(1).height(38).fontSize(13)
            .backgroundColor(this.inviteRole === 'operator' ? THEME.primary : THEME.muted)
            .fontColor(this.inviteRole === 'operator' ? THEME.surface : THEME.secondary)
            .onClick(() => { this.inviteRole = 'operator'; })
        }.width('100%')
        Button(this.memberBusy ? '提交中…' : '添加 / 更新成员').width('100%').height(42).borderRadius(THEME.pill)
          .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.memberBusy && this.inviteUser.trim().length > 0)
          .onClick(() => { this.submitInvite(); })
        if (this.memberErr.length > 0) {
          Text(this.memberErr).fontSize(13).fontColor(THEME.critical)
        }
        Column({ space: 8 }) {
          if ((this.currentDetail()?.members.length ?? 0) === 0) {
            Text('当前仅你一人可见（严格跨账号隔离）').fontSize(13).fontColor(THEME.secondary)
          } else {
            ForEach(this.currentDetail()?.members ?? [], (m: InstrumentMember) => {
              Row({ space: 8 }) {
                Column({ space: 2 }) {
                  Text(m.displayName).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                  Text(`@${m.username} · ${roleLabel(m.role)}`).fontSize(12).fontColor(THEME.secondary)
                }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                Button('移除').height(32).fontSize(12).backgroundColor(THEME.criticalTint).fontColor(THEME.critical)
                  .enabled(!this.memberBusy).onClick(() => { this.removeMember(m.userId); })
              }.width('100%').padding(12).backgroundColor(THEME.muted).borderRadius(THEME.inner)
            }, (m: InstrumentMember) => `${m.userId}:${m.role}`)
          }
        }.width('100%')
        Button('完成').width('100%').height(44).borderRadius(THEME.pill)
          .backgroundColor(THEME.muted).fontColor(THEME.ink).onClick(() => { this.membersOpen = false; })
      }.width('90%').constraintSize({ maxWidth: 460 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  @Builder
  orderModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.orderPicker = false; })
      Column({ space: 14 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
        Text('高值仪器显示顺序').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Column({ space: 8 }) {
          ForEach(this.instruments, (inst: InstrumentSummary, index: number) => {
            Row({ space: 6 }) {
              Text(inst.name).fontSize(15).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
              Button('置顶').height(34).fontSize(12).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.tint).fontColor(THEME.primary).enabled(index > 0)
                .onClick(() => { this.pinTop(inst.instrumentId); })
              Button('↑').height(34).fontSize(13).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).enabled(index > 0)
                .onClick(() => { this.moveInstrument(index, -1); })
              Button('↓').height(34).fontSize(13).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).enabled(index < this.instruments.length - 1)
                .onClick(() => { this.moveInstrument(index, 1); })
            }.width('100%').padding(12).backgroundColor(THEME.muted).borderRadius(THEME.inner)
          }, (inst: InstrumentSummary, index: number) => `${inst.instrumentId}:${index}`)
        }.width('100%')
        Row({ space: 12 }) {
          Button('恢复默认').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.onSetInstrumentOrder([]); })
          Button('完成').layoutWeight(1).height(44).borderRadius(THEME.pill)
            .backgroundColor(THEME.primary).fontColor(THEME.surface).onClick(() => { this.orderPicker = false; })
        }.width('100%')
      }.width('90%').constraintSize({ maxWidth: 440 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Scroll() {
        Column({ space: 16 }) {
          Row() {
            Column({ space: 6 }) {
              Row({ space: 8 }) {
                Text('高值仪器驾驶舱').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                HelpTip({
                  title: '高值仪器多源监测驾驶舱',
                  body: '• 首屏专注高频值守：诚实健康态（杜绝部分掉线假绿灯）、五维实时大数字、现场抓拍与快捷语音喊话；\n• 低频硬件配对/解绑收纳进「⚙ 硬件管理」弹层；\n• 点击任意传感卡片可直接跳转至该传感器的真实时间戳趋势曲线。',
                  onOpenModal: this.onOpenModal
                })
              }.alignItems(VerticalAlign.Center)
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
          if (this.actionFeedback.length > 0) {
            Chip(this.actionFeedback, THEME.primary, THEME.tint)
          }

          if (this.instrumentsLoaded && this.instruments.length === 0) {
            Column({ space: 14 }) {
              Chip('多租户自主接入', THEME.primary, THEME.tint)
              Text('还没有绑定任何高值仪器或机床').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Text('每个账号的数据与设备严格隔离。创建第一台高值仪器后，可用 6 位配对码接入闲置手机声振节点，或签发凭据接入 Hi3861 环境盒。')
                .fontSize(14).fontColor(THEME.secondary).lineHeight(22)
              Button('+ 创建我的第一台高值仪器').height(46).padding({ left: 20, right: 20 }).borderRadius(THEME.pill)
                .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.networkOffline)
                .onClick(() => { this.createErr = ''; this.createOpen = true; })
            }.width('100%').padding(26).backgroundColor(THEME.surface).borderRadius(THEME.card)
              .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
          } else if (this.currentSummary() !== undefined) {
            this.hero()

            // Compact Live Hardware Strip (opens sleek Hardware Management Modal)
            Row({ space: 10 }) {
              Flex({ wrap: FlexWrap.Wrap }) {
                Row({ space: 6 }) {
                  Row().width(8).height(8).borderRadius(4)
                    .backgroundColor(this.nodeByKind('hi3861')?.status === 'online' ? THEME.safe : (this.nodeByKind('hi3861') !== undefined ? THEME.quiet : THEME.warn))
                  Text(`环境盒：${this.nodeByKind('hi3861') !== undefined ? (this.nodeByKind('hi3861')?.status === 'online' ? this.formatAge(this.ageSec(this.nodeByKind('hi3861')?.lastSeenAt)) : '离线') : '未绑'}`)
                    .fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
                }.padding({ left: 10, right: 10, top: 6, bottom: 6 }).margin({ right: 8, bottom: 4 })
                  .backgroundColor(THEME.canvas).border({ width: 1, color: THEME.line }).borderRadius(THEME.pill)

                Row({ space: 6 }) {
                  Row().width(8).height(8).borderRadius(4)
                    .backgroundColor(this.nodeByKind('phone')?.status === 'online' ? THEME.safe : (this.nodeByKind('phone') !== undefined ? THEME.quiet : THEME.warn))
                  Text(`声振手机：${this.nodeByKind('phone') !== undefined ? (this.nodeByKind('phone')?.status === 'online' ? this.formatAge(this.ageSec(this.nodeByKind('phone')?.lastSeenAt)) : '离线') : '未绑'}`)
                    .fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
                }.padding({ left: 10, right: 10, top: 6, bottom: 6 }).margin({ right: 8, bottom: 4 })
                  .backgroundColor(THEME.canvas).border({ width: 1, color: THEME.line }).borderRadius(THEME.pill)
              }.layoutWeight(1)
              Text('⚙ 硬件管理 ›').fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.primary)
            }.width('100%').padding({ left: 16, right: 16, top: 12, bottom: 10 })
              .backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
              .borderRadius(THEME.card).shadow(THEME.shadow).alignItems(VerticalAlign.Center)
              .onClick(() => { this.hardwareOpen = true; })

            // Operator Quick Action Bar
            if (this.canControl()) {
              GridRow({ columns: { sm: 2, md: 4, lg: 4 }, gutter: 10,
                breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
                GridCol() {
                  Button(this.snapBusy ? '📸 抓拍中…' : '📸 抓拍现场').width('100%').height(46).fontSize(13).fontWeight(FontWeight.Bold)
                    .backgroundColor(THEME.surface).fontColor(THEME.ink).border({ width: 1, color: THEME.line }).borderRadius(16)
                    .enabled(!this.snapBusy && !this.networkOffline).onClick(() => { this.triggerManualSnap(); })
                }
                GridCol() {
                  Button(this.previewOn ? '👁 停止看护' : '👁 1fps 看护').width('100%').height(46).fontSize(13).fontWeight(FontWeight.Bold)
                    .backgroundColor(this.previewOn ? THEME.tint : THEME.surface)
                    .fontColor(this.previewOn ? THEME.primary : THEME.ink)
                    .border({ width: 1, color: this.previewOn ? THEME.primary : THEME.line }).borderRadius(16)
                    .enabled(!this.networkOffline).onClick(() => { this.toggleLivePreview(); })
                }
                GridCol() {
                  Button('🗣️ 语音喊话').width('100%').height(46).fontSize(13).fontWeight(FontWeight.Bold)
                    .backgroundColor(THEME.surface).fontColor(THEME.ink).border({ width: 1, color: THEME.line }).borderRadius(16)
                    .enabled(!this.networkOffline).onClick(() => { this.intercomOpen = true; })
                }
                GridCol() {
                  Button('🚨 应急声光').width('100%').height(46).fontSize(13).fontWeight(FontWeight.Bold)
                    .backgroundColor(THEME.criticalTint).fontColor(THEME.critical).border({ width: 1, color: '#FECDD3' }).borderRadius(16)
                    .enabled(!this.networkOffline).onClick(() => { this.triggerQuickEmergency(); })
                }
              }.width('100%')
            }

            Row({ space: 8 }) {
              Text('五维实时全景（点击卡片直达曲线）').fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.secondary)
              HelpTip({
                title: '五维融合传感说明',
                body: '• 温/湿/烟由 Hi3861 环境盒经 MQTT 上报（稳态 5 秒 + 突变秒推）；\n• 震动/噪音由闲置手机经 HTTPS 上报（稳态 2.5 秒 + 异常自动抓拍）；\n• 注：手机分贝为未标定相对声压估算值，供异常趋势对比。',
                onOpenModal: this.onOpenModal
              })
            }.width('100%').alignItems(VerticalAlign.Center)

            GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 16,
              breakpoints: { value: ['0vp', '520vp', '810vp'], reference: BreakpointsReference.ComponentSize } }) {
              ForEach(PANORAMA_SENSORS, (tile: PanoramaTile) => {
                GridCol() {
                  this.sensor(tile)
                }.transition(tabPageTransition())
              }, (tile: PanoramaTile) => `${this.selectedInstrumentId}:${tile.key}`)
            }.width('100%')

            // Field Snapshot / 1fps Live Preview Card
            if (this.snapImgUrl.length > 0 || this.previewOn || (this.currentDetail()?.latestSnapshots?.length ?? 0) > 0) {
              Column({ space: 12 }) {
                Row({ space: 8 }) {
                  Text(this.previewOn ? '👁 1fps 准实时看护画面' : '📸 最新现场抓拍')
                    .fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
                  HelpTip({
                    title: '现场抓拍与准实时看护',
                    body: '• 手动/告警抓拍压为 ~30KB JPEG 存后端有界目录（每台仪器最多滚动 50 张，不入库），拉取严格按仪器成员鉴权；\n• 1fps 看护走纯内存缓冲（60 秒自动停止），跨公网仅占 ~20KB/s。',
                    onOpenModal: this.onOpenModal
                  })
                  Blank()
                  Text(this.snapImgLabel || '等待首帧回传…').fontSize(12).fontColor(THEME.secondary)
                }.width('100%').alignItems(VerticalAlign.Center)
                if (this.snapImgUrl.length > 0) {
                  Image(this.snapImgUrl).width('100%').height(240).objectFit(ImageFit.Cover)
                    .borderRadius(14).backgroundColor('#0F172A').onClick(() => { this.lightboxOpen = true; })
                } else {
                  Text('正在等待传感手机传回最新现场照片…').fontSize(13).fontColor(THEME.secondary)
                    .width('100%').height(130).textAlign(TextAlign.Center).backgroundColor(THEME.canvas).borderRadius(14)
                }
              }.width('100%').padding(20).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
                .borderRadius(THEME.card).shadow(THEME.shadow)
            }

            GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16,
              breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
              GridCol() {
                Column({ space: 14 }) {
                  Row() {
                    Text(this.snapshot.trendSensorKey === 'vib' ? '仪器震动趋势' : (this.snapshot.trendSensorKey === 'light' ? '光照趋势' : '温度趋势'))
                      .fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
                    Button('查看完整分析 →').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint)
                      .onClick(() => { this.onNavigateTab('history'); })
                  }.width('100%')
                  if (this.snapshot.chartError) {
                    Text('趋势加载失败').fontSize(13).fontColor(THEME.secondary).height(140)
                  } else {
                    TrendChartCanvas({ points: this.snapshot.points, chartHeight: 140 })
                  }
                }.width('100%').padding(20).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
                  .borderRadius(THEME.card).shadow(THEME.shadow)
              }
              GridCol() {
                Column({ space: 14 }) {
                  Text('快捷操作').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink).width('100%').height(40)
                  GridRow({ columns: 2, gutter: 12 }) {
                    GridCol() { this.shortcut('远程联动与警示', 'control') }
                    GridCol() { this.shortcut('配置仪器阈值', 'rules') }
                    GridCol() { this.shortcut('冷热趋势与审计', 'audit') }
                    GridCol() { this.shortcut('机床与账号管理', 'account') }
                  }.width('100%')
                }.width('100%').padding(20).backgroundColor(THEME.surface).border({ width: 1, color: THEME.line })
                  .borderRadius(THEME.card).shadow(THEME.shadow)
              }
            }.width('100%')
          } else {
            Text('正在同步高值仪器列表…').fontSize(14).fontColor(THEME.secondary).padding(24)
          }
        }.width('100%').padding(20).alignItems(HorizontalAlign.Start)
      }.width('100%').height('100%').align(Alignment.Top)
        .onAreaChange((_old: Area, area: Area) => { this.compact = Number(area.width) < 700; })

      if (this.hardwareOpen) {
        Stack({ alignContent: Alignment.Center }) {
          Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
            .transition(modalBackdropTransition()).onClick(() => { this.hardwareOpen = false; })
          Column({ space: 14 }) {
            Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
            Text('硬件节点接入管理').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text(`${this.currentSummary()?.name ?? ''} · 双槽位独立心跳与隔离凭据`).fontSize(13).fontColor(THEME.secondary)
            this.slotCard('hi3861', '机箱环境盒 (Hi3861)', '温度 / 湿度 / 烟雾 / 蜂鸣器 / OLED')
            this.slotCard('phone', '声振边缘节点 (手机 MEMS)', '三轴震动 / 相对声压 / 闪光灯 / 抓拍 / 语音')
            Button('关闭').width('100%').height(44).borderRadius(THEME.pill)
              .backgroundColor(THEME.muted).fontColor(THEME.ink).onClick(() => { this.hardwareOpen = false; })
          }.width('92%').constraintSize({ maxWidth: 520 }).padding(24).alignItems(HorizontalAlign.Start)
            .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
        }.width('100%').height('100%')
      }
      if (this.intercomOpen) {
        Stack({ alignContent: Alignment.Center }) {
          Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
            .transition(modalBackdropTransition()).onClick(() => { this.intercomOpen = false; })
          Column({ space: 14 }) {
            Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(THEME.primary)
            Text('🗣️ 现场中文语音喊话广播').fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text('通过现场绑定的安卓传感手机大喇叭实时念出中文指令，播报时自动暂停噪音采集防啸叫。')
              .fontSize(13).fontColor(THEME.secondary)
            TextInput({ text: this.ttsDraft, placeholder: '输入要现场播报的中文内容…' })
              .height(48).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
              .maxLength(160).onChange((v: string) => { this.ttsDraft = v; })
            Flex({ wrap: FlexWrap.Wrap }) {
              ForEach(['请注意，高值仪器校准中请勿靠近', '主轴震动偏高，请立即停机核查', '实验室巡检正常，请继续保持'], (p: string) => {
                Button(p.slice(0, 10) + '…').height(34).fontSize(12).padding({ left: 10, right: 10 }).margin({ right: 6, bottom: 6 })
                  .backgroundColor(THEME.tint).fontColor(THEME.primary).onClick(() => { this.ttsDraft = p; })
              })
            }.width('100%')
            Row({ space: 12 }) {
              Button('取消').layoutWeight(1).height(44).borderRadius(THEME.pill)
                .backgroundColor(THEME.muted).fontColor(THEME.secondary).onClick(() => { this.intercomOpen = false; })
              Button(this.ttsBusy ? '播报中…' : '立即现场播报').layoutWeight(1.4).height(44).borderRadius(THEME.pill)
                .backgroundColor(THEME.primary).fontColor(THEME.surface)
                .enabled(!this.ttsBusy && this.ttsDraft.trim().length > 0)
                .onClick(() => { this.submitTtsShout(); })
            }.width('100%')
          }.width('92%').constraintSize({ maxWidth: 460 }).padding(24).alignItems(HorizontalAlign.Start)
            .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
        }.width('100%').height('100%')
      }
      if (this.lightboxOpen && this.snapImgUrl.length > 0) {
        Stack({ alignContent: Alignment.Center }) {
          Row().width('100%').height('100%').backgroundColor('rgba(11, 18, 32, 0.85)')
            .transition(modalBackdropTransition()).onClick(() => { this.lightboxOpen = false; })
          Column({ space: 12 }) {
            Image(this.snapImgUrl).width('100%').constraintSize({ maxHeight: 520 }).objectFit(ImageFit.Contain).borderRadius(14)
            Row() {
              Text(this.snapImgLabel).fontSize(13).fontColor('#E2E8F0').layoutWeight(1)
              Button('关闭预览').height(36).fontSize(13).backgroundColor(THEME.surface).fontColor(THEME.ink)
                .onClick(() => { this.lightboxOpen = false; })
            }.width('100%')
          }.width('92%').constraintSize({ maxWidth: 720 }).padding(16).backgroundColor('#0B1220').borderRadius(20)
            .onClick(() => {}).transition(modalCardTransition())
        }.width('100%').height('100%')
      }
      if (this.createOpen) { this.createModal() }
      if (this.editOpen) { this.editModal() }
      if (this.exportInfo !== null) { this.exportModal() }
      if (this.phoneCodeInfo !== null) { this.phoneCodeModal() }
      if (this.hwProvisionInfo !== null) { this.hwProvisionModal() }
      if (this.membersOpen) { this.membersModal() }
      if (this.orderPicker) { this.orderModal() }
    }.width('100%').height('100%')
  }
}
