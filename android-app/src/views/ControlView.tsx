import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createCommand,
  fetchCommand,
  HttpClientError,
  triggerSimulatedScenario,
  updateAutomationConfig,
  updateControlMode,
} from '../services/httpClient';
import { nodeKindLabel, roleLabel } from '../config';
import { Chip, UiIcon, type UiIconName } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import type {
  CommandUiState,
  DesiredState,
  InstrumentDetail,
  InstrumentNode,
  InstrumentSummary,
  ModalRequest,
} from '../types';

interface MelodyOption {
  id: string;
  label: string;
  cat: 'industrial' | 'classic' | 'edm' | 'pop';
  danger?: boolean;
}

const MELODY_CATEGORIES: Array<{ key: 'industrial' | 'classic' | 'edm' | 'pop'; label: string }> = [
  { key: 'industrial', label: '工业' },
  { key: 'classic', label: '整活' },
  { key: 'edm', label: '电音' },
  { key: 'pop', label: '热歌' },
];

const BUZZER_MELODIES: MelodyOption[] = [
  { id: 'siren_dual', label: '双音警笛', cat: 'industrial', danger: true },
  { id: 'boot_ok', label: '开机和弦', cat: 'industrial' },
  { id: 'resolved', label: '解除确认', cat: 'industrial' },
  { id: 'c4_bomb', label: 'C4 炸弹', cat: 'classic', danger: true },
  { id: 'mario', label: '超级马里奥', cat: 'classic' },
  { id: 'imperial', label: '帝国进行曲', cat: 'classic' },
  { id: 'coffin', label: '黑人抬棺', cat: 'edm' },
  { id: 'faded', label: 'Faded', cat: 'edm' },
  { id: 'megalovania', label: '传说之下', cat: 'edm' },
  { id: 'bad_apple', label: 'Bad Apple', cat: 'edm' },
  { id: 'kanon_rock', label: '摇滚卡农', cat: 'edm' },
  { id: 'guyongzhe', label: '孤勇者', cat: 'pop' },
  { id: 'qifengle', label: '起风了', cat: 'pop' },
  { id: 'qingtian', label: '晴天', cat: 'pop' },
  { id: 'daoxiang', label: '稻香', cat: 'pop' },
];

function ActuatorTile({
  deviceId,
  nodeLabel,
  actuator,
  title,
  subtitle,
  readOnly,
  onRequestModal,
}: {
  deviceId: string;
  nodeLabel: string;
  actuator: string;
  title: string;
  subtitle: string;
  readOnly: boolean;
  onRequestModal: ModalRequest;
}) {
  const [phase, setPhase] = useState<CommandUiState>('idle');
  const [cmdId, setCmdId] = useState('');
  const [message, setMessage] = useState(readOnly ? '只读权限无法下发' : '等待下发');
  const [draft, setDraft] = useState(
    actuator === 'voice_tts'
      ? '警告，仪器正在运行，请保持安全距离！'
      : actuator === 'oled_msg' && nodeLabel.includes('手机')
        ? 'NORMAL RUN'
        : 'LAB SAFE',
  );
  const [showCmdId, setShowCmdId] = useState(false);
  const [copied, setCopied] = useState(false);
  const [melodyCat, setMelodyCat] = useState<'industrial' | 'classic' | 'edm' | 'pop'>('industrial');
  const [selectedMelody, setSelectedMelody] = useState('siren_dual');

  const timerRef = useRef<number | null>(null);
  const disposedRef = useRef(false);
  const actionLabelRef = useRef('');

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const isTextActuator = actuator === 'oled_msg' || actuator === 'voice_tts';
  const isDanger = actuator === 'buzzer' || actuator === 'alarm_strobe';
  const iconName: UiIconName =
    actuator === 'buzzer'
      ? 'bell'
      : actuator === 'alarm_strobe'
        ? 'flashlight'
        : actuator === 'voice_tts'
          ? 'speaker'
          : 'display';
  const iconTone = isDanger ? 'tone-critical' : actuator === 'voice_tts' ? 'tone-sky' : 'tone-primary';

  const pollStatus = useCallback(
    async (id: string, remaining: number) => {
      if (disposedRef.current) return;
      setPhase('pending');
      try {
        const res = await fetchCommand(id);
        if (disposedRef.current) return;
        const detail = res.data;
        if (detail && detail.cmdId === id && detail.deviceId === deviceId && detail.actuatorKey === actuator) {
          if (detail.status === 'succeeded') {
            setPhase('succeeded');
            setMessage(`${actionLabelRef.current} · ${detail.resultMessage || '硬件已确认'}`);
            return;
          }
          if (detail.status === 'failed') {
            setPhase('failed');
            setMessage(detail.resultMessage || '节点执行失败');
            return;
          }
          if (detail.status === 'expired') remaining = 0;
        }
        if (remaining > 1) {
          timerRef.current = window.setTimeout(() => void pollStatus(id, remaining - 1), 1000);
          return;
        }
        setMessage('等待回执超时，可点重试');
      } catch {
        if (disposedRef.current) return;
        setMessage('网络异常，请重试查询');
      }
      setPhase('timeout');
    },
    [actuator, deviceId],
  );

  const send = async (desired: DesiredState, label: string) => {
    if (phase === 'pending' || disposedRef.current || readOnly) return;
    setPhase('pending');
    actionLabelRef.current = label;
    setMessage('正在提交指令…');
    setCmdId('');
    try {
      const res = await createCommand(deviceId, { actuatorKey: actuator, desiredState: desired, ttlSec: 15 });
      if (disposedRef.current) return;
      if (!res.data?.cmdId) throw new Error('未获取指令编号');
      setCmdId(res.data.cmdId);
      setMessage('已入队，等待硬件回执');
      void pollStatus(res.data.cmdId, 15);
    } catch (err) {
      if (disposedRef.current) return;
      setPhase('failed');
      setMessage(err instanceof HttpClientError ? err.apiError.message : '提交失败，请核实节点在线状态');
    }
  };

  const confirm = (on: boolean, melodyOverride?: MelodyOption) => {
    if (readOnly) return;
    const activeMelody =
      melodyOverride ?? BUZZER_MELODIES.find((item) => item.id === selectedMelody) ?? BUZZER_MELODIES[0];
    const label = isTextActuator
      ? draft.trim()
      : actuator === 'buzzer' && on
        ? `播放「${activeMelody.label}」`
        : on
          ? '开启'
          : '关闭';
    const desired: DesiredState = {};
    if (actuator === 'oled_msg') {
      desired.text = label;
    } else if (actuator === 'voice_tts') {
      desired.text = label;
      desired.lang = 'zh-CN';
    } else {
      desired.on = on;
      if (actuator === 'buzzer' && on) {
        desired.duty = 50;
        desired.melody = activeMelody.id;
      }
      if (actuator === 'alarm_strobe') {
        desired.color = '#E11D48';
        desired.torch = on;
      }
    }
    onRequestModal(
      {
        title: '确认下发控制指令',
        message: `${deviceId} (${nodeLabel}) · ${title}\n执行动作：${label}`,
        confirmText: '确认下发',
        cancelText: '取消',
        tone: (isDanger && on && (actuator !== 'buzzer' || Boolean(activeMelody.danger))) ? 'critical' : 'primary',
      },
      () => void send(desired, label),
    );
  };

  const phaseLabel =
    phase === 'succeeded' ? '已回执' : phase === 'failed' ? '失败' : phase === 'timeout' ? '超时' : phase === 'pending' ? '下发中' : '就绪';
  const phaseTone =
    phase === 'succeeded' ? 'safe' : phase === 'failed' ? 'critical' : phase === 'timeout' ? 'warn' : phase === 'pending' ? 'primary' : 'muted';

  const copyCmdId = async () => {
    if (!cmdId) return;
    try {
      await navigator.clipboard.writeText(cmdId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const presets =
    actuator === 'voice_tts'
      ? ['主轴震动偏高请立即核查', '高值仪器校准中请勿靠近', '巡检正常请保持状态']
      : ['LAB SAFE', 'CHECK VIB', 'STOP NOW'];

  return (
    <article className="card ctrl-tile">
      <div className="ctrl-tile-head">
        <span className={`ctrl-icon-badge ${iconTone}`}>
          <UiIcon name={iconName} size={17} />
        </span>
        <div className="ctrl-tile-titles">
          <h3 className="ctrl-tile-title">{title}</h3>
          <span className="ctrl-tile-sub">{subtitle}</span>
        </div>
        <Chip tone={phaseTone}>{phaseLabel}</Chip>
      </div>

      <div className="ctrl-tile-body">
        {isTextActuator ? (
          <>
            <div className="ctrl-inline-input">
              <input
                type="text"
                className="input input-sm"
                maxLength={actuator === 'voice_tts' ? 160 : 32}
                placeholder={actuator === 'voice_tts' ? '输入中文语音喊话内容…' : '输入屏显短文本…'}
                value={draft}
                disabled={readOnly}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={readOnly || phase === 'pending' || !draft.trim()}
                onClick={() => confirm(true)}
              >
                {actuator === 'voice_tts' ? '播报' : '发送'}
              </button>
            </div>
            <div className="ctrl-preset-strip">
              {presets.map((p) => (
                <button
                  type="button"
                  key={p}
                  className="ctrl-preset-chip"
                  disabled={readOnly}
                  onClick={() => setDraft(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="btn-row">
              <button
                type="button"
                className={`btn flex-1 ${isDanger ? 'btn-critical' : 'btn-primary'}`}
                disabled={readOnly || phase === 'pending'}
                onClick={() => confirm(true)}
              >
                {actuator === 'buzzer'
                  ? `播放 · ${(BUZZER_MELODIES.find((m) => m.id === selectedMelody) ?? BUZZER_MELODIES[0]).label}`
                  : '开启警示'}
              </button>
              <button
                type="button"
                className="btn btn-muted flex-1"
                disabled={readOnly || phase === 'pending'}
                onClick={() => confirm(false)}
              >
                {actuator === 'buzzer' ? '静音停止' : '关闭'}
              </button>
            </div>
            {actuator === 'buzzer' && (
              <div className="melody-deck">
                <div className="melody-deck-head">
                  <span className="melody-deck-label">PWM0 曲库 · 15 首</span>
                  <div className="melody-cat-tabs" role="tablist" aria-label="蜂鸣器曲库分类">
                    {MELODY_CATEGORIES.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        className={`melody-cat-btn ${melodyCat === c.key ? 'is-active' : ''}`}
                        onClick={() => setMelodyCat(c.key)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="melody-chip-grid">
                  {BUZZER_MELODIES.filter((m) => m.cat === melodyCat).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`melody-chip ${selectedMelody === m.id ? 'is-selected' : ''} ${m.danger ? 'is-danger' : ''}`}
                      disabled={readOnly || phase === 'pending'}
                      onClick={() => {
                        setSelectedMelody(m.id);
                        confirm(true, m);
                      }}
                    >
                      <UiIcon name={m.danger ? 'bell' : 'speaker'} size={12} />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="ctrl-progress-bars">
              <i className="is-primary" />
              <i className={phase !== 'idle' ? 'is-primary' : ''} />
              <i className={phase !== 'idle' && phase !== 'pending' ? `is-${phaseTone}` : ''} />
            </div>
          </>
        )}
      </div>

      <div className="ctrl-tile-foot">
        <span className={`ctrl-foot-msg tone-text-${phaseTone}`}>{readOnly ? '只读权限无法下发' : message}</span>
        <div className="ctrl-foot-actions">
          {phase === 'timeout' && (
            <button type="button" className="ctrl-mini-pill is-primary" onClick={() => void pollStatus(cmdId, 1)}>
              重试
            </button>
          )}
          {cmdId && (
            <button type="button" className="ctrl-mini-pill" onClick={() => setShowCmdId((v) => !v)}>
              {showCmdId ? '收起ID' : '回执ID'}
            </button>
          )}
        </div>
      </div>

      {showCmdId && cmdId && (
        <button type="button" className="cmd-box" onClick={() => void copyCmdId()}>
          <span className="truncate-line">cmdId: {cmdId}</span>
          {copied && <span className="copied-tag">已复制</span>}
        </button>
      )}
    </article>
  );
}

export function ControlView({
  instrument,
  detail,
  networkOffline,
  onRequestModal,
  onRefreshInstrument,
}: {
  instrument?: InstrumentSummary;
  detail?: InstrumentDetail | null;
  networkOffline: boolean;
  onRequestModal: ModalRequest;
  onRefreshInstrument: () => void;
}) {
  const [busyDevice, setBusyDevice] = useState('');
  const [modeError, setModeError] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoNotice, setAutoNotice] = useState('');

  const nodes = detail?.nodes ?? instrument?.nodes ?? [];
  const envNode = nodes.find((n) => n.nodeKind === 'hi3861');
  const phoneNode = nodes.find((n) => n.nodeKind === 'phone');
  const myRole = detail?.myRole ?? instrument?.myRole ?? 'viewer';
  const isOwner = myRole === 'owner';
  const readOnly = myRole === 'viewer';
  const automation = detail?.automation;

  const patchAutomation = async (
    patch: Parameters<typeof updateAutomationConfig>[1],
    okText: string,
  ) => {
    if (!instrument || !isOwner || autoBusy) return;
    setAutoBusy(true);
    setAutoNotice('');
    try {
      await updateAutomationConfig(instrument.instrumentId, patch);
      setAutoNotice(okText);
      onRefreshInstrument();
    } catch (err) {
      setModeError(err instanceof HttpClientError ? err.apiError.message : '更新智能联动策略失败');
    } finally {
      setAutoBusy(false);
    }
  };

  const runDemoScenario = (
    scenario: 'fire_estop' | 'temp_cooling' | 'impact_collision' | 'night_intrusion' | 'clear_demo',
    label: string,
  ) => {
    if (!instrument || !isOwner || autoBusy) return;
    onRequestModal(
      {
        title: `执行模拟演练：${label}？`,
        message: '该操作将走真实后端规则引擎并向在线硬件下发联动指令（含蜂鸣器/语音/抓拍/数字孪生设施变更），诊断卡片与审计日志均会显式标注「模拟演练」。',
        confirmText: '立即演练',
        cancelText: '取消',
        tone: scenario === 'fire_estop' ? 'critical' : 'primary',
      },
      () => {
        void (async () => {
          setAutoBusy(true);
          setAutoNotice('');
          try {
            await triggerSimulatedScenario(instrument.instrumentId, scenario);
            setAutoNotice(`演练已触发：${label}`);
            onRefreshInstrument();
          } catch (err) {
            setModeError(err instanceof HttpClientError ? err.apiError.message : '演练触发失败');
          } finally {
            setAutoBusy(false);
          }
        })();
      },
    );
  };

  const confirmMode = (node: InstrumentNode, target: 'auto' | 'manual') => {
    if (readOnly || busyDevice || node.controlMode === target) return;
    onRequestModal(
      {
        title: target === 'auto' ? '切换到自动模式？' : '切换到手动模式？',
        message: `${node.deviceId} (${nodeKindLabel(node.nodeKind)}) · ${
          target === 'auto' ? '恢复常规自动联动。' : '暂停常规自动联动。'
        }\n自动模式下手动指令优先 60 秒；危险告警安全联动始终优先。`,
        confirmText: '确认切换',
        cancelText: '取消',
        tone: target === 'manual' ? 'warn' : 'primary',
      },
      () => {
        void (async () => {
          setBusyDevice(node.deviceId);
          setModeError('');
          try {
            await updateControlMode(node.deviceId, target);
            onRefreshInstrument();
          } catch (err) {
            setModeError(err instanceof HttpClientError ? err.apiError.message : '模式切换失败');
          } finally {
            setBusyDevice('');
          }
        })();
      },
    );
  };

  const renderNodeHeader = (node: InstrumentNode, title: string, icon: UiIconName) => (
    <div className="ctrl-node-bar">
      <div className="ctrl-node-left">
        <span className={`ctrl-node-icon ${node.status === 'online' ? 'is-on' : ''}`}>
          <UiIcon name={icon} size={15} />
        </span>
        <div className="ctrl-node-meta">
          <div className="ctrl-node-title-row">
            <strong>{title}</strong>
            <Chip tone={node.status === 'online' ? 'safe' : 'muted'}>
              {node.status === 'online' ? '在线' : '离线'}
            </Chip>
          </div>
          <span className="mono text-secondary truncate-line">{node.deviceId}</span>
        </div>
      </div>

      <div className="ctrl-mode-seg">
        <button
          type="button"
          className={node.controlMode === 'auto' ? 'is-active' : ''}
          disabled={readOnly || networkOffline || busyDevice === node.deviceId}
          onClick={() => confirmMode(node, 'auto')}
        >
          自动
        </button>
        <button
          type="button"
          className={node.controlMode === 'manual' ? 'is-active is-warn' : ''}
          disabled={readOnly || networkOffline || busyDevice === node.deviceId}
          onClick={() => confirmMode(node, 'manual')}
        >
          手动
        </button>
      </div>
    </div>
  );

  return (
    <div className="page-shell">
      <header className="sticky-header">
        <div className="sticky-head-left">
          <div className="inline-head">
            <h1 className="sticky-title">远程控制</h1>
            <HelpTip
              title="五态闭环控制与安全联锁"
              body={'• 每条指令分配唯一 cmdId 并严格经历「就绪 → 下发中 → 硬件已回执 / 失败 / 超时」，杜绝假控制；\n• 已终态指令受数据库行锁保护，网络重传绝不覆写历史成功结果；\n• 自动模式 (AUTO) 下烟雾危急时板端会拒收远程误关（LOCAL_ALARM_ACTIVE）；\n• 手机节点开启声光警报会同步触发后置 LED 闪光灯爆闪与中文警报广播。'}
              onOpenModal={onRequestModal}
            />
          </div>
          <span className="sticky-sub">{instrument?.name ?? '未选择仪器'} · 分区矩阵控制</span>
        </div>
        <div className="sticky-head-right">
          <Chip tone={readOnly ? 'muted' : 'primary'}>{roleLabel(myRole)}</Chip>
          <button
            type="button"
            className="btn-circle-icon"
            disabled={networkOffline}
            aria-label="刷新"
            onClick={onRefreshInstrument}
          >
            <UiIcon name="refresh" size={16} />
          </button>
        </div>
      </header>

      <div className="page">
        {readOnly && detail && (
          <div className="error-box">当前账号在该仪器上为只读权限（Viewer），无法切换模式或下发控制指令。</div>
        )}
        {modeError && <div className="error-box">{modeError}</div>}

        {!instrument || nodes.length === 0 ? (
          <div className="card empty-card">当前仪器尚未绑定任何执行节点，请先在「概览 → 硬件」完成绑定。</div>
        ) : (
          <>
            {envNode && (
              <section className="stack-12">
                {renderNodeHeader(envNode, '机箱环境盒 (Hi3861)', 'radio')}
                <div className="ctrl-grid ctrl-grid-2">
                  <ActuatorTile
                    key={`${envNode.deviceId}:buzzer`}
                    deviceId={envNode.deviceId}
                    nodeLabel="环境盒 Hi3861"
                    actuator="buzzer"
                    title="PWM0 声光蜂鸣器"
                    subtitle="物理蜂鸣告警 · 自动安全联锁"
                    readOnly={readOnly}
                    onRequestModal={onRequestModal}
                  />
                  <ActuatorTile
                    key={`${envNode.deviceId}:oled_msg`}
                    deviceId={envNode.deviceId}
                    nodeLabel="环境盒 Hi3861"
                    actuator="oled_msg"
                    title="0.96 寸 OLED 屏显"
                    subtitle="I2C0 实时刷新板载状态标语"
                    readOnly={readOnly}
                    onRequestModal={onRequestModal}
                  />
                </div>
              </section>
            )}

            {phoneNode && (
              <section className="stack-12">
                {renderNodeHeader(phoneNode, '声振边缘节点 (手机 MEMS)', 'waveform')}
                <div className="ctrl-grid ctrl-grid-3">
                  <ActuatorTile
                    key={`${phoneNode.deviceId}:alarm_strobe`}
                    deviceId={phoneNode.deviceId}
                    nodeLabel="手机声振节点"
                    actuator="alarm_strobe"
                    title="声光 + 闪光灯警报"
                    subtitle="红蓝爆闪 + 后置手电筒 + 警报音"
                    readOnly={readOnly}
                    onRequestModal={onRequestModal}
                  />
                  <ActuatorTile
                    key={`${phoneNode.deviceId}:voice_tts`}
                    deviceId={phoneNode.deviceId}
                    nodeLabel="手机声振节点"
                    actuator="voice_tts"
                    title="现场中文语音喊话 (TTS)"
                    subtitle="大喇叭念出文字 · 自动防啸叫"
                    readOnly={readOnly}
                    onRequestModal={onRequestModal}
                  />
                  <ActuatorTile
                    key={`${phoneNode.deviceId}:oled_msg`}
                    deviceId={phoneNode.deviceId}
                    nodeLabel="手机声振节点"
                    actuator="oled_msg"
                    title="移动端现场警示牌"
                    subtitle="在传感手机主屏置顶显示文字"
                    readOnly={readOnly}
                    onRequestModal={onRequestModal}
                  />
                </div>
              </section>
            )}

            {automation && (
              <section className="card auto-panel stack-12">
                <div className="card-head">
                  <div className="inline-head">
                    <h2 className="card-title-sm">智能故障联动 · 定时作息 · 演练剧本</h2>
                    <HelpTip
                      title="多源自动联动与作息调度"
                      body={'• 仅拥有者 (Owner) 可修改自动化策略与发起演练，操作员/只读成员可查看；\n• P0 烟雾火情永远最高优先级并自动锁止主电闸；\n• 夜间安防开启后（22:00-07:00）静默日常音乐并对异常震动/声响自动抓拍威慑。'}
                      onOpenModal={onRequestModal}
                    />
                  </div>
                  <Chip tone={isOwner ? 'primary' : 'muted'}>{isOwner ? 'Owner 可配置' : '策略只读'}</Chip>
                </div>

                {autoNotice && <div className="gnode-notice is-ok">{autoNotice}</div>}

                <div className="auto-toggle-grid">
                  <button
                    type="button"
                    className={`auto-toggle-pill ${automation.autoLinkageEnabled ? 'is-on' : ''}`}
                    disabled={!isOwner || autoBusy || networkOffline}
                    onClick={() =>
                      void patchAutomation(
                        { autoLinkageEnabled: !automation.autoLinkageEnabled },
                        `多源自动联动已${automation.autoLinkageEnabled ? '关闭' : '开启'}`,
                      )
                    }
                  >
                    <strong>多源自动联动</strong>
                    <span>{automation.autoLinkageEnabled ? '已开启' : '已暂停'}</span>
                  </button>
                  <button
                    type="button"
                    className={`auto-toggle-pill ${automation.nightGuardEnabled ? 'is-on' : ''}`}
                    disabled={!isOwner || autoBusy || networkOffline}
                    onClick={() =>
                      void patchAutomation(
                        { nightGuardEnabled: !automation.nightGuardEnabled },
                        `夜间安防已${automation.nightGuardEnabled ? '关闭' : '开启'}`,
                      )
                    }
                  >
                    <strong>夜间安防 (22-07点)</strong>
                    <span>{automation.nightGuardEnabled ? '已开启' : '已关闭'}</span>
                  </button>
                  <button
                    type="button"
                    className={`auto-toggle-pill ${automation.scheduleEnabled ? 'is-on' : ''}`}
                    disabled={!isOwner || autoBusy || networkOffline}
                    onClick={() =>
                      void patchAutomation(
                        { scheduleEnabled: !automation.scheduleEnabled },
                        `定时曲库作息已${automation.scheduleEnabled ? '关闭' : '开启'}`,
                      )
                    }
                  >
                    <strong>定时曲库作息</strong>
                    <span>{automation.scheduleEnabled ? '已开启' : '已关闭'}</span>
                  </button>
                </div>

                <div className="sched-list">
                  {automation.schedules.map((sch) => (
                    <div key={sch.id} className="sched-row">
                      <div className="sched-meta">
                        <strong>
                          {sch.time} · {sch.name}
                        </strong>
                        <span className="hint-text">
                          曲目：{(BUZZER_MELODIES.find((m) => m.id === sch.melody)?.label ?? sch.melody)}
                          {sch.lightingOn === true ? ' · 开照明' : sch.lightingOn === false ? ' · 关照明' : ''}
                        </span>
                      </div>
                      <div className="sched-controls">
                        {isOwner && (
                          <select
                            className="sched-select"
                            aria-label={`${sch.name} 曲目`}
                            value={sch.melody}
                            disabled={autoBusy || networkOffline}
                            onChange={(e) => {
                              const next = automation.schedules.map((item) =>
                                item.id === sch.id ? { ...item, melody: e.target.value } : item,
                              );
                              void patchAutomation({ schedules: next }, `已更新「${sch.name}」曲目`);
                            }}
                          >
                            {BUZZER_MELODIES.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          className={`btn btn-xs btn-pill ${sch.enabled ? 'btn-tint' : 'btn-muted'}`}
                          disabled={!isOwner || autoBusy || networkOffline}
                          onClick={() => {
                            const next = automation.schedules.map((item) =>
                              item.id === sch.id ? { ...item, enabled: !item.enabled } : item,
                            );
                            void patchAutomation({ schedules: next }, `「${sch.name}」已${sch.enabled ? '停用' : '启用'}`);
                          }}
                        >
                          {sch.enabled ? '启用中' : '已停用'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {isOwner && (
                  <div className="demo-box stack-8">
                    <span className="melody-deck-label">答辩一键演练剧本（走真实硬件联动，日志标注 [模拟演练]）</span>
                    <div className="demo-strip">
                      <button
                        type="button"
                        className="btn btn-critical-soft btn-xs btn-pill"
                        disabled={autoBusy || networkOffline}
                        onClick={() => runDemoScenario('fire_estop', '火情烟雾软急停')}
                      >
                        火情软急停
                      </button>
                      <button
                        type="button"
                        className="btn btn-tint btn-xs btn-pill"
                        disabled={autoBusy || networkOffline}
                        onClick={() => runDemoScenario('temp_cooling', '高温自动开空调')}
                      >
                        高温自动制冷
                      </button>
                      <button
                        type="button"
                        className="btn btn-warn-soft btn-xs btn-pill"
                        disabled={autoBusy || networkOffline}
                        onClick={() => runDemoScenario('impact_collision', '剧烈碰撞抓拍取证')}
                      >
                        碰撞抓拍取证
                      </button>
                      <button
                        type="button"
                        className="btn btn-muted btn-xs btn-pill"
                        disabled={autoBusy || networkOffline}
                        onClick={() => runDemoScenario('night_intrusion', '夜间安防强光威慑')}
                      >
                        夜间安防威慑
                      </button>
                      <button
                        type="button"
                        className="btn btn-safe-soft btn-xs btn-pill"
                        disabled={autoBusy || networkOffline}
                        onClick={() => runDemoScenario('clear_demo', '清除演练恢复正常')}
                      >
                        一键恢复正常
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
