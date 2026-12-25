import React, { useState } from 'react';
import { clearAuth, formatBeijingTime, formatRefreshSeconds, getUserProfile } from '../config';
import { logout } from '../services/httpClient';
import { Chip } from '../components/Icons';
import { ServerPanel } from './LoginView';
import type { Device, ModalRequest } from '../types';

export function AccountView({ deviceId, devices, refreshIntervalMs, onSetRefreshInterval, onSetDeviceOrder, onOpenModal, onSignedOut, onEnterSensorNode }: {
  deviceId: string; devices: Device[]; refreshIntervalMs: number; onSetRefreshInterval: (ms: number) => void;
  onSetDeviceOrder: (order: string[]) => void; onOpenModal: ModalRequest; onSignedOut: () => void; onEnterSensorNode: () => void;
}) {
  const user = getUserProfile();
  const [busy, setBusy] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(formatRefreshSeconds(refreshIntervalMs));
  const signOut = async () => { setBusy(true); try { await logout(); } catch { /* local sign-out works offline */ } finally { clearAuth(); setBusy(false); onSignedOut(); } };
  const move = (index: number, target: number) => { const next = [...devices]; [next[index], next[target]] = [next[target], next[index]]; onSetDeviceOrder(next.map((item) => item.deviceId)); };
  return <div className="page page-narrow"><h1 className="page-title">账号与设置</h1>
    <article className="card profile-card"><div className="avatar">{user?.displayName?.slice(0, 1) || 'S'}</div><div className="profile-info"><div className="card-title">{user?.displayName ?? '实验室成员'}</div><div className="hint-text">{user?.username ?? '--'}</div></div><Chip tone="primary">{user?.role ?? '--'}</Chip></article>
    <article className="card stack-12"><ServerPanel signedIn onOpenModal={onOpenModal} onServerSwitched={onSignedOut} /><button type="button" className="btn btn-tint btn-lg full" onClick={onEnterSensorNode}>切换为边缘传感节点模式（手机当传感器）</button></article>
    <article className="card stack-14"><div className="card-head"><h2 className="card-title">设备与系统架构</h2><button type="button" className="btn btn-muted btn-sm" onClick={() => onSetDeviceOrder([])}>恢复默认</button></div><p className="hint-text">Hi3861V100 / Wi-Fi · MQTT / API · MySQL / Android</p>{devices.map((device, index) => <div className="fleet-row fleet-row-order" key={device.deviceId}><div className="fleet-top"><div className="fleet-info"><div className="card-title">{device.deviceId}{device.deviceId === deviceId ? ' · 当前设备' : ''}</div><div className="hint-text">{device.hardwareModel} · {device.boardProfile} · {device.firmwareVersion}</div><div className="hint-text">心跳 {formatBeijingTime(device.lastSeenAt)}</div></div><Chip tone={device.status === 'online' ? 'safe' : 'muted'}>{device.status === 'online' ? '在线' : '离线'}</Chip></div><div className="order-actions"><button type="button" className="btn btn-muted btn-sm" onClick={() => onSetDeviceOrder([device.deviceId, ...devices.filter((item) => item.deviceId !== device.deviceId).map((item) => item.deviceId)])}>置顶</button><button type="button" className="btn btn-muted btn-sm" disabled={index === 0} onClick={() => move(index, index - 1)}>↑ 上移</button><button type="button" className="btn btn-muted btn-sm" disabled={index === devices.length - 1} onClick={() => move(index, index + 1)}>↓ 下移</button></div></div>)}</article>
    <article className="card stack-14"><h2 className="card-title">数据刷新频率</h2><div className="refresh-presets">{[1000, 2500, 5000, 10000].map((ms) => <button type="button" key={ms} className={`btn ${refreshIntervalMs === ms ? 'btn-primary' : 'btn-muted'}`} onClick={() => { onSetRefreshInterval(ms); setCustomSeconds(formatRefreshSeconds(ms)); }}>{formatRefreshSeconds(ms)}秒</button>)}</div><div className="refresh-custom"><input className="input input-white" aria-label="自定义刷新秒数" type="number" min="1" max="60" step="0.5" value={customSeconds} onChange={(event) => setCustomSeconds(event.target.value)} /><button type="button" className="btn btn-primary" onClick={() => { const value = Number(customSeconds); if (value >= 1 && value <= 60) { onSetRefreshInterval(value * 1000); setCustomSeconds(formatRefreshSeconds(value * 1000)); } }}>应用</button></div></article>
    <article className="card stack-12"><h2 className="card-title">扩展模块</h2><div className="fleet-row"><span className="hint-text">报告导出</span><Chip tone="muted">Phase-2 · 规划中</Chip></div></article>
    <button type="button" className="btn btn-critical-soft btn-lg full" disabled={busy} onClick={() => onOpenModal({ title: '退出当前登录？', message: '退出后需要重新登录才能查看和控制设备。', confirmText: '退出登录', cancelText: '取消', tone: 'critical' }, () => { void signOut(); })}>退出当前登录</button>
  </div>;
}
