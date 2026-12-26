import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  formatBeijingTime,
  formatRefreshSeconds,
  formatSensorValue,
  nodeKindLabel,
  qualityLabel,
  roleLabel,
  sensorName,
} from '../config';

const REFRESH_PRESET_MS: number[] = [1000, 2500, 5000, 10000];
import {
  controlFacility,
  createCommand,
  createInstrument,
  createPhonePairingCode,
  exportInstrumentReport,
  fetchHistory,
  fetchPreviewImageDataUrl,
  fetchSnapshotImageDataUrl,
  HttpClientError,
  provisionHi3861Node,
  removeInstrumentMember,
  resetVirtualEstop,
  sendVoiceBroadcast,
  unbindInstrumentNode,
  updateInstrument,
  upsertInstrumentMember,
} from '../services/httpClient';
import { Chip, UiIcon, type UiIconName } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import { TrendChart } from '../components/TrendChart';
import type {
  FacilityKey,
  Hi3861ProvisionResponse,
  InstrumentExportReport,
  InstrumentNode,
  InstrumentSnapshot,
  InstrumentSnapshotMeta,
  InstrumentSummary,
  ModalRequest,
  NodeKind,
  PhonePairingCodeResponse,
  TelemetryPoint,
  ToastNotify,
} from '../types';

interface PanoramaTile {
  key: string;
  slot: NodeKind;
  model: string;
  accent: string;
  tint: string;
  min: number;
  max: number;
  icon: UiIconName;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', slot: 'hi3861', model: 'AHT20', accent: '#D97706', tint: '#FFFBEB', min: 10, max: 50, icon: 'thermometer' },
  { key: 'humi', slot: 'hi3861', model: 'AHT20', accent: '#0066FF', tint: '#EBF3FF', min: 15, max: 95, icon: 'drop' },
  { key: 'smoke', slot: 'hi3861', model: 'MQ-2', accent: '#E11D48', tint: '#FFF1F2', min: 0, max: 600, icon: 'flame' },
  { key: 'vib', slot: 'phone', model: 'MEMS', accent: '#6366F1', tint: '#EEF2FF', min: 0, max: 8, icon: 'waveform' },
  { key: 'noise', slot: 'phone', model: '相对声压', accent: '#0EA5E9', tint: '#E0F2FE', min: 30, max: 105, icon: 'speaker' },
];

const MODAL_DENSITIES = [
  { key: '15m', label: '15分', minutes: 15, limit: 120 },
  { key: '1h', label: '1小时', minutes: 60, limit: 160 },
  { key: '6h', label: '6小时', minutes: 360, limit: 200 },
  { key: 'all', label: '200点', minutes: 0, limit: 200 },
];

function gaugePct(tile: PanoramaTile, value?: number): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(4, Math.min(100, ((value - tile.min) / (tile.max - tile.min)) * 100));
}

function ageSec(iso?: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 1000));
}

function formatAge(sec: number | null): string {
  if (sec === null) return '暂无上报';
  if (sec < 5) return '刚刚';
  if (sec < 60) return `${sec}秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)}分钟前`;
  return `${Math.floor(sec / 3600)}小时前`;
}

export function triggerCsvDownload(filename: string, csv: string): void {
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // fallback handled by copy button
  }
}

export function DashboardView({
  instruments,
  instrumentsLoaded,
  selectedInstrumentId,
  snapshot,
  refreshIntervalMs,
  networkOffline,
  onSelectInstrument,
  onSetRefreshInterval,
  onSetInstrumentOrder,
  onRefresh,
  onNavigateTab,
  onOpenSensorHistory,
  onOpenModal,
  onToast,
  onInstrumentCreated,
}: {
  instruments: InstrumentSummary[];
  instrumentsLoaded: boolean;
  selectedInstrumentId: number | null;
  snapshot?: InstrumentSnapshot;
  refreshIntervalMs: number;
  networkOffline: boolean;
  onSelectInstrument: (instrumentId: number) => void;
  onSetRefreshInterval: (ms: number) => void;
  onSetInstrumentOrder: (order: number[]) => void;
  onRefresh: () => void;
  onNavigateTab: (tab: string) => void;
  onOpenSensorHistory: (sensorKey: string) => void;
  onOpenModal: ModalRequest;
  onToast: ToastNotify;
  onInstrumentCreated: (created: InstrumentSummary) => void;
}) {
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(() => formatRefreshSeconds(refreshIntervalMs));

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState('');

  const [showEdit, setShowEdit] = useState(false);
  const [editName, setEditName] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState('');

  const [showHardware, setShowHardware] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportModal, setExportModal] = useState<InstrumentExportReport | null>(null);
  const [copiedCsv, setCopiedCsv] = useState(false);

  const [phoneCodeModal, setPhoneCodeModal] = useState<PhonePairingCodeResponse | null>(null);
  const [hwProvisionModal, setHwProvisionModal] = useState<Hi3861ProvisionResponse | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [inviteUser, setInviteUser] = useState('');
  const [inviteRole, setInviteRole] = useState<'viewer' | 'operator'>('viewer');
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberErr, setMemberErr] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Snapshot, 1fps preview & Intercom state
  const [snapBusy, setSnapBusy] = useState(false);
  const [previewOn, setPreviewOn] = useState(false);
  const [snapImgUrl, setSnapImgUrl] = useState('');
  const [snapImgLabel, setSnapImgLabel] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [intercomOpen, setIntercomOpen] = useState(false);
  const [ttsDraft, setTtsDraft] = useState('请注意，1号高值仪器正在巡检，请勿触碰主轴。');
  const [ttsBusy, setTtsBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioAcquireGenRef = useRef(0);
  const pttHoldingRef = useRef(false);
  const recTimerRef = useRef<number | null>(null);
  const lastLoadedSnapIdRef = useRef<number>(0);

  useEffect(() => {
    setCustomSeconds(formatRefreshSeconds(refreshIntervalMs));
  }, [refreshIntervalMs]);

  const currentSummary =
    instruments.find((item) => item.instrumentId === selectedInstrumentId) ?? instruments[0];
  const detail = snapshot?.detail ?? null;
  const nodes = detail?.nodes ?? currentSummary?.nodes ?? [];
  const envNode = nodes.find((n) => n.nodeKind === 'hi3861');
  const phoneNode = nodes.find((n) => n.nodeKind === 'phone');
  const latestReadings = detail?.latestReadings ?? [];
  const openAlarms = detail?.openAlarms ?? [];
  const unackedAlarms = openAlarms.filter((a) => a.state === 'open');
  const ackedAlarms = openAlarms.filter((a) => a.state === 'acked');
  const unackedCount = detail ? unackedAlarms.length : (currentSummary?.openAlarmCount ?? 0);
  const ackedCount = detail ? ackedAlarms.length : (currentSummary?.ackedAlarmCount ?? 0);
  const latestSnapshots: InstrumentSnapshotMeta[] = detail?.latestSnapshots ?? [];
  const points = snapshot?.points ?? [];
  const updatedAt = snapshot?.updatedAt ?? '--';
  const error = snapshot?.error ?? '';

  const myRole = detail?.myRole ?? currentSummary?.myRole ?? 'viewer';
  const isOwner = myRole === 'owner';
  const canControl = myRole === 'owner' || myRole === 'operator';
  const onlineCount = nodes.filter((n) => n.status === 'online').length;

  // Honest health semantics: distinguish full green vs partial offline / stale readings!
  const missingOrOfflineNodes = nodes.filter((n) => n.status !== 'online');
  const staleReadings = latestReadings.filter((r) => {
    const a = ageSec(r.receivedAt);
    return a !== null && a > 60;
  });
  const healthLevel: 'alarm' | 'degraded' | 'safe' | 'offline' =
    unackedCount > 0
      ? 'alarm'
      : nodes.length === 0 || onlineCount === 0
        ? 'offline'
        : missingOrOfflineNodes.length > 0 || staleReadings.length > 0 || latestReadings.length === 0
          ? 'degraded'
          : 'safe';

  const [facilityBusyKey, setFacilityBusyKey] = useState('');
  const [estopBusy, setEstopBusy] = useState(false);

  const automation = detail?.automation;
  const FACILITY_KEYS: FacilityKey[] = ['power_breaker', 'lighting', 'ac', 'exhaust_fan', 'dehumidifier'];
  const FACILITY_SHORT: Record<FacilityKey, string> = {
    power_breaker: '主电闸',
    lighting: '照明',
    ac: '空调',
    exhaust_fan: '排风',
    dehumidifier: '除湿',
  };

  const confirmToggleFacility = (key: FacilityKey) => {
    if (!selectedInstrumentId || !automation || !canControl || facilityBusyKey) return;
    const item = automation.facilities[key];
    if (!item) return;
    if (key === 'power_breaker' && !item.on && (item.locked || automation.virtualEstop)) {
      onToast('边缘安全联锁生效中：请先排查现场并复位软急停后再合闸', 'critical');
      return;
    }
    const targetOn = !item.on;
    onOpenModal(
      {
        title: `确认${targetOn ? '开启' : '关闭'}「${item.label}」？`,
        message: `${currentSummary?.name ?? ''}\n当前状态：${item.on ? '已开启' : '已关闭'}（${item.mode}）\n将同步更新实验室数字孪生设施并投屏至传感手机。`,
        confirmText: targetOn ? '确认开启' : '确认关闭',
        cancelText: '取消',
        tone: key === 'power_breaker' && !targetOn ? 'critical' : 'primary',
      },
      () => {
        void handleToggleFacility(key);
      },
    );
  };

  const handleToggleFacility = async (key: FacilityKey) => {
    if (!selectedInstrumentId || !automation || !canControl || facilityBusyKey) return;
    const item = automation.facilities[key];
    if (!item) return;
    if (key === 'power_breaker' && !item.on && (item.locked || automation.virtualEstop)) {
      onToast('边缘安全联锁生效中：请先排查现场并复位软急停后再合闸', 'critical');
      return;
    }
    const targetOn = !item.on;
    setFacilityBusyKey(key);
    try {
      await controlFacility(selectedInstrumentId, key, { on: targetOn });
      onToast(`${item.label}已${targetOn ? '开启' : '关闭'}`, 'safe');
      onRefresh();
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : `${item.label}操作失败`, 'critical');
    } finally {
      setFacilityBusyKey('');
    }
  };

  const confirmResetEstop = () => {
    if (!selectedInstrumentId || !canControl || estopBusy) return;
    onOpenModal(
      {
        title: '确认现场排查完成并复位软急停？',
        message: '复位后将解除「仪器主电闸」安全锁止（遵循 LOTO 安全规程，电闸将保持断开态，需您手动确认后再合闸），并尝试停止现场警灯与蜂鸣器。',
        confirmText: '确认复位',
        cancelText: '取消',
        tone: 'primary',
      },
      () => {
        void (async () => {
          setEstopBusy(true);
          try {
            await resetVirtualEstop(selectedInstrumentId);
            onToast('软急停已复位，主电闸已解锁（待手动合闸）', 'safe');
            onRefresh();
          } catch (err) {
            onToast(err instanceof HttpClientError ? err.apiError.message : '复位失败，请确认烟雾告警已处置', 'critical');
          } finally {
            setEstopBusy(false);
          }
        })();
      },
    );
  };

  // Auto-load latest snapshot thumbnail whenever a newer snapshotId appears
  useEffect(() => {
    if (!selectedInstrumentId || previewOn) return;
    const newest = latestSnapshots[0];
    if (!newest || newest.snapshotId === lastLoadedSnapIdRef.current) return;
    lastLoadedSnapIdRef.current = newest.snapshotId;
    let active = true;
    void fetchSnapshotImageDataUrl(selectedInstrumentId, newest.snapshotId)
      .then((url) => {
        if (!active) return;
        setSnapImgUrl(url);
        setSnapImgLabel(
          `${newest.triggerType === 'alarm' ? '告警自动抓拍' : '现场抓拍'} · ${formatBeijingTime(newest.capturedAt).slice(-8)}`,
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedInstrumentId, latestSnapshots, previewOn]);

  // 1fps bounded live preview polling (auto-stops when toggled off or instrument changes)
  useEffect(() => {
    if (!previewOn || !selectedInstrumentId) return undefined;
    let active = true;
    const pull = async () => {
      try {
        const url = await fetchPreviewImageDataUrl(selectedInstrumentId);
        if (!active) return;
        setSnapImgUrl(url);
        setSnapImgLabel(`1fps 准实时看护 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);
      } catch {
        // wait for phone node's first frame
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 1400);
    const autoStop = window.setTimeout(() => setPreviewOn(false), 62_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(autoStop);
    };
  }, [previewOn, selectedInstrumentId]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onToast('已复制到剪贴板', 'safe');
      window.setTimeout(() => setCopiedKey(''), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const applyCustomRefresh = () => {
    const value = Number(customSeconds);
    if (value >= 1 && value <= 60) {
      onSetRefreshInterval(value * 1000);
      setCustomSeconds(formatRefreshSeconds(value * 1000));
      setRefreshOpen(false);
      onToast(`刷新频率已设为 ${formatRefreshSeconds(value * 1000)} 秒`, 'safe');
    }
  };

  const moveInstrument = (index: number, target: number) => {
    const next = [...instruments];
    [next[index], next[target]] = [next[target], next[index]];
    onSetInstrumentOrder(next.map((item) => item.instrumentId));
  };

  const submitCreate = async () => {
    if (!newName.trim() || createBusy) return;
    setCreateBusy(true);
    setCreateErr('');
    try {
      const res = await createInstrument({ name: newName.trim(), location: newLocation.trim() });
      if (res.data) {
        setShowCreate(false);
        setNewName('');
        setNewLocation('');
        onToast(`已创建「${res.data.name}」`, 'safe');
        onInstrumentCreated(res.data);
      }
    } catch (err) {
      setCreateErr(err instanceof HttpClientError ? err.apiError.message : '创建机床失败');
    } finally {
      setCreateBusy(false);
    }
  };

  const openEditModal = () => {
    if (!currentSummary) return;
    setEditName(currentSummary.name);
    setEditLocation(currentSummary.location ?? '');
    setEditErr('');
    setShowEdit(true);
  };

  const submitEdit = async () => {
    if (!selectedInstrumentId || !editName.trim() || editBusy) return;
    setEditBusy(true);
    setEditErr('');
    try {
      await updateInstrument(selectedInstrumentId, { name: editName.trim(), location: editLocation.trim() });
      setShowEdit(false);
      onToast('高值仪器信息已更新', 'safe');
      onRefresh();
    } catch (err) {
      setEditErr(err instanceof HttpClientError ? err.apiError.message : '更新仪器信息失败');
    } finally {
      setEditBusy(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selectedInstrumentId || exportBusy) return;
    setExportBusy(true);
    try {
      const res = await exportInstrumentReport(selectedInstrumentId, 7);
      if (res.data) {
        setExportModal(res.data);
        onToast('CSV 巡检报表已生成', 'safe');
      }
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '导出报表失败', 'critical');
    } finally {
      setExportBusy(false);
    }
  };

  const handleGeneratePhoneCode = async () => {
    if (!selectedInstrumentId || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await createPhonePairingCode(selectedInstrumentId);
      if (res.data) {
        setShowHardware(false);
        setPhoneCodeModal(res.data);
      }
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '生成配对码失败', 'critical');
    } finally {
      setActionBusy(false);
    }
  };

  const handleProvisionHi3861 = async () => {
    if (!selectedInstrumentId || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await provisionHi3861Node(selectedInstrumentId);
      if (res.data) {
        setShowHardware(false);
        setHwProvisionModal(res.data);
        onRefresh();
      }
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '签发环境盒凭据失败', 'critical');
    } finally {
      setActionBusy(false);
    }
  };

  const confirmUnbind = (kind: NodeKind, devId: string) => {
    if (!selectedInstrumentId) return;
    onOpenModal(
      {
        title: `解绑${kind === 'hi3861' ? '环境盒 (Hi3861)' : '手机声振节点'}？`,
        message: `将立即吊销 ${devId} 的接入凭据并断开在线通道，历史遥测数据将完整保留。`,
        confirmText: '确认解绑',
        cancelText: '取消',
        tone: 'critical',
      },
      () => {
        void (async () => {
          setActionBusy(true);
          try {
            await unbindInstrumentNode(selectedInstrumentId, kind);
            onToast(`已解绑节点 ${devId}`, 'warn');
            onRefresh();
          } catch (err) {
            onToast(err instanceof HttpClientError ? err.apiError.message : '解绑失败', 'critical');
          } finally {
            setActionBusy(false);
          }
        })();
      },
    );
  };

  const handleInviteMember = async () => {
    if (!selectedInstrumentId || !inviteUser.trim() || memberBusy) return;
    setMemberBusy(true);
    setMemberErr('');
    try {
      await upsertInstrumentMember(selectedInstrumentId, { username: inviteUser.trim(), role: inviteRole });
      setInviteUser('');
      onToast('协作成员已更新', 'safe');
      onRefresh();
    } catch (err) {
      setMemberErr(err instanceof HttpClientError ? err.apiError.message : '添加协作者失败');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleRemoveMember = async (userId: number) => {
    if (!selectedInstrumentId || memberBusy) return;
    setMemberBusy(true);
    setMemberErr('');
    try {
      await removeInstrumentMember(selectedInstrumentId, userId);
      onToast('已移除协作成员', 'warn');
      onRefresh();
    } catch (err) {
      setMemberErr(err instanceof HttpClientError ? err.apiError.message : '移除协作者失败');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleManualSnapshot = async () => {
    if (!phoneNode || phoneNode.status !== 'online' || snapBusy) {
      onToast('手机声振节点未在线，无法远程抓拍', 'warn');
      return;
    }
    setSnapBusy(true);
    try {
      await createCommand(phoneNode.deviceId, {
        actuatorKey: 'camera_snap',
        desiredState: { reason: 'manual' },
        ttlSec: 20,
      });
      onToast('抓拍指令已下发，约 2 秒后自动出图', 'primary');
      window.setTimeout(() => onRefresh(), 2400);
      window.setTimeout(() => onRefresh(), 4800);
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '下发抓拍失败', 'critical');
    } finally {
      setSnapBusy(false);
    }
  };

  const handleTogglePreview = async () => {
    if (!phoneNode || phoneNode.status !== 'online') {
      onToast('手机声振节点未在线，无法开启看护画面', 'warn');
      return;
    }
    const next = !previewOn;
    try {
      await createCommand(phoneNode.deviceId, {
        actuatorKey: 'camera_snap',
        desiredState: { reason: next ? 'preview_on' : 'preview_off' },
        ttlSec: 20,
      });
      setPreviewOn(next);
      onToast(next ? '已开启 1fps 准实时看护（60 秒自动关闭省电）' : '已停止准实时看护', next ? 'safe' : 'warn');
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '切换看护模式失败', 'critical');
    }
  };

  const handleQuickEmergency = () => {
    const targetNode = phoneNode?.status === 'online' ? phoneNode : envNode?.status === 'online' ? envNode : null;
    if (!targetNode) {
      onToast('当前无在线节点可触发应急声光', 'warn');
      return;
    }
    const isPhone = targetNode.nodeKind === 'phone';
    onOpenModal(
      {
        title: '触发一键应急声光警示？',
        message: isPhone
          ? `将立即向 ${targetNode.deviceId} 下发全屏红蓝爆闪 + 后置闪光灯爆闪 + 中文警报广播。`
          : `将立即拉响 ${targetNode.deviceId}（Hi3861）板载蜂鸣器警示。`,
        confirmText: '立即触发',
        cancelText: '取消',
        tone: 'critical',
      },
      () => {
        void createCommand(targetNode.deviceId, {
          actuatorKey: isPhone ? 'alarm_strobe' : 'buzzer',
          desiredState: isPhone ? { on: true, color: '#E11D48', torch: true } : { on: true },
          ttlSec: 15,
        })
          .then(() => onToast('应急声光指令已下发', 'critical'))
          .catch((err) => onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical'));
      },
    );
  };

  const handleQuickToggle = (kind: NodeKind, actuatorKey: string, on: boolean) => {
    const targetNode = kind === 'hi3861' ? envNode : phoneNode;
    if (!targetNode || targetNode.status !== 'online') {
      onToast(`${nodeKindLabel(kind)}未在线，无法下发指令`, 'warn');
      return;
    }
    void createCommand(targetNode.deviceId, {
      actuatorKey,
      desiredState: actuatorKey === 'alarm_strobe' ? { on, color: '#E11D48', torch: on } : { on },
      ttlSec: 15,
    })
      .then(() => onToast(`${actuatorKey === 'buzzer' ? '环境盒蜂鸣器' : '手机声光警报'}已下发「${on ? '开启' : '关闭'}」`, on ? 'warn' : 'safe'))
      .catch((err) => onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical'));
  };

  // In-place Sensor Trend Sheet Modal (scrubbable chart without disruptive page jump)
  const [trendKey, setTrendKey] = useState('');
  const [trendDensity, setTrendDensity] = useState('15m');
  const [trendPoints, setTrendPoints] = useState<TelemetryPoint[]>([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendErr, setTrendErr] = useState('');
  const trendSeqRef = useRef(0);

  const loadTrendModal = useCallback(
    async (sensorKey: string, densityKey: string) => {
      const tile = PANORAMA_SENSORS.find((t) => t.key === sensorKey) ?? PANORAMA_SENSORS[0];
      const slotNode = tile.slot === 'hi3861' ? envNode : phoneNode;
      const targetNode = slotNode ?? nodes[0];
      if (!targetNode) {
        setTrendPoints([]);
        setTrendErr('该传感器所属节点尚未绑定');
        return;
      }
      const seq = ++trendSeqRef.current;
      setTrendLoading(true);
      setTrendErr('');
      try {
        const opt = MODAL_DENSITIES.find((d) => d.key === densityKey) ?? MODAL_DENSITIES[0];
        const fromIso = opt.minutes > 0 ? new Date(Date.now() - opt.minutes * 60 * 1000).toISOString() : undefined;
        const res = await fetchHistory(targetNode.deviceId, sensorKey, opt.limit, fromIso);
        if (seq !== trendSeqRef.current) return;
        setTrendPoints(res.data ?? []);
      } catch (err) {
        if (seq !== trendSeqRef.current) return;
        setTrendErr(err instanceof HttpClientError ? err.apiError.message : '趋势数据加载失败');
      } finally {
        if (seq === trendSeqRef.current) setTrendLoading(false);
      }
    },
    [envNode, nodes, phoneNode],
  );

  const openTrendSheet = (sensorKey: string) => {
    setTrendKey(sensorKey);
    setTrendDensity('15m');
    void loadTrendModal(sensorKey, '15m');
  };

  const activeTrendTile = PANORAMA_SENSORS.find((t) => t.key === trendKey) ?? PANORAMA_SENSORS[0];
  const activeTrendSummary = (() => {
    if (trendPoints.length === 0) return '当前时间窗口暂无采样点';
    const unit = trendPoints[0].unit;
    let min = trendPoints[0].value;
    let max = min;
    let sum = 0;
    for (const p of trendPoints) {
      if (p.value < min) min = p.value;
      if (p.value > max) max = p.value;
      sum += p.value;
    }
    return `最高 ${formatSensorValue(trendKey, max)}${unit} · 均值 ${(sum / trendPoints.length).toFixed(1)}${unit} · 最低 ${formatSensorValue(trendKey, min)}${unit}`;
  })();

  const handleSendTts = async () => {
    if (!phoneNode || phoneNode.status !== 'online' || !ttsDraft.trim() || ttsBusy) return;
    setTtsBusy(true);
    try {
      await createCommand(phoneNode.deviceId, {
        actuatorKey: 'voice_tts',
        desiredState: { text: ttsDraft.trim(), lang: 'zh-CN' },
        ttlSec: 30,
      });
      onToast('中文语音喊话已送达现场手机', 'safe');
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '语音喊话发送失败', 'critical');
    } finally {
      setTtsBusy(false);
    }
  };

  const clearRecordingTimer = useCallback(() => {
    if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
    recTimerRef.current = null;
    setRecording(false);
  }, []);

  const cancelRecording = useCallback(() => {
    audioAcquireGenRef.current++;
    pttHoldingRef.current = false;
    clearRecordingTimer();
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) {
      rec.onstop = null;
      if (rec.state !== 'inactive') rec.stop();
      rec.stream.getTracks().forEach((track) => track.stop());
    }
    setVoiceBusy(false);
  }, [clearRecordingTimer]);

  useLayoutEffect(() => cancelRecording, [cancelRecording, selectedInstrumentId, intercomOpen]);

  const closeIntercom = () => {
    cancelRecording();
    setIntercomOpen(false);
  };

  const stopRecordingAndSend = useCallback(() => {
    if (!pttHoldingRef.current) return;
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') {
      cancelRecording();
      return;
    }
    pttHoldingRef.current = false;
    clearRecordingTimer();
    setVoiceBusy(true);
    rec.stop();
  }, [cancelRecording, clearRecordingTimer]);

  const startRecording = async () => {
    if (!intercomOpen || pttHoldingRef.current || recorderRef.current) return;
    if (!selectedInstrumentId || !phoneNode || phoneNode.status !== 'online' || recording || voiceBusy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast('当前环境不支持网页录音，请使用下方中文文字喊话', 'warn');
      return;
    }
    const gen = ++audioAcquireGenRef.current;
    pttHoldingRef.current = true;
    const isCurrent = () => gen === audioAcquireGenRef.current;
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isCurrent() || !pttHoldingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 24000 });
      const chunks: Blob[] = [];
      const startedAt = Date.now();
      setRecordMs(0);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        recorder.stream.getTracks().forEach((track) => track.stop());
        if (!isCurrent()) return;
        recorderRef.current = null;
        if (pttHoldingRef.current) {
          cancelRecording();
          return;
        }
        const durationMs = Math.max(400, Date.now() - startedAt);
        const blob = new Blob(chunks, { type: preferredMime });
        if (blob.size < 200) {
          setVoiceBusy(false);
          onToast('按住时间太短，未发送语音', 'warn');
          return;
        }
        const reader = new FileReader();
        reader.onerror = () => {
          if (isCurrent()) setVoiceBusy(false);
        };
        reader.onload = () => {
          if (!isCurrent()) return;
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          void sendVoiceBroadcast(selectedInstrumentId, {
            audioBase64: base64,
            mimeType: preferredMime,
            durationMs,
          })
            .then(() => isCurrent() && onToast(`🎙 语音已发往现场（${(durationMs / 1000).toFixed(1)}s · 约 1.5s 内播报）`, 'safe'))
            .catch((err) => isCurrent() && onToast(err instanceof HttpClientError ? err.apiError.message : '语音发送失败', 'critical'))
            .finally(() => { if (isCurrent()) setVoiceBusy(false); });
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      recTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAt;
        setRecordMs(elapsed);
        if (elapsed >= 10_000) stopRecordingAndSend();
      }, 150);
    } catch {
      if (!isCurrent()) return;
      if (!recorderRef.current) stream?.getTracks().forEach((track) => track.stop());
      cancelRecording();
      onToast('未获取到麦克风权限，可改用下方中文文字喊话', 'warn');
    }
  };

  const renderSlotCard = (kind: NodeKind, node?: InstrumentNode) => {
    const isEnv = kind === 'hi3861';
    const online = node?.status === 'online';
    return (
      <div className={`kit-slot ${online ? 'kit-slot-online' : ''}`} key={kind}>
        <div className="kit-slot-top">
          <div>
            <div className="kit-slot-title">
              <span className={`slot-indicator ${online ? 'ind-online' : node ? 'ind-offline' : 'ind-empty'}`} />
              {isEnv ? '槽位 A · 环境盒 (Hi3861)' : '槽位 B · 声振节点 (手机)'}
            </div>
            <div className="hint-text">
              {node
                ? `${node.name} · ${node.deviceId}`
                : isEnv
                  ? '采集温度 / 湿度 / 烟雾 · 蜂鸣器 & OLED'
                  : '采集震动 / 相对声压 · 闪光灯 & 抓拍 & 语音'}
            </div>
          </div>
          <Chip tone={online ? 'safe' : node ? 'warn' : 'muted'}>
            {online ? '在线' : node ? '离线' : '未绑定'}
          </Chip>
        </div>
        {node && (
          <div className="kit-slot-meta">
            <span className="tabular-nums">最近心跳：{formatAge(ageSec(node.lastSeenAt))}</span>
            <span>模式：{node.controlMode === 'manual' ? '手动' : '自动'}</span>
          </div>
        )}
        {isOwner && (
          <div className="kit-slot-actions">
            {isEnv ? (
              <button
                type="button"
                className="btn btn-tint btn-sm"
                disabled={actionBusy || networkOffline}
                onClick={() => void handleProvisionHi3861()}
              >
                {node ? '重签凭据' : '绑定环境盒'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={actionBusy || networkOffline}
                onClick={() => void handleGeneratePhoneCode()}
              >
                {node ? '更换手机 (6位码)' : '生成 6 位配对码'}
              </button>
            )}
            {node && (
              <button
                type="button"
                className="btn btn-critical-soft btn-sm"
                disabled={actionBusy || networkOffline}
                onClick={() => confirmUnbind(kind, node.deviceId)}
              >
                解绑
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="page-shell">
      {/* Sticky Top Header (stays anchored while scrolling!) */}
      <header className="sticky-header sticky-header-dash">
        <div className="sticky-dash-row1">
          <div className="sticky-head-left">
            <div className="inline-head">
              <h1 className="sticky-title">高值仪器驾驶舱</h1>
              <HelpTip
                title="高值仪器多源监测驾驶舱"
                body={'• 顶栏常驻，随时切换机床或调整刷新周期；\n• 点击任意五维传感卡片可原地弹出可滑动趋势曲线（无需跳离页面）；\n• 现场视觉视口底部集成矢量控键（抓拍 / 1fps 看护 / 对讲喊话 / 声光警报）。'}
                onOpenModal={onOpenModal}
              />
            </div>
            <button
              type="button"
              className="sticky-refresh-btn"
              onClick={() => setRefreshOpen((open) => !open)}
              aria-expanded={refreshOpen}
            >
              <span className={`dot ${error ? 'bg-warn' : 'bg-primary'}`} />
              <span>
                {formatRefreshSeconds(refreshIntervalMs)}秒/次 · {updatedAt}
              </span>
              <UiIcon name="chevronDown" size={12} />
            </button>
          </div>

          <div className="sticky-head-right">
            <button
              type="button"
              className="btn btn-primary btn-xs btn-pill"
              disabled={networkOffline}
              onClick={() => {
                setCreateErr('');
                setShowCreate(true);
              }}
            >
              <UiIcon name="plus" size={13} />
              <span>机床</span>
            </button>
            {instruments.length > 1 && (
              <button
                type="button"
                className="btn btn-muted btn-xs btn-pill"
                onClick={() => setOrderOpen(true)}
              >
                排序
              </button>
            )}
            <button
              type="button"
              className="btn-circle-icon"
              disabled={networkOffline}
              aria-label="刷新"
              onClick={onRefresh}
            >
              <UiIcon name="refresh" size={16} />
            </button>
          </div>
        </div>

        {instruments.length > 0 && (
          <div className="device-pills">
            {instruments.map((inst) => (
              <button
                key={inst.instrumentId}
                type="button"
                className={`device-pill ${selectedInstrumentId === inst.instrumentId ? 'active' : ''}`}
                onClick={() => onSelectInstrument(inst.instrumentId)}
              >
                <span
                  className={`status-pip ${
                    inst.overallStatus === 'alarm'
                      ? 'pip-critical'
                      : inst.overallStatus === 'online'
                        ? 'pip-safe'
                        : 'pip-muted'
                  }`}
                />
                <span className="truncate-line">{inst.name}</span>
                {inst.openAlarmCount > 0 && <span className="pill-count">{inst.openAlarmCount}</span>}
              </button>
            ))}
          </div>
        )}

        {refreshOpen && (
          <div className="sticky-refresh-drop">
            <div className="refresh-presets">
              {REFRESH_PRESET_MS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`btn btn-xs btn-pill ${refreshIntervalMs === preset ? 'btn-primary' : 'btn-muted'}`}
                  onClick={() => {
                    onSetRefreshInterval(preset);
                    setRefreshOpen(false);
                  }}
                >
                  {formatRefreshSeconds(preset)}秒
                </button>
              ))}
            </div>
            <div className="refresh-custom">
              <input
                className="input input-white input-sm"
                aria-label="自定义刷新秒数"
                type="number"
                min="1"
                max="60"
                step="0.5"
                value={customSeconds}
                onChange={(event) => setCustomSeconds(event.target.value)}
              />
              <button type="button" className="btn btn-primary btn-xs btn-pill" onClick={applyCustomRefresh}>
                应用
              </button>
            </div>
          </div>
        )}
      </header>

      <div className="page">
        {error && <div className="error-box">{error}</div>}

        {instrumentsLoaded && instruments.length === 0 ? (
          <section className="card empty-onboarding stack-16">
            <Chip tone="primary">多租户自主接入</Chip>
            <h2 className="modal-title">还没有绑定任何高值仪器或机床</h2>
            <p className="hint-text">
              每个账号的数据与设备严格隔离。你可以立刻创建第一台高值仪器，或让仪器拥有者在「成员共享」中添加你的用户名实现多端同屏协同。
            </p>
            <button
              type="button"
              className="btn btn-primary btn-lg btn-pill"
              disabled={networkOffline}
              onClick={() => setShowCreate(true)}
            >
              创建我的第一台高值仪器
            </button>
          </section>
        ) : currentSummary ? (
          <>
            {/* 1. Unified Compact Status + Live Hardware Nodes Bar (no bulky hero card!) */}
            <section className={`card unified-status-bar ${healthLevel === 'alarm' ? 'is-alarm' : ''}`}>
              <div className="unified-status-main">
                <span className={`unified-accent tone-${healthLevel}`} />
                <div className="unified-meta">
                  <div className="unified-title-row">
                    <strong className="unified-name">{currentSummary.name}</strong>
                    <Chip
                      tone={
                        healthLevel === 'alarm'
                          ? 'critical'
                          : healthLevel === 'safe'
                            ? 'safe'
                            : healthLevel === 'degraded'
                              ? 'warn'
                              : 'muted'
                      }
                    >
                      {healthLevel === 'alarm'
                        ? `${unackedCount} 条告警`
                        : healthLevel === 'safe'
                          ? '在线平稳'
                          : healthLevel === 'degraded'
                            ? '部分掉线'
                            : '节点离线'}
                    </Chip>
                    {healthLevel !== 'alarm' && ackedCount > 0 && (
                      <button
                        type="button"
                        className="acked-obs-pill"
                        onClick={() => onNavigateTab('alarms')}
                      >
                        已确认 · {ackedCount} 项观察中
                      </button>
                    )}
                  </div>
                  <span className="unified-sub">
                    {healthLevel === 'alarm' && unackedAlarms[0]
                      ? `[${unackedAlarms[0].deviceId}] ${unackedAlarms[0].message}`
                      : `${currentSummary.location ? `${currentSummary.location} · ` : ''}${roleLabel(myRole)}`}
                  </span>
                </div>
              </div>

              <div className="unified-actions-row">
                <button type="button" className="hw-mini-pill" onClick={() => setShowHardware(true)}>
                  <span className={`slot-indicator ${envNode?.status === 'online' ? 'ind-online' : envNode ? 'ind-offline' : 'ind-empty'}`} />
                  <span>环境盒 {envNode ? (envNode.status === 'online' ? formatAge(ageSec(envNode.lastSeenAt)) : '离线') : '未绑'}</span>
                </button>
                <button type="button" className="hw-mini-pill" onClick={() => setShowHardware(true)}>
                  <span className={`slot-indicator ${phoneNode?.status === 'online' ? 'ind-online' : phoneNode ? 'ind-offline' : 'ind-empty'}`} />
                  <span>手机 {phoneNode ? (phoneNode.status === 'online' ? formatAge(ageSec(phoneNode.lastSeenAt)) : '离线') : '未绑'}</span>
                </button>

                {healthLevel === 'alarm' && (
                  <button type="button" className="btn btn-critical btn-xs btn-pill" onClick={() => onNavigateTab('alarms')}>
                    处理告警
                  </button>
                )}

                <button type="button" className="btn btn-tint btn-xs btn-pill" onClick={() => setShowHardware(true)}>
                  <UiIcon name="gear" size={13} />
                  <span>硬件</span>
                </button>

                {isOwner && (
                  <button
                    type="button"
                    className="btn btn-muted btn-xs btn-pill"
                    onClick={() => {
                      setMemberErr('');
                      setShowMembers(true);
                    }}
                  >
                    <UiIcon name="users" size={13} />
                    <span>共享({detail?.members.length ?? 0})</span>
                  </button>
                )}

                {isOwner && (
                  <button
                    type="button"
                    className="btn-circle-icon btn-circle-muted"
                    aria-label="编辑机床"
                    onClick={openEditModal}
                  >
                    <UiIcon name="edit" size={14} />
                  </button>
                )}

                <button
                  type="button"
                  className="btn-circle-icon"
                  disabled={exportBusy || networkOffline}
                  aria-label="导出 CSV"
                  onClick={() => void handleExportCsv()}
                >
                  <UiIcon name="download" size={14} />
                </button>
              </div>

              {automation && (
                <div className="facility-inline-bar">
                  <span className="facility-inline-label">设施</span>
                  <div className="facility-inline-pills">
                    {FACILITY_KEYS.map((key) => {
                      const f = automation.facilities[key];
                      if (!f) return null;
                      const locked = f.locked || (key === 'power_breaker' && automation.virtualEstop);
                      const busy = facilityBusyKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`facility-pill ${locked ? 'is-locked' : f.on ? 'is-on' : 'is-off'}`}
                          disabled={!canControl || networkOffline || busy}
                          onClick={() => confirmToggleFacility(key)}
                        >
                          <span className="facility-dot" />
                          <span>{FACILITY_SHORT[key]}</span>
                          <strong>{busy ? '…' : locked ? '锁断' : f.on ? '开' : '关'}</strong>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* 1.5 Virtual E-Stop Interlock & Multi-Source Smart Diagnosis Banners */}
            {automation?.virtualEstop && (
              <section className="card estop-banner">
                <div className="estop-banner-copy">
                  <div className="inline-head">
                    <Chip tone="critical">边缘软急停锁定</Chip>
                    <strong>仪器主电闸已自动切断并锁定</strong>
                  </div>
                  <p className="hint-text">
                    {automation.estopReason || '检测到高危火情/烟雾异常，禁止远程强行合闸，请现场排查后再复位'}
                  </p>
                </div>
                {canControl && (
                  <button
                    type="button"
                    className="btn btn-critical btn-sm btn-pill"
                    disabled={estopBusy || networkOffline}
                    onClick={confirmResetEstop}
                  >
                    {estopBusy ? '复位中…' : '排查后复位软急停'}
                  </button>
                )}
              </section>
            )}

            {automation?.activeDiagnosis && (
              <section className={`card diag-banner tone-${automation.activeDiagnosis.severity}`}>
                <div className="diag-head">
                  <Chip
                    tone={
                      automation.activeDiagnosis.severity === 'critical'
                        ? 'critical'
                        : automation.activeDiagnosis.severity === 'urgent'
                          ? 'warn'
                          : 'primary'
                    }
                  >
                    {automation.activeDiagnosis.simulated ? '模拟演练 · ' : '多源智能诊断 · '}
                    {automation.activeDiagnosis.code}
                  </Chip>
                  <span className="hint-text tabular-nums">
                    {formatBeijingTime(automation.activeDiagnosis.detectedAt).slice(-8)}
                  </span>
                </div>
                <p className="diag-msg">{automation.activeDiagnosis.message}</p>
              </section>
            )}

            {/* 2. Five-Dimension Live Sensor Grid (tap opens in-place interactive trend sheet!) */}
            <div className="sensor-grid-5">
              {PANORAMA_SENSORS.map((tile) => {
                const slotNode = tile.slot === 'hi3861' ? envNode : phoneNode;
                const point = latestReadings.find((item) => item.sensorKey === tile.key);
                const age = ageSec(point?.receivedAt);
                const stale = age !== null && age > 60;
                const badgeTone = !slotNode
                  ? 'muted'
                  : stale
                    ? 'warn'
                    : point?.quality === 'ok'
                      ? 'safe'
                      : point
                        ? 'warn'
                        : 'muted';
                const badgeText = !slotNode
                  ? '未绑'
                  : stale
                    ? '陈旧'
                    : point
                      ? qualityLabel(point.quality)
                      : '待报';
                const fillPct = point ? gaugePct(tile, point.value) : 0;
                return (
                  <article
                    className={`card sensor-card-v2 ${!slotNode ? 'sensor-card-dim' : ''}`}
                    key={`${selectedInstrumentId}:${tile.key}`}
                    onClick={() => openTrendSheet(tile.key)}
                  >
                    <div className="sensor-v2-head">
                      <span className="sensor-v2-icon" style={{ color: tile.accent, backgroundColor: tile.tint }}>
                        <UiIcon name={tile.icon} size={14} />
                      </span>
                      <div className="sensor-v2-titles">
                        <span className="sensor-v2-name">{sensorName(tile.key)}</span>
                        <span className="sensor-v2-model">{tile.model}</span>
                      </div>
                      <Chip tone={badgeTone}>{badgeText}</Chip>
                    </div>

                    <div className="sensor-v2-val">
                      <span className="tabular-nums">{formatSensorValue(tile.key, point?.value)}</span>
                      <small>{point?.unit ?? ''}</small>
                    </div>

                    <div className="sensor-meter">
                      <span style={{ width: `${fillPct}%`, backgroundColor: tile.accent }} />
                    </div>

                    <div className="sensor-v2-foot">
                      <span className="truncate-line">
                        {!slotNode ? '未绑节点' : point ? `${formatAge(age)}更新` : '待上报'}
                      </span>
                      <span className="sensor-v2-link">
                        趋势 <UiIcon name="chevronRight" size={11} />
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* 3. Flagship Bento Row: Live Cinema Viewport + Operational Pulse & Micro-Control */}
            <div className="bento-row">
              <section className="live-viewport-card">
                <div className="live-viewport-stage">
                  {snapImgUrl ? (
                    <img
                      src={snapImgUrl}
                      alt="实验室现场抓拍"
                      className="live-viewport-img"
                      onClick={() => setLightboxUrl(snapImgUrl)}
                    />
                  ) : (
                    <div className="live-viewport-empty">
                      <span className="live-viewport-empty-icon">
                        <UiIcon name="camera" size={26} />
                      </span>
                      <strong>{previewOn ? '正在连接 1fps 现场画面…' : '现场视觉看护就绪'}</strong>
                      <span>点击下方「抓拍」获取现场照片，或开启 1fps 准实时看护</span>
                    </div>
                  )}

                  <div className="live-viewport-top">
                    <span className="live-glass-pill">
                      <i className={`live-dot ${previewOn ? 'is-live' : snapImgUrl ? 'is-ok' : ''}`} />
                      <span className="truncate-line">
                        {snapImgLabel || (previewOn ? 'LIVE 1fps 看护中' : '现场视觉通道')}
                      </span>
                    </span>
                    {snapImgUrl && (
                      <button
                        type="button"
                        className="live-glass-circle"
                        aria-label="全屏查看"
                        onClick={() => setLightboxUrl(snapImgUrl)}
                      >
                        <UiIcon name="expand" size={14} />
                      </button>
                    )}
                  </div>

                  {canControl && (
                    <div className="live-viewport-dock">
                      <button
                        type="button"
                        className="live-dock-btn"
                        disabled={snapBusy || networkOffline}
                        onClick={() => void handleManualSnapshot()}
                      >
                        <UiIcon name="camera" size={14} />
                        <span>{snapBusy ? '抓拍中' : '抓拍'}</span>
                      </button>
                      <button
                        type="button"
                        className={`live-dock-btn ${previewOn ? 'is-active' : ''}`}
                        disabled={networkOffline}
                        onClick={() => void handleTogglePreview()}
                      >
                        <UiIcon name="eye" size={14} />
                        <span>{previewOn ? '停止' : '1fps'}</span>
                      </button>
                      <button
                        type="button"
                        className="live-dock-btn"
                        disabled={networkOffline}
                        onClick={() => setIntercomOpen(true)}
                      >
                        <UiIcon name="speaker" size={14} />
                        <span>喊话</span>
                      </button>
                      <button
                        type="button"
                        className="live-dock-btn is-danger"
                        disabled={networkOffline}
                        onClick={handleQuickEmergency}
                      >
                        <UiIcon name="flashlight" size={14} />
                        <span>警报</span>
                      </button>
                    </div>
                  )}
                </div>
              </section>

              <section className="card pulse-panel">
                <div className="card-head">
                  <h2 className="card-title-sm">告警态势与直控</h2>
                  <button type="button" className="text-link-btn" onClick={() => onNavigateTab('alarms')}>
                    全部告警 ›
                  </button>
                </div>

                {unackedAlarms.length > 0 ? (
                  <div className="stack-8">
                    {unackedAlarms.slice(0, 2).map((a) => (
                      <button
                        type="button"
                        key={a.alarmId}
                        className="pulse-alarm-row"
                        onClick={() => onNavigateTab('alarms')}
                      >
                        <span className="pulse-alarm-bar" />
                        <div className="pulse-alarm-copy">
                          <strong>
                            {sensorName(a.sensorKey)} · {a.triggerValue}
                          </strong>
                          <span>{a.message}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : ackedAlarms.length > 0 ? (
                  <div className="stack-8">
                    {ackedAlarms.slice(0, 2).map((a) => (
                      <button
                        type="button"
                        key={`ack-${a.alarmId}`}
                        className="pulse-alarm-row pulse-acked-row"
                        onClick={() => onNavigateTab('alarms')}
                      >
                        <span className="pulse-alarm-bar" />
                        <div className="pulse-alarm-copy">
                          <strong>
                            已确认观察中 · {sensorName(a.sensorKey)} ({a.triggerValue})
                          </strong>
                          <span>等待读数回落安全区，或点此手动解除</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="pulse-safe-box">
                    <span className="pulse-safe-icon">
                      <UiIcon name="shield" size={18} />
                    </span>
                    <div className="pulse-safe-copy">
                      <strong>当前零活跃告警</strong>
                      <span>
                        在线节点 {nodes.filter((n) => n.status === 'online').length}/{nodes.length} · 防抖守卫运行中
                      </span>
                    </div>
                  </div>
                )}

                <hr className="divider" />

                <div className="stack-8">
                  <div className="card-head">
                    <span className="hint-text font-bold">高频执行器直控</span>
                    <button type="button" className="text-link-btn" onClick={() => onNavigateTab('control')}>
                      完整控制 ›
                    </button>
                  </div>

                  <div className="micro-ctrl-row">
                    <span className="micro-ctrl-icon tone-critical">
                      <UiIcon name="bell" size={14} />
                    </span>
                    <div className="micro-ctrl-copy">
                      <strong>环境盒蜂鸣器</strong>
                      <span>{envNode?.status === 'online' ? 'Hi3861 在线' : '节点离线'}</span>
                    </div>
                    <div className="micro-ctrl-btns">
                      <button
                        type="button"
                        className="btn btn-critical-soft btn-xs btn-pill"
                        disabled={!canControl || networkOffline || envNode?.status !== 'online'}
                        onClick={() => handleQuickToggle('hi3861', 'buzzer', true)}
                      >
                        开
                      </button>
                      <button
                        type="button"
                        className="btn btn-muted btn-xs btn-pill"
                        disabled={!canControl || networkOffline || envNode?.status !== 'online'}
                        onClick={() => handleQuickToggle('hi3861', 'buzzer', false)}
                      >
                        关
                      </button>
                    </div>
                  </div>

                  <div className="micro-ctrl-row">
                    <span className="micro-ctrl-icon tone-warn">
                      <UiIcon name="flashlight" size={14} />
                    </span>
                    <div className="micro-ctrl-copy">
                      <strong>手机声光 + 闪光灯</strong>
                      <span>{phoneNode?.status === 'online' ? '手机节点在线' : '节点离线'}</span>
                    </div>
                    <div className="micro-ctrl-btns">
                      <button
                        type="button"
                        className="btn btn-warn-soft btn-xs btn-pill"
                        disabled={!canControl || networkOffline || phoneNode?.status !== 'online'}
                        onClick={() => handleQuickToggle('phone', 'alarm_strobe', true)}
                      >
                        开
                      </button>
                      <button
                        type="button"
                        className="btn btn-muted btn-xs btn-pill"
                        disabled={!canControl || networkOffline || phoneNode?.status !== 'online'}
                        onClick={() => handleQuickToggle('phone', 'alarm_strobe', false)}
                      >
                        关
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </>
        ) : (
          <div className="card empty-card">正在同步高值仪器列表…</div>
        )}
      </div>

      {/* In-Place Sensor Trend Popup Sheet */}
      {trendKey && (
        <div className="modal-backdrop" onClick={() => setTrendKey('')}>
          <section
            className="modal-card trend-sheet"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="trend-sheet-head">
              <span
                className="sensor-v2-icon"
                style={{ color: activeTrendTile.accent, backgroundColor: activeTrendTile.tint }}
              >
                <UiIcon name={activeTrendTile.icon} size={16} />
              </span>
              <div className="trend-sheet-titles">
                <div className="inline-head">
                  <strong>{sensorName(trendKey)} 实时趋势</strong>
                  <span className="font-bold" style={{ color: activeTrendTile.accent }}>
                    {formatSensorValue(
                      trendKey,
                      latestReadings.find((r) => r.sensorKey === trendKey)?.value,
                    )}
                    {latestReadings.find((r) => r.sensorKey === trendKey)?.unit ?? ''}
                  </span>
                </div>
                <span className="hint-text">{activeTrendSummary}</span>
              </div>
              <button
                type="button"
                className="btn-circle-icon btn-circle-muted"
                aria-label="关闭"
                onClick={() => setTrendKey('')}
              >
                <UiIcon name="close" size={14} />
              </button>
            </div>

            <div className="sticky-seg full">
              {MODAL_DENSITIES.map((opt) => (
                <button
                  type="button"
                  key={opt.key}
                  className={trendDensity === opt.key ? 'is-active' : ''}
                  onClick={() => {
                    if (trendDensity !== opt.key) {
                      setTrendDensity(opt.key);
                      void loadTrendModal(trendKey, opt.key);
                    }
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {trendErr && <div className="error-line">{trendErr}</div>}
            {trendLoading ? (
              <div className="chart-empty" style={{ height: 220 }}>
                <div className="chart-empty-title">正在加载时间窗口采样…</div>
              </div>
            ) : (
              <TrendChart points={trendPoints} height={210} accentColor={activeTrendTile.accent} interactive />
            )}

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-tint flex-1 btn-pill"
                onClick={() => {
                  const target = trendKey;
                  setTrendKey('');
                  onOpenSensorHistory(target);
                }}
              >
                完整报表与明细 ›
              </button>
              <button type="button" className="btn btn-muted btn-pill" onClick={() => setTrendKey('')}>
                关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Hardware Management Drawer Modal */}
      {showHardware && (
        <div className="modal-backdrop" onClick={() => setShowHardware(false)}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <div className="card-head">
              <h2 className="modal-title">硬件节点接入管理</h2>
              <HelpTip
                title="双槽位异构传感套餐"
                body={'每台高值仪器预留 2 个独立硬件槽位：\n• 槽位 A（Hi3861 环境盒）：负责机箱温/湿/烟与本地声光自保，通过 192.168.5.1 SoftAP 填入一次性凭据入网；\n• 槽位 B（闲置手机）：免登录输入 6 位配对码即可变身 MEMS 震动/噪音/抓拍/语音节点。\n两槽位独立心跳、故障隔离，解绑即时吊销 Token 并踢断连接。'}
                onOpenModal={onOpenModal}
              />
            </div>
            <p className="hint-text">当前仪器：{currentSummary?.name ?? '--'} · 各节点独立心跳与隔离凭据</p>
            <div className="stack-12">
              {renderSlotCard('hi3861', envNode)}
              {renderSlotCard('phone', phoneNode)}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowHardware(false)}>
                关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Intercom (PTT + Chinese TTS) Modal */}
      {intercomOpen && (
        <div className="modal-backdrop" onClick={closeIntercom}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <div className="card-head">
              <h2 className="modal-title">现场语音对讲与广播</h2>
              <HelpTip
                title="半双工 PTT 对讲与 TTS 喊话"
                body={'• 按住对讲（PTT）：长按录制最多 10 秒短语音，松手经 HTTPS 传至后端内存缓冲，约 1.5 秒内由现场传感手机大喇叭播报（播报期间手机自动暂停噪音采样防啸叫）；\n• 文字喊话（TTS）：直接调用现场手机原生中文语音引擎大声念出你的文字指令，零录音权限依赖，稳妥高效。'}
                onOpenModal={onOpenModal}
              />
            </div>
            <p className="hint-text">
              目标节点：{phoneNode ? `${phoneNode.name} (${phoneNode.status === 'online' ? '在线' : '离线'})` : '未绑定手机声振节点'}
            </p>

            <button
              type="button"
              className={`intercom-hold-btn ${recording ? 'is-recording' : ''}`}
              disabled={!phoneNode || phoneNode.status !== 'online' || voiceBusy}
              onPointerDown={() => void startRecording()}
              onPointerUp={stopRecordingAndSend}
              onPointerLeave={stopRecordingAndSend}
              onPointerCancel={cancelRecording}
            >
              {voiceBusy
                ? '正在发送语音…'
                : recording
                  ? `正在录音 ${(recordMs / 1000).toFixed(1)}s · 松手立即发送`
                  : '按住说话（松手发往现场 · 最多 10 秒）'}
            </button>

            <hr className="divider" />
            <div className="stack-10">
              <span className="card-title">中文文字语音喊话（TTS）</span>
              <input
                className="input"
                maxLength={160}
                placeholder="输入要现场大喇叭念出的中文内容…"
                value={ttsDraft}
                onChange={(e) => setTtsDraft(e.target.value)}
              />
              <div className="chip-row">
                {['请注意，仪器校准中请勿靠近', '主轴震动偏高，请检查紧固螺栓', '巡检正常，请继续保持'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn btn-preset-sm"
                    onClick={() => setTtsDraft(preset)}
                  >
                    {preset.slice(0, 10)}…
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-primary full"
                disabled={!phoneNode || phoneNode.status !== 'online' || !ttsDraft.trim() || ttsBusy}
                onClick={() => void handleSendTts()}
              >
                {ttsBusy ? '播报中…' : '立即现场语音播报'}
              </button>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={closeIntercom}>
                关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Snapshot Fullscreen Lightbox */}
      {lightboxUrl && (
        <div className="modal-backdrop" onClick={() => setLightboxUrl('')}>
          <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxUrl} alt="高清抓拍原图" className="lightbox-img" />
            <div className="lightbox-foot">
              <span>{snapImgLabel}</span>
              <button type="button" className="btn btn-surface btn-sm" onClick={() => setLightboxUrl('')}>
                关闭预览
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Modals (Create, Edit, Export, Phone Code, Hi3861 Provision, Members, Order) */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <section className="modal-card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">新增高值仪器 / 机床</h2>
            <p className="hint-text">创建后你即为该仪器拥有者，可自主绑定 Hi3861 环境盒与手机声振节点。</p>
            <input className="input" maxLength={100} placeholder="仪器名称（如：2号五轴数控机床）" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <input className="input" maxLength={120} placeholder="所在位置（选填，如：工训楼 B202）" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
            {createErr && <div className="error-line">{createErr}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowCreate(false)}>取消</button>
              <button type="button" className="btn-modal-confirm tone-primary" disabled={createBusy} onClick={() => void submitCreate()}>
                {createBusy ? '创建中…' : '确认创建'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showEdit && (
        <div className="modal-backdrop" onClick={() => setShowEdit(false)}>
          <section className="modal-card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">编辑高值仪器信息</h2>
            <p className="hint-text">仅拥有者可修改名称与安装位置，已绑定节点与历史数据不受影响。</p>
            <input className="input" maxLength={100} placeholder="仪器名称" value={editName} onChange={(e) => setEditName(e.target.value)} />
            <input className="input" maxLength={120} placeholder="所在实验室 / 工位（选填）" value={editLocation} onChange={(e) => setEditLocation(e.target.value)} />
            {editErr && <div className="error-line">{editErr}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowEdit(false)}>取消</button>
              <button type="button" className="btn-modal-confirm tone-primary" disabled={editBusy} onClick={() => void submitEdit()}>
                {editBusy ? '保存中…' : '保存修改'}
              </button>
            </div>
          </section>
        </div>
      )}

      {exportModal && (
        <div className="modal-backdrop" onClick={() => setExportModal(null)}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">巡检数据 CSV 报表已就绪</h2>
            <p className="hint-text">
              文件名：<span className="mono">{exportModal.filename}</span>（UTF-8 BOM 编码，Excel 直开无乱码，已开启防公式注入清洗）
            </p>
            <div className="export-stats">
              <div className="kpi-cell"><span className="kpi-label">热采样条数</span><span className="kpi-value text-primary tabular-nums">{exportModal.stats.telemetryCount}</span></div>
              <div className="kpi-cell"><span className="kpi-label">冷热日汇总</span><span className="kpi-value text-safe tabular-nums">{exportModal.stats.dailyCount}</span></div>
              <div className="kpi-cell"><span className="kpi-label">历史告警数</span><span className="kpi-value text-warn tabular-nums">{exportModal.stats.alarmCount}</span></div>
            </div>
            <pre className="csv-preview">{exportModal.csv.slice(0, 620)}{exportModal.csv.length > 620 ? '\n…' : ''}</pre>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-tint flex-1"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(exportModal.csv);
                    setCopiedCsv(true);
                    onToast('已复制完整 CSV', 'safe');
                    window.setTimeout(() => setCopiedCsv(false), 1800);
                  } catch {
                    // ignore
                  }
                }}
              >
                {copiedCsv ? '已复制完整 CSV ✓' : '复制完整 CSV'}
              </button>
              <button type="button" className="btn btn-primary flex-1" onClick={() => triggerCsvDownload(exportModal.filename, exportModal.csv)}>
                下载 .csv 文件
              </button>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setExportModal(null)}>关闭</button>
            </div>
          </section>
        </div>
      )}

      {phoneCodeModal && (
        <div className="modal-backdrop" onClick={() => setPhoneCodeModal(null)}>
          <section className="modal-card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">6 位手机传感配对码</h2>
            <p className="hint-text">
              请在闲置安卓手机上切入「边缘传感节点模式」，免登录输入下方 6 位配对码即可自动领取 Token 并立刻上线（10 分钟有效，核销一次作废）。
            </p>
            <div className="pairing-code-box">
              <span className="pairing-code-digits">{phoneCodeModal.pairingCode}</span>
              <button type="button" className="btn btn-tint btn-sm" onClick={() => void copyText('code', phoneCodeModal.pairingCode)}>
                {copiedKey === 'code' ? '已复制' : '复制'}
              </button>
            </div>
            <div className="hint-text">有效期至：{formatBeijingTime(phoneCodeModal.expiresAt)}</div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-confirm tone-primary" onClick={() => { setPhoneCodeModal(null); onRefresh(); }}>
                完成
              </button>
            </div>
          </section>
        </div>
      )}

      {hwProvisionModal && (
        <div className="modal-backdrop" onClick={() => setHwProvisionModal(null)}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-warn" />
            <h2 className="modal-title">Hi3861 环境盒一次性凭据</h2>
            <p className="hint-text">
              设备令牌仅展示这一次！请长按开发板 USER 键 3 秒开启热点，连接后在浏览器打开 <span className="mono">192.168.5.1</span> 填入以下信息：
            </p>
            <div className="cred-box">
              <div className="cred-row">
                <span>MQTT 入口</span>
                <span className="mono">{hwProvisionModal.mqttEndpoint ?? `${hwProvisionModal.mqttHost ?? 'frp-cat.com'}:${hwProvisionModal.mqttPort}`}</span>
              </div>
              <div className="cred-row">
                <span>设备编号 (deviceId)</span>
                <span className="mono">{hwProvisionModal.deviceId}</span>
                <button type="button" className="btn btn-tint btn-sm" onClick={() => void copyText('hwId', hwProvisionModal.deviceId)}>
                  {copiedKey === 'hwId' ? '已复制' : '复制'}
                </button>
              </div>
              <div className="cred-row">
                <span>设备令牌 (Token)</span>
                <span className="mono cred-token">{hwProvisionModal.deviceToken}</span>
                <button type="button" className="btn btn-tint btn-sm" onClick={() => void copyText('hwTok', hwProvisionModal.deviceToken)}>
                  {copiedKey === 'hwTok' ? '已复制' : '复制'}
                </button>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-confirm tone-primary" onClick={() => setHwProvisionModal(null)}>
                我已保存并关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {showMembers && detail && (
        <div className="modal-backdrop" onClick={() => setShowMembers(false)}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">仪器协作成员共享</h2>
            <p className="hint-text">支持多端多账号同屏看一台仪器：观察员（Viewer）仅只读查看与导出；操作员（Operator）可遥控、改阈值、确认告警。</p>
            <div className="stack-10">
              <input className="input" maxLength={64} placeholder="输入对方已注册用户名（如：Weifeng）" value={inviteUser} onChange={(e) => setInviteUser(e.target.value)} />
              <div className="btn-row">
                <button type="button" className={`btn flex-1 ${inviteRole === 'viewer' ? 'btn-primary' : 'btn-muted'}`} onClick={() => setInviteRole('viewer')}>观察员 (只读)</button>
                <button type="button" className={`btn flex-1 ${inviteRole === 'operator' ? 'btn-primary' : 'btn-muted'}`} onClick={() => setInviteRole('operator')}>操作员 (可控)</button>
              </div>
              <button type="button" className="btn btn-primary full" disabled={memberBusy || !inviteUser.trim()} onClick={() => void handleInviteMember()}>
                {memberBusy ? '提交中…' : '添加 / 更新成员'}
              </button>
              {memberErr && <div className="error-line">{memberErr}</div>}
            </div>
            <div className="order-list">
              {detail.members.length === 0 ? (
                <div className="hint-text">暂无其他协作成员，当前仅你本人可见。</div>
              ) : (
                detail.members.map((m) => (
                  <div className="order-row" key={m.userId}>
                    <div className="order-info">
                      <div className="order-name">{m.displayName} (@{m.username})</div>
                      <div className="hint-text">{roleLabel(m.role)}</div>
                    </div>
                    <button type="button" className="btn btn-critical-soft btn-sm" disabled={memberBusy} onClick={() => void handleRemoveMember(m.userId)}>移除</button>
                  </div>
                ))
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowMembers(false)}>关闭</button>
            </div>
          </section>
        </div>
      )}

      {orderOpen && (
        <div className="modal-backdrop" onClick={() => setOrderOpen(false)}>
          <section className="modal-card order-sheet" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">自定义高值仪器顺序</h2>
            <p className="hint-text">排在最前面的机床将作为启动默认监控目标，全端立即同步。</p>
            <div className="order-list">
              {instruments.map((inst, index) => (
                <div className="order-row" key={inst.instrumentId}>
                  <span className="order-rank">{index + 1}</span>
                  <div className="order-info">
                    <div className="order-name">{inst.name}</div>
                    <div className="hint-text">{roleLabel(inst.myRole)}</div>
                  </div>
                  <div className="order-actions">
                    <button type="button" className="btn btn-tint btn-sm" disabled={index === 0} onClick={() => onSetInstrumentOrder([inst.instrumentId, ...instruments.filter((x) => x.instrumentId !== inst.instrumentId).map((x) => x.instrumentId)])}>置顶</button>
                    <button type="button" className="btn btn-muted btn-sm" disabled={index === 0} onClick={() => moveInstrument(index, index - 1)}>↑</button>
                    <button type="button" className="btn btn-muted btn-sm" disabled={index === instruments.length - 1} onClick={() => moveInstrument(index, index + 1)}>↓</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => onSetInstrumentOrder([])}>恢复默认</button>
              <button type="button" className="btn-modal-confirm tone-primary" onClick={() => setOrderOpen(false)}>完成</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
