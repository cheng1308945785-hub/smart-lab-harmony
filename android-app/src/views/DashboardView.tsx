import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  createCommand,
  createInstrument,
  createPhonePairingCode,
  exportInstrumentReport,
  fetchPreviewImageDataUrl,
  fetchSnapshotImageDataUrl,
  HttpClientError,
  provisionHi3861Node,
  removeInstrumentMember,
  sendVoiceBroadcast,
  unbindInstrumentNode,
  updateInstrument,
  upsertInstrumentMember,
} from '../services/httpClient';
import { Chip } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import { TrendChart } from '../components/TrendChart';
import type {
  Hi3861ProvisionResponse,
  InstrumentExportReport,
  InstrumentNode,
  InstrumentSnapshot,
  InstrumentSnapshotMeta,
  InstrumentSummary,
  ModalRequest,
  NodeKind,
  PhonePairingCodeResponse,
  ToastNotify,
} from '../types';

interface PanoramaTile {
  key: string;
  slot: NodeKind;
  model: string;
  accent: string;
  min: number;
  max: number;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', slot: 'hi3861', model: 'AHT20 环境温度', accent: '#0066FF', min: 10, max: 50 },
  { key: 'humi', slot: 'hi3861', model: 'AHT20 相对湿度', accent: '#059669', min: 15, max: 95 },
  { key: 'smoke', slot: 'hi3861', model: 'MQ-2 气体烟雾', accent: '#D97706', min: 0, max: 600 },
  { key: 'vib', slot: 'phone', model: 'MEMS 三轴去重力震动', accent: '#E11D48', min: 0, max: 8 },
  { key: 'noise', slot: 'phone', model: '相对声压估算（未标定）', accent: '#7C3AED', min: 30, max: 105 },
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
  const recChunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef<number>(0);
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
    openAlarms.length > 0
      ? 'alarm'
      : nodes.length === 0 || onlineCount === 0
        ? 'offline'
        : missingOrOfflineNodes.length > 0 || staleReadings.length > 0 || latestReadings.length === 0
          ? 'degraded'
          : 'safe';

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
      onToast('📸 抓拍指令已下发，约 2 秒后自动出图', 'primary');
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
      onToast(next ? '👁 已开启 1fps 准实时看护（60 秒自动关闭省电）' : '已停止准实时看护', next ? 'safe' : 'warn');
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
          .then(() => onToast('🚨 应急声光指令已下发', 'critical'))
          .catch((err) => onToast(err instanceof HttpClientError ? err.apiError.message : '下发失败', 'critical'));
      },
    );
  };

  const handleSendTts = async () => {
    if (!phoneNode || phoneNode.status !== 'online' || !ttsDraft.trim() || ttsBusy) return;
    setTtsBusy(true);
    try {
      await createCommand(phoneNode.deviceId, {
        actuatorKey: 'voice_tts',
        desiredState: { text: ttsDraft.trim(), lang: 'zh-CN' },
        ttlSec: 30,
      });
      onToast('🗣️ 文字语音喊话已送达现场手机', 'safe');
    } catch (err) {
      onToast(err instanceof HttpClientError ? err.apiError.message : '语音喊话发送失败', 'critical');
    } finally {
      setTtsBusy(false);
    }
  };

  const stopRecordingAndSend = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    setRecording(false);
    if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
    recTimerRef.current = null;
    rec.stop();
  }, []);

  const startRecording = async () => {
    if (!selectedInstrumentId || !phoneNode || phoneNode.status !== 'online' || recording || voiceBusy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast('当前环境不支持网页录音，请使用下方中文文字喊话', 'warn');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 24000 });
      recChunksRef.current = [];
      recStartRef.current = Date.now();
      setRecordMs(0);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const durationMs = Math.max(400, Date.now() - recStartRef.current);
        const blob = new Blob(recChunksRef.current, { type: preferredMime });
        if (blob.size < 200) {
          onToast('按住时间太短，未发送语音', 'warn');
          return;
        }
        setVoiceBusy(true);
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          void sendVoiceBroadcast(selectedInstrumentId, {
            audioBase64: base64,
            mimeType: preferredMime,
            durationMs,
          })
            .then(() => onToast(`🎙 语音已发往现场（${(durationMs / 1000).toFixed(1)}s · 约 1.5s 内播报）`, 'safe'))
            .catch((err) => onToast(err instanceof HttpClientError ? err.apiError.message : '语音发送失败', 'critical'))
            .finally(() => setVoiceBusy(false));
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      recTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - recStartRef.current;
        setRecordMs(elapsed);
        if (elapsed >= 10_000) stopRecordingAndSend();
      }, 150);
    } catch {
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
    <div className="page">
      <div className="page-header">
        <div>
          <div className="inline-head">
            <h1 className="page-title">高值仪器驾驶舱</h1>
            <HelpTip
              title="多租户高值仪器驾驶舱"
              body={'每台高值仪器聚合 1 个 Hi3861 环境盒 + 1 台闲置手机声振节点，账号间严格数据隔离。\n\n• 顶部胶囊可快速切换多台机床；\n• 点击任意 5 维传感卡片可直接跳到该传感器的真实时间戳曲线；\n• 低频硬件配对已收纳进「⚙ 硬件管理」，首屏专注于日常值守与应急处置。'}
              onOpenModal={onOpenModal}
            />
          </div>
          <button
            type="button"
            className="refresh-trigger"
            onClick={() => setRefreshOpen((open) => !open)}
            aria-expanded={refreshOpen}
          >
            <span>
              更新 {updatedAt} · 每 {formatRefreshSeconds(refreshIntervalMs)} 秒刷新
            </span>
            <span className="refresh-caret">{refreshOpen ? '⌃' : '⌄'}</span>
          </button>
        </div>

        <div className="device-controls">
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
                <span>{inst.name}</span>
                {inst.openAlarmCount > 0 && <span className="pill-count">{inst.openAlarmCount}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm btn-pill"
            disabled={networkOffline}
            onClick={() => {
              setCreateErr('');
              setShowCreate(true);
            }}
          >
            + 新增机床
          </button>
          {instruments.length > 1 && (
            <button
              type="button"
              className="btn btn-surface btn-sm btn-pill"
              onClick={() => setOrderOpen(true)}
            >
              排序
            </button>
          )}
        </div>
      </div>

      {refreshOpen && (
        <section className="card refresh-panel stack-12">
          <div className="card-head">
            <span className="card-title">自动刷新频率</span>
            <span className="hint-text">当前每 {formatRefreshSeconds(refreshIntervalMs)} 秒</span>
          </div>
          <div className="btn-row">
            {REFRESH_PRESET_MS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`btn ${refreshIntervalMs === preset ? 'btn-primary' : 'btn-muted'} flex-1 btn-sm`}
                onClick={() => {
                  onSetRefreshInterval(preset);
                  setRefreshOpen(false);
                }}
              >
                {formatRefreshSeconds(preset)}s
              </button>
            ))}
          </div>
          <div className="refresh-custom">
            <input
              className="input input-white"
              aria-label="自定义刷新秒数"
              type="number"
              min="1"
              max="60"
              step="0.5"
              value={customSeconds}
              onChange={(event) => setCustomSeconds(event.target.value)}
            />
            <button type="button" className="btn btn-primary" onClick={applyCustomRefresh}>
              应用
            </button>
          </div>
        </section>
      )}

      {error && <div className="error-line">{error}</div>}

      {instrumentsLoaded && instruments.length === 0 ? (
        <section className="card empty-onboarding stack-16">
          <Chip tone="primary">多租户自主接入</Chip>
          <h2 className="modal-title">还没有绑定任何高值仪器或机床</h2>
          <p className="hint-text">
            每个账号的数据与设备严格隔离。你可以立刻创建自己的第一台高值仪器，或让仪器拥有者在「成员共享」中添加你的用户名实现多端同屏协同。
          </p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={networkOffline}
              onClick={() => setShowCreate(true)}
            >
              + 创建我的第一台高值仪器
            </button>
          </div>
        </section>
      ) : currentSummary ? (
        <>
          {/* Truthful 4-State Hero Card */}
          <div
            className={`hero-banner ${
              healthLevel === 'alarm'
                ? 'hero-critical'
                : healthLevel === 'degraded'
                  ? 'hero-warn'
                  : healthLevel === 'safe'
                    ? 'hero-safe'
                    : 'hero-neutral'
            }`}
          >
            <div className="hero-top">
              <div className="inline-head">
                <span
                  className={`hero-title ${
                    healthLevel === 'alarm'
                      ? 'text-critical'
                      : healthLevel === 'degraded'
                        ? 'text-warn'
                        : healthLevel === 'safe'
                          ? 'text-safe'
                          : 'text-secondary'
                  }`}
                >
                  {healthLevel === 'alarm'
                    ? `${currentSummary.name} · ${openAlarms.length} 条活跃告警`
                    : healthLevel === 'degraded'
                      ? `${currentSummary.name} · 监测不完整（${
                          missingOrOfflineNodes.length > 0
                            ? `${missingOrOfflineNodes.map((n) => nodeKindLabel(n.nodeKind)).join('、')}离线`
                            : '存在陈旧读数'
                        }）`
                      : healthLevel === 'safe'
                        ? `${currentSummary.name} · 全节点在线平稳`
                        : nodes.length === 0
                          ? `${currentSummary.name} · 待接入传感节点`
                          : `${currentSummary.name} · 所有节点离线`}
                </span>
                <HelpTip
                  title="诚实健康态判定规则"
                  body={'为杜绝“半失联假绿灯”误导值班人员，本横幅严格区分 4 种状态：\n• 绿色（运行平稳）：所有已绑节点均在线、全部读数更新不超过 60 秒且 0 活跃告警；\n• 琥珀色（监测不完整）：至少 1 路节点离线或读数超 60 秒未更新；\n• 红色（活跃告警）：存在待处理超限告警；\n• 灰色：待绑定节点或全部离线。'}
                  onOpenModal={onOpenModal}
                />
              </div>

              {healthLevel === 'alarm' ? (
                <button type="button" className="btn btn-critical btn-sm" onClick={() => onNavigateTab('alarms')}>
                  前往处理 →
                </button>
              ) : (
                <Chip tone={isOwner ? 'primary' : myRole === 'operator' ? 'safe' : 'muted'}>
                  {roleLabel(myRole)}
                </Chip>
              )}
            </div>

            {healthLevel === 'alarm' && openAlarms[0] && (
              <p className="hero-desc">
                [{openAlarms[0].deviceId}] {openAlarms[0].message}
              </p>
            )}

            <div className="chip-row">
              {currentSummary.location && <Chip tone="surface">📍 {currentSummary.location}</Chip>}
              {isOwner && (
                <button type="button" className="btn btn-surface btn-sm" onClick={openEditModal}>
                  ✎ 编辑
                </button>
              )}
              <button
                type="button"
                className="btn btn-surface btn-sm"
                disabled={exportBusy || networkOffline}
                onClick={() => void handleExportCsv()}
              >
                {exportBusy ? '导出中…' : '↓ CSV 报表'}
              </button>
              {isOwner && (
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  onClick={() => {
                    setMemberErr('');
                    setShowMembers(true);
                  }}
                >
                  成员共享 ({detail?.members.length ?? 0})
                </button>
              )}
            </div>
          </div>

          {/* Compact Live Hardware Strip (low-frequency pairing tucked into modal!) */}
          <div className="card hw-strip" onClick={() => setShowHardware(true)}>
            <div className="hw-strip-nodes">
              <span className="hw-pill">
                <span className={`slot-indicator ${envNode?.status === 'online' ? 'ind-online' : envNode ? 'ind-offline' : 'ind-empty'}`} />
                环境盒：{envNode ? (envNode.status === 'online' ? formatAge(ageSec(envNode.lastSeenAt)) : '离线') : '未绑'}
              </span>
              <span className="hw-pill">
                <span className={`slot-indicator ${phoneNode?.status === 'online' ? 'ind-online' : phoneNode ? 'ind-offline' : 'ind-empty'}`} />
                声振手机：{phoneNode ? (phoneNode.status === 'online' ? formatAge(ageSec(phoneNode.lastSeenAt)) : '离线') : '未绑'}
              </span>
            </div>
            <div className="inline-head">
              <span className="hw-manage-link">⚙ 硬件管理 ›</span>
            </div>
          </div>

          {/* Operator Quick Action Bar */}
          {canControl && (
            <section className="quick-ops-wrap">
              <div className="quick-ops-grid">
                <button
                  type="button"
                  className="quick-op-btn"
                  disabled={snapBusy || networkOffline}
                  onClick={() => void handleManualSnapshot()}
                >
                  <span className="quick-op-icon">📸</span>
                  <span className="quick-op-label">{snapBusy ? '抓拍中…' : '抓拍现场'}</span>
                </button>
                <button
                  type="button"
                  className={`quick-op-btn ${previewOn ? 'quick-op-active' : ''}`}
                  disabled={networkOffline}
                  onClick={() => void handleTogglePreview()}
                >
                  <span className="quick-op-icon">👁</span>
                  <span className="quick-op-label">{previewOn ? '停止看护' : '1fps 看护'}</span>
                </button>
                <button
                  type="button"
                  className="quick-op-btn"
                  disabled={networkOffline}
                  onClick={() => setIntercomOpen(true)}
                >
                  <span className="quick-op-icon">🎙</span>
                  <span className="quick-op-label">对讲 / 喊话</span>
                </button>
                <button
                  type="button"
                  className="quick-op-btn quick-op-danger"
                  disabled={networkOffline}
                  onClick={handleQuickEmergency}
                >
                  <span className="quick-op-icon">🚨</span>
                  <span className="quick-op-label">应急声光</span>
                </button>
              </div>
            </section>
          )}

          {/* 5-Sensor Panorama (click any card -> straight to its history curve!) */}
          <div className="section-mini-head">
            <div className="inline-head">
              <span className="section-mini-title">五维实时全景（点击卡片直达曲线）</span>
              <HelpTip
                title="五维融合传感说明"
                body={'• 温度/湿度/烟雾由 Hi3861 环境盒经 MQTT 上报（稳态 5 秒 + 突变 0 延迟秒推）；\n• 仪器震动与运行噪音由闲置安卓手机经 HTTPS 上报（稳态 2.5 秒 + 超限自动抓拍）；\n• 注：手机麦克风分贝为未标定相对声压估算值，仅用于异常趋势对比，非计量级声级计。\n• 点击任意卡片可直接查看该传感器的真实时间戳曲线。'}
                onOpenModal={onOpenModal}
              />
            </div>
          </div>

          <div className="sensor-grid">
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
                ? '未绑节点'
                : stale
                  ? `陈旧 ${formatAge(age)}`
                  : point
                    ? qualityLabel(point.quality)
                    : '待上报';
              const fillPct = point ? gaugePct(tile, point.value) : 0;
              return (
                <article
                  className={`card sensor-card sensor-clickable ${!slotNode ? 'sensor-card-dim' : ''}`}
                  key={`${selectedInstrumentId}:${tile.key}`}
                  onClick={() => onOpenSensorHistory(tile.key)}
                >
                  <div className="sensor-head">
                    <span className="sensor-bar" style={{ backgroundColor: tile.accent }} />
                    <span className="sensor-name">
                      {sensorName(tile.key)} · {tile.model}
                    </span>
                    <Chip tone={badgeTone}>{badgeText}</Chip>
                  </div>
                  <div className="sensor-reading">
                    <span className="sensor-value tabular-nums">{formatSensorValue(tile.key, point?.value)}</span>
                    <span className="sensor-unit">{point?.unit ?? ''}</span>
                  </div>
                  <div className="sensor-meter">
                    <span style={{ width: `${fillPct}%`, backgroundColor: tile.accent }} />
                  </div>
                  <div className="sensor-time tabular-nums">
                    {!slotNode
                      ? '点上方「硬件管理」完成绑定'
                      : point
                        ? `${point.deviceId} · ${formatAge(age)} (${formatBeijingTime(point.receivedAt).slice(-8)})`
                        : `${slotNode.deviceId} · 等待传感器上报`}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Field Snapshot / Live 1fps Preview Card */}
          {(snapImgUrl || previewOn || latestSnapshots.length > 0) && (
            <article className="card snapshot-card stack-12">
              <div className="card-head">
                <div className="inline-head">
                  <h2 className="card-title">{previewOn ? '👁 1fps 准实时看护画面' : '📸 最新现场抓拍'}</h2>
                  <HelpTip
                    title="现场抓拍与准实时看护原理"
                    body={'• 手动抓拍与震动告警自动抓拍会压缩为 25–45 KB 的 JPEG，经 HTTPS 上传至后端有界磁盘缓存（每台仪器最多滚动保留 50 张，绝不塞进数据库），且拉取严格受仪器成员权限保护；\n• 1fps 准实时看护仅走后端纯内存缓冲（零写盘、60 秒自动关闭），在公网穿透下仅占 ~20 KB/s 带宽，确保不卡顿核心遥测通道。'}
                    onOpenModal={onOpenModal}
                  />
                </div>
                <span className="hint-text tabular-nums">{snapImgLabel || '等待画面回传…'}</span>
              </div>
              {snapImgUrl ? (
                <img
                  src={snapImgUrl}
                  alt="实验室现场抓拍"
                  className="snapshot-img"
                  onClick={() => setLightboxUrl(snapImgUrl)}
                />
              ) : (
                <div className="snapshot-placeholder">正在等待传感手机传回第一帧现场画面…</div>
              )}
            </article>
          )}

          <div className="two-col">
            <article className="card stack-14">
              <div className="card-head">
                <div className="inline-head">
                  <h2 className="card-title">
                    {snapshot?.trendSensorKey === 'vib'
                      ? '仪器震动趋势'
                      : snapshot?.trendSensorKey === 'light'
                        ? '光照趋势'
                        : '温度趋势'}
                  </h2>
                  <HelpTip
                    title="真实时间戳比例曲线"
                    body={'曲线横轴严格按每条采样的真实毫秒时间戳比例排布，而非等距拼接；若设备中途掉线，曲线会自动断开并用虚线标出断档，绝不掩盖数据缺失。'}
                    onOpenModal={onOpenModal}
                  />
                </div>
                <button type="button" className="btn btn-tint btn-sm" onClick={() => onNavigateTab('history')}>
                  查看完整分析 →
                </button>
              </div>
              {snapshot?.chartError ? (
                <div className="chart-error">趋势加载失败，保留已有数据</div>
              ) : (
                <TrendChart points={points} height={140} />
              )}
            </article>

            <article className="card stack-14">
              <h2 className="card-title">快捷通道</h2>
              <div className="shortcut-grid">
                {[
                  ['远程联动与警示', 'control'],
                  ['配置防抖阈值', 'rules'],
                  ['冷热趋势与审计', 'audit'],
                  ['机床与账号管理', 'account'],
                ].map(([label, target]) => (
                  <button type="button" key={target} className="shortcut-btn" onClick={() => onNavigateTab(target)}>
                    <span>{label}</span>
                    <span className="shortcut-arrow">›</span>
                  </button>
                ))}
              </div>
            </article>
          </div>
        </>
      ) : (
        <div className="card empty-card">正在同步高值仪器列表…</div>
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
        <div className="modal-backdrop" onClick={() => { stopRecordingAndSend(); setIntercomOpen(false); }}>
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
              onPointerCancel={stopRecordingAndSend}
            >
              {voiceBusy
                ? '正在发送语音…'
                : recording
                  ? `🔴 正在录音 ${(recordMs / 1000).toFixed(1)}s · 松手立即发送`
                  : '🎙 按住说话（松手发往现场 · 最多 10 秒）'}
            </button>

            <hr className="divider" />
            <div className="stack-10">
              <span className="card-title">🗣️ 中文文字语音喊话（TTS）</span>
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
              <button type="button" className="btn-modal-cancel" onClick={() => { stopRecordingAndSend(); setIntercomOpen(false); }}>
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
