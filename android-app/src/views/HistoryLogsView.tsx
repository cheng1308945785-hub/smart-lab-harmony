import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatBeijingTime, formatSensorValue, qualityLabel, sensorName } from '../config';
import { fetchDailyTelemetry, fetchEvents, fetchHistory, HttpClientError } from '../services/httpClient';
import { Chip, UiIcon, type ChipTone } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import { TrendChart } from '../components/TrendChart';
import type { DailyTelemetry, EventLog, InstrumentDetail, InstrumentSummary, ModalRequest, TelemetryPoint } from '../types';

const SENSOR_KEYS = ['temp', 'humi', 'smoke', 'vib', 'noise'];

const DENSITY_OPTIONS = [
  { key: '15m', label: '15分', minutes: 15, limit: 120 },
  { key: '1h', label: '1小时', minutes: 60, limit: 160 },
  { key: '6h', label: '6小时', minutes: 360, limit: 200 },
  { key: 'all', label: '200点', minutes: 0, limit: 200 },
];

function sensorAccent(key: string): string {
  if (key === 'temp') return '#D97706';
  if (key === 'humi') return '#0066FF';
  if (key === 'smoke') return '#E11D48';
  if (key === 'vib') return '#6366F1';
  return '#0EA5E9';
}

export function HistoryLogsView({
  instrument,
  detail,
  audit,
  initialSensor,
  onOpenModal,
}: {
  instrument?: InstrumentSummary;
  detail?: InstrumentDetail | null;
  audit: boolean;
  initialSensor?: string;
  onOpenModal?: ModalRequest;
}) {
  const [subTab, setSubTab] = useState<'sensor' | 'daily' | 'events'>(audit ? 'events' : 'sensor');
  const [sensor, setSensor] = useState(initialSensor || 'temp');
  const [densityKey, setDensityKey] = useState('15m');
  const [points, setPoints] = useState<TelemetryPoint[]>([]);
  const [daily, setDaily] = useState<DailyTelemetry[]>([]);
  const [events, setEvents] = useState<EventLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const loadSeqRef = useRef(0);

  const nodes = detail?.nodes ?? instrument?.nodes ?? [];
  const envNode = nodes.find((n) => n.nodeKind === 'hi3861');
  const phoneNode = nodes.find((n) => n.nodeKind === 'phone');
  const targetDeviceId =
    sensor === 'vib' || sensor === 'noise'
      ? (phoneNode?.deviceId ?? envNode?.deviceId ?? '')
      : (envNode?.deviceId ?? phoneNode?.deviceId ?? '');
  const nodeSignature = nodes.map((n) => n.deviceId).join(',');

  useEffect(() => {
    setSubTab(audit ? 'events' : 'sensor');
  }, [audit]);

  useEffect(() => {
    if (initialSensor && SENSOR_KEYS.includes(initialSensor)) {
      setSensor(initialSensor);
      setSubTab('sensor');
    }
  }, [initialSensor]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError('');
    try {
      if (subTab === 'sensor') {
        if (!targetDeviceId) {
          setPoints([]);
          return;
        }
        const opt = DENSITY_OPTIONS.find((d) => d.key === densityKey) ?? DENSITY_OPTIONS[0];
        const fromIso = opt.minutes > 0 ? new Date(Date.now() - opt.minutes * 60 * 1000).toISOString() : undefined;
        const res = await fetchHistory(targetDeviceId, sensor, opt.limit, fromIso);
        if (seq !== loadSeqRef.current) return;
        setPoints(res.data ?? []);
      } else if (subTab === 'daily') {
        if (!targetDeviceId) {
          setDaily([]);
          return;
        }
        const res = await fetchDailyTelemetry(targetDeviceId, sensor, 30);
        if (seq !== loadSeqRef.current) return;
        setDaily(res.data ?? []);
      } else {
        if (nodes.length === 0) {
          const res = await fetchEvents(undefined, 50);
          if (seq !== loadSeqRef.current) return;
          setEvents(res.data ?? []);
          return;
        }
        const lists = await Promise.all(nodes.map((n) => fetchEvents(n.deviceId, 40)));
        if (seq !== loadSeqRef.current) return;
        const merged = lists
          .flatMap((r) => r.data ?? [])
          .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
          .slice(0, 60);
        setEvents(merged);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof HttpClientError
          ? `加载失败 [${err.apiError.code}]：${err.apiError.message}`
          : '数据加载失败，请检查网络连接',
      );
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetDeviceId, nodeSignature, sensor, subTab, densityKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = (() => {
    if (points.length === 0) {
      return [
        { label: '最新', value: '--', cls: 'text-primary' },
        { label: '最高', value: '--', cls: 'text-warn' },
        { label: '均值', value: '--', cls: 'text-ink' },
        { label: '最低', value: '--', cls: 'text-safe' },
        { label: '样本', value: '0', cls: 'text-secondary' },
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
      { label: '最新', value: `${formatSensorValue(sensor, points[0].value)}${unit}`, cls: 'text-primary' },
      { label: '最高', value: `${formatSensorValue(sensor, max)}${unit}`, cls: 'text-warn' },
      { label: '均值', value: `${avg.toFixed(1)}${unit}`, cls: 'text-ink' },
      { label: '最低', value: `${formatSensorValue(sensor, min)}${unit}`, cls: 'text-safe' },
      { label: '样本', value: String(points.length), cls: 'text-secondary' },
    ];
  })();

  const dailyStats = (() => {
    if (daily.length === 0) {
      return [
        { label: '统计天数', value: '0 天', cls: 'text-primary' },
        { label: '累计样本', value: '0', cls: 'text-secondary' },
        { label: '历史最高', value: '--', cls: 'text-warn' },
        { label: '历史最低', value: '--', cls: 'text-safe' },
      ];
    }
    let samples = 0;
    let high = daily[0].maxValue;
    let low = daily[0].minValue;
    for (const row of daily) {
      samples += row.sampleCount;
      if (row.maxValue > high) high = row.maxValue;
      if (row.minValue < low) low = row.minValue;
    }
    return [
      { label: '统计天数', value: `${daily.length} 天`, cls: 'text-primary' },
      { label: '累计样本', value: String(samples), cls: 'text-secondary' },
      { label: '历史最高', value: formatSensorValue(sensor, high), cls: 'text-warn' },
      { label: '历史最低', value: formatSensorValue(sensor, low), cls: 'text-safe' },
    ];
  })();

  const dailySourceTone = (source: DailyTelemetry['source']): ChipTone =>
    source === 'cold' ? 'safe' : source === 'merged' ? 'primary' : 'muted';
  const dailySourceLabel = (source: DailyTelemetry['source']) =>
    source === 'cold' ? '冷归档' : source === 'merged' ? '冷热合并' : '当日实时';

  const eventTone = (type: string): ChipTone => {
    if (type.includes('ALARM')) return 'critical';
    if (type.includes('COMMAND')) return 'primary';
    if (type.includes('THRESHOLD') || type.includes('PAIR') || type.includes('UNBIND')) return 'warn';
    return 'safe';
  };

  return (
    <div className="page-shell">
      <header className="sticky-header">
        <div className="sticky-head-left">
          <div className="inline-head">
            <h1 className="sticky-title">趋势与审计</h1>
            <HelpTip
              title="可滑动趋势图与冷热分层"
              body={'• 按住曲线左右滑动，可查看任意时刻精确采样值与质量；\n• 支持 15分 / 1小时 / 6小时 / 200点 时间密度切换，断线区段诚实断开虚线连接；\n• 热表默认保留 20 万行明细，超期自动原子加权折算进 daily_telemetry 冷表。'}
              onOpenModal={onOpenModal}
            />
          </div>
          <span className="sticky-sub">
            {instrument?.name ?? '未选择仪器'} · {targetDeviceId || '未绑定'}
          </span>
        </div>

        <div className="sticky-head-right">
          <div className="sticky-seg">
            <button type="button" className={subTab === 'sensor' ? 'is-active' : ''} onClick={() => setSubTab('sensor')}>
              实时
            </button>
            <button type="button" className={subTab === 'daily' ? 'is-active' : ''} onClick={() => setSubTab('daily')}>
              日聚合
            </button>
            <button type="button" className={subTab === 'events' ? 'is-active' : ''} onClick={() => setSubTab('events')}>
              审计
            </button>
          </div>
          <button
            type="button"
            className="btn-circle-icon"
            disabled={loading}
            aria-label="刷新"
            onClick={() => void load()}
          >
            <UiIcon name="refresh" size={16} />
          </button>
        </div>
      </header>

      <div className="page">
        {error && <div className="error-box">{error}</div>}

        {subTab === 'sensor' && (
          <section className="card stack-14">
            <div className="hist-toolbar">
              <div className="sensor-filter-row">
                {SENSOR_KEYS.map((key) => (
                  <button
                    type="button"
                    key={key}
                    className={`btn btn-xs btn-pill ${sensor === key ? 'btn-primary' : 'btn-muted'}`}
                    style={sensor === key ? { backgroundColor: sensorAccent(key) } : undefined}
                    onClick={() => setSensor(key)}
                  >
                    {sensorName(key)}
                  </button>
                ))}
              </div>
              <div className="sticky-seg">
                {DENSITY_OPTIONS.map((opt) => (
                  <button
                    type="button"
                    key={opt.key}
                    className={densityKey === opt.key ? 'is-active' : ''}
                    onClick={() => setDensityKey(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kpi-grid">
              {stats.map((item) => (
                <div className="kpi-card" key={item.label}>
                  <span className="kpi-label">{item.label}</span>
                  <span className={`kpi-val ${item.cls}`}>{item.value}</span>
                </div>
              ))}
            </div>

            <TrendChart points={points} height={225} accentColor={sensorAccent(sensor)} interactive />

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>北京时间</th>
                    <th>采样值</th>
                    <th>质量</th>
                    <th>sampleId</th>
                  </tr>
                </thead>
                <tbody>
                  {points.slice(0, 60).map((point) => (
                    <tr key={`${point.sampleId}-${point.sensorKey}-${point.receivedAt}`}>
                      <td className="text-secondary">{formatBeijingTime(point.receivedAt)}</td>
                      <td className="font-bold">
                        {formatSensorValue(sensor, point.value)} {point.unit}
                      </td>
                      <td>
                        <Chip tone={point.quality === 'ok' ? 'safe' : 'warn'}>{qualityLabel(point.quality)}</Chip>
                      </td>
                      <td className="mono text-quiet">{point.sampleId}</td>
                    </tr>
                  ))}
                  {points.length === 0 && (
                    <tr>
                      <td colSpan={4} className="empty-card">
                        当前时间窗口暂无遥测明细
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {subTab === 'daily' && (
          <section className="card stack-14">
            <div className="sensor-filter-row">
              {SENSOR_KEYS.map((key) => (
                <button
                  type="button"
                  key={key}
                  className={`btn btn-xs btn-pill ${sensor === key ? 'btn-primary' : 'btn-muted'}`}
                  style={sensor === key ? { backgroundColor: sensorAccent(key) } : undefined}
                  onClick={() => setSensor(key)}
                >
                  {sensorName(key)}
                </button>
              ))}
            </div>

            <div className="kpi-grid kpi-grid-4">
              {dailyStats.map((item) => (
                <div className="kpi-card" key={item.label}>
                  <span className="kpi-label">{item.label}</span>
                  <span className={`kpi-val ${item.cls}`}>{item.value}</span>
                </div>
              ))}
            </div>

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>UTC 日期</th>
                    <th>最低</th>
                    <th>均值</th>
                    <th>最高</th>
                    <th>样本数</th>
                    <th>来源</th>
                  </tr>
                </thead>
                <tbody>
                  {daily.map((row) => (
                    <tr key={`${row.day}-${row.sensorKey}`}>
                      <td className="font-bold">{row.day}</td>
                      <td className="text-safe">{formatSensorValue(sensor, row.minValue)}</td>
                      <td className="text-primary font-bold">{row.avgValue.toFixed(1)}</td>
                      <td className="text-warn">{formatSensorValue(sensor, row.maxValue)}</td>
                      <td className="text-secondary">{row.sampleCount}</td>
                      <td>
                        <Chip tone={dailySourceTone(row.source)}>{dailySourceLabel(row.source)}</Chip>
                      </td>
                    </tr>
                  ))}
                  {daily.length === 0 && (
                    <tr>
                      <td colSpan={6} className="empty-card">
                        当前传感器暂无日聚合统计记录
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {subTab === 'events' && (
          <section className="stack-10">
            {events.length === 0 ? (
              <div className="card empty-card">暂无审计事件记录</div>
            ) : (
              events.map((ev) => (
                <article className="card event-card stack-8" key={ev.eventId}>
                  <div className="event-top">
                    <div className="inline-head">
                      <Chip tone={eventTone(ev.eventType)}>{ev.eventType}</Chip>
                      <Chip tone="muted">{ev.actorType}</Chip>
                    </div>
                    <span className="hint-text">{formatBeijingTime(ev.occurredAt)}</span>
                  </div>
                  <p className="event-msg">
                    {ev.message}
                    {ev.deviceId ? ` · 节点 ${ev.deviceId}` : ''}
                  </p>
                  <span className="event-trace mono">traceId: {ev.traceId}</span>
                </article>
              ))
            )}
          </section>
        )}
      </div>
    </div>
  );
}
