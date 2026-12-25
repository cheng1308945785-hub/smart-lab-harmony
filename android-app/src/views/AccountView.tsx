import React, { useState } from 'react';
import {
  clearAuth,
  formatBeijingTime,
  formatRefreshSeconds,
  getUserProfile,
  nodeKindLabel,
  roleLabel,
} from '../config';
import { exportInstrumentReport, HttpClientError, logout } from '../services/httpClient';
import { Chip, UiIcon } from '../components/Icons';
import { ServerPanel } from './LoginView';
import { triggerCsvDownload } from './DashboardView';
import type { InstrumentExportReport, InstrumentSummary, ModalRequest } from '../types';

export function AccountView({
  selectedInstrumentId,
  instruments,
  refreshIntervalMs,
  onSetRefreshInterval,
  onSetInstrumentOrder,
  onDeleteInstrument,
  onOpenModal,
  onSignedOut,
  onEnterSensorNode,
}: {
  selectedInstrumentId: number | null;
  instruments: InstrumentSummary[];
  refreshIntervalMs: number;
  onSetRefreshInterval: (ms: number) => void;
  onSetInstrumentOrder: (order: number[]) => void;
  onDeleteInstrument: (instrumentId: number) => Promise<void>;
  onOpenModal: ModalRequest;
  onSignedOut: () => void;
  onEnterSensorNode: () => void;
}) {
  const user = getUserProfile();
  const [busy, setBusy] = useState(false);
  const [statusErr, setStatusErr] = useState('');
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(formatRefreshSeconds(refreshIntervalMs));
  const [exportReport, setExportReport] = useState<InstrumentExportReport | null>(null);
  const [copiedCsv, setCopiedCsv] = useState(false);

  const signOut = async () => {
    setBusy(true);
    try {
      await logout();
    } catch {
      // local sign-out works offline
    } finally {
      clearAuth();
      setBusy(false);
      onSignedOut();
    }
  };

  const move = (index: number, target: number) => {
    const next = [...instruments];
    [next[index], next[target]] = [next[target], next[index]];
    onSetInstrumentOrder(next.map((item) => item.instrumentId));
  };

  const handleExport = async (instrumentId: number) => {
    setBusy(true);
    setStatusErr('');
    try {
      const res = await exportInstrumentReport(instrumentId, 7);
      if (res.data) setExportReport(res.data);
    } catch (err) {
      setStatusErr(err instanceof HttpClientError ? err.apiError.message : '导出报表失败');
    } finally {
      setBusy(false);
    }
  };

  const copyCsv = async () => {
    if (!exportReport) return;
    try {
      await navigator.clipboard.writeText(exportReport.csv);
      setCopiedCsv(true);
      window.setTimeout(() => setCopiedCsv(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const requestDelete = (inst: InstrumentSummary) => {
    onOpenModal(
      {
        title: `删除「${inst.name}」？`,
        message: '删除后将解绑该机床下所有节点并吊销其接入凭据，不可恢复。',
        confirmText: '确认删除',
        cancelText: '取消',
        tone: 'critical',
      },
      () => {
        void (async () => {
          setBusy(true);
          setStatusErr('');
          try {
            await onDeleteInstrument(inst.instrumentId);
          } catch (err) {
            setStatusErr(err instanceof HttpClientError ? err.apiError.message : '删除失败');
          } finally {
            setBusy(false);
          }
        })();
      },
    );
  };

  const confirmSignOut = () => {
    onOpenModal(
      {
        title: '退出当前登录？',
        message: '将仅注销本机当前会话令牌，不影响其他设备在线。',
        confirmText: '退出登录',
        cancelText: '取消',
        tone: 'critical',
      },
      () => {
        void signOut();
      },
    );
  };

  return (
    <div className="page-shell">
      <header className="sticky-header">
        <div className="sticky-head-left">
          <h1 className="sticky-title">账号与设置</h1>
          <span className="sticky-sub">
            {user?.displayName ?? '实验室成员'} · @{user?.username ?? '--'}
          </span>
        </div>
        <div className="sticky-head-right">
          <Chip tone="primary">{user?.role ?? '--'}</Chip>
          <button
            type="button"
            className="btn btn-critical-soft btn-xs btn-pill"
            disabled={busy}
            onClick={confirmSignOut}
          >
            退出
          </button>
        </div>
      </header>

      <div className="page page-narrow">
        <article className="card profile-card">
          <div className="avatar">{user?.displayName?.slice(0, 1) || 'S'}</div>
          <div className="profile-info">
            <div className="card-title">{user?.displayName ?? '实验室成员'}</div>
            <div className="hint-text">@{user?.username ?? '--'} · 多租户隔离账号</div>
          </div>
          <Chip tone="primary">{user?.role ?? '--'}</Chip>
        </article>

        <button type="button" className="login-sensor-entry" onClick={onEnterSensorNode}>
          <span className="login-sensor-icon">
            <UiIcon name="waveform" size={18} />
          </span>
          <span className="login-sensor-copy">
            <strong>切换为边缘传感节点模式</strong>
            <small>将本机作为 MEMS 声振 + 视觉抓拍节点接入</small>
          </span>
          <UiIcon name="chevronRight" size={16} />
        </button>

        {/* Collapsible Server Connection */}
        <article className="card compact-card">
          <ServerPanel signedIn onOpenModal={onOpenModal} onServerSwitched={onSignedOut} />
        </article>

        {/* Collapsible Refresh Frequency (same clean fold pattern as ServerPanel) */}
        <article className="card compact-card">
          <div className="server-panel">
            <button
              type="button"
              className="server-toggle"
              onClick={() => {
                setCustomSeconds(formatRefreshSeconds(refreshIntervalMs));
                setRefreshOpen((v) => !v);
              }}
            >
              <span className="dot bg-primary" />
              <span className="server-label">
                数据刷新频率 · 每 {formatRefreshSeconds(refreshIntervalMs)} 秒
              </span>
              <Chip tone="primary">{refreshOpen ? '收起 ⌃' : '展开 ⌄'}</Chip>
            </button>
            {refreshOpen && (
              <div className="server-body">
                <p className="hint-text">选中高值仪器后持续保活刷新，切标签零闪白。</p>
                <div className="refresh-presets full">
                  {[1000, 2500, 5000, 10000].map((ms) => (
                    <button
                      type="button"
                      key={ms}
                      className={`btn btn-sm btn-pill ${refreshIntervalMs === ms ? 'btn-primary' : 'btn-muted'}`}
                      onClick={() => {
                        onSetRefreshInterval(ms);
                        setCustomSeconds(formatRefreshSeconds(ms));
                      }}
                    >
                      {formatRefreshSeconds(ms)}秒
                    </button>
                  ))}
                </div>
                <div className="refresh-custom full">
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
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const value = Number(customSeconds);
                      if (value >= 1 && value <= 60) {
                        onSetRefreshInterval(value * 1000);
                        setCustomSeconds(formatRefreshSeconds(value * 1000));
                      }
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </div>
        </article>

        <article className="card stack-14">
          <div className="card-head">
            <h2 className="card-title">我的高值仪器与报表（{instruments.length}）</h2>
            {instruments.length > 1 && (
              <button type="button" className="btn btn-muted btn-xs btn-pill" onClick={() => onSetInstrumentOrder([])}>
                恢复默认
              </button>
            )}
          </div>
          {statusErr && <div className="error-line">{statusErr}</div>}
          {instruments.length === 0 ? (
            <p className="hint-text">当前账号尚未创建或受邀任何机床。</p>
          ) : (
            instruments.map((inst, index) => (
              <div className="fleet-row fleet-row-order" key={inst.instrumentId}>
                <div className="fleet-top">
                  <div className="fleet-info">
                    <div className="card-title-sm">
                      {inst.name}
                      {inst.instrumentId === selectedInstrumentId ? ' · 当前' : ''}
                    </div>
                    <div className="hint-text">
                      {roleLabel(inst.myRole)}
                      {inst.location ? ` · ${inst.location}` : ''}
                    </div>
                    <div className="hint-text clamp-2">
                      {inst.nodes.length === 0
                        ? '尚未绑定节点'
                        : inst.nodes
                            .map(
                              (n) =>
                                `${nodeKindLabel(n.nodeKind)}(${n.status === 'online' ? '在线' : '离线'} · ${formatBeijingTime(n.lastSeenAt).slice(-8)})`,
                            )
                            .join(' / ')}
                    </div>
                  </div>
                  <Chip
                    tone={
                      inst.overallStatus === 'alarm'
                        ? 'critical'
                        : inst.overallStatus === 'online'
                          ? 'safe'
                          : 'muted'
                    }
                  >
                    {inst.overallStatus === 'alarm'
                      ? '告警中'
                      : inst.overallStatus === 'online'
                        ? '在线'
                        : '离线'}
                  </Chip>
                </div>
                <div className="order-actions">
                  <button
                    type="button"
                    className="btn btn-tint btn-xs btn-pill"
                    disabled={busy}
                    onClick={() => void handleExport(inst.instrumentId)}
                  >
                    <UiIcon name="download" size={13} />
                    <span>导出 CSV</span>
                  </button>
                  {instruments.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="btn btn-muted btn-xs btn-pill"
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
                        className="btn btn-muted btn-xs btn-pill"
                        disabled={index === 0}
                        onClick={() => move(index, index - 1)}
                      >
                        上移
                      </button>
                      <button
                        type="button"
                        className="btn btn-muted btn-xs btn-pill"
                        disabled={index === instruments.length - 1}
                        onClick={() => move(index, index + 1)}
                      >
                        下移
                      </button>
                    </>
                  )}
                  {inst.myRole === 'owner' && (
                    <button
                      type="button"
                      className="btn btn-critical-soft btn-xs btn-pill"
                      disabled={busy}
                      onClick={() => requestDelete(inst)}
                    >
                      删除机床
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </article>
      </div>

      {exportReport && (
        <div className="modal-backdrop" onClick={() => setExportReport(null)}>
          <section
            className="modal-card order-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="CSV 报表导出"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">巡检数据 CSV 报表</h2>
            <p className="hint-text">
              <span className="mono">{exportReport.filename}</span> · 热采样 {exportReport.stats.telemetryCount} · 日聚合 {exportReport.stats.dailyCount} · 告警 {exportReport.stats.alarmCount}
            </p>
            <pre className="csv-preview">{exportReport.csv.slice(0, 620)}{exportReport.csv.length > 620 ? '\n…' : ''}</pre>
            <div className="btn-row">
              <button type="button" className="btn btn-tint flex-1" onClick={() => void copyCsv()}>
                {copiedCsv ? '已复制完整 CSV' : '复制完整 CSV'}
              </button>
              <button
                type="button"
                className="btn btn-primary flex-1"
                onClick={() => triggerCsvDownload(exportReport.filename, exportReport.csv)}
              >
                下载 .csv
              </button>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setExportReport(null)}>
                关闭
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
