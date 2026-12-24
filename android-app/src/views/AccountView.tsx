import React, { useCallback, useEffect, useState } from 'react';
import { clearAuth, formatBeijingTime, getUserProfile } from '../config';
import { fetchDevices, logout } from '../services/httpClient';
import { Chip } from '../components/Icons';
import { ServerPanel } from './LoginView';
import type { Device, ModalRequest } from '../types';

export function AccountView({
  deviceId,
  onOpenModal,
  onSignedOut,
}: {
  deviceId: string;
  onOpenModal: ModalRequest;
  onSignedOut: () => void;
}) {
  const user = getUserProfile();
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchDevices();
      setDevices(res.data ?? []);
      setError('');
    } catch {
      setError('无法获取节点状态');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const signOut = async () => {
    setBusy(true);
    try {
      await logout();
    } catch {
      // Offline sign-out still clears local session.
    } finally {
      clearAuth();
      setBusy(false);
      onSignedOut();
    }
  };

  return (
    <div className="page page-narrow">
      <h1 className="page-title">账号与设置</h1>

      <article className="card profile-card">
        <div className="avatar">{user?.displayName?.slice(0, 1) || 'S'}</div>
        <div className="profile-info">
          <div className="card-title">{user?.displayName ?? '实验室成员'}</div>
          <div className="hint-text">{user?.username ?? '--'}</div>
        </div>
        <Chip tone="primary">{user?.role ?? '--'}</Chip>
      </article>

      <article className="card">
        <ServerPanel signedIn onOpenModal={onOpenModal} onServerSwitched={onSignedOut} />
      </article>

      <article className="card stack-14">
        <div className="card-head">
          <h2 className="card-title">设备与系统架构</h2>
          <button type="button" className="btn btn-tint btn-sm" onClick={() => void load()}>
            刷新
          </button>
        </div>
        <p className="hint-text">Hi3861V100 / Wi-Fi · MQTT / API · MySQL / Android</p>
        {error && <div className="error-line">{error}</div>}
        {devices.map((d) => (
          <div className="fleet-row" key={d.deviceId}>
            <div className="fleet-info">
              <div className="card-title">
                {d.deviceId}
                {d.deviceId === deviceId ? '  ·  当前设备' : ''}
              </div>
              <div className="hint-text">
                {d.hardwareModel} · {d.boardProfile} · {d.firmwareVersion}
              </div>
              <div className="hint-text">心跳 {formatBeijingTime(d.lastSeenAt)}</div>
            </div>
            <Chip tone={d.status === 'online' ? 'safe' : 'muted'}>
              {d.status === 'online' ? '在线' : '离线'}
            </Chip>
          </div>
        ))}
      </article>

      <article className="card stack-12">
        <h2 className="card-title">扩展模块</h2>
        <div className="fleet-row">
          <span className="hint-text">报告导出</span>
          <Chip tone="muted">Phase-2 · 规划中</Chip>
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
              message: '退出后需重新登录才能查看和控制设备。',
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
