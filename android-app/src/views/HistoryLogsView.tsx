import React, { useCallback, useEffect, useState } from 'react';
import { formatBeijingTime, formatSensorValue, qualityLabel, sensorName } from '../config';
import { fetchEvents, fetchHistory, HttpClientError } from '../services/httpClient';
import { Chip, type ChipTone } from '../components/Icons';
import { TrendChart } from '../components/TrendChart';
import type { EventLog, TelemetryPoint } from '../types';

export function HistoryLogsView({ deviceId, audit }: { deviceId: string; audit: boolean }) {
  const [subTab, setSubTab] = useState<'sensor' | 'events'>(audit ? 'events' : 'sensor');
  const [sensor, setSensor] = useState('temp');
  const [points, setPoints] = useState<TelemetryPoint[]>([]);
  const [events, setEvents] = useState<EventLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setSubTab(audit ? 'events' : 'sensor');
  }, [audit]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (subTab === 'sensor') {
        const res = await fetchHistory(deviceId, sensor, 60);
        setPoints(res.data ?? []);
      } else {
        const res = await fetchEvents(deviceId, 50);
        setEvents(res.data ?? []);
      }
    } catch (err) {
      setError(
        err instanceof HttpClientError
          ? `加载失败 [${err.apiError.code}]：${err.apiError.message}`
          : '数据加载失败，请检查网络连接',
      );
    } finally {
      setLoading(false);
    }
  }, [deviceId, sensor, subTab]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = (() => {
    if (points.length === 0) {
      return [
        { label: '最新读数', value: '--', cls: 'text-primary' },
        { label: '区间最高', value: '--', cls: 'text-warn' },
        { label: '区间均值', value: '--', cls: 'text-ink' },
        { label: '区间最低', value: '--', cls: 'text-safe' },
        { label: '样本条数', value: '0', cls: 'text-secondary' },
      ];
    }
    const unit = points[0].unit;
    let min = points[0].value;
    let max = min;
    let sum = 0;
    for (const p of points) {
      if (p.value < min) min = p.value;
      if (p.value > max) max = p.value;
      sum += p.value;
    }
    const avg = sum / points.length;
    return [
      { label: '最新读数', value: `${points[0].value.toFixed(1)} ${unit}`, cls: 'text-primary' },
      { label: '区间最高', value: `${max.toFixed(1)} ${unit}`, cls: 'text-warn' },
      { label: '区间均值', value: `${avg.toFixed(1)} ${unit}`, cls: 'text-ink' },
      { label: '区间最低', value: `${min.toFixed(1)} ${unit}`, cls: 'text-safe' },
      { label: '样本条数', value: `${points.length}`, cls: 'text-secondary' },
    ];
  })();

  const eventTone = (eventType: string): ChipTone => {
    if (eventType.includes('ALARM')) return 'critical';
    if (eventType.includes('COMMAND')) return 'primary';
    if (eventType.includes('THRESHOLD')) return 'warn';
    return 'safe';
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">趋势与审计</h1>
          <p className="hint-text">当前节点 {deviceId} · MySQL 8.0 UTC 权威时间戳（东八区渲染）</p>
        </div>
        <button type="button" className="btn btn-tint btn-pill" disabled={loading} onClick={() => void load()}>
          {loading ? '加载中…' : '刷新'}
        </button>
      </div>

      <div className="segmented-box segmented-narrow">
        <button
          type="button"
          className={subTab === 'sensor' ? 'seg-box-active' : ''}
          onClick={() => setSubTab('sensor')}
        >
          传感器历史趋势
        </button>
        <button
          type="button"
          className={subTab === 'events' ? 'seg-box-active' : ''}
          onClick={() => setSubTab('events')}
        >
          系统审计日志
        </button>
      </div>

      {error && <div className="error-box">{error}</div>}

      {subTab === 'sensor' ? (
        <article className="card stack-16">
          <div className="sensor-filter-row">
            {['temp', 'humi', 'smoke', 'light', 'pir'].map((key) => (
              <button
                type="button"
                key={key}
                className={`btn btn-pill btn-sm ${sensor === key ? 'btn-primary' : 'btn-muted'}`}
                onClick={() => setSensor(key)}
              >
                {sensorName(key)} ({key})
              </button>
            ))}
          </div>

          <div className="kpi-grid">
            {stats.map((cell) => (
              <div className="kpi-card" key={cell.label}>
                <div className="kpi-label">{cell.label}</div>
                <div className={`kpi-val ${cell.cls}`}>{cell.value}</div>
              </div>
            ))}
          </div>

          <TrendChart points={points} height={220} />

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>北京时间</th>
                  <th>采样值</th>
                  <th>质量</th>
                  <th>样本号 sampleId</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={`${p.sampleId}-${p.sensorKey}-${p.receivedAt}`}>
                    <td className="text-secondary">{formatBeijingTime(p.receivedAt)}</td>
                    <td className="font-bold">
                      {formatSensorValue(sensor, p.value)} {p.unit}
                    </td>
                    <td>
                      <Chip tone={p.quality === 'ok' ? 'safe' : 'warn'}>{qualityLabel(p.quality)}</Chip>
                    </td>
                    <td className="text-quiet mono">{p.sampleId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      ) : (
        <div className="stack-10">
          {events.length === 0 ? (
            <div className="card empty-card">暂无审计事件记录</div>
          ) : (
            events.map((ev) => (
              <article className="card stack-8 event-card" key={ev.eventId}>
                <div className="event-top">
                  <div className="chip-row">
                    <Chip tone={eventTone(ev.eventType)}>{ev.eventType}</Chip>
                    <Chip tone="muted">{ev.actorType}</Chip>
                  </div>
                  <span className="hint-text">{formatBeijingTime(ev.occurredAt)}</span>
                </div>
                <p className="event-msg">
                  {ev.message}
                  {ev.deviceId ? ` · 设备 ${ev.deviceId}` : ''}
                </p>
                <div className="event-trace">traceId: {ev.traceId}</div>
              </article>
            ))
          )}
        </div>
      )}
    </div>
  );
}
