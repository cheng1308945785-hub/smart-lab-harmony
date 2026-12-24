import React, { useCallback, useEffect, useState } from 'react';
import { formatBeijingTime, sensorName } from '../config';
import { ackAlarm, fetchAlarms, fetchThresholds, HttpClientError, updateThreshold } from '../services/httpClient';
import { Chip } from '../components/Icons';
import type { Alarm, Threshold } from '../types';

export function ThresholdsAlarmsView({
  deviceId,
  rulesFirst,
  onUpdate,
}: {
  deviceId: string;
  rulesFirst: boolean;
  onUpdate: () => void;
}) {
  const [thresholds, setThresholds] = useState<Threshold[]>([]);
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editSensor, setEditSensor] = useState('');
  const [low, setLow] = useState('');
  const [high, setHigh] = useState('');
  const [band, setBand] = useState('');
  const [active, setActive] = useState(true);
  const [validation, setValidation] = useState('');

  const load = useCallback(
    async (nextFilter = filter) => {
      setBusy(true);
      setFailed(false);
      try {
        const [aRes, tRes] = await Promise.all([
          fetchAlarms(deviceId, nextFilter === 'all' ? undefined : nextFilter),
          fetchThresholds(deviceId),
        ]);
        setAlarms(aRes.data ?? []);
        setThresholds(tRes.data ?? []);
        onUpdate();
      } catch {
        setMessage('同步失败，请检查服务器连接');
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [deviceId, filter, onUpdate],
  );

  useEffect(() => {
    setMessage('');
    setEditSensor('');
    void load(filter);
  }, [deviceId, filter, load]);

  const startEdit = (rule: Threshold) => {
    setLow(rule.lowValue === null ? '' : String(rule.lowValue));
    setHigh(rule.highValue === null ? '' : String(rule.highValue));
    setBand(String(rule.hysteresis));
    setActive(rule.enabled);
    setValidation('');
    setEditSensor(rule.sensorKey);
  };

  const saveRule = async (rule: Threshold) => {
    const lo = low.trim() ? Number(low) : null;
    const hi = high.trim() ? Number(high) : null;
    const hy = Number(band);
    if ((lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi)) || !band.trim() || !Number.isFinite(hy) || hy < 0) {
      setValidation('请输入有效数值，回差不能为负');
      return;
    }
    if (lo !== null && hi !== null && lo >= hi) {
      setValidation('上限必须大于下限');
      return;
    }
    if (active && lo === null && hi === null) {
      setValidation('启用时请至少设置一个限值');
      return;
    }
    setBusy(true);
    setValidation('');
    try {
      const res = await updateThreshold(deviceId, rule.sensorKey, {
        lowValue: lo,
        highValue: hi,
        hysteresis: hy,
        debounceSamples: rule.debounceSamples,
        cooldownSeconds: rule.cooldownSeconds,
        enabled: active,
      });
      setEditSensor('');
      setMessage(`规则已保存 · v${res.data?.version ?? '--'}`);
      setFailed(false);
      await load();
    } catch (err) {
      setValidation(err instanceof HttpClientError ? err.apiError.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const ack = async (alarmId: number) => {
    setBusy(true);
    try {
      await ackAlarm(alarmId);
      setMessage(`告警 #${alarmId} 已确认`);
      setFailed(false);
      await load();
    } catch {
      setMessage('确认失败，请刷新后重试');
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const stateLabel = (state: string) =>
    state === 'open' ? '活跃' : state === 'acked' ? '已确认' : state === 'resolved' ? '已恢复' : '全部';

  const rulesSection = (
    <section className="stack-12">
      <h2 className="section-title">阈值规则</h2>
      {thresholds.length === 0 && !busy && !failed && <p className="hint-text">暂无阈值规则</p>}
      {thresholds.map((rule) => (
        <article className="card stack-12" key={`${rule.sensorKey}-${rule.version}`}>
          <div className="card-head">
            <div className="inline-head">
              <span className={`dot ${rule.enabled ? 'dot-safe' : 'dot-quiet'}`} />
              <span className="card-title">{sensorName(rule.sensorKey)}</span>
              <Chip tone="muted">v{rule.version}</Chip>
            </div>
            <button
              type="button"
              className="btn btn-tint btn-sm"
              disabled={busy || Boolean(editSensor)}
              onClick={() => startEdit(rule)}
            >
              编辑
            </button>
          </div>

          <div className="chip-row">
            <Chip tone="primary">下限 {rule.lowValue ?? '—'}</Chip>
            <Chip tone="primary">上限 {rule.highValue ?? '—'}</Chip>
          </div>

          <p className="hint-text">
            {rule.enabled ? '已启用' : '已停用'} · 回差 {rule.hysteresis}
          </p>

          {editSensor === rule.sensorKey && (
            <div className="rule-editor">
              <label className="field-row">
                <span>下限</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input-white"
                  placeholder="未设置"
                  value={low}
                  disabled={busy}
                  onChange={(e) => setLow(e.target.value)}
                />
              </label>
              <label className="field-row">
                <span>上限</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input-white"
                  placeholder="未设置"
                  value={high}
                  disabled={busy}
                  onChange={(e) => setHigh(e.target.value)}
                />
              </label>
              <label className="field-row">
                <span>回差</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input-white"
                  placeholder="0"
                  value={band}
                  disabled={busy}
                  onChange={(e) => setBand(e.target.value)}
                />
              </label>
              <label className="switch-row">
                <span>启用告警</span>
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={active}
                  disabled={busy}
                  onChange={(e) => setActive(e.target.checked)}
                />
              </label>
              {validation && <div className="error-line">{validation}</div>}
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-tint flex-1"
                  disabled={busy}
                  onClick={() => setEditSensor('')}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary flex-1"
                  disabled={busy}
                  onClick={() => void saveRule(rule)}
                >
                  保存
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
    </section>
  );

  const alarmsSection = (
    <section className="stack-12">
      <div className="segmented-box">
        {['all', 'open', 'acked', 'resolved'].map((key) => (
          <button
            type="button"
            key={key}
            className={filter === key ? 'seg-box-active' : ''}
            disabled={busy}
            onClick={() => {
              if (filter !== key) {
                setFilter(key);
                setAlarms([]);
              }
            }}
          >
            {stateLabel(key)}
          </button>
        ))}
      </div>

      {alarms.length === 0 && !failed && (
        <div className="card empty-card">{busy ? '正在同步…' : '当前筛选下暂无告警'}</div>
      )}

      {alarms.map((alarm) => (
        <article className={`card stack-10 alarm-card alarm-${alarm.state}`} key={alarm.alarmId}>
          <div className="card-head">
            <span className="card-title">{sensorName(alarm.sensorKey)}</span>
            <div className="inline-head">
              <span className={`alarm-state state-${alarm.state}`}>{stateLabel(alarm.state)}</span>
              <Chip tone="muted">×{alarm.occurrenceCount}</Chip>
            </div>
          </div>
          <p className="alarm-msg">{alarm.message}</p>
          <p className="hint-text">
            {alarm.severity.toUpperCase()} · 触发值 {alarm.triggerValue}
          </p>
          <hr className="divider" />
          <p className="hint-text">首次 {formatBeijingTime(alarm.openedAt)}</p>
          <p className="hint-text">最近 {formatBeijingTime(alarm.lastSeenAt)}</p>
          {alarm.closedAt && <p className="hint-text">恢复 {formatBeijingTime(alarm.closedAt)}</p>}
          {alarm.state === 'open' && (
            <div>
              <button
                type="button"
                className="btn btn-tint"
                disabled={busy}
                onClick={() => void ack(alarm.alarmId)}
              >
                确认 Ack
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  );

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">告警中心</h1>
          <p className="hint-text">{deviceId} · 北京时间</p>
        </div>
        <button
          type="button"
          className="btn btn-tint"
          disabled={busy || Boolean(editSensor)}
          onClick={() => void load()}
        >
          刷新
        </button>
      </div>

      {message && (
        <div>
          <Chip tone={failed ? 'critical' : 'safe'}>{message}</Chip>
        </div>
      )}

      <div className={`two-col alarms-split ${rulesFirst ? 'rules-first' : ''}`}>
        <div className="col-rules">{rulesSection}</div>
        <div className="col-alarms">{alarmsSection}</div>
      </div>
    </div>
  );
}
