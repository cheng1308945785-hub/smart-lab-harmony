import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatBeijingTime, formatSensorValue, qualityLabel, sensorName } from '../config';
import { fetchDevices, fetchHistory, fetchLatest } from '../services/httpClient';
import { Chip } from '../components/Icons';
import { TrendChart } from '../components/TrendChart';
import type { Alarm, Device, LatestTelemetry, TelemetryPoint } from '../types';

interface SensorTile {
  key: string;
  model: string;
  accent: string;
}

const SENSORS: SensorTile[] = [
  { key: 'temp', model: 'AHT20', accent: '#D97706' },
  { key: 'humi', model: 'AHT20', accent: '#0066FF' },
  { key: 'smoke', model: 'MQ-2', accent: '#475569' },
  { key: 'pir', model: 'PIR', accent: '#059669' },
  { key: 'light', model: '光敏', accent: '#D97706' },
];

const COLORFUL_SENSORS: SensorTile[] = [SENSORS[4], SENSORS[3], SENSORS[0], SENSORS[1], SENSORS[2]];

export function DashboardView({
  selectedDevice,
  alarms,
  alarmReady,
  networkOffline,
  onSelect,
  onRefreshAlarms,
  onNavigateTab,
}: {
  selectedDevice: string;
  alarms: Alarm[];
  alarmReady: boolean;
  networkOffline: boolean;
  onSelect: (deviceId: string) => void;
  onRefreshAlarms: () => void;
  onNavigateTab: (key: string) => void;
}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [latest, setLatest] = useState<LatestTelemetry[]>([]);
  const [points, setPoints] = useState<TelemetryPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [chartError, setChartError] = useState(false);
  const [updated, setUpdated] = useState('--');

  const genRef = useRef(0);
  const loadingRef = useRef(false);

  const currentDevice = devices.find((d) => d.deviceId === selectedDevice);
  const isColorful = currentDevice ? currentDevice.boardProfile === 'COLORFUL' : selectedDevice === 'lab002';

  const refresh = useCallback(async () => {
    if (networkOffline) return;
    const seq = ++genRef.current;
    loadingRef.current = true;
    setLoading(true);
    try {
      const devRes = await fetchDevices();
      if (seq !== genRef.current) return;
      const list = devRes.data ?? [];
      setDevices(list);

      const devObj = list.find((d) => d.deviceId === selectedDevice);
      const colorfulNow = devObj ? devObj.boardProfile === 'COLORFUL' : selectedDevice === 'lab002';

      const [latestRes, histRes] = await Promise.allSettled([
        fetchLatest(selectedDevice),
        fetchHistory(selectedDevice, colorfulNow ? 'light' : 'temp', 30),
      ]);
      if (seq !== genRef.current) return;

      if (latestRes.status === 'fulfilled') {
        setLatest(latestRes.value.data ?? []);
        setUpdated(formatBeijingTime(new Date().toISOString()).slice(-8));
        setError('');
      } else {
        setError('刷新失败，已显示的数据可能过期');
      }

      if (histRes.status === 'fulfilled') {
        setPoints(histRes.value.data ?? []);
        setChartError(false);
      } else {
        setChartError(true);
      }
    } catch {
      if (seq === genRef.current) {
        setError('刷新失败，已显示的数据可能过期');
      }
    } finally {
      if (seq === genRef.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [networkOffline, selectedDevice]);

  useEffect(() => {
    genRef.current += 1;
    setLatest([]);
    setPoints([]);
    setUpdated('--');
    setError('');
    setChartError(false);
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden && !loadingRef.current) {
        void refresh();
      }
    }, 5000);
    return () => {
      genRef.current += 1;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const isSafe =
    !networkOffline &&
    alarmReady &&
    !error &&
    currentDevice?.status === 'online' &&
    latest.length > 0 &&
    latest.every((p) => p.quality === 'ok');

  const sensorOrder = isColorful ? COLORFUL_SENSORS : SENSORS;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">实验室概览</h1>
          <div className="sub-status">
            <span className={`pulse-dot ${error ? 'bg-warn' : 'bg-primary'} ${loading ? 'dim' : ''}`} />
            <span>
              {networkOffline ? '离线快照 · ' : '每 5 秒刷新 · '}
              {updated}
            </span>
          </div>
        </div>
        <div className="device-controls">
          <div className="device-pills">
            {devices.map((d) => (
              <button
                type="button"
                key={d.deviceId}
                className={`btn btn-pill ${selectedDevice === d.deviceId ? 'btn-primary' : 'btn-surface'}`}
                onClick={() => {
                  if (d.deviceId !== selectedDevice) onSelect(d.deviceId);
                }}
              >
                {d.deviceId} {d.status === 'online' ? '在线' : '离线'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-tint"
            disabled={loading || networkOffline}
            onClick={() => {
              onRefreshAlarms();
              void refresh();
            }}
          >
            刷新
          </button>
        </div>
      </div>

      {error && <div className="error-line">{error}</div>}

      {alarms.length > 0 ? (
        <div className="hero-banner hero-critical" onClick={() => onNavigateTab('alarms')}>
          <div className="hero-top">
            <span className="hero-title text-critical">{alarms.length} 条活跃告警</span>
            <button
              type="button"
              className="btn btn-critical"
              onClick={(e) => {
                e.stopPropagation();
                onNavigateTab('alarms');
              }}
            >
              前往处理 →
            </button>
          </div>
          <p className="hero-desc">
            {alarmReady ? '' : '上次同步 · '}
            {alarms[0].message}
          </p>
        </div>
      ) : (
        <div className={`hero-banner ${isSafe ? 'hero-safe' : 'hero-neutral'}`}>
          <div className={`hero-title ${isSafe ? 'text-safe' : 'text-secondary'}`}>
            {isSafe
              ? '实验室环境安全 · 各项指标运行平稳'
              : currentDevice?.status === 'offline'
                ? '设备离线 · 仅显示历史读数'
                : !alarmReady
                  ? '告警状态待同步'
                  : '暂无活跃告警 · 等待有效读数'}
          </div>
          <div className="chip-row">
            <Chip tone="surface">{currentDevice?.hardwareModel ?? '--'}</Chip>
            <Chip tone="surface">{(currentDevice?.boardProfile ?? '--') + ' 模式'}</Chip>
            <Chip tone="surface">
              心跳 {formatBeijingTime(currentDevice?.lastSeenAt ?? null).slice(-8)}
            </Chip>
          </div>
        </div>
      )}

      <div className="sensor-grid">
        {sensorOrder.map((tile) => {
          const point = latest.find((p) => p.sensorKey === tile.key);
          const chipTone = point?.quality === 'ok' ? 'safe' : point ? 'warn' : 'muted';
          const chipText = point?.quality === 'ok' ? '正常' : point ? qualityLabel(point.quality) : '待接入';
          return (
            <article className="card sensor-card" key={`${selectedDevice}:${tile.key}`}>
              <div className="sensor-head">
                <span className="sensor-bar" style={{ backgroundColor: tile.accent }} />
                <span className="sensor-name">
                  {sensorName(tile.key)} · {tile.model}
                </span>
                <Chip tone={chipTone}>{chipText}</Chip>
              </div>
              <div className="sensor-reading">
                <span className="sensor-value">{formatSensorValue(tile.key, point?.value)}</span>
                <span className="sensor-unit">{point?.unit ?? ''}</span>
              </div>
              <div className="sensor-time">
                {point ? formatBeijingTime(point.receivedAt) : '等待传感器上报'}
              </div>
            </article>
          );
        })}
      </div>

      <div className="two-col">
        <article className="card stack-14">
          <div className="card-head">
            <h2 className="card-title">{isColorful ? '光照趋势' : '温度趋势'}</h2>
            <button type="button" className="btn btn-tint" onClick={() => onNavigateTab('history')}>
              查看完整分析 →
            </button>
          </div>
          {chartError ? (
            <div className="chart-error">趋势加载失败</div>
          ) : (
            <TrendChart points={points} height={140} />
          )}
        </article>

        <article className="card stack-14">
          <h2 className="card-title">快捷操作</h2>
          <div className="shortcut-grid">
            {[
              ['远程控制执行器', 'control'],
              ['调整告警阈值', 'rules'],
              ['查看系统审计', 'audit'],
              ['多节点设备状态', 'account'],
            ].map(([label, target]) => (
              <button
                type="button"
                key={target}
                className="shortcut-btn"
                onClick={() => onNavigateTab(target)}
              >
                <span>{label}</span>
                <span className="shortcut-arrow">›</span>
              </button>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}
