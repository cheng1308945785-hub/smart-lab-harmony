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
  InstrumentCreateRequest,
  MemberUpsertRequest,
  PhonePairingCodeResponse,
  Hi3861ProvisionResponse
} from '../models/types';
import { PUBLIC_MQTT_ENDPOINT, formatBeijingTime, formatRefreshSeconds } from '../common/config';
import {
  HttpClientError,
  createInstrument,
  createPhonePairingCode,
  provisionHi3861Node,
  unbindInstrumentNode,
  upsertInstrumentMember,
  removeInstrumentMember
} from '../services/HttpClient';
import { THEME, Chip, sensorName, qualityLabel, roleLabel } from '../common/theme';
import { TrendChartCanvas } from '../components/TrendChartCanvas';

interface PanoramaTile {
  key: string;
  model: string;
  color: string;
  slot: string;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', model: 'AHT20 · 环境盒', color: THEME.warn, slot: 'hi3861' },
  { key: 'humi', model: 'AHT20 · 环境盒', color: THEME.primary, slot: 'hi3861' },
  { key: 'smoke', model: 'MQ-2 · 环境盒', color: THEME.secondary, slot: 'hi3861' },
  { key: 'vib', model: 'MEMS · 手机节点', color: THEME.critical, slot: 'phone' },
  { key: 'noise', model: '声学 · 手机节点', color: '#0EA5E9', slot: 'phone' }
];

const REFRESH_PRESETS: number[] = [1000, 2500, 5000, 10000];

@Component
export struct DashboardView {
  @StorageProp('networkOffline') networkOffline: boolean = false;
  @Prop instruments: InstrumentSummary[] = [];
  @Prop instrumentsLoaded: boolean = false;
  @Prop selectedInstrumentId: number = -1;
  @Prop snapshot: InstrumentSnapshot = { detail: null, points: [], trendSensorKey: 'temp', updated: '--', error: '', chartError: false };
  @Prop loading: boolean = false;
  @Prop refreshIntervalMs: number = 2500;
  onSelectInstrument: (id: number) => void = () => {};
  onRefresh: () => void = () => {};
  onNavigateTab: (key: string) => void = () => {};
  onSetRefreshInterval: (ms: number) => void = () => {};
  onSetInstrumentOrder: (order: number[]) => void = () => {};
  onOpenModal: ModalRequest = () => {};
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

  @State phoneCodeInfo: PhonePairingCodeResponse | null = null;
  @State hwProvisionInfo: Hi3861ProvisionResponse | null = null;
  @State membersOpen: boolean = false;
  @State inviteUser: string = '';
  @State inviteRole: string = 'viewer';
  @State memberBusy: boolean = false;
  @State memberErr: string = '';
  @State actionBusy: boolean = false;
  @State actionFeedback: string = '';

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
            Button(inst.name)
              .height(40).fontSize(13).padding({ left: 12, right: 12 })
              .backgroundColor(this.selectedInstrumentId === inst.instrumentId ? THEME.primary : THEME.surface)
              .fontColor(this.selectedInstrumentId === inst.instrumentId ? THEME.surface : THEME.secondary)
              .scale(pressScale('card', this.pressed === String(inst.instrumentId))).animation(FAST_ANIM)
              .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, String(inst.instrumentId), this.pressed); })
              .onClick(() => {
                if (inst.instrumentId === this.selectedInstrumentId) return;
                this.getUIContext().animateTo(SPRING_ANIM, () => { this.onSelectInstrument(inst.instrumentId); });
              })
          }, (inst: InstrumentSummary) => `${inst.instrumentId}:${inst.name}:${inst.overallStatus}`)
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
    }.width(this.compact ? '100%' : 500)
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
    }.width('100%').padding(16).backgroundColor(THEME.canvas).borderRadius(THEME.inner)
      .border({ width: 1, color: THEME.line }).alignItems(HorizontalAlign.Start)
  }

  @Builder
  hero() {
    if (this.openAlarmCount() > 0) {
      Column({ space: 10 }) {
        Row({ space: 6 }) {
          Text(`${this.currentSummary()?.name ?? ''} · ${this.openAlarmCount()} 条活跃告警`)
            .fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.critical).layoutWeight(1)
          Button('前往处理 →').fontSize(14).height(40).backgroundColor(THEME.critical).fontColor(THEME.surface)
            .onClick(() => { this.onNavigateTab('alarms'); })
        }.width('100%')
        if (this.currentDetail() !== null && (this.currentDetail()?.openAlarms.length ?? 0) > 0) {
          Text(`[${this.currentDetail()?.openAlarms[0].deviceId}] ${this.currentDetail()?.openAlarms[0].message}`)
            .fontSize(13).fontColor(THEME.secondary).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }.width('100%').padding(20).alignItems(HorizontalAlign.Start).backgroundColor(THEME.criticalTint)
        .borderRadius(THEME.card).onClick(() => { this.onNavigateTab('alarms'); })
    } else {
      Column({ space: 12 }) {
        Row({ space: 8 }) {
          Text(this.isSafe() ? `${this.currentSummary()?.name ?? ''} · 运行平稳` :
            (this.currentNodes().length === 0 ? `${this.currentSummary()?.name ?? ''} · 尚未绑定传感节点` :
            (!this.anyNodeOnline() ? `${this.currentSummary()?.name ?? ''} · 所有节点离线（展示历史读数）` :
            `${this.currentSummary()?.name ?? ''} · 暂无活跃告警，等待最新采样`)))
            .fontSize(17).fontWeight(FontWeight.Bold)
            .fontColor(this.isSafe() ? THEME.safe : THEME.secondary).layoutWeight(1)
          Text(roleLabel(this.myRole()))
            .fontSize(12).fontWeight(FontWeight.Medium)
            .fontColor(this.isOwner() ? THEME.primary : THEME.secondary)
            .padding({ left: 10, right: 10, top: 5, bottom: 5 })
            .backgroundColor(this.isOwner() ? THEME.tint : THEME.muted).borderRadius(THEME.pill)
          if (this.isOwner()) {
            Button(`成员共享 (${this.currentDetail()?.members.length ?? 0})`)
              .height(34).fontSize(12).padding({ left: 12, right: 12 })
              .backgroundColor(THEME.tint).fontColor(THEME.primary)
              .onClick(() => { this.memberErr = ''; this.membersOpen = true; })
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
        .backgroundColor(this.isSafe() ? THEME.safeTint : THEME.surface)
    }
  }

  @Builder
  sensor(tile: PanoramaTile) {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Row().height(16).width(4).borderRadius(2).backgroundColor(tile.color)
        Text(sensorName(tile.key) + ' · ' + tile.model).fontSize(14).fontWeight(FontWeight.Medium)
          .fontColor(THEME.secondary).layoutWeight(1).maxLines(1).minFontSize(11).maxFontSize(14)
        Text(this.nodeByKind(tile.slot) === undefined ? '未绑节点' :
          (this.readingByKey(tile.key) !== undefined ? qualityLabel(this.readingByKey(tile.key)?.quality ?? '') : '待上报'))
          .fontSize(12).fontWeight(FontWeight.Medium)
          .fontColor(this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safe : (this.readingByKey(tile.key) !== undefined ? THEME.warn : THEME.secondary))
          .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          .backgroundColor(this.readingByKey(tile.key)?.quality === 'ok' ? THEME.safeTint : (this.readingByKey(tile.key) !== undefined ? THEME.warnTint : THEME.muted))
          .borderRadius(THEME.pill)
      }.width('100%')
      Row({ space: 7 }) {
        Text(this.formatReading(tile.key, this.readingByKey(tile.key)?.value)).fontSize(36).fontWeight(FontWeight.Bold)
          .fontColor(THEME.ink).maxLines(1).minFontSize(22).maxFontSize(36)
        Text(this.readingByKey(tile.key)?.unit ?? '').fontSize(16).fontColor(THEME.quiet)
      }.height(46)
      Text(this.nodeByKind(tile.slot) === undefined ? '请在上方节点槽位完成绑定' :
        (this.readingByKey(tile.key) !== undefined
          ? `${this.readingByKey(tile.key)?.deviceId} · ${formatBeijingTime(this.readingByKey(tile.key)?.receivedAt ?? null).slice(-8)}`
          : `${this.nodeByKind(tile.slot)?.deviceId} · 等待传感器上报`))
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
        Text('1. 在备用安卓手机打开 Smart Lab，进入「边缘传感节点模式」。\n2. 输入上方 6 位配对码并点「一键配对接入」。\n有效时间 10 分钟（一次性核销，长按数字可复制）。')
          .fontSize(13).fontColor(THEME.secondary).lineHeight(20)
        Button('完成').width('100%').height(44).borderRadius(THEME.pill)
          .backgroundColor(THEME.primary).fontColor(THEME.surface)
          .onClick(() => { this.phoneCodeInfo = null; this.onRefresh(); })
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
        Text(`请在板端 SoftAP 配网页面（http://${this.hwProvisionInfo?.softApHint ?? '192.168.5.1'}）填入以下信息，Token 仅展示这一次（长按可复制）：`)
          .fontSize(13).fontColor(THEME.secondary).lineHeight(20)
        Column({ space: 10 }) {
          Text('deviceId: ' + (this.hwProvisionInfo?.deviceId ?? '')).fontFamily('monospace').fontSize(13).fontColor(THEME.ink).copyOption(CopyOptions.InApp)
          Text('Token: ' + (this.hwProvisionInfo?.deviceToken ?? '')).fontFamily('monospace').fontSize(12).fontColor(THEME.ink).copyOption(CopyOptions.InApp)
          Text('MQTT: ' + PUBLIC_MQTT_ENDPOINT).fontFamily('monospace').fontSize(12).fontColor(THEME.secondary).copyOption(CopyOptions.InApp)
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
              Text('高值仪器驾驶舱').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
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

            Column({ space: 12 }) {
              Row() {
                Text('传感套餐节点槽位（1 环境盒 + 1 手机节点）').fontSize(16).fontWeight(FontWeight.Bold).fontColor(THEME.ink).layoutWeight(1)
                Text('各节点独立心跳').fontSize(12).fontColor(THEME.secondary)
              }.width('100%')
              GridRow({ columns: { sm: 1, lg: 2 }, gutter: 12,
                breakpoints: { value: ['0vp', '520vp', '760vp'], reference: BreakpointsReference.ComponentSize } }) {
                GridCol() { this.slotCard('hi3861', '机箱环境盒 (Hi3861)', '温度 / 湿度 / 烟雾 / 蜂鸣器 / OLED') }
                GridCol() { this.slotCard('phone', '声振边缘节点 (手机 MEMS)', '三轴震动 / 声学噪音 / 声光警示') }
              }.width('100%')
            }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)

            GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 16,
              breakpoints: { value: ['0vp', '520vp', '810vp'], reference: BreakpointsReference.ComponentSize } }) {
              ForEach(PANORAMA_SENSORS, (tile: PanoramaTile) => {
                GridCol() {
                  this.sensor(tile)
                }.transition(tabPageTransition())
              }, (tile: PanoramaTile) => `${this.selectedInstrumentId}:${tile.key}`)
            }.width('100%')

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
                }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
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
                }.width('100%').padding(20).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
              }
            }.width('100%')
          } else {
            Text('正在同步高值仪器列表…').fontSize(14).fontColor(THEME.secondary).padding(24)
          }
        }.width('100%').padding(20).alignItems(HorizontalAlign.Start)
      }.width('100%').height('100%').align(Alignment.Top)
        .onAreaChange((_old: Area, area: Area) => { this.compact = Number(area.width) < 700; })

      if (this.createOpen) { this.createModal() }
      if (this.phoneCodeInfo !== null) { this.phoneCodeModal() }
      if (this.hwProvisionInfo !== null) { this.hwProvisionModal() }
      if (this.membersOpen) { this.membersModal() }
      if (this.orderPicker) { this.orderModal() }
    }.width('100%').height('100%')
  }
}
