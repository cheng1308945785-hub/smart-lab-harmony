import React, { useState } from 'react';
import {
  PUBLIC_MQTT_ENDPOINT,
  formatBeijingTime,
  formatRefreshSeconds,
  formatSensorValue,
  qualityLabel,
  roleLabel,
  sensorName,
} from '../config';
import {
  HttpClientError,
  createInstrument,
  createPhonePairingCode,
  exportInstrumentReport,
  provisionHi3861Node,
  removeInstrumentMember,
  unbindInstrumentNode,
  updateInstrument,
  upsertInstrumentMember,
} from '../services/httpClient';
import { Chip } from '../components/Icons';
import { TrendChart } from '../components/TrendChart';
import type {
  Hi3861ProvisionResponse,
  InstrumentExportReport,
  InstrumentNode,
  InstrumentReading,
  InstrumentSnapshot,
  InstrumentSummary,
  ModalRequest,
  NodeKind,
  PhonePairingCodeResponse,
} from '../types';

interface PanoramaTile {
  key: string;
  model: string;
  accent: string;
  slot: NodeKind;
  min: number;
  max: number;
}

const PANORAMA_SENSORS: PanoramaTile[] = [
  { key: 'temp', model: 'AHT20 · 环境盒', accent: '#D97706', slot: 'hi3861', min: 0, max: 50 },
  { key: 'humi', model: 'AHT20 · 环境盒', accent: '#0066FF', slot: 'hi3861', min: 0, max: 100 },
  { key: 'smoke', model: 'MQ-2 · 环境盒', accent: '#475569', slot: 'hi3861', min: 0, max: 500 },
  { key: 'vib', model: 'MEMS · 手机节点', accent: '#E11D48', slot: 'phone', min: 0, max: 8 },
  { key: 'noise', model: '声学 · 手机节点', accent: '#0EA5E9', slot: 'phone', min: 30, max: 100 },
];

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
    // WebView may block blob downloads; user can use one-tap Copy CSV inside modal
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
  onOpenModal,
  onInstrumentCreated,
}: {
  instruments: InstrumentSummary[];
  instrumentsLoaded: boolean;
  selectedInstrumentId: number | null;
  snapshot?: InstrumentSnapshot;
  refreshIntervalMs: number;
  networkOffline: boolean;
  onSelectInstrument: (id: number) => void;
  onSetRefreshInterval: (ms: number) => void;
  onSetInstrumentOrder: (order: number[]) => void;
  onRefresh: () => void;
  onNavigateTab: (key: string) => void;
  onOpenModal: ModalRequest;
  onInstrumentCreated: (instrument: InstrumentSummary) => void;
}) {
  const [showRefreshPicker, setShowRefreshPicker] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(formatRefreshSeconds(refreshIntervalMs));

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

  const [exportModal, setExportModal] = useState<InstrumentExportReport | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const [phoneCodeModal, setPhoneCodeModal] = useState<PhonePairingCodeResponse | null>(null);
  const [hwProvisionModal, setHwProvisionModal] = useState<Hi3861ProvisionResponse | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [inviteUser, setInviteUser] = useState('');
  const [inviteRole, setInviteRole] = useState<'viewer' | 'operator'>('viewer');
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberErr, setMemberErr] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  const currentSummary = instruments.find((item) => item.instrumentId === selectedInstrumentId);
  const detail = snapshot?.detail;
  const nodes: InstrumentNode[] = detail?.nodes ?? currentSummary?.nodes ?? [];
  const envNode = nodes.find((n) => n.nodeKind === 'hi3861');
  const phoneNode = nodes.find((n) => n.nodeKind === 'phone');
  const myRole = detail?.myRole ?? currentSummary?.myRole ?? 'viewer';
  const isOwner = myRole === 'owner';
  const openAlarms = detail?.openAlarms ?? [];
  const latestReadings: InstrumentReading[] = detail?.latestReadings ?? [];
  const points = snapshot?.points ?? [];
  const error = snapshot?.error ?? '';

  const anyOnline = nodes.some((n) => n.status === 'online');
  const safe =
    !networkOffline &&
    !error &&
    openAlarms.length === 0 &&
    anyOnline &&
    latestReadings.length > 0 &&
    latestReadings.every((r) => r.quality === 'ok');

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // clipboard unsupported in some webviews
    }
  };

  const applyCustom = () => {
    const value = Number(customSeconds);
    if (value >= 1 && value <= 60) {
      onSetRefreshInterval(value * 1000);
      setShowRefreshPicker(false);
    }
  };

  const moveInstrument = (index: number, target: number) => {
    const next = [...instruments];
    [next[index], next[target]] = [next[target], next[index]];
    onSetInstrumentOrder(next.map((item) => item.instrumentId));
  };

  const submitCreate = async () => {
    const cleanName = newName.trim();
    if (!cleanName) {
      setCreateErr('请输入高值仪器或机床名称');
      return;
    }
    setCreateBusy(true);
    setCreateErr('');
    try {
      const res = await createInstrument({ name: cleanName, location: newLocation.trim() || undefined });
      if (res.data) {
        setShowCreate(false);
        setNewName('');
        setNewLocation('');
        onInstrumentCreated(res.data);
      }
    } catch (err) {
      setCreateErr(err instanceof HttpClientError ? err.apiError.message : '创建失败，请重试');
    } finally {
      setCreateBusy(false);
    }
  };

  const openEditModal = () => {
    if (!currentSummary) return;
    setEditName(currentSummary.name);
    setEditLocation(currentSummary.location || '');
    setEditErr('');
    setShowEdit(true);
  };

  const submitEdit = async () => {
    if (!selectedInstrumentId) return;
    const cleanName = editName.trim();
    if (!cleanName) {
      setEditErr('仪器名称不能为空');
      return;
    }
    setEditBusy(true);
    setEditErr('');
    try {
      await updateInstrument(selectedInstrumentId, { name: cleanName, location: editLocation.trim() });
      setShowEdit(false);
      setActionFeedback('机床信息已更新');
      onRefresh();
    } catch (err) {
      setEditErr(err instanceof HttpClientError ? err.apiError.message : '更新失败，请重试');
    } finally {
      setEditBusy(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selectedInstrumentId || exportBusy) return;
    setExportBusy(true);
    setActionFeedback('');
    try {
      const res = await exportInstrumentReport(selectedInstrumentId, 7);
      if (res.data) {
        setExportModal(res.data);
      }
    } catch (err) {
      setActionFeedback(err instanceof HttpClientError ? err.apiError.message : '导出报表失败');
    } finally {
      setExportBusy(false);
    }
  };

  const handleGeneratePhoneCode = async () => {
    if (!selectedInstrumentId || actionBusy) return;
    setActionBusy(true);
    setActionFeedback('');
    try {
      const res = await createPhonePairingCode(selectedInstrumentId);
      if (res.data) setPhoneCodeModal(res.data);
    } catch (err) {
      setActionFeedback(err instanceof HttpClientError ? err.apiError.message : '生成配对码失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleProvisionHi3861 = async () => {
    if (!selectedInstrumentId || actionBusy) return;
    setActionBusy(true);
    setActionFeedback('');
    try {
      const res = await provisionHi3861Node(selectedInstrumentId);
      if (res.data) {
        setHwProvisionModal(res.data);
        onRefresh();
      }
    } catch (err) {
      setActionFeedback(err instanceof HttpClientError ? err.apiError.message : '签发环境盒凭据失败');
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
            setActionFeedback(`已解绑节点 ${devId}`);
            onRefresh();
          } catch (err) {
            setActionFeedback(err instanceof HttpClientError ? err.apiError.message : '解绑失败');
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
      onRefresh();
    } catch (err) {
      setMemberErr(err instanceof HttpClientError ? err.apiError.message : '添加协作者失败');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleRemoveMember = async (targetUserId: number) => {
    if (!selectedInstrumentId || memberBusy) return;
    setMemberBusy(true);
    setMemberErr('');
    try {
      await removeInstrumentMember(selectedInstrumentId, targetUserId);
      onRefresh();
    } catch (err) {
      setMemberErr(err instanceof HttpClientError ? err.apiError.message : '移除成员失败');
    } finally {
      setMemberBusy(false);
    }
  };

  const formatPairingCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

  const gaugePct = (tile: PanoramaTile, val: number | undefined): number => {
    if (val === undefined || Number.isNaN(val)) return 0;
    return Math.max(4, Math.min(100, ((val - tile.min) / (tile.max - tile.min)) * 100));
  };

  const renderSlotCard = (kind: NodeKind, node?: InstrumentNode) => {
    const isEnv = kind === 'hi3861';
    const title = isEnv ? '机箱环境盒 (Hi3861)' : '声振边缘节点 (手机 MEMS)';
    const subtitle = isEnv ? '温度 / 湿度 / 烟雾 / 蜂鸣器 / OLED' : '三轴震动 / 声学噪音 / 声光警示';
    const online = node?.status === 'online';
    return (
      <div className={`kit-slot ${online ? 'kit-slot-online' : ''}`} key={kind}>
        <div className="kit-slot-top">
          <div>
            <div className="kit-slot-title">
              <span className={`slot-indicator ${online ? 'ind-online' : node ? 'ind-offline' : 'ind-empty'}`} />
              {title}
            </div>
            <div className="hint-text">{subtitle}</div>
          </div>
          <Chip tone={node ? (online ? 'safe' : 'muted') : 'warn'}>
            {node ? (online ? '在线' : '离线') : '未绑定'}
          </Chip>
        </div>
        {node ? (
          <div className="kit-slot-meta">
            <span className="mono">{node.deviceId}</span>
            <span className="tabular-nums">心跳 {formatBeijingTime(node.lastSeenAt).slice(-8)}</span>
          </div>
        ) : (
          <div className="kit-slot-meta">
            <span>{isEnv ? '签发一次性设备凭据，在 192.168.5.1 配网' : '生成 6 位配对码，在备用手机一键入网'}</span>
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
                {node ? '重新签发凭据' : '+ 签发环境盒凭据'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={actionBusy || networkOffline}
                onClick={() => void handleGeneratePhoneCode()}
              >
                {node ? '换绑新手机' : '+ 生成6位配对码'}
              </button>
            )}
            {node && (
              <button
                type="button"
                className="btn btn-muted btn-sm"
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
          <h1 className="page-title">高值仪器驾驶舱</h1>
          <button
            type="button"
            className="sub-status subtitle-trigger"
            onClick={() => {
              setCustomSeconds(formatRefreshSeconds(refreshIntervalMs));
              setShowRefreshPicker((open) => !open);
            }}
          >
            <span className={`pulse-dot ${error ? 'bg-warn' : 'bg-primary'}`} />
            {networkOffline ? '离线快照 · ' : `每 ${formatRefreshSeconds(refreshIntervalMs)} 秒刷新 · `}
            <span className="tabular-nums">{snapshot?.updatedAt ?? '--'}</span> ▾
          </button>
          {showRefreshPicker && (
            <div className="quick-picker">
              {[1000, 2500, 5000, 10000].map((ms) => (
                <button
                  type="button"
                  key={ms}
                  className={`btn btn-sm ${refreshIntervalMs === ms ? 'btn-primary' : 'btn-muted'}`}
                  onClick={() => {
                    onSetRefreshInterval(ms);
                    setShowRefreshPicker(false);
                  }}
                >
                  {formatRefreshSeconds(ms)}秒
                </button>
              ))}
              <input
                className="input input-white quick-seconds"
                type="number"
                min="1"
                max="60"
                step="0.5"
                aria-label="自定义刷新秒数"
                value={customSeconds}
                onChange={(event) => setCustomSeconds(event.target.value)}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={applyCustom}>
                应用
              </button>
            </div>
          )}
        </div>

        <div className="device-controls">
          <div className="device-pills">
            {instruments.map((inst) => (
              <button
                type="button"
                key={inst.instrumentId}
                className={`btn btn-pill ${selectedInstrumentId === inst.instrumentId ? 'btn-primary' : 'btn-surface'}`}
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
                {inst.name}
                {inst.openAlarmCount > 0 && <span className="pill-count">{inst.openAlarmCount}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={networkOffline}
            onClick={() => {
              setCreateErr('');
              setShowCreate(true);
            }}
          >
            + 机床
          </button>
          {instruments.length > 1 && (
            <button type="button" className="btn btn-muted btn-sm" onClick={() => setShowOrder(true)}>
              排序
            </button>
          )}
          <button type="button" className="btn btn-tint btn-sm" disabled={networkOffline} onClick={onRefresh}>
            刷新
          </button>
        </div>
      </div>

      {error && <div className="error-line">{error}</div>}
      {actionFeedback && (
        <div>
          <Chip tone="primary">{actionFeedback}</Chip>
        </div>
      )}

      {instrumentsLoaded && instruments.length === 0 ? (
        <section className="card empty-onboarding stack-16">
          <Chip tone="primary">多租户自主接入</Chip>
          <h2 className="modal-title">还没有绑定任何高值仪器或机床</h2>
          <p className="hint-text">
            每个账号的数据与设备严格隔离。立即创建你的第一台高值仪器，随后用 6 位配对码一键接入闲置手机声振节点，或签发一次性凭据绑定 Hi3861 环境盒。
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
          {openAlarms.length > 0 ? (
            <div className="hero-banner hero-critical" onClick={() => onNavigateTab('alarms')}>
              <div className="hero-top">
                <span className="hero-title text-critical">
                  {currentSummary.name} · {openAlarms.length} 条活跃告警
                </span>
                <button
                  type="button"
                  className="btn btn-critical btn-sm"
                  onClick={(event) => {
                    event.stopPropagation();
                    onNavigateTab('alarms');
                  }}
                >
                  前往处理 →
                </button>
              </div>
              <p className="hero-desc">
                [{openAlarms[0].deviceId}] {openAlarms[0].message}
              </p>
              <div className="chip-row" onClick={(e) => e.stopPropagation()}>
                {isOwner && (
                  <button type="button" className="btn btn-surface btn-sm" onClick={openEditModal}>
                    ✎ 编辑机床
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-surface btn-sm"
                  disabled={exportBusy || networkOffline}
                  onClick={() => void handleExportCsv()}
                >
                  {exportBusy ? '导出中…' : '↓ 导出 CSV'}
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
          ) : (
            <div className={`hero-banner ${safe ? 'hero-safe' : 'hero-neutral'}`}>
              <div className="hero-top">
                <span className={`hero-title ${safe ? 'text-safe' : 'text-secondary'}`}>
                  {safe
                    ? `${currentSummary.name} · 运行平稳`
                    : nodes.length === 0
                      ? `${currentSummary.name} · 尚未绑定传感节点`
                      : !anyOnline
                        ? `${currentSummary.name} · 所有节点离线（展示历史读数）`
                        : `${currentSummary.name} · 暂无活跃告警，等待最新采样`}
                </span>
                <div className="chip-row">
                  <Chip tone={isOwner ? 'primary' : myRole === 'operator' ? 'safe' : 'muted'}>
                    {roleLabel(myRole)}
                  </Chip>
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
              <div className="chip-row">
                {currentSummary.location && <Chip tone="surface">位置：{currentSummary.location}</Chip>}
                <Chip tone="surface">已绑节点 {nodes.length} / 2</Chip>
                <Chip tone="surface">在线 {nodes.filter((n) => n.status === 'online').length} 台</Chip>
              </div>
            </div>
          )}

          <section className="card stack-12">
            <div className="card-head">
              <h2 className="card-title">传感套餐节点槽位（1 环境盒 + 1 手机节点）</h2>
              <span className="hint-text">各节点独立心跳，真实展示在线状态</span>
            </div>
            <div className="kit-slot-grid">
              {renderSlotCard('hi3861', envNode)}
              {renderSlotCard('phone', phoneNode)}
            </div>
          </section>

          <div className="sensor-grid">
            {PANORAMA_SENSORS.map((tile) => {
              const slotNode = tile.slot === 'hi3861' ? envNode : phoneNode;
              const point = latestReadings.find((item) => item.sensorKey === tile.key);
              const badgeTone = !slotNode
                ? 'muted'
                : point?.quality === 'ok'
                  ? 'safe'
                  : point
                    ? 'warn'
                    : 'muted';
              const badgeText = !slotNode ? '未绑节点' : point ? qualityLabel(point.quality) : '待上报';
              const fillPct = point ? gaugePct(tile, point.value) : 0;
              return (
                <article
                  className={`card sensor-card ${!slotNode ? 'sensor-card-dim' : ''}`}
                  key={`${selectedInstrumentId}:${tile.key}`}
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
                      ? '请在上方节点槽位完成绑定'
                      : point
                        ? `${point.deviceId} · ${formatBeijingTime(point.receivedAt).slice(-8)}`
                        : `${slotNode.deviceId} · 等待传感器上报`}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="two-col">
            <article className="card stack-14">
              <div className="card-head">
                <h2 className="card-title">
                  {snapshot?.trendSensorKey === 'vib'
                    ? '仪器震动趋势'
                    : snapshot?.trendSensorKey === 'light'
                      ? '光照趋势'
                      : '温度趋势'}
                </h2>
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
              <h2 className="card-title">快捷操作</h2>
              <div className="shortcut-grid">
                {[
                  ['远程联动与警示', 'control'],
                  ['配置仪器阈值', 'rules'],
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

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="创建高值仪器"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">新增高值仪器 / 机床</h2>
            <p className="hint-text">创建后你即为该仪器拥有者，可自主绑定 Hi3861 环境盒与手机声振节点。</p>
            <input
              className="input"
              maxLength={100}
              placeholder="仪器名称（如：2号五轴数控机床 / 离心机A）"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              className="input"
              maxLength={120}
              placeholder="所在位置（选填，如：工训楼 B202）"
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
            />
            {createErr && <div className="error-line">{createErr}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowCreate(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                disabled={createBusy}
                onClick={() => void submitCreate()}
              >
                {createBusy ? '创建中…' : '确认创建'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showEdit && (
        <div className="modal-backdrop" onClick={() => setShowEdit(false)}>
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="编辑机床信息"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">编辑高值仪器信息</h2>
            <p className="hint-text">仅拥有者可修改机床名称与安装位置，已绑定节点与历史数据不受影响。</p>
            <input
              className="input"
              maxLength={100}
              placeholder="仪器名称"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
            <input
              className="input"
              maxLength={120}
              placeholder="所在实验室 / 工位（选填）"
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
            />
            {editErr && <div className="error-line">{editErr}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setShowEdit(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                disabled={editBusy}
                onClick={() => void submitEdit()}
              >
                {editBusy ? '保存中…' : '保存修改'}
              </button>
            </div>
          </section>
        </div>
      )}

      {exportModal && (
        <div className="modal-backdrop" onClick={() => setExportModal(null)}>
          <section
            className="modal-card order-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="CSV 报表导出"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">巡检数据 CSV 报表已就绪</h2>
            <p className="hint-text">
              文件名：<span className="mono">{exportModal.filename}</span>（UTF-8 BOM 编码，Excel 直开无乱码，已开启防公式注入清洗）
            </p>
            <div className="export-stats">
              <div className="kpi-card">
                <div className="kpi-label">近期热采样</div>
                <div className="kpi-val text-primary">{exportModal.stats.telemetryCount}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">冷热日统计</div>
                <div className="kpi-val text-safe">{exportModal.stats.dailyCount}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">历史告警</div>
                <div className="kpi-val text-warn">{exportModal.stats.alarmCount}</div>
              </div>
            </div>
            <pre className="csv-preview">{exportModal.csv.slice(0, 680)}{exportModal.csv.length > 680 ? '\n…（已截断预览，点击下方按钮导出完整内容）' : ''}</pre>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-tint flex-1"
                onClick={() => void copyText('csv', exportModal.csv)}
              >
                {copiedKey === 'csv' ? '已复制完整 CSV ✓' : '复制完整 CSV'}
              </button>
              <button
                type="button"
                className="btn btn-primary flex-1"
                onClick={() => triggerCsvDownload(exportModal.filename, exportModal.csv)}
              >
                下载 .csv 文件
              </button>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-modal-cancel"
                onClick={() => setExportModal(null)}
              >
                关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {phoneCodeModal && (
        <div className="modal-backdrop" onClick={() => setPhoneCodeModal(null)}>
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="6位手机配对码"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">备用手机 6 位配对码</h2>
            <div className="pairing-code-box">
              <span className="pairing-code-digits">{formatPairingCode(phoneCodeModal.pairingCode)}</span>
              <button
                type="button"
                className="btn btn-tint btn-sm"
                onClick={() => void copyText('code', phoneCodeModal.pairingCode)}
              >
                {copiedKey === 'code' ? '已复制' : '复制配对码'}
              </button>
            </div>
            <p className="modal-message">
              1. 在备用安卓手机打开 Smart Lab，点登录页底部「边缘传感节点模式」。{'\n'}
              2. 输入上方 6 位配对码点击「一键配对」，系统将自动下发专属凭据。{'\n'}
              有效时间：10 分钟（一次性使用，过期作废）。
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                onClick={() => {
                  setPhoneCodeModal(null);
                  onRefresh();
                }}
              >
                完成
              </button>
            </div>
          </section>
        </div>
      )}

      {hwProvisionModal && (
        <div className="modal-backdrop" onClick={() => setHwProvisionModal(null)}>
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Hi3861一次性凭据"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-warn" />
            <h2 className="modal-title">Hi3861 环境盒一次性凭据</h2>
            <p className="hint-text">
              请立即保存并在板端 SoftAP 配网页面（http://{hwProvisionModal.softApHint}）填入以下信息，Token 仅展示这一次！
            </p>
            <div className="cred-box">
              <div className="cred-row">
                <span>设备编号 deviceId</span>
                <strong className="mono">{hwProvisionModal.deviceId}</strong>
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  onClick={() => void copyText('hwId', hwProvisionModal.deviceId)}
                >
                  {copiedKey === 'hwId' ? '已复制' : '复制'}
                </button>
              </div>
              <div className="cred-row">
                <span>设备令牌 Token</span>
                <strong className="mono cred-token">{hwProvisionModal.deviceToken}</strong>
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  onClick={() => void copyText('hwTok', hwProvisionModal.deviceToken)}
                >
                  {copiedKey === 'hwTok' ? '已复制' : '复制'}
                </button>
              </div>
              <div className="cred-row">
                <span>公网 MQTT 地址（服务端配置）</span>
                <strong className="mono">{hwProvisionModal.mqttEndpoint || PUBLIC_MQTT_ENDPOINT}</strong>
              </div>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                onClick={() => setHwProvisionModal(null)}
              >
                我已保存，关闭
              </button>
            </div>
          </section>
        </div>
      )}

      {showMembers && detail && (
        <div className="modal-backdrop" onClick={() => setShowMembers(false)}>
          <section
            className="modal-card order-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="协作成员管理"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">仪器协作成员共享</h2>
            <p className="hint-text">
              可按用户名邀请同学或导师协作：只读 Viewer 仅看数据；操作员 Operator 可改阈值、确认告警与远程控制。
            </p>
            <div className="stack-10">
              <input
                className="input"
                placeholder="输入对方账号（username）"
                value={inviteUser}
                onChange={(e) => setInviteUser(e.target.value)}
              />
              <div className="btn-row">
                <button
                  type="button"
                  className={`btn btn-sm flex-1 ${inviteRole === 'viewer' ? 'btn-primary' : 'btn-muted'}`}
                  onClick={() => setInviteRole('viewer')}
                >
                  只读 Viewer
                </button>
                <button
                  type="button"
                  className={`btn btn-sm flex-1 ${inviteRole === 'operator' ? 'btn-primary' : 'btn-muted'}`}
                  onClick={() => setInviteRole('operator')}
                >
                  操作员 Operator
                </button>
              </div>
              <button
                type="button"
                className="btn btn-primary full"
                disabled={memberBusy || !inviteUser.trim()}
                onClick={() => void handleInviteMember()}
              >
                {memberBusy ? '提交中…' : '添加 / 更新成员权限'}
              </button>
              {memberErr && <div className="error-line">{memberErr}</div>}
            </div>

            <div className="order-list">
              {detail.members.length === 0 ? (
                <p className="hint-text">当前仅你一人可见（严格隔离）</p>
              ) : (
                detail.members.map((m) => (
                  <div className="order-row" key={m.userId}>
                    <div>
                      <strong>{m.displayName}</strong>
                      <div className="hint-text">
                        @{m.username} · {roleLabel(m.role)}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-critical-soft btn-sm"
                      disabled={memberBusy}
                      onClick={() => void handleRemoveMember(m.userId)}
                    >
                      移除
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                onClick={() => setShowMembers(false)}
              >
                完成
              </button>
            </div>
          </section>
        </div>
      )}

      {showOrder && (
        <div className="modal-backdrop" onClick={() => setShowOrder(false)}>
          <section
            className="modal-card order-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="机床排序"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">高值仪器显示顺序</h2>
            <div className="order-list">
              {instruments.map((inst, index) => (
                <div className="order-row" key={inst.instrumentId}>
                  <strong>{inst.name}</strong>
                  <div className="order-actions">
                    <button
                      type="button"
                      className="btn btn-muted btn-sm"
                      onClick={() =>
                        onSetInstrumentOrder([
                          inst.instrumentId,
                          ...instruments
                            .filter((item) => item.instrumentId !== inst.instrumentId)
                            .map((item) => item.instrumentId),
                        ])
                      }
                    >
                      置顶
                    </button>
                    <button
                      type="button"
                      className="btn btn-muted btn-sm"
                      disabled={index === 0}
                      onClick={() => moveInstrument(index, index - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-muted btn-sm"
                      disabled={index === instruments.length - 1}
                      onClick={() => moveInstrument(index, index + 1)}
                    >
                      ↓
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => onSetInstrumentOrder([])}>
                恢复默认
              </button>
              <button
                type="button"
                className="btn-modal-confirm tone-primary"
                onClick={() => setShowOrder(false)}
              >
                完成
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
