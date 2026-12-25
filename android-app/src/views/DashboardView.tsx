import React, { useState } from 'react';
import { formatBeijingTime, formatRefreshSeconds, formatSensorValue, qualityLabel, sensorName } from '../config';
import { Chip } from '../components/Icons';
import { TrendChart } from '../components/TrendChart';
import type { Alarm, Device, DeviceTelemetrySnapshot } from '../types';

interface SensorTile { key: string; model: string; accent: string }
const SENSORS: SensorTile[] = [
  { key: 'temp', model: 'AHT20', accent: '#D97706' }, { key: 'humi', model: 'AHT20', accent: '#0066FF' },
  { key: 'smoke', model: 'MQ-2', accent: '#475569' }, { key: 'pir', model: 'PIR', accent: '#059669' },
  { key: 'light', model: '光敏', accent: '#D97706' },
];
const MOBILE_SENSORS: SensorTile[] = ['vib', 'noise', 'temp', 'humi', 'smoke'].map((key) => SENSORS.find((sensor) => sensor.key === key) ?? (key === 'vib' ? { key, model: 'MEMS', accent: '#E11D48' } : key === 'noise' ? { key, model: '声学', accent: '#0066FF' } : { key, model: key, accent: '#64748B' }));
const COLORFUL_SENSORS = [SENSORS[4], SENSORS[3], SENSORS[0], SENSORS[1], SENSORS[2]];

export function DashboardView({ selectedDevice, devices, snapshot, refreshIntervalMs, onSetRefreshInterval, onSetDeviceOrder, alarms, alarmReady, networkOffline, onSelect, onRefreshAlarms, onNavigateTab }: {
  selectedDevice: string; devices: Device[]; snapshot?: DeviceTelemetrySnapshot; refreshIntervalMs: number;
  onSetRefreshInterval: (ms: number) => void; onSetDeviceOrder: (order: string[]) => void;
  alarms: Alarm[]; alarmReady: boolean; networkOffline: boolean; onSelect: (id: string) => void;
  onRefreshAlarms: () => void; onNavigateTab: (key: string) => void;
}) {
  const [showRefreshPicker, setShowRefreshPicker] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(formatRefreshSeconds(refreshIntervalMs));
  const latest = snapshot?.latest ?? [];
  const points = snapshot?.points ?? [];
  const error = snapshot?.error ?? '';
  const currentDevice = devices.find((device) => device.deviceId === selectedDevice);
  const isMobile = currentDevice?.boardProfile === 'MOBILE';
  const isColorful = currentDevice?.boardProfile === 'COLORFUL' || (!currentDevice && selectedDevice === 'lab002');
  const safe = !networkOffline && alarmReady && !error && currentDevice?.status === 'online' && latest.length > 0 && latest.every((point) => point.quality === 'ok');
  const sensorOrder = isMobile ? MOBILE_SENSORS : isColorful ? COLORFUL_SENSORS : SENSORS;
  const applyCustom = () => { const value = Number(customSeconds); if (value >= 1 && value <= 60) { onSetRefreshInterval(value * 1000); setShowRefreshPicker(false); } };
  const move = (index: number, target: number) => { const next = [...devices]; [next[index], next[target]] = [next[target], next[index]]; onSetDeviceOrder(next.map((device) => device.deviceId)); };

  return <div className="page">
    <div className="page-header"><div>
      <h1 className="page-title">实验室概览</h1>
      <button type="button" className="sub-status subtitle-trigger" onClick={() => { setCustomSeconds(formatRefreshSeconds(refreshIntervalMs)); setShowRefreshPicker((open) => !open); }}>
        <span className={`pulse-dot ${error ? 'bg-warn' : 'bg-primary'}`} />
        {networkOffline ? '离线快照 · ' : `每 ${formatRefreshSeconds(refreshIntervalMs)} 秒刷新 · `}{snapshot?.updatedAt ?? '--'} ▾
      </button>
      {showRefreshPicker && <div className="quick-picker">{[1000, 2500, 5000, 10000].map((ms) => <button type="button" key={ms} className={`btn btn-sm ${refreshIntervalMs === ms ? 'btn-primary' : 'btn-muted'}`} onClick={() => { onSetRefreshInterval(ms); setShowRefreshPicker(false); }}>{formatRefreshSeconds(ms)}秒</button>)}<input className="input input-white quick-seconds" type="number" min="1" max="60" step="0.5" aria-label="自定义刷新秒数" value={customSeconds} onChange={(event) => setCustomSeconds(event.target.value)} /><button type="button" className="btn btn-primary btn-sm" onClick={applyCustom}>应用</button></div>}
    </div><div className="device-controls"><div className="device-pills">{devices.map((device) => <button type="button" key={device.deviceId} className={`btn btn-pill ${selectedDevice === device.deviceId ? 'btn-primary' : 'btn-surface'}`} onClick={() => onSelect(device.deviceId)}>{device.deviceId} {device.status === 'online' ? '在线' : '离线'}</button>)}</div><button type="button" className="btn btn-muted btn-sm" onClick={() => setShowOrder(true)}>排序</button><button type="button" className="btn btn-tint" disabled={networkOffline} onClick={onRefreshAlarms}>刷新</button></div></div>
    {error && <div className="error-line">刷新失败，当前保留缓存数据</div>}
    {alarms.length > 0 ? <div className="hero-banner hero-critical" onClick={() => onNavigateTab('alarms')}><div className="hero-top"><span className="hero-title text-critical">{alarms.length} 条活跃告警</span><button type="button" className="btn btn-critical" onClick={(event) => { event.stopPropagation(); onNavigateTab('alarms'); }}>前往处理 →</button></div><p className="hero-desc">{alarms[0].message}</p></div> : <div className={`hero-banner ${safe ? 'hero-safe' : 'hero-neutral'}`}><div className={`hero-title ${safe ? 'text-safe' : 'text-secondary'}`}>{safe ? '高值仪器运行平稳 · 各项指标正常' : currentDevice?.status === 'offline' ? '设备离线 · 显示历史读数' : !alarmReady ? '告警状态同步中' : '暂无活跃告警 · 等待有效读数'}</div><div className="chip-row"><Chip tone="surface">{currentDevice?.hardwareModel ?? '--'}</Chip><Chip tone="surface">{currentDevice?.boardProfile ?? '--'} 模式</Chip><Chip tone="surface">心跳 {formatBeijingTime(currentDevice?.lastSeenAt).slice(-8)}</Chip></div></div>}
    <div className="sensor-grid">{sensorOrder.map((tile) => { const point = latest.find((item) => item.sensorKey === tile.key); return <article className="card sensor-card" key={`${selectedDevice}:${tile.key}`}><div className="sensor-head"><span className="sensor-bar" style={{ backgroundColor: tile.accent }} /><span className="sensor-name">{sensorName(tile.key)} · {tile.model}</span><Chip tone={point?.quality === 'ok' ? 'safe' : point ? 'warn' : 'muted'}>{point ? qualityLabel(point.quality) : '等待接入'}</Chip></div><div className="sensor-reading"><span className="sensor-value">{formatSensorValue(tile.key, point?.value)}</span><span className="sensor-unit">{point?.unit ?? ''}</span></div><div className="sensor-time">{point ? formatBeijingTime(point.receivedAt) : '等待传感器上报'}</div></article>; })}</div>
    <div className="two-col"><article className="card stack-14"><div className="card-head"><h2 className="card-title">{isMobile ? '仪器震动趋势' : isColorful ? '光照趋势' : '温度趋势'}</h2><button type="button" className="btn btn-tint" onClick={() => onNavigateTab('history')}>查看完整分析 →</button></div>{snapshot?.chartError ? <div className="chart-error">趋势加载失败，保留已有数据</div> : <TrendChart points={points} height={140} />}</article><article className="card stack-14"><h2 className="card-title">快捷操作</h2><div className="shortcut-grid">{[['远程控制执行器', 'control'], ['调整告警阈值', 'rules'], ['查看系统审计', 'audit'], ['多节点设备状态', 'account']].map(([label, target]) => <button type="button" key={target} className="shortcut-btn" onClick={() => onNavigateTab(target)}><span>{label}</span><span className="shortcut-arrow">›</span></button>)}</div></article></div>
    {showOrder && <div className="modal-backdrop" onClick={() => setShowOrder(false)}><section className="modal-card order-sheet" role="dialog" aria-modal="true" aria-label="设备排序" onClick={(event) => event.stopPropagation()}><div className="modal-pill tone-primary" /><h2 className="modal-title">设备显示顺序</h2><div className="order-list">{devices.map((device, index) => <div className="order-row" key={device.deviceId}><strong>{device.deviceId}</strong><div className="order-actions"><button type="button" className="btn btn-muted btn-sm" onClick={() => onSetDeviceOrder([device.deviceId, ...devices.filter((item) => item.deviceId !== device.deviceId).map((item) => item.deviceId)])}>置顶</button><button type="button" className="btn btn-muted btn-sm" disabled={index === 0} onClick={() => move(index, index - 1)}>↑</button><button type="button" className="btn btn-muted btn-sm" disabled={index === devices.length - 1} onClick={() => move(index, index + 1)}>↓</button></div></div>)}</div><div className="modal-actions"><button type="button" className="btn-modal-cancel" onClick={() => onSetDeviceOrder([])}>恢复默认</button><button type="button" className="btn-modal-confirm tone-primary" onClick={() => setShowOrder(false)}>完成</button></div></section></div>}
  </div>;
}
