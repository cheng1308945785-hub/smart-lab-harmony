import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatBeijingTime, formatSensorValue, qualityLabel, sensorName } from '../config';
import { fetchDailyTelemetry, fetchEvents, fetchHistory, HttpClientError } from '../services/httpClient';
import { Chip, type ChipTone } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import { TrendChart } from '../components/TrendChart';
import type { DailyTelemetry, EventLog, InstrumentDetail, InstrumentSummary, ModalRequest, TelemetryPoint } from '../types';

const SENSOR_KEYS = ['temp', 'humi', 'smoke', 'vib', 'noise'];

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
        const res = await fetchHistory(targetDeviceId, sensor, 60);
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
  }, [targetDeviceId, nodeSignature, sensor, subTab]);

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
      { label: '最新读数', value: `${formatSensorValue(sensor, points[0].value)} ${unit}`, cls: 'text-primary' },
      { label: '区间最高', value: `${formatSensorValue(sensor, max)} ${unit}`, cls: 'text-warn' },
      { label: '区间均值', value: `${avg.toFixed(1)} ${unit}`, cls: 'text-ink' },
      { label: '区间最低', value: `${formatSensorValue(sensor, min)} ${unit}`, cls: 'text-safe' },
      { label: '样本条数', value: `${points.length}`, cls: 'text-secondary' },
    ];
  })();

  const dailyStats = (() => {
    let totalSamples = 0;
    let highest = 0;
    let lowest = 0;
    if (daily.length > 0) {
      highest = daily[0].maxValue;
      lowest = daily[0].minValue;
      for (const row of daily) {
        totalSamples += row.sampleCount;
        if (row.maxValue > highest) highest = row.maxValue;
        if (row.minValue < lowest) lowest = row.minValue;
      }
    }
    return [
      { label: '统计天数', value: `${daily.length} 天`, cls: 'text-primary' },
      { label: '累计样本', value: `${totalSamples}`, cls: 'text-secondary' },
      { label: '历史最高', value: daily.length > 0 ? formatSensorValue(sensor, highest) : '--', cls: 'text-warn' },
      { label: '历史最低', value: daily.length > 0 ? formatSensorValue(sensor, lowest) : '--', cls: 'text-safe' },
    ];
  })();

  const dailySourceLabel = (source: DailyTelemetry['source']) =>
    source === 'cold' ? '冷归档' : source === 'merged' ? '冷热合并' : '当日实时';

  const dailySourceTone = (source: DailyTelemetry['source']): ChipTone =>
    source === 'cold' ? 'safe' : source === 'merged' ? 'primary' : 'muted';

  const eventTone = (eventType: string): ChipTone => {
    if (eventType.includes('ALARM')) return 'critical';
    if (eventType.includes('COMMAND')) return 'primary';
    if (eventType.includes('THRESHOLD') || eventType.includes('PAIR') || eventType.includes('UNBIND')) return 'warn';
    return 'safe';
  };

  const sensorFilterRow = (
    <div className="sensor-filter-row">
      {SENSOR_KEYS.map((key) => (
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
  );

  if (!instrument) {
    return (
      <div className="page">
        <h1 className="page-title">趋势与审计</h1>
        <div className="card empty-card">请先在「概览」页创建或选择一台高值仪器</div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="inline-head">
            <h1 className="page-title">趋势与审计</h1>
            <HelpTip
              title="真实时间戳曲线与冷热分层存储"
              body={'• 实时曲线按真实毫秒时间戳比例绘制横轴，设备中途断线会如实断开并用虚线标出断档；\n• 热表默认最多保留 20 万行高频明细（超 7 天或超上限自动按 500 行分批原子加权折叠进 daily_telemetry 冷表）；\n• 「冷数据日趋势」支持单快照无缝合并历史冷归档与当日实时热数据。'}
              onOpenModal={onOpenModal}
            />
          </div>
          <p className="hint-text">
            {instrument.name} · 节点 {targetDeviceId || '未绑定'} · MySQL 8.0 热表 + 冷日聚合
          </p>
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
          实时趋势
        </button>
        <button
          type="button"
          className={subTab === 'daily' ? 'seg-box-active' : ''}
          onClick={() => setSubTab('daily')}
        >
          冷数据日趋势
        </button>
        <button
          type="button"
          className={subTab === 'events' ? 'seg-box-active' : ''}
          onClick={() => setSubTab('events')}
        >
          审计日志
        </button>
      </div>

      {error && <div className="error-box">{error}</div>}

      {subTab === 'sensor' ? (
        <article className="card stack-16">
          {sensorFilterRow}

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
      ) : subTab === 'daily' ? (
        <article className="card stack-16">
          {sensorFilterRow}
          <p className="hint-text">
            热表超过 7 天或 5 万行时自动原子折算入 daily_telemetry 冷表，此处展示冷热精准加权日统计。
          </p>

          <div className="kpi-grid">
            {dailyStats.map((cell) => (
              <div className="kpi-card" key={cell.label}>
                <div className="kpi-label">{cell.label}</div>
                <div className={`kpi-val ${cell.cls}`}>{cell.value}</div>
              </div>
            ))}
          </div>

          {daily.length === 0 ? (
            <div className="empty-card">当前传感器暂无日聚合统计记录</div>
          ) : (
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
                </tbody>
              </table>
            </div>
          )}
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
                  {ev.deviceId ? ` · 节点 ${ev.deviceId}` : ''}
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
