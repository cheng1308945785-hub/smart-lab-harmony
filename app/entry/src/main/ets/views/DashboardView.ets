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
  CommandCreate,
  TelemetryPoint,
  Alarm,
  AutomationState,
  FacilityItem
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
  fetchHistory,
  fetchSnapshotImageDataUrl,
  fetchPreviewImageDataUrl,
  controlFacility,
  resetVirtualEstop
} from '../services/HttpClient';
import { THEME, Chip, sensorName, qualityLabel, roleLabel, nodeKindLabel } from '../common/theme';
import { HelpTip } from '../components/HelpTip';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface PanoramaTile {
  key: string;
  model: string;
  color: string;
  tint: string;
  slot: string;
  min: number;
  max: number;
  icon: Resource;
}

interface DensityOpt {
  key: string;
  label: string;
  minutes: number;
  limit: number;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', model: 'AHT20', color: THEME.warn, tint: THEME.warnTint, slot: 'hi3861', min: 0, max: 50, icon: $r('sys.symbol.thermometer_medium') },
  { key: 'humi', model: 'AHT20', color: THEME.primary, tint: THEME.tint, slot: 'hi3861', min: 0, max: 100, icon: $r('sys.symbol.drop') },
  { key: 'smoke', model: 'MQ-2', color: THEME.critical, tint: THEME.criticalTint, slot: 'hi3861', min: 0, max: 500, icon: $r('sys.symbol.flame') },
  { key: 'vib', model: 'MEMS', color: '#6366F1', tint: '#EEF2FF', slot: 'phone', min: 0, max: 8, icon: $r('sys.symbol.waveform') },
  { key: 'noise', model: '相对声压', color: '#0EA5E9', tint: '#E0F2FE', slot: 'phone', min: 30, max: 100, icon: $r('sys.symbol.speaker_wave_3') }
];

const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

const MODAL_DENSITIES: DensityOpt[] = [
  { key: '15m', label: '15分钟', minutes: 15, limit: 120 },
  { key: '1h', label: '1小时', minutes: 60, limit: 160 },
  { key: '6h', label: '6小时', minutes: 360, limit: 200 },
  { key: 'all', label: '200点', minutes: 0, limit: 200 }
];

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
  @State compact: boolean = false;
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
  @State quickCmdBusy: string = '';

  // In-place Sensor Trend Sheet Modal (no disruptive page jump!)
  @State trendModalKey: string = '';
  @State trendModalDensity: string = '15m';
  @State trendModalPoints: TelemetryPoint[] = [];
  @State trendModalLoading: boolean = false;
  @State trendModalErr: string = '';
  @State facilityBusyKey: string = '';
  @State estopBusy: boolean = false;
  private trendLoadSeq: number = 0;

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
        this.snapImgLabel = `${meta.triggerType === 'alarm' ? '告警抓拍' : '现场抓拍'} · ${formatBeijingTime(meta.capturedAt).slice(-8)}`;
      }
    } catch (error) {
      // ignore transient snapshot fetch failure
    }
  }

  private openTrendModal(tileKey: string): void {
    this.trendModalKey = tileKey;
    this.trendModalDensity = '15m';
    this.loadTrendModalData(tileKey, '15m');
  }

  private tileByKey(key: string): PanoramaTile {
    return PANORAMA_SENSORS.find((t: PanoramaTile) => t.key === key) ?? PANORAMA_SENSORS[0];
  }

  private async loadTrendModalData(sensorKey: string, densityKey: string): Promise<void> {
    const tile: PanoramaTile = this.tileByKey(sensorKey);
    const node: InstrumentNode | undefined = this.nodeByKind(tile.slot) ?? this.currentNodes()[0];
    if (node === undefined) {
      this.trendModalPoints = [];
      this.trendModalErr = '该传感器所属节点尚未绑定';
      return;
    }
    const seq: number = ++this.trendLoadSeq;
    this.trendModalLoading = true;
    this.trendModalErr = '';
    try {
      const opt: DensityOpt = MODAL_DENSITIES.find((d: DensityOpt) => d.key === densityKey) ?? MODAL_DENSITIES[0];
      const fromIso: string | undefined = opt.minutes > 0
        ? new Date(Date.now() - opt.minutes * 60 * 1000).toISOString()
        : undefined;
      const res = await fetchHistory(node.deviceId, sensorKey, opt.limit, fromIso);
      if (seq !== this.trendLoadSeq) return;
      this.trendModalPoints = res.data ?? [];
    } catch (error) {
      if (seq !== this.trendLoadSeq) return;
      this.trendModalErr = error instanceof HttpClientError ? error.apiError.message : '加载趋势数据失败';
    } finally {
      if (seq === this.trendLoadSeq) this.trendModalLoading = false;
    }
  }

  private trendStatsSummary(): string {
    if (this.trendModalPoints.length === 0) return '当前时间窗口暂无采样点';
    const unit: string = this.trendModalPoints[0].unit;
    let min: number = this.trendModalPoints[0].value;
    let max: number = min;
    let sum: number = 0;
    this.trendModalPoints.forEach((p: TelemetryPoint) => {
      if (p.value < min) min = p.value;
      if (p.value > max) max = p.value;
      sum += p.value;
    });
    const avg: number = sum / this.trendModalPoints.length;
    return `最高 ${this.formatReading(this.trendModalKey, max)}${unit}  ·  均值 ${avg.toFixed(1)}${unit}  ·  最低 ${this.formatReading(this.trendModalKey, min)}${unit}`;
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
    const hasStale: boolean = readings.some((r: InstrumentReading) => this.ageSec(r.receivedAt) > 60);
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
      this.onToast('抓拍指令已下发，约 2 秒后自动出图', 'primary');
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
        this.onToast('已开启 1fps 准实时看护（60 秒自动关闭省电）', 'safe');
        const instId: number = this.selectedInstrumentId;
        const pull = async () => {
          if (!this.previewOn || instId !== this.selectedInstrumentId) return;
          try {
            const url: string = await fetchPreviewImageDataUrl(instId);
            if (this.previewOn && instId === this.selectedInstrumentId) {
              this.snapImgUrl = url;
              this.snapImgLabel = `LIVE 1fps · ${formatBeijingTime(new Date().toISOString()).slice(-8)}`;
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
        .then(() => { this.onToast('应急声光指令已下发', 'critical'); })
        .catch((err: Error) => {
          this.onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical');
        });
    });
  }

  private quickToggleActuator(kind: string, actuatorKey: string, on: boolean): void {
    const target: InstrumentNode | undefined = this.nodeByKind(kind);
    if (target === undefined || target.status !== 'online') {
      this.onToast(`${nodeKindLabel(kind)}未在线，无法下发指令`, 'warn');
      return;
    }
    const busyKey: string = `${actuatorKey}:${on ? '1' : '0'}`;
    if (this.quickCmdBusy.length > 0) return;
    this.quickCmdBusy = busyKey;
    const payload: CommandCreate = actuatorKey === 'alarm_strobe'
      ? { actuatorKey, desiredState: { on, color: '#E11D48', torch: on }, ttlSec: 15 }
      : { actuatorKey, desiredState: { on }, ttlSec: 15 };
    createCommand(target.deviceId, payload)
      .then(() => {
        this.onToast(`${actuatorKey === 'buzzer' ? '环境盒蜂鸣器' : '手机声光警报'}已下发「${on ? '开启' : '关闭'}」`, on ? 'warn' : 'safe');
      })
      .catch((err: Error) => {
        this.onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical');
      })
      .finally(() => {
        this.quickCmdBusy = '';
      });
  }

  private async submitTtsShout(): Promise<void> {
    const phone: InstrumentNode | undefined = this.nodeByKind('phone');
    if (phone === undefined || phone.status !== 'online' || this.ttsDraft.trim().length === 0 || this.ttsBusy) return;
    this.ttsBusy = true;
    try {
      const payload: CommandCreate = { actuatorKey: 'voice_tts', desiredState: { text: this.ttsDraft.trim(), lang: 'zh-CN' }, ttlSec: 30 };
      await createCommand(phone.deviceId, payload);
      this.onToast('中文语音喊话已送达现场手机大喇叭', 'safe');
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

  private onlineNodeCount(): number {
    return this.currentNodes().filter((n: InstrumentNode) => n.status === 'online').length;
  }

  private canOperate(): boolean {
    const r: string = this.myRole();
    return r === 'owner' || r === 'operator';
  }

  private automationState(): AutomationState | undefined {
    return this.currentDetail()?.automation;
  }

  private facilityItem(auto: AutomationState, key: string): FacilityItem {
    if (key === 'power_breaker') return auto.facilities.power_breaker;
    if (key === 'lighting') return auto.facilities.lighting;
    if (key === 'ac') return auto.facilities.ac;
    if (key === 'exhaust_fan') return auto.facilities.exhaust_fan;
    return auto.facilities.dehumidifier;
  }

  private facilityIcon(key: string): Resource {
    if (key === 'power_breaker') return $r('sys.symbol.exclamationmark_shield_fill');
    if (key === 'lighting') return $r('sys.symbol.flashlight_on_fill');
    if (key === 'ac') return $r('sys.symbol.thermometer_medium');
    if (key === 'exhaust_fan') return $r('sys.symbol.dot_radiowaves_left_and_right');
    return $r('sys.symbol.drop');
  }

  private facilityShortName(key: string): string {
    if (key === 'power_breaker') return '主电闸';
    if (key === 'lighting') return '照明';
    if (key === 'ac') return '空调';
    if (key === 'exhaust_fan') return '排风';
    return '除湿';
  }

  private confirmToggleFacility(key: string): void {
    const auto: AutomationState | undefined = this.automationState();
    if (this.selectedInstrumentId <= 0 || auto === undefined || !this.canOperate() || this.facilityBusyKey.length > 0) return;
    const item: FacilityItem = this.facilityItem(auto, key);
    if (key === 'power_breaker' && !item.on && (item.locked || auto.virtualEstop)) {
      this.actionFeedback = '边缘安全联锁生效中：请先排查现场并复位软急停后再合闸';
      return;
    }
    const pendingFacilityInstrumentId: number = this.selectedInstrumentId;
    const pendingFacilityKey: string = key;
    const pendingFacilityTargetOn: boolean = !item.on;
    this.onOpenModal({
      title: `确认${pendingFacilityTargetOn ? '开启' : '关闭'}「${item.label}」？`,
      message: `${this.currentSummary()?.name ?? ''}\n当前状态：${item.on ? '已开启' : '已关闭'}（${item.mode}）\n将同步更新实验室数字孪生设施并投屏至传感手机。`,
      confirmText: pendingFacilityTargetOn ? '确认开启' : '确认关闭',
      cancelText: '取消',
      tone: key === 'power_breaker' && !pendingFacilityTargetOn ? 'critical' : 'primary'
    }, () => {
      if (this.selectedInstrumentId !== pendingFacilityInstrumentId) return;
      this.toggleFacility(pendingFacilityInstrumentId, pendingFacilityKey, pendingFacilityTargetOn);
    });
  }

  private async toggleFacility(instrumentId: number, key: string, targetOn: boolean): Promise<void> {
    const auto: AutomationState | undefined = this.automationState();
    if (this.selectedInstrumentId <= 0 || auto === undefined || !this.canOperate() || this.facilityBusyKey.length > 0) return;
    const item: FacilityItem = this.facilityItem(auto, key);
    if (key === 'power_breaker' && targetOn && (item.locked || auto.virtualEstop)) {
      this.actionFeedback = '边缘安全联锁生效中：请先排查现场并复位软急停后再合闸';
      return;
    }
    this.facilityBusyKey = key;
    this.actionFeedback = '';
    try {
      await controlFacility(instrumentId, key, { on: targetOn });
      this.actionFeedback = `${item.label}已${targetOn ? '开启' : '关闭'}`;
      this.onRefresh();
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : `${item.label}操作失败`;
    } finally {
      this.facilityBusyKey = '';
    }
  }

  private confirmResetEstop(): void {
    if (this.selectedInstrumentId <= 0 || !this.canOperate() || this.estopBusy) return;
    this.onOpenModal({
      title: '确认现场排查完成并复位软急停？',
      message: '复位后将解除「仪器主电闸」安全锁止（遵循 LOTO 安全规程，电闸将保持断开态，需您手动确认后再合闸），并尝试停止现场警灯与蜂鸣器。',
      confirmText: '确认复位',
      cancelText: '取消',
      tone: 'primary'
    }, () => { this.doResetEstop(); });
  }

  private async doResetEstop(): Promise<void> {
    this.estopBusy = true;
    this.actionFeedback = '';
    try {
      await resetVirtualEstop(this.selectedInstrumentId);
      this.actionFeedback = '软急停已复位，主电闸已解锁（待手动合闸）';
      this.onRefresh();
    } catch (error) {
      this.actionFeedback = error instanceof HttpClientError ? error.apiError.message : '复位失败，请确认烟雾告警已处置';
    } finally {
      this.estopBusy = false;
    }
  }

  @Builder
  digitalTwinFacilitiesCard(auto: AutomationState) {
    if (auto.virtualEstop || auto.activeDiagnosis !== null) {
      Column({ space: 10 }) {
        if (auto.virtualEstop) {
          Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center }) {
            Column({ space: 4 }) {
              Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
                Row() { Chip('边缘软急停锁定', THEME.critical, THEME.criticalTint) }.margin({ right: 8, bottom: 2 })
                Text('仪器主电闸已自动切断并锁定').fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.critical)
              }
              Text(auto.estopReason || '检测到高危火情/烟雾异常，禁止远程强行合闸，请现场排查后再复位')
                .fontSize(12).fontColor(THEME.secondary)
            }.alignItems(HorizontalAlign.Start).margin({ right: 10, bottom: 4 })

            if (this.canOperate()) {
              Button(this.estopBusy ? '复位中…' : '排查后复位软急停')
                .height(34).fontSize(12).fontWeight(FontWeight.Medium).padding({ left: 14, right: 14 })
                .borderRadius(THEME.pill).backgroundColor(THEME.critical).fontColor(THEME.surface)
                .enabled(!this.estopBusy && !this.networkOffline)
                .onClick(() => { this.confirmResetEstop(); })
            }
          }
          .width('100%').padding(12).backgroundColor('#FFF1F2')
          .border({ width: 1.5, color: '#FDA4AF' }).borderRadius(THEME.card)
        }

        if (auto.activeDiagnosis !== null) {
          Column({ space: 5 }) {
            Row({ space: 8 }) {
              Chip(
                `${auto.activeDiagnosis.simulated === true ? '模拟演练 · ' : '多源智能诊断 · '}${auto.activeDiagnosis.code}`,
                auto.activeDiagnosis.severity === 'critical' ? THEME.critical : (auto.activeDiagnosis.severity === 'urgent' ? THEME.warn : THEME.primary),
                auto.activeDiagnosis.severity === 'critical' ? THEME.criticalTint : (auto.activeDiagnosis.severity === 'urgent' ? THEME.warnTint : THEME.tint)
              )
              Blank()
              Text(formatBeijingTime(auto.activeDiagnosis.detectedAt).slice(-8)).fontSize(11).fontColor(THEME.secondary)
            }.width('100%').alignItems(VerticalAlign.Center)
            Text(auto.activeDiagnosis.message).fontSize(13).fontColor(THEME.ink).lineHeight(19)
          }
          .width('100%').padding(12)
          .backgroundColor(auto.activeDiagnosis.severity === 'critical' ? '#FFF5F6' : (auto.activeDiagnosis.severity === 'urgent' ? '#FFFBEB' : '#F0F7FF'))
          .border({ width: 1, color: auto.activeDiagnosis.severity === 'critical' ? '#FECDD3' : (auto.activeDiagnosis.severity === 'urgent' ? '#FDE68A' : '#BFDBFE') })
          .borderRadius(THEME.card).alignItems(HorizontalAlign.Start)
        }
      }.width('100%')
    }
  }

  private unackedAlarms(): Alarm[] {
    const d: InstrumentDetail | null = this.currentDetail();
    return d !== null ? d.openAlarms.filter((a: Alarm) => a.state === 'open') : [];
  }

  private ackedAlarms(): Alarm[] {
    const d: InstrumentDetail | null = this.currentDetail();
    return d !== null ? d.openAlarms.filter((a: Alarm) => a.state === 'acked') : [];
  }

  private openAlarmCount(): number {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d !== null) return this.unackedAlarms().length;
    const s: InstrumentSummary | undefined = this.currentSummary();
    return s !== undefined ? s.openAlarmCount : 0;
  }

  private ackedAlarmCount(): number {
    const d: InstrumentDetail | null = this.currentDetail();
    if (d !== null) return this.ackedAlarms().length;
    const s: InstrumentSummary | undefined = this.currentSummary();
    return s?.ackedAlarmCount ?? 0;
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
      this.onToast('仪器信息已更新', 'safe');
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
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '导出 CSV 报表失败', 'critical');
    } finally {
      this.exportBusy = false;
    }
  }

  private async generatePhoneCode(): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.actionBusy) return;
    this.actionBusy = true;
    try {
      const res = await createPhonePairingCode(this.selectedInstrumentId);
      if (res.data !== null) this.phoneCodeInfo = res.data;
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '生成配对码失败', 'critical');
    } finally {
      this.actionBusy = false;
    }
  }

  private async provisionHi3861(): Promise<void> {
    if (this.selectedInstrumentId <= 0 || this.actionBusy) return;
    this.actionBusy = true;
    try {
      const res = await provisionHi3861Node(this.selectedInstrumentId);
      if (res.data !== null) {
        this.hwProvisionInfo = res.data;
        this.onRefresh();
      }
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '签发环境盒凭据失败', 'critical');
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
      this.onToast(`已解绑节点 ${devId}`, 'warn');
      this.onRefresh();
    } catch (error) {
      this.onToast(error instanceof HttpClientError ? error.apiError.message : '解绑失败', 'critical');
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

  // Sticky Top Bar (stays fixed while content scrolls smoothly)
  @Builder
  stickyTopBar() {
    Column({ space: 0 }) {
      Row({ space: 12 }) {
        Column({ space: 2 }) {
          Row({ space: 8 }) {
            Text('高值仪器驾驶舱').fontSize(22).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            HelpTip({
              title: '高值仪器多源监测驾驶舱',
              body: '• 顶栏常驻，随时切仪器、改刷新频率或新增机床；\n• 点击任意五维传感卡片可原地弹出可滑动趋势曲线（无需跳离页面）；\n• 现场实时视口底部集成原生矢量快捷控键（抓拍 / 1fps 看护 / 语音喊话 / 应急声光）。',
              onOpenModal: this.onOpenModal
            })
          }.alignItems(VerticalAlign.Center)

          Row({ space: 6 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.snapshot.error.length > 0 ? THEME.warn : THEME.primary)
              .opacity(this.loading ? 0.35 : 1).animation({ duration: 350 })
            Text((this.networkOffline ? '离线缓存 · ' : `${formatRefreshSeconds(this.refreshIntervalMs)}秒/次 · `) + this.snapshot.updated)
              .fontSize(12).fontColor(THEME.secondary)
            SymbolGlyph(this.quickPicker ? $r('sys.symbol.chevron_up') : $r('sys.symbol.chevron_down'))
              .fontSize(11).fontColor([THEME.secondary])
          }.onClick(() => {
            this.customSeconds = formatRefreshSeconds(this.refreshIntervalMs);
            this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = !this.quickPicker; });
          })
        }.alignItems(HorizontalAlign.Start)

        if (!this.compact && this.instruments.length > 0) {
          Scroll() {
            Row({ space: 6 }) {
              ForEach(this.instruments, (inst: InstrumentSummary) => {
                Button(inst.name + (inst.openAlarmCount > 0 ? ` · ${inst.openAlarmCount}` : ''))
                  .height(34).fontSize(13).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
                  .backgroundColor(this.selectedInstrumentId === inst.instrumentId ? THEME.primary : THEME.muted)
                  .fontColor(this.selectedInstrumentId === inst.instrumentId ? THEME.surface : THEME.secondary)
                  .scale(pressScale('card', this.pressed === String(inst.instrumentId))).animation(FAST_ANIM)
                  .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, String(inst.instrumentId), this.pressed); })
                  .onClick(() => {
                    if (inst.instrumentId === this.selectedInstrumentId) return;
                    this.getUIContext().animateTo(SPRING_ANIM, () => { this.onSelectInstrument(inst.instrumentId); });
                  })
              }, (inst: InstrumentSummary) => `${inst.instrumentId}:${inst.name}:${inst.overallStatus}:${inst.openAlarmCount}`)
            }
          }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).layoutWeight(1).align(Alignment.End)
        } else {
          Blank()
        }

        Row({ space: 8 }) {
          Button() {
            Row({ space: 4 }) {
              SymbolGlyph($r('sys.symbol.plus')).fontSize(14).fontColor([THEME.surface])
              Text('机床').fontSize(13).fontWeight(FontWeight.Medium).fontColor(THEME.surface)
            }.alignItems(VerticalAlign.Center)
          }
          .height(34).padding({ left: 12, right: 13 }).backgroundColor(THEME.primary).borderRadius(THEME.pill)
          .enabled(!this.networkOffline)
          .onClick(() => { this.createErr = ''; this.createOpen = true; })

          if (this.instruments.length > 1) {
            Button('排序').height(34).fontSize(12).fontColor(THEME.secondary).backgroundColor(THEME.muted)
              .padding({ left: 11, right: 11 }).borderRadius(THEME.pill)
              .onClick(() => { this.orderPicker = true; })
          }

          Button({ type: ButtonType.Circle }) {
            SymbolGlyph($r('sys.symbol.arrow_clockwise')).fontSize(17).fontColor([THEME.primary])
          }
          .width(34).height(34).backgroundColor(THEME.tint)
          .enabled(!this.networkOffline).onClick(() => { this.onRefresh(); })
        }.alignItems(VerticalAlign.Center)
      }
      .width('100%')
      .padding({ left: 22, right: 22, top: 12, bottom: 12 })
      .alignItems(VerticalAlign.Center)

      if (this.compact && this.instruments.length > 0) {
        Scroll() {
          Row({ space: 6 }) {
            ForEach(this.instruments, (inst: InstrumentSummary) => {
              Button(inst.name + (inst.openAlarmCount > 0 ? ` · ${inst.openAlarmCount}` : ''))
                .height(32).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
                .backgroundColor(this.selectedInstrumentId === inst.instrumentId ? THEME.primary : THEME.muted)
                .fontColor(this.selectedInstrumentId === inst.instrumentId ? THEME.surface : THEME.secondary)
                .onClick(() => {
                  if (inst.instrumentId === this.selectedInstrumentId) return;
                  this.getUIContext().animateTo(SPRING_ANIM, () => { this.onSelectInstrument(inst.instrumentId); });
                })
            }, (inst: InstrumentSummary) => `c:${inst.instrumentId}:${inst.name}:${inst.openAlarmCount}`)
          }.padding({ left: 22, right: 22, bottom: 10 })
        }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).width('100%').align(Alignment.Start)
      }

      if (this.quickPicker) {
        Row({ space: 8 }) {
          ForEach(REFRESH_PRESETS, (ms: number) => {
            Button(formatRefreshSeconds(ms) + '秒')
              .height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
              .backgroundColor(this.refreshIntervalMs === ms ? THEME.primary : THEME.muted)
              .fontColor(this.refreshIntervalMs === ms ? THEME.surface : THEME.secondary)
              .onClick(() => {
                this.customSeconds = formatRefreshSeconds(ms);
                this.onSetRefreshInterval(ms);
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = false; });
              })
          }, (ms: number) => String(ms))
          TextInput({ text: this.customSeconds, placeholder: '1~60' })
            .type(InputType.Normal).height(30).width(72).fontSize(12).fontColor(THEME.ink)
            .backgroundColor(THEME.muted).borderRadius(THEME.pill)
            .onChange((v: string) => { this.customSeconds = v; })
          Button('应用').height(30).fontSize(12).padding({ left: 12, right: 12 })
            .backgroundColor(THEME.primary).fontColor(THEME.surface).borderRadius(THEME.pill)
            .onClick(() => {
              const sec: number = Number(this.customSeconds.trim());
              if (Number.isFinite(sec) && sec >= 1 && sec <= 60) {
                this.onSetRefreshInterval(sec * 1000);
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.quickPicker = false; });
              }
            })
        }
        .width('100%').padding({ left: 22, right: 22, bottom: 10 })
        .transition(panelExpandTransition())
      }
    }
    .width('100%')
    .backgroundColor('#F7FFFFFF')
    .borderWidth({ bottom: 1 })
    .borderColor(THEME.line)
  }

  // Unified Compact Status + Hardware Nodes + Single-Row Digital-Twin Facilities Strip
  @Builder
  unifiedStatusBar() {
    Column({ space: 10 }) {
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center }) {
        // Left: health dot + instrument name + concise status
        Row({ space: 10 }) {
          Row().width(4).height(34).borderRadius(2)
            .backgroundColor(this.openAlarmCount() > 0 ? THEME.critical :
              (this.healthLevel() === 'safe' ? THEME.safe : (this.healthLevel() === 'degraded' ? THEME.warn : THEME.quiet)))
          Column({ space: 2 }) {
            Row({ space: 8 }) {
              Text(this.currentSummary()?.name ?? '').fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              if (this.openAlarmCount() > 0) {
                Text(`${this.openAlarmCount()} 条告警`)
                  .fontSize(11).fontWeight(FontWeight.Bold).fontColor(THEME.critical)
                  .padding({ left: 8, right: 8, top: 2, bottom: 2 }).backgroundColor(THEME.criticalTint).borderRadius(THEME.pill)
              } else {
                Text(this.healthLevel() === 'safe' ? '在线平稳' : (this.healthLevel() === 'degraded' ? '部分掉线' : '节点离线'))
                  .fontSize(11).fontWeight(FontWeight.Medium)
                  .fontColor(this.healthLevel() === 'safe' ? THEME.safe : (this.healthLevel() === 'degraded' ? THEME.warn : THEME.secondary))
                  .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                  .backgroundColor(this.healthLevel() === 'safe' ? THEME.safeTint : (this.healthLevel() === 'degraded' ? THEME.warnTint : THEME.muted))
                  .borderRadius(THEME.pill)
                if (this.ackedAlarmCount() > 0) {
                  Text(`已确认 · ${this.ackedAlarmCount()} 项观察中`)
                    .fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.warn)
                    .padding({ left: 8, right: 8, top: 2, bottom: 2 }).backgroundColor(THEME.warnTint).borderRadius(THEME.pill)
                    .onClick(() => { this.onNavigateTab('alarms'); })
                }
              }
            }.alignItems(VerticalAlign.Center)
            Text(this.openAlarmCount() > 0
              ? `[${this.unackedAlarms()[0]?.deviceId ?? ''}] ${this.unackedAlarms()[0]?.message ?? ''}`
              : ((this.currentSummary()?.location.length ?? 0) > 0 ? `${this.currentSummary()?.location} · ${roleLabel(this.myRole())}` : roleLabel(this.myRole())))
              .fontSize(12).fontColor(this.openAlarmCount() > 0 ? THEME.critical : THEME.secondary)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          }.alignItems(HorizontalAlign.Start)
        }.alignItems(VerticalAlign.Center).margin({ right: 12, top: 2, bottom: 2 })

        // Right: Live node pills + clean vector action buttons
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
          Row({ space: 5 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.nodeByKind('hi3861')?.status === 'online' ? THEME.safe : (this.nodeByKind('hi3861') !== undefined ? THEME.quiet : THEME.warn))
            Text(`环境盒 ${this.nodeByKind('hi3861') !== undefined ? (this.nodeByKind('hi3861')?.status === 'online' ? this.formatAge(this.ageSec(this.nodeByKind('hi3861')?.lastSeenAt)) : '离线') : '未绑'}`)
              .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
          }.padding({ left: 10, right: 10, top: 6, bottom: 6 }).margin({ right: 6, top: 3, bottom: 3 }).backgroundColor(THEME.canvas)
            .border({ width: 1, color: THEME.line }).borderRadius(THEME.pill)
            .onClick(() => { this.hardwareOpen = true; })

          Row({ space: 5 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.nodeByKind('phone')?.status === 'online' ? THEME.safe : (this.nodeByKind('phone') !== undefined ? THEME.quiet : THEME.warn))
            Text(`手机 ${this.nodeByKind('phone') !== undefined ? (this.nodeByKind('phone')?.status === 'online' ? this.formatAge(this.ageSec(this.nodeByKind('phone')?.lastSeenAt)) : '离线') : '未绑'}`)
              .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
          }.padding({ left: 10, right: 10, top: 6, bottom: 6 }).margin({ right: 6, top: 3, bottom: 3 }).backgroundColor(THEME.canvas)
            .border({ width: 1, color: THEME.line }).borderRadius(THEME.pill)
            .onClick(() => { this.hardwareOpen = true; })

          if (this.openAlarmCount() > 0) {
            Button('处理告警').height(32).fontSize(12).fontWeight(FontWeight.Medium).padding({ left: 12, right: 12 })
              .margin({ right: 6, top: 3, bottom: 3 })
              .backgroundColor(THEME.critical).fontColor(THEME.surface).borderRadius(THEME.pill)
              .onClick(() => { this.onNavigateTab('alarms'); })
          }

          Button() {
            Row({ space: 4 }) {
              SymbolGlyph($r('sys.symbol.gearshape')).fontSize(14).fontColor([THEME.primary])
              Text('硬件').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
            }.alignItems(VerticalAlign.Center)
          }.height(32).padding({ left: 10, right: 11 }).margin({ right: 6, top: 3, bottom: 3 }).backgroundColor(THEME.tint).borderRadius(THEME.pill)
            .onClick(() => { this.hardwareOpen = true; })

          if (this.isOwner()) {
            Button() {
              Row({ space: 4 }) {
                SymbolGlyph($r('sys.symbol.person_2')).fontSize(14).fontColor([THEME.ink])
                Text(`共享(${this.currentDetail()?.members.length ?? 0})`).fontSize(12).fontColor(THEME.ink)
              }.alignItems(VerticalAlign.Center)
            }.height(32).padding({ left: 10, right: 11 }).margin({ right: 6, top: 3, bottom: 3 }).backgroundColor(THEME.muted).borderRadius(THEME.pill)
              .onClick(() => { this.memberErr = ''; this.membersOpen = true; })

            Button({ type: ButtonType.Circle }) {
              SymbolGlyph($r('sys.symbol.square_and_pencil')).fontSize(15).fontColor([THEME.secondary])
            }.width(32).height(32).margin({ right: 6, top: 3, bottom: 3 }).backgroundColor(THEME.muted)
              .onClick(() => { this.openEdit(); })
          }

          Button({ type: ButtonType.Circle }) {
            SymbolGlyph($r('sys.symbol.circle_and_arrow_down')).fontSize(15).fontColor([THEME.primary])
          }.width(32).height(32).margin({ top: 3, bottom: 3 }).backgroundColor(THEME.tint)
            .enabled(!this.exportBusy && !this.networkOffline)
            .onClick(() => { this.exportCsv(); })
        }
      }.width('100%')

      // Compact Single-Row Lab Facilities Pill Bar (tightly attached to instrument header!)
      if (this.automationState() !== undefined) {
        Row({ space: 8 }) {
          Text('设施').fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.quiet)
          Scroll() {
            Row({ space: 8 }) {
              ForEach(['power_breaker', 'lighting', 'ac', 'exhaust_fan', 'dehumidifier'], (key: string) => {
                Row({ space: 5 }) {
                  SymbolGlyph(this.facilityIcon(key))
                    .fontSize(12)
                    .fontColor([
                      (this.facilityItem(this.automationState()!, key).locked || (key === 'power_breaker' && this.automationState()!.virtualEstop))
                        ? THEME.critical
                        : (this.facilityItem(this.automationState()!, key).on ? THEME.safe : THEME.secondary)
                    ])
                  Text(this.facilityShortName(key))
                    .fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.ink)
                  Text(
                    this.facilityBusyKey === key
                      ? '…'
                      : ((this.facilityItem(this.automationState()!, key).locked || (key === 'power_breaker' && this.automationState()!.virtualEstop))
                        ? '锁断'
                        : (this.facilityItem(this.automationState()!, key).on ? '开' : '关'))
                  )
                    .fontSize(11).fontWeight(FontWeight.Bold)
                    .fontColor(
                      (this.facilityItem(this.automationState()!, key).locked || (key === 'power_breaker' && this.automationState()!.virtualEstop))
                        ? THEME.critical
                        : (this.facilityItem(this.automationState()!, key).on ? THEME.safe : THEME.quiet)
                    )
                }
                .height(30).padding({ left: 10, right: 10 }).borderRadius(THEME.pill)
                .backgroundColor(
                  (this.facilityItem(this.automationState()!, key).locked || (key === 'power_breaker' && this.automationState()!.virtualEstop))
                    ? '#FFF1F2'
                    : (this.facilityItem(this.automationState()!, key).on ? '#ECFDF5' : THEME.canvas)
                )
                .border({
                  width: 1,
                  color: (this.facilityItem(this.automationState()!, key).locked || (key === 'power_breaker' && this.automationState()!.virtualEstop))
                    ? '#FDA4AF'
                    : (this.facilityItem(this.automationState()!, key).on ? '#A7F3D0' : THEME.line)
                })
                .opacity(!this.canOperate() || this.networkOffline ? 0.78 : 1)
                .onClick(() => {
                  if (this.canOperate() && !this.networkOffline) this.confirmToggleFacility(key);
                })
              }, (key: string) => `f:${this.selectedInstrumentId}:${key}:${this.facilityItem(this.automationState()!, key).on}:${this.facilityItem(this.automationState()!, key).locked}`)
            }
          }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).layoutWeight(1).align(Alignment.Start)
        }
        .width('100%').padding({ top: 8 }).borderWidth({ top: 1 }).borderColor(THEME.line)
        .alignItems(VerticalAlign.Center)
      }
    }
    .width('100%')
    .padding({ left: 16, right: 16, top: 10, bottom: 10 })
    .backgroundColor(this.openAlarmCount() > 0 ? '#FFF8F8' : THEME.surface)
    .border({ width: 1, color: this.openAlarmCount() > 0 ? '#FECDD3' : THEME.line })
    .borderRadius(THEME.card)
    .shadow(THEME.shadow)
  }

  @Builder
  slotCard(kind: string, title: string, subtitle: string) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Row().width(8).height(8).borderRadius(4)
          .backgroundColor(this.nodeByKind(kind)?.status === 'online' ? THEME.safe : (this.nodeByKind(kind) !== undefined ? THEME.quiet : THEME.warn))
        Column({ space: 2 }) {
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
            Button(this.nodeByKind(kind) !== undefined ? '重新签发凭据' : '签发环境盒凭据')
              .height(34).fontSize(12).padding({ left: 12, right: 12 })
              .backgroundColor(THEME.tint).fontColor(THEME.primary).enabled(!this.actionBusy && !this.networkOffline)
              .onClick(() => { this.provisionHi3861(); })
          } else {
            Button(this.nodeByKind(kind) !== undefined ? '换绑新手机' : '生成 6 位配对码')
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

  // Refined 5D Sensor Tile (native SymbolGlyph icon + tap opens in-place trend sheet!)
  @Builder
  sensor(tile: PanoramaTile) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph(tile.icon)
            .fontSize(15)
            .fontColor([tile.color])
            .renderingStrategy(SymbolRenderingStrategy.SINGLE)
        }.width(28).height(28).borderRadius(9).backgroundColor(tile.tint)

        Column({ space: 1 }) {
          Text(sensorName(tile.key)).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          Text(tile.model).fontSize(11).fontColor(THEME.quiet)
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)

        Text(this.nodeByKind(tile.slot) === undefined ? '未绑' :
          (this.readingByKey(tile.key) !== undefined
            ? (this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60
              ? `陈旧`
              : qualityLabel(this.readingByKey(tile.key)?.quality ?? ''))
            : '待上报'))
          .fontSize(11).fontWeight(FontWeight.Medium)
          .fontColor(this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60 ? THEME.warn :
            (this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safe : (this.readingByKey(tile.key) !== undefined ? THEME.warn : THEME.secondary)))
          .padding({ left: 8, right: 8, top: 3, bottom: 3 })
          .backgroundColor(this.ageSec(this.readingByKey(tile.key)?.receivedAt) > 60 ? THEME.warnTint :
            (this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safeTint : (this.readingByKey(tile.key) !== undefined ? THEME.warnTint : THEME.muted)))
          .borderRadius(THEME.pill)
      }.width('100%').alignItems(VerticalAlign.Center)

      Row({ space: 6 }) {
        Text(this.formatReading(tile.key, this.readingByKey(tile.key)?.value))
          .fontSize(34).fontWeight(FontWeight.Bold).fontColor(THEME.ink).maxLines(1).minFontSize(22).maxFontSize(34)
        Text(this.readingByKey(tile.key)?.unit ?? '').fontSize(14).fontColor(THEME.quiet).margin({ bottom: 4 })
      }.height(42).alignItems(VerticalAlign.Bottom)

      Stack({ alignContent: Alignment.Start }) {
        Row().width('100%').height(5).borderRadius(3).backgroundColor(THEME.muted)
        Row().width(`${this.gaugePercent(tile)}%`).height(5).borderRadius(3).backgroundColor(tile.color)
      }.width('100%')

      Row() {
        Text(this.nodeByKind(tile.slot) === undefined ? '点上方「硬件」绑定节点' :
          (this.readingByKey(tile.key) !== undefined
            ? `${this.formatAge(this.ageSec(this.readingByKey(tile.key)?.receivedAt))} 更新`
            : '等待传感器上报'))
          .fontSize(11).fontColor(THEME.secondary).layoutWeight(1)
        Row({ space: 2 }) {
          Text('趋势').fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
          SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(11).fontColor([THEME.primary])
        }.alignItems(VerticalAlign.Center)
      }.width('100%')
    }
    .width('100%')
    .padding(16)
    .backgroundColor(this.nodeByKind(tile.slot) === undefined ? '#FAFBFD' : THEME.surface)
    .border({ width: 1, color: THEME.line })
    .borderRadius(THEME.card)
    .shadow(THEME.shadow)
    .alignItems(HorizontalAlign.Start)
    .scale(pressScale('card', this.pressed === `tile:${tile.key}`)).animation(FAST_ANIM)
    .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, `tile:${tile.key}`, this.pressed); })
    .onClick(() => { this.openTrendModal(tile.key); })
  }

  // UniFi Protect / Apple HomeKit Style Live Field Viewport Card (replaces narrow box + ugly emoji buttons!)
  @Builder
  liveViewportCard() {
    Column({ space: 0 }) {
      Stack({ alignContent: Alignment.TopStart }) {
        // Dark cinema-grade viewport (full aspect ratio, never squashed into ugly strip!)
        if (this.snapImgUrl.length > 0) {
          Image(this.snapImgUrl)
            .width('100%').height(320).objectFit(ImageFit.Contain)
            .backgroundColor('#0B1220')
            .onClick(() => { this.lightboxOpen = true; })
        } else {
          Column({ space: 10 }) {
            Stack({ alignContent: Alignment.Center }) {
              SymbolGlyph($r('sys.symbol.camera_fill')).fontSize(28).fontColor(['#64748B'])
            }.width(58).height(58).borderRadius(29).backgroundColor('rgba(255,255,255,0.06)')
            Text(this.previewOn ? '正在连接 1fps 现场画面…' : '现场视觉看护就绪')
              .fontSize(15).fontWeight(FontWeight.Medium).fontColor('#E2E8F0')
            Text('点击下方「抓拍」获取高清现场图，或开启 1fps 准实时看护')
              .fontSize(12).fontColor('#94A3B8')
          }
          .width('100%').height(320).backgroundColor('#0F172A').justifyContent(FlexAlign.Center)
        }

        // Top overlay status bar (frosted dark glass)
        Row() {
          Row({ space: 6 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.previewOn ? '#EF4444' : (this.snapImgUrl.length > 0 ? THEME.safe : '#94A3B8'))
            Text(this.snapImgLabel.length > 0 ? this.snapImgLabel : (this.previewOn ? 'LIVE 1fps 看护中' : '现场视觉通道'))
              .fontSize(12).fontWeight(FontWeight.Medium).fontColor('#F8FAFC')
          }
          .padding({ left: 10, right: 12, top: 6, bottom: 6 })
          .backgroundColor('rgba(15, 23, 42, 0.72)').borderRadius(THEME.pill)

          Blank()

          if (this.snapImgUrl.length > 0) {
            Button({ type: ButtonType.Circle }) {
              SymbolGlyph($r('sys.symbol.fullscreen')).fontSize(15).fontColor(['#F8FAFC'])
            }
            .width(34).height(34).backgroundColor('rgba(15, 23, 42, 0.72)')
            .onClick(() => { this.lightboxOpen = true; })
          }
        }.width('100%').padding(12)

        // Bottom frosted control dock (4 clean vector-icon operator buttons!)
        if (this.canControl()) {
          Row({ space: 8 }) {
            Button() {
              Row({ space: 6 }) {
                SymbolGlyph($r('sys.symbol.camera_fill')).fontSize(15).fontColor(['#F8FAFC'])
                Text(this.snapBusy ? '抓拍中…' : '抓拍').fontSize(12).fontWeight(FontWeight.Medium).fontColor('#F8FAFC')
              }.alignItems(VerticalAlign.Center)
            }
            .layoutWeight(1).height(38).borderRadius(12)
            .backgroundColor('rgba(255, 255, 255, 0.14)').enabled(!this.snapBusy && !this.networkOffline)
            .onClick(() => { this.triggerManualSnap(); })

            Button() {
              Row({ space: 6 }) {
                SymbolGlyph($r('sys.symbol.eye_viewfinder')).fontSize(15).fontColor([this.previewOn ? '#FFFFFF' : '#F8FAFC'])
                Text(this.previewOn ? '停止看护' : '1fps看护').fontSize(12).fontWeight(FontWeight.Medium).fontColor('#FFFFFF')
              }.alignItems(VerticalAlign.Center)
            }
            .layoutWeight(1).height(38).borderRadius(12)
            .backgroundColor(this.previewOn ? THEME.primary : 'rgba(255, 255, 255, 0.14)')
            .enabled(!this.networkOffline).onClick(() => { this.toggleLivePreview(); })

            Button() {
              Row({ space: 6 }) {
                SymbolGlyph($r('sys.symbol.speaker_wave_3')).fontSize(15).fontColor(['#F8FAFC'])
                Text('喊话').fontSize(12).fontWeight(FontWeight.Medium).fontColor('#F8FAFC')
              }.alignItems(VerticalAlign.Center)
            }
            .layoutWeight(1).height(38).borderRadius(12)
            .backgroundColor('rgba(255, 255, 255, 0.14)')
            .enabled(!this.networkOffline).onClick(() => { this.intercomOpen = true; })

            Button() {
              Row({ space: 6 }) {
                SymbolGlyph($r('sys.symbol.flashlight_on_fill')).fontSize(15).fontColor(['#FFFFFF'])
                Text('声光警报').fontSize(12).fontWeight(FontWeight.Medium).fontColor('#FFFFFF')
              }.alignItems(VerticalAlign.Center)
            }
            .layoutWeight(1).height(38).borderRadius(12)
            .backgroundColor('rgba(225, 29, 72, 0.88)')
            .enabled(!this.networkOffline).onClick(() => { this.triggerQuickEmergency(); })
          }
          .width('100%').padding(10)
          .backgroundColor('rgba(15, 23, 42, 0.78)')
          .position({ x: 0, y: 262 })
        }
      }.width('100%').height(320).borderRadius(THEME.card).clip(true)
    }
    .width('100%').backgroundColor('#0B1220').borderRadius(THEME.card).shadow(THEME.shadow)
  }

  // Right Bento Companion Panel: Real Operational Pulse & Instant Micro-Switches (zero duplicate nav shortcuts!)
  @Builder
  operationalPulseCard() {
    Column({ space: 14 }) {
      // Top: Active Alarms Pulse
      Row({ space: 8 }) {
        Text('告警态势与直控').fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
        Text('全部告警 ›').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
          .onClick(() => { this.onNavigateTab('alarms'); })
      }.width('100%')

      if (this.unackedAlarms().length > 0) {
        Column({ space: 8 }) {
          ForEach(this.unackedAlarms().slice(0, 2), (a: Alarm) => {
            Row({ space: 8 }) {
              Row().width(4).height(28).borderRadius(2).backgroundColor(THEME.critical)
              Column({ space: 2 }) {
                Text(`${sensorName(a.sensorKey)} · ${a.triggerValue}`).fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.critical)
                Text(a.message).fontSize(11).fontColor(THEME.secondary).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            }.width('100%').padding(10).backgroundColor(THEME.criticalTint).borderRadius(12)
              .onClick(() => { this.onNavigateTab('alarms'); })
          }, (a: Alarm) => String(a.alarmId))
        }.width('100%')
      } else if (this.ackedAlarms().length > 0) {
        Column({ space: 8 }) {
          ForEach(this.ackedAlarms().slice(0, 2), (a: Alarm) => {
            Row({ space: 8 }) {
              Row().width(4).height(28).borderRadius(2).backgroundColor(THEME.warn)
              Column({ space: 2 }) {
                Text(`已确认观察中 · ${sensorName(a.sensorKey)} (${a.triggerValue})`).fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.warn)
                Text('等待读数回落安全区，或点此前往手动解除').fontSize(11).fontColor(THEME.secondary).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            }.width('100%').padding(10).backgroundColor(THEME.warnTint).borderRadius(12)
              .onClick(() => { this.onNavigateTab('alarms'); })
          }, (a: Alarm) => `ack:${a.alarmId}`)
        }.width('100%')
      } else {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            SymbolGlyph($r('sys.symbol.exclamationmark_shield_fill')).fontSize(18).fontColor([THEME.safe])
          }.width(36).height(36).borderRadius(11).backgroundColor(THEME.safeTint)
          Column({ space: 2 }) {
            Text('当前零活跃告警').fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.safe)
            Text(`双节点在线 ${this.onlineNodeCount()}/${this.currentNodes().length} · 阈值防抖守卫中`)
              .fontSize(12).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        }.width('100%').padding(12).backgroundColor('#F4FDF8').border({ width: 1, color: '#D1FAE5' }).borderRadius(14)
      }

      Divider().color(THEME.line)

      // Bottom: Real Instant Micro-Switches (high-frequency actions without leaving dashboard)
      Column({ space: 10 }) {
        Row() {
          Text('高频执行器直控').fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.secondary).layoutWeight(1)
          Text('完整控制 ›').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
            .onClick(() => { this.onNavigateTab('control'); })
        }.width('100%')

        // Env Buzzer Micro-Row
        Row({ space: 8 }) {
          Stack({ alignContent: Alignment.Center }) {
            SymbolGlyph($r('sys.symbol.bell_fill')).fontSize(15).fontColor([THEME.critical])
          }.width(30).height(30).borderRadius(9).backgroundColor(THEME.criticalTint)
          Column({ space: 1 }) {
            Text('环境盒蜂鸣器').fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text(this.nodeByKind('hi3861')?.status === 'online' ? 'Hi3861 在线' : '节点离线').fontSize(11).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Button('开').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
            .backgroundColor(THEME.criticalTint).fontColor(THEME.critical)
            .enabled(this.canControl() && !this.networkOffline && this.nodeByKind('hi3861')?.status === 'online')
            .onClick(() => { this.quickToggleActuator('hi3861', 'buzzer', true); })
          Button('关').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.ink)
            .enabled(this.canControl() && !this.networkOffline && this.nodeByKind('hi3861')?.status === 'online')
            .onClick(() => { this.quickToggleActuator('hi3861', 'buzzer', false); })
        }.width('100%').padding(10).backgroundColor(THEME.canvas).borderRadius(12).alignItems(VerticalAlign.Center)

        // Phone Strobe Micro-Row
        Row({ space: 8 }) {
          Stack({ alignContent: Alignment.Center }) {
            SymbolGlyph($r('sys.symbol.flashlight_on_fill')).fontSize(15).fontColor([THEME.warn])
          }.width(30).height(30).borderRadius(9).backgroundColor(THEME.warnTint)
          Column({ space: 1 }) {
            Text('手机声光 + 闪光灯').fontSize(13).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            Text(this.nodeByKind('phone')?.status === 'online' ? '手机节点在线' : '节点离线').fontSize(11).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Button('开').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
            .backgroundColor(THEME.warnTint).fontColor(THEME.warn)
            .enabled(this.canControl() && !this.networkOffline && this.nodeByKind('phone')?.status === 'online')
            .onClick(() => { this.quickToggleActuator('phone', 'alarm_strobe', true); })
          Button('关').height(30).fontSize(12).padding({ left: 12, right: 12 }).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.ink)
            .enabled(this.canControl() && !this.networkOffline && this.nodeByKind('phone')?.status === 'online')
            .onClick(() => { this.quickToggleActuator('phone', 'alarm_strobe', false); })
        }.width('100%').padding(10).backgroundColor(THEME.canvas).borderRadius(12).alignItems(VerticalAlign.Center)
      }.width('100%')
    }
    .width('100%')
    .constraintSize({ minHeight: 320 })
    .padding(18)
    .backgroundColor(THEME.surface)
    .border({ width: 1, color: THEME.line })
    .borderRadius(THEME.card)
    .shadow(THEME.shadow)
    .justifyContent(FlexAlign.SpaceBetween)
  }

  // In-place Sensor Trend Popup Sheet (tap any sensor card -> scrub interactive chart without page jump!)
  @Builder
  sensorTrendModal() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.42)')
        .transition(modalBackdropTransition()).onClick(() => { this.trendModalKey = ''; })
      Column({ space: 14 }) {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            SymbolGlyph(this.tileByKey(this.trendModalKey).icon)
              .fontSize(18).fontColor([this.tileByKey(this.trendModalKey).color])
          }.width(36).height(36).borderRadius(11).backgroundColor(this.tileByKey(this.trendModalKey).tint)

          Column({ space: 2 }) {
            Row({ space: 8 }) {
              Text(`${sensorName(this.trendModalKey)} 实时趋势`).fontSize(19).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Text(`${this.formatReading(this.trendModalKey, this.readingByKey(this.trendModalKey)?.value)} ${this.readingByKey(this.trendModalKey)?.unit ?? ''}`)
                .fontSize(15).fontWeight(FontWeight.Bold).fontColor(this.tileByKey(this.trendModalKey).color)
            }.alignItems(VerticalAlign.Center)
            Text(this.trendStatsSummary()).fontSize(12).fontColor(THEME.secondary)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)

          Button({ type: ButtonType.Circle }) {
            SymbolGlyph($r('sys.symbol.xmark')).fontSize(15).fontColor([THEME.secondary])
          }.width(32).height(32).backgroundColor(THEME.muted)
            .onClick(() => { this.trendModalKey = ''; })
        }.width('100%').alignItems(VerticalAlign.Center)

        // Time density switcher inside popup
        Row({ space: 4 }) {
          ForEach(MODAL_DENSITIES, (opt: DensityOpt) => {
            Button(opt.label).layoutWeight(1).height(32).fontSize(12).borderRadius(9)
              .backgroundColor(this.trendModalDensity === opt.key ? THEME.surface : Color.Transparent)
              .fontColor(this.trendModalDensity === opt.key ? THEME.ink : THEME.secondary)
              .onClick(() => {
                if (this.trendModalDensity !== opt.key) {
                  this.trendModalDensity = opt.key;
                  this.loadTrendModalData(this.trendModalKey, opt.key);
                }
              })
          }, (opt: DensityOpt) => opt.key)
        }.width('100%').padding(3).backgroundColor(THEME.muted).borderRadius(12)

        if (this.trendModalErr.length > 0) {
          Text(this.trendModalErr).fontSize(13).fontColor(THEME.critical)
        }

        if (this.trendModalLoading) {
          Column() {
            Text('正在加载时间窗口采样…').fontSize(13).fontColor(THEME.secondary)
          }.width('100%').height(230).justifyContent(FlexAlign.Center).backgroundColor(THEME.canvas).borderRadius(THEME.inner)
        } else {
          TrendChartCanvas({
            points: this.trendModalPoints,
            chartHeight: 220,
            accentColor: this.tileByKey(this.trendModalKey).color,
            interactive: true
          })
        }

        Row({ space: 10 }) {
          Button('查看完整冷热报表与明细 ›').layoutWeight(1.3).height(42).fontSize(13).borderRadius(THEME.pill)
            .backgroundColor(THEME.tint).fontColor(THEME.primary)
            .onClick(() => {
              const targetKey: string = this.trendModalKey;
              this.trendModalKey = '';
              this.onOpenSensorHistory(targetKey);
            })
          Button('关闭').layoutWeight(0.8).height(42).fontSize(13).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.ink)
            .onClick(() => { this.trendModalKey = ''; })
        }.width('100%')
      }
      .width('92%').constraintSize({ maxWidth: 640 }).padding(22)
      .backgroundColor(THEME.surface).borderRadius(24).onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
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
              this.copyFeedback = ok ? '完整 CSV 已复制到剪贴板' : '复制失败，请长按预览文本';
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
              this.onToast('6 位配对码已复制', 'safe');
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
              Button('上移').height(34).fontSize(12).padding({ left: 10, right: 10 })
                .backgroundColor(THEME.surface).fontColor(THEME.ink).enabled(index > 0)
                .onClick(() => { this.moveInstrument(index, -1); })
              Button('下移').height(34).fontSize(12).padding({ left: 10, right: 10 })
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
      Column() {
        this.stickyTopBar()

        Scroll() {
          Column({ space: 14 }) {
            if (this.snapshot.error.length > 0) {
              Text(this.snapshot.error).fontSize(13).fontColor(THEME.critical)
                .padding(10).width('100%').backgroundColor(THEME.criticalTint).borderRadius(12)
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
                Button('创建我的第一台高值仪器').height(46).padding({ left: 20, right: 20 }).borderRadius(THEME.pill)
                  .backgroundColor(THEME.primary).fontColor(THEME.surface).enabled(!this.networkOffline)
                  .onClick(() => { this.createErr = ''; this.createOpen = true; })
              }.width('100%').padding(26).backgroundColor(THEME.surface).borderRadius(THEME.card)
                .shadow(THEME.shadow).alignItems(HorizontalAlign.Start)
            } else if (this.currentSummary() !== undefined) {
              // 1. Unified Compact Status + Live Hardware Nodes Bar
              this.unifiedStatusBar()

              // 1.5 Digital-Twin Lab Facilities, Virtual E-Stop Interlock & Smart Diagnosis
              if (this.automationState() !== undefined) {
                this.digitalTwinFacilitiesCard(this.automationState()!)
              }

              // 2. Five-Dimension Live Sensor Grid (tap opens in-place interactive trend sheet!)
              GridRow({ columns: { sm: 2, md: 3, lg: 5 }, gutter: 12,
                breakpoints: { value: ['0vp', '520vp', '900vp'], reference: BreakpointsReference.ComponentSize } }) {
                ForEach(PANORAMA_SENSORS, (tile: PanoramaTile) => {
                  GridCol() {
                    this.sensor(tile)
                  }.transition(tabPageTransition())
                }, (tile: PanoramaTile) => `${this.selectedInstrumentId}:${tile.key}`)
              }.width('100%')

              // 3. Flagship Bento Row: Left Live Field Viewport (7 cols) + Right Operational Pulse & Micro-Control (5 cols)
              GridRow({ columns: { sm: 12, lg: 12 }, gutter: 14,
                breakpoints: { value: ['0vp', '520vp', '780vp'], reference: BreakpointsReference.ComponentSize } }) {
                GridCol({ span: { sm: 12, lg: 7 } }) {
                  this.liveViewportCard()
                }
                GridCol({ span: { sm: 12, lg: 5 } }) {
                  this.operationalPulseCard()
                }
              }.width('100%')
            } else {
              Text('正在同步高值仪器列表…').fontSize(14).fontColor(THEME.secondary).padding(24)
            }
          }.width('100%').padding(20).alignItems(HorizontalAlign.Start)
        }.layoutWeight(1).width('100%').align(Alignment.Top)
      }.width('100%').height('100%')
        .onAreaChange((_old: Area, area: Area) => { this.compact = Number(area.width) < 720; })

      if (this.trendModalKey.length > 0) {
        this.sensorTrendModal()
      }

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
            Row({ space: 10 }) {
              Stack({ alignContent: Alignment.Center }) {
                SymbolGlyph($r('sys.symbol.speaker_wave_3')).fontSize(18).fontColor([THEME.primary])
              }.width(36).height(36).borderRadius(11).backgroundColor(THEME.tint)
              Text('现场中文语音喊话广播').fontSize(19).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            }.alignItems(VerticalAlign.Center)
            Text('通过现场绑定的安卓传感手机大喇叭实时念出中文指令，播报时自动暂停噪音采集防啸叫。')
              .fontSize(13).fontColor(THEME.secondary)
            TextInput({ text: this.ttsDraft, placeholder: '输入要现场播报的中文内容…' })
              .height(48).fontSize(15).backgroundColor(THEME.muted).borderRadius(THEME.inner)
              .maxLength(160).onChange((v: string) => { this.ttsDraft = v; })
            Flex({ wrap: FlexWrap.Wrap }) {
              ForEach(['请注意，高值仪器校准中请勿靠近', '主轴震动偏高，请立即停机核查', '实验室巡检正常，请继续保持'], (p: string) => {
                Button(p.slice(0, 10) + '…').height(32).fontSize(12).padding({ left: 10, right: 10 }).margin({ right: 6, bottom: 6 })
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
          Row().width('100%').height('100%').backgroundColor('rgba(11, 18, 32, 0.88)')
            .transition(modalBackdropTransition()).onClick(() => { this.lightboxOpen = false; })
          Column({ space: 12 }) {
            Image(this.snapImgUrl).width('100%').constraintSize({ maxHeight: 540 }).objectFit(ImageFit.Contain).borderRadius(14)
            Row() {
              Text(this.snapImgLabel).fontSize(13).fontColor('#E2E8F0').layoutWeight(1)
              Button('关闭全屏').height(36).fontSize(13).backgroundColor(THEME.surface).fontColor(THEME.ink)
                .onClick(() => { this.lightboxOpen = false; })
            }.width('100%')
          }.width('92%').constraintSize({ maxWidth: 780 }).padding(16).backgroundColor('#0B1220').borderRadius(20)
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
