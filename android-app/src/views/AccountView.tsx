import React, { useState } from 'react';
import {
  clearAuth,
  formatBeijingTime,
  formatRefreshSeconds,
  getUserProfile,
  nodeKindLabel,
  roleLabel,
} from '../config';
import { HttpClientError, logout } from '../services/httpClient';
import { Chip } from '../components/Icons';
import { ServerPanel } from './LoginView';
import type { InstrumentSummary, ModalRequest } from '../types';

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
  const [deleteErr, setDeleteErr] = useState('');
  const [customSeconds, setCustomSeconds] = useState(formatRefreshSeconds(refreshIntervalMs));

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
          setDeleteErr('');
          try {
            await onDeleteInstrument(inst.instrumentId);
          } catch (err) {
            setDeleteErr(err instanceof HttpClientError ? err.apiError.message : '删除失败');
          } finally {
            setBusy(false);
          }
        })();
      },
    );
  };

  return (
    <div className="page page-narrow">
      <h1 className="page-title">账号与设置</h1>

      <article className="card profile-card">
        <div className="avatar">{user?.displayName?.slice(0, 1) || 'S'}</div>
        <div className="profile-info">
          <div className="card-title">{user?.displayName ?? '实验室成员'}</div>
          <div className="hint-text">@{user?.username ?? '--'}</div>
        </div>
        <Chip tone="primary">{user?.role ?? '--'}</Chip>
      </article>

      <article className="card stack-12">
        <ServerPanel signedIn onOpenModal={onOpenModal} onServerSwitched={onSignedOut} />
        <button type="button" className="btn btn-tint btn-lg full" onClick={onEnterSensorNode}>
          切换为边缘传感节点模式（手机当传感器 / 6位码配对）
        </button>
      </article>

      <article className="card stack-14">
        <div className="card-head">
          <h2 className="card-title">我的高值仪器与机床（{instruments.length}）</h2>
          {instruments.length > 1 && (
            <button type="button" className="btn btn-muted btn-sm" onClick={() => onSetInstrumentOrder([])}>
              恢复默认
            </button>
          )}
        </div>
        <p className="hint-text">Hi3861V100 + Android MEMS / 多租户隔离 / MySQL 8.0 / HarmonyOS & Android</p>
        {deleteErr && <div className="error-line">{deleteErr}</div>}
        {instruments.length === 0 ? (
          <p className="hint-text">当前账号尚未创建或受邀任何机床。</p>
        ) : (
          instruments.map((inst, index) => (
            <div className="fleet-row fleet-row-order" key={inst.instrumentId}>
              <div className="fleet-top">
                <div className="fleet-info">
                  <div className="card-title">
                    {inst.name}
                    {inst.instrumentId === selectedInstrumentId ? ' · 当前' : ''}
                  </div>
                  <div className="hint-text">
                    {roleLabel(inst.myRole)}
                    {inst.location ? ` · ${inst.location}` : ''}
                  </div>
                  <div className="hint-text">
                    {inst.nodes.length === 0
                      ? '尚未绑定节点'
                      : inst.nodes
                          .map(
                            (n) =>
                              `${nodeKindLabel(n.nodeKind)}(${n.deviceId} · ${n.status === 'online' ? '在线' : '离线'} · ${formatBeijingTime(n.lastSeenAt).slice(-8)})`,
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
                {instruments.length > 1 && (
                  <>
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
                      onClick={() => move(index, index - 1)}
                    >
                      ↑ 上移
                    </button>
                    <button
                      type="button"
                      className="btn btn-muted btn-sm"
                      disabled={index === instruments.length - 1}
                      onClick={() => move(index, index + 1)}
                    >
                      ↓ 下移
                    </button>
                  </>
                )}
                {inst.myRole === 'owner' && (
                  <button
                    type="button"
                    className="btn btn-critical-soft btn-sm"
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

      <article className="card stack-14">
        <h2 className="card-title">数据刷新频率</h2>
        <div className="refresh-presets">
          {[1000, 2500, 5000, 10000].map((ms) => (
            <button
              type="button"
              key={ms}
              className={`btn ${refreshIntervalMs === ms ? 'btn-primary' : 'btn-muted'}`}
              onClick={() => {
                onSetRefreshInterval(ms);
                setCustomSeconds(formatRefreshSeconds(ms));
              }}
            >
              {formatRefreshSeconds(ms)}秒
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
          <button
            type="button"
            className="btn btn-primary"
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
      </article>

      <button
        type="button"
        className="btn btn-critical-soft btn-lg full"
        disabled={busy}
        onClick={() =>
          onOpenModal(
            {
              title: '退出当前登录？',
              message: '退出后需要重新登录才能查看和控制仪器。',
              confirmText: '退出登录',
              cancelText: '取消',
              tone: 'critical',
            },
            () => {
              void signOut();
            },
          )
        }
      >
        退出当前登录
      </button>
    </div>
  );
}
