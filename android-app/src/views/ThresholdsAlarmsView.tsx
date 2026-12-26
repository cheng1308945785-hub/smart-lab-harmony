import React, { useCallback, useEffect, useState } from 'react';
import { formatBeijingTime, nodeKindLabel, roleLabel, sensorName } from '../config';
import { ackAlarm, fetchAlarms, fetchThresholds, HttpClientError, resolveAlarm, updateThreshold } from '../services/httpClient';
import { Chip, UiIcon } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import type { Alarm, InstrumentDetail, InstrumentSummary, ModalRequest, Threshold } from '../types';

interface BoundThreshold extends Threshold {
  deviceId: string;
  nodeLabel: string;
}

export function ThresholdsAlarmsView({
  instrument,
  detail,
  rulesFirst,
  onUpdate,
  onOpenModal,
}: {
  instrument?: InstrumentSummary;
  detail?: InstrumentDetail | null;
  rulesFirst: boolean;
  onUpdate: () => void;
  onOpenModal?: ModalRequest;
}) {
  const [thresholds, setThresholds] = useState<BoundThreshold[]>([]);
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editKey, setEditKey] = useState('');
  const [low, setLow] = useState('');
  const [high, setHigh] = useState('');
  const [band, setBand] = useState('');
  const [active, setActive] = useState(true);
  const [validation, setValidation] = useState('');
  const [selectedAlarm, setSelectedAlarm] = useState<Alarm | null>(null);

  const nodes = detail?.nodes ?? instrument?.nodes ?? [];
  const nodeKey = nodes.map((n) => n.deviceId).join(',');
  const myRole = detail?.myRole ?? instrument?.myRole ?? 'viewer';
  const readOnly = myRole === 'viewer';

  const load = useCallback(
    async (nextFilter = filter) => {
      if (nodes.length === 0) {
        setThresholds([]);
        setAlarms([]);
        return;
      }
      setBusy(true);
      setFailed(false);
      try {
        const results = await Promise.all(
          nodes.map(async (node) => {
            const [aRes, tRes] = await Promise.all([
              fetchAlarms(node.deviceId, nextFilter === 'all' ? undefined : nextFilter),
              fetchThresholds(node.deviceId),
            ]);
            const label = nodeKindLabel(node.nodeKind);
            return {
              alarms: aRes.data ?? [],
              thresholds: (tRes.data ?? []).map((t) => ({ ...t, deviceId: node.deviceId, nodeLabel: label })),
            };
          }),
        );
        const mergedAlarms = results
          .flatMap((r) => r.alarms)
          .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
        const mergedThresholds = results.flatMap((r) => r.thresholds);
        setAlarms(mergedAlarms);
        setThresholds(mergedThresholds);
        setSelectedAlarm((prev) =>
          prev ? (mergedAlarms.find((a) => a.alarmId === prev.alarmId) ?? prev) : null,
        );
        onUpdate();
      } catch {
        setMessage('同步失败，请检查服务器连接');
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodeKey, filter],
  );

  useEffect(() => {
    setMessage('');
    setEditKey('');
    setSelectedAlarm(null);
    void load(filter);
  }, [nodeKey, filter, load]);

  const startEdit = (rule: BoundThreshold) => {
    if (readOnly) return;
    setLow(rule.lowValue === null ? '' : String(rule.lowValue));
    setHigh(rule.highValue === null ? '' : String(rule.highValue));
    setBand(String(rule.hysteresis));
    setActive(rule.enabled);
    setValidation('');
    setEditKey(`${rule.deviceId}:${rule.sensorKey}`);
  };

  const saveRule = async (rule: BoundThreshold) => {
    if (readOnly) return;
    const lo = low.trim() ? Number(low) : null;
    const hi = high.trim() ? Number(high) : null;
    const hy = Number(band);
    if (
      (lo !== null && !Number.isFinite(lo)) ||
      (hi !== null && !Number.isFinite(hi)) ||
      !band.trim() ||
      !Number.isFinite(hy) ||
      hy < 0
    ) {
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
      const res = await updateThreshold(rule.deviceId, rule.sensorKey, {
        lowValue: lo,
        highValue: hi,
        hysteresis: hy,
        debounceSamples: rule.debounceSamples,
        cooldownSeconds: rule.cooldownSeconds,
        enabled: active,
      });
      setEditKey('');
      setMessage(`规则已保存 · ${rule.deviceId} v${res.data?.version ?? '--'}`);
      setFailed(false);
      await load();
    } catch (err) {
      setValidation(err instanceof HttpClientError ? err.apiError.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const ack = async (alarmId: number) => {
    if (readOnly) return;
    setBusy(true);
    try {
      await ackAlarm(alarmId);
      setMessage(`告警 #${alarmId} 已确认，首页红标已清除`);
      setFailed(false);
      await load();
    } catch (err) {
      setMessage(err instanceof HttpClientError ? err.apiError.message : '确认失败，请刷新后重试');
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const doResolve = async (alarmId: number) => {
    setBusy(true);
    try {
      await resolveAlarm(alarmId);
      setSelectedAlarm((prev) => (prev?.alarmId === alarmId ? null : prev));
      setMessage(`告警 #${alarmId} 已手动解除`);
      setFailed(false);
      await load();
    } catch (err) {
      setMessage(err instanceof HttpClientError ? err.apiError.message : '解除失败，请刷新后重试');
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const confirmResolve = (alarm: Alarm) => {
    if (readOnly || busy) return;
    if (!onOpenModal) {
      void doResolve(alarm.alarmId);
      return;
    }
    onOpenModal(
      {
        title: `手动解除告警 #${alarm.alarmId}？`,
        message: `${sensorName(alarm.sensorKey)} (${alarm.deviceId})\n解除后告警立即归档为「已恢复」，若节点后续仍持续超限将重新触发。`,
        confirmText: '确认解除',
        cancelText: '取消',
        tone: 'primary',
      },
      () => {
        void doResolve(alarm.alarmId);
      },
    );
  };

  const stateLabel = (state: string) =>
    state === 'open' ? '活跃未处理' : state === 'acked' ? '已确认处置' : state === 'resolved' ? '已自动恢复' : '全部';

  const thresholdRangeText = (alarm: Alarm) => {
    const lo = alarm.thresholdLow ?? null;
    const hi = alarm.thresholdHigh ?? null;
    if (lo === null && hi === null) return '未配置限值';
    if (lo !== null && hi !== null) return `${lo} ~ ${hi}`;
    if (hi !== null) return `上限 ≤ ${hi}`;
    return `下限 ≥ ${lo}`;
  };

  if (!instrument) {
    return (
      <div className="page">
        <h1 className="page-title">告警中心</h1>
        <div className="card empty-card">请先在「概览」页创建或选择一台高值仪器</div>
      </div>
    );
  }

  const rulesSection = (
    <section className="stack-12">
      <div className="inline-head">
        <h2 className="section-title">仪器阈值规则（跨节点聚合）</h2>
        <HelpTip
          title="连续防抖、回差与冷却时间"
          body={'• 连续防抖（debounceSamples）：仅当最近连续 N 次有效读数全部超限时才触发告警，过滤偶发毛刺并自动忽略预热/无效采样；\n• 回差（hysteresis）：读数须回落至「上限 - 回差」以下才自动恢复，防止边界来回抖动；\n• 冷却时间（cooldownSeconds）：告警恢复后冷却期内不重复刷屏；\n• 每次修改版本号递增，设备重连时后端自动下发全部最新阈值。'}
          onOpenModal={onOpenModal}
        />
      </div>
      {thresholds.length === 0 && !busy && !failed && <p className="hint-text">暂无绑定节点或阈值规则</p>}
      {thresholds.map((rule) => {
        const k = `${rule.deviceId}:${rule.sensorKey}`;
        return (
          <article className="card stack-12" key={`${k}-${rule.version}`}>
            <div className="card-head">
              <div className="inline-head">
                <span className={`dot ${rule.enabled ? 'dot-safe' : 'dot-quiet'}`} />
                <span className="card-title">{sensorName(rule.sensorKey)}</span>
                <Chip tone="muted">{rule.nodeLabel}</Chip>
                <Chip tone="muted">v{rule.version}</Chip>
              </div>
              {!readOnly && (
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  disabled={busy || Boolean(editKey)}
                  onClick={() => startEdit(rule)}
                >
                  编辑
                </button>
              )}
            </div>

            <div className="chip-row">
              <Chip tone="primary">下限 {rule.lowValue ?? '—'}</Chip>
              <Chip tone="primary">上限 {rule.highValue ?? '—'}</Chip>
            </div>

            <p className="hint-text">
              {rule.deviceId} · {rule.enabled ? '已启用' : '已停用'} · 回差 {rule.hysteresis}
            </p>

            {editKey === k && (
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
                    onClick={() => setEditKey('')}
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
        );
      })}
    </section>
  );

  const alarmsSection = (
    <section className="stack-12">
      <div className="inline-head">
        <h2 className="section-title">告警记录（{alarms.length}）</h2>
        <Chip tone="primary">
          {filter === 'all' ? '全部' : filter === 'open' ? '活跃' : filter === 'acked' ? '已确认' : '已恢复'}
        </Chip>
      </div>

      {alarms.length === 0 && !failed && (
        <div className="card empty-card">{busy ? '正在同步…' : '当前筛选下暂无告警'}</div>
      )}

      {alarms.map((alarm) => (
        <article
          className={`card stack-10 alarm-card alarm-clickable alarm-${alarm.state}`}
          key={alarm.alarmId}
          onClick={() => setSelectedAlarm(alarm)}
        >
          <div className="card-head">
            <div className="inline-head">
              <span className="card-title">{sensorName(alarm.sensorKey)}</span>
              <Chip tone={alarm.severity === 'critical' ? 'critical' : 'warn'}>
                {alarm.severity.toUpperCase()}
              </Chip>
              <Chip tone="muted">{alarm.deviceId}</Chip>
            </div>
            <div className="inline-head">
              <span className={`alarm-state state-${alarm.state}`}>{stateLabel(alarm.state)}</span>
              <Chip tone="muted">×{alarm.occurrenceCount}</Chip>
            </div>
          </div>
          <p className="alarm-msg">{alarm.message}</p>
          <p className="hint-text tabular-nums">
            触发值 <b>{alarm.triggerValue}</b> · 阈值 {thresholdRangeText(alarm)} · 点击查看详情 ›
          </p>
          <hr className="divider" />
          <div className="alarm-foot">
            <span className="hint-text tabular-nums">最近 {formatBeijingTime(alarm.lastSeenAt)}</span>
            <div className="alarm-foot-actions">
              {alarm.state === 'open' && !readOnly && (
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    void ack(alarm.alarmId);
                  }}
                >
                  确认 Ack
                </button>
              )}
              {(alarm.state === 'open' || alarm.state === 'acked') && !readOnly && (
                <button
                  type="button"
                  className="btn btn-safe-soft btn-sm"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmResolve(alarm);
                  }}
                >
                  手动解除
                </button>
              )}
            </div>
          </div>
        </article>
      ))}
    </section>
  );

  return (
    <div className="page-shell">
      <header className="sticky-header">
        <div className="sticky-head-left">
          <div className="inline-head">
            <h1 className="sticky-title">阈值与告警</h1>
            <HelpTip
              title="连续防抖、回差与冷却时间"
              body={'• 连续防抖：仅当最近连续 N 次有效读数全部超限时才触发告警，过滤偶发毛刺与预热采样；\n• 回差恢复：读数回落至「上限 - 回差」以下才自动恢复；\n• 冷却防刷屏：告警恢复后冷却期内不重复开启同类告警。'}
              onOpenModal={onOpenModal}
            />
          </div>
          <span className="sticky-sub">
            {instrument.name} · {roleLabel(myRole)}
          </span>
        </div>

        <div className="sticky-head-right">
          <div className="sticky-seg">
            {['all', 'open', 'acked', 'resolved'].map((key) => (
              <button
                type="button"
                key={key}
                className={filter === key ? 'is-active' : ''}
                disabled={busy}
                onClick={() => {
                  if (filter !== key) {
                    setFilter(key);
                    setAlarms([]);
                  }
                }}
              >
                {key === 'all' ? '全部' : key === 'open' ? '活跃' : key === 'acked' ? '确认' : '恢复'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn-circle-icon"
            disabled={busy || Boolean(editKey)}
            aria-label="刷新"
            onClick={() => void load()}
          >
            <UiIcon name="refresh" size={16} />
          </button>
        </div>
      </header>

      <div className="page">
        {readOnly && <div className="hint-text">只读权限（Viewer）：可查看告警详情与规则，暂不可修改或确认。</div>}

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

      {selectedAlarm && (
        <div className="modal-backdrop" onClick={() => setSelectedAlarm(null)}>
          <section
            className="modal-card order-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="告警详情"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`modal-pill tone-${selectedAlarm.severity === 'critical' ? 'critical' : 'warn'}`} />
            <div className="card-head">
              <h2 className="modal-title">
                告警详情 #{selectedAlarm.alarmId}
              </h2>
              <Chip tone={selectedAlarm.severity === 'critical' ? 'critical' : 'warn'}>
                {selectedAlarm.severity.toUpperCase()}
              </Chip>
            </div>
            <p className="alarm-msg">{selectedAlarm.message}</p>

            <div className="export-stats">
              <div className="kpi-card">
                <div className="kpi-label">触发值</div>
                <div className="kpi-val text-critical tabular-nums">{selectedAlarm.triggerValue}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">生效阈值区间</div>
                <div className="kpi-val text-primary tabular-nums">{thresholdRangeText(selectedAlarm)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">处置状态</div>
                <div className={`kpi-val state-${selectedAlarm.state}`}>{stateLabel(selectedAlarm.state)}</div>
              </div>
            </div>

            <div className="cred-box">
              <div className="cred-row">
                <span>所属节点</span>
                <strong className="mono">
                  {selectedAlarm.deviceName || nodeKindLabel(selectedAlarm.nodeKind)} ({selectedAlarm.deviceId})
                </strong>
              </div>
              <div className="cred-row">
                <span>传感器 / 阈值版本</span>
                <strong>
                  {sensorName(selectedAlarm.sensorKey)} ({selectedAlarm.sensorKey}) · v{selectedAlarm.thresholdVersion}
                </strong>
              </div>
              <div className="cred-row">
                <span>累计触发次数</span>
                <strong>{selectedAlarm.occurrenceCount} 次</strong>
              </div>
              <div className="cred-row">
                <span>触发样本 sampleId</span>
                <strong className="mono">{selectedAlarm.sampleId || '--'}</strong>
              </div>
              <div className="cred-row">
                <span>首次触发（北京时间）</span>
                <strong className="tabular-nums">{formatBeijingTime(selectedAlarm.openedAt)}</strong>
              </div>
              <div className="cred-row">
                <span>最近持续（北京时间）</span>
                <strong className="tabular-nums">{formatBeijingTime(selectedAlarm.lastSeenAt)}</strong>
              </div>
              {selectedAlarm.closedAt && (
                <div className="cred-row">
                  <span>恢复时间（北京时间）</span>
                  <strong className="tabular-nums">{formatBeijingTime(selectedAlarm.closedAt)}</strong>
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-modal-cancel"
                onClick={() => setSelectedAlarm(null)}
              >
                关闭
              </button>
              {selectedAlarm.state === 'open' && !readOnly && (
                <button
                  type="button"
                  className="btn-modal-confirm tone-primary"
                  disabled={busy}
                  onClick={() => void ack(selectedAlarm.alarmId)}
                >
                  {busy ? '处理中…' : '确认 Ack'}
                </button>
              )}
              {(selectedAlarm.state === 'open' || selectedAlarm.state === 'acked') && !readOnly && (
                <button
                  type="button"
                  className="btn-modal-confirm tone-safe"
                  disabled={busy}
                  onClick={() => confirmResolve(selectedAlarm)}
                >
                  手动解除
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
