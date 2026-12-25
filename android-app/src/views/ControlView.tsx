import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createCommand, fetchCommand, HttpClientError, updateControlMode } from '../services/httpClient';
import { nodeKindLabel, roleLabel } from '../config';
import { Chip } from '../components/Icons';
import { HelpTip } from '../components/HelpTip';
import type {
  CommandUiState,
  DesiredState,
  InstrumentDetail,
  InstrumentNode,
  InstrumentSummary,
  ModalRequest,
} from '../types';

function ActuatorCard({
  deviceId,
  nodeLabel,
  actuator,
  title,
  readOnly,
  onRequestModal,
}: {
  deviceId: string;
  nodeLabel: string;
  actuator: string;
  title: string;
  readOnly: boolean;
  onRequestModal: ModalRequest;
}) {
  const [phase, setPhase] = useState<CommandUiState>('idle');
  const [cmdId, setCmdId] = useState('');
  const [message, setMessage] = useState(readOnly ? '只读权限（Viewer）无法下发控制' : '等待操作');
  const [draft, setDraft] = useState(
    actuator === 'voice_tts'
      ? '警告，仪器正在运行，请保持安全距离！'
      : actuator === 'oled_msg' && nodeLabel.includes('手机')
        ? 'NORMAL RUN'
        : 'LAB SAFE',
  );
  const [copied, setCopied] = useState(false);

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

  const pollStatus = useCallback(
    async (id: string, remaining: number) => {
      if (disposedRef.current) return;
      setPhase('pending');
      try {
        const res = await fetchCommand(id);
        if (disposedRef.current) return;
        const detail = res.data;
        if (
          detail &&
          detail.cmdId === id &&
          detail.deviceId === deviceId &&
          detail.actuatorKey === actuator
        ) {
          if (detail.status === 'succeeded') {
            setPhase('succeeded');
            setMessage(`${actionLabelRef.current} · ${detail.resultMessage || '节点已确认'}`);
            return;
          }
          if (detail.status === 'failed') {
            setPhase('failed');
            setMessage(detail.resultMessage || '节点执行失败');
            return;
          }
          if (detail.status === 'expired') {
            remaining = 0;
          }
        }
        if (remaining > 1) {
          timerRef.current = window.setTimeout(() => {
            void pollStatus(id, remaining - 1);
          }, 1000);
          return;
        }
        setMessage('未收到最终回执，可刷新原指令状态');
      } catch {
        if (disposedRef.current) return;
        setMessage('暂时无法查询回执，请刷新状态');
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
      setMessage('已入队，等待节点回执');
      void pollStatus(res.data.cmdId, 15);
    } catch (err) {
      if (disposedRef.current) return;
      setPhase('failed');
      setMessage(err instanceof HttpClientError ? err.apiError.message : '未获取指令编号，请核实节点在线状态');
    }
  };

  const confirm = (on: boolean) => {
    if (readOnly) return;
    const isTextActuator = actuator === 'oled_msg' || actuator === 'voice_tts';
    const label = isTextActuator ? draft.trim() : on ? '开启' : '关闭';
    const desired: DesiredState = {};
    if (actuator === 'oled_msg') {
      desired.text = label;
    } else if (actuator === 'voice_tts') {
      desired.text = label;
      desired.lang = 'zh-CN';
    } else {
      desired.on = on;
      if (actuator === 'alarm_strobe') {
        desired.color = '#E11D48';
        desired.torch = on;
      }
      if (actuator === 'rgb') desired.color = '#22C55E';
    }
    onRequestModal(
      {
        title: '确认下发指令',
        message: `${deviceId} (${nodeLabel}) · ${title}\n${label}`,
        confirmText: '确认下发',
        cancelText: '取消',
        tone: (actuator === 'buzzer' || actuator === 'alarm_strobe') && on ? 'critical' : 'primary',
      },
      () => {
        void send(desired, label);
      },
    );
  };

  const phaseTone =
    phase === 'succeeded'
      ? 'safe'
      : phase === 'failed'
        ? 'critical'
        : phase === 'timeout'
          ? 'warn'
          : phase === 'pending'
            ? 'primary'
            : 'muted';
  const phaseLabel =
    phase === 'succeeded'
      ? '已回执'
      : phase === 'failed'
        ? '失败'
        : phase === 'timeout'
          ? '超时待查'
          : phase === 'pending'
            ? '下发中'
            : '就绪';

  const copyCmdId = async () => {
    if (!cmdId) return;
    try {
      await navigator.clipboard.writeText(cmdId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <article className="card stack-16">
      <div className="card-head">
        <div>
          <h2 className="card-title">{title}</h2>
          <div className="hint-text">
            {nodeLabel} · <span className="mono">{deviceId}</span>
          </div>
        </div>
        <Chip tone={phaseTone}>{phaseLabel}</Chip>
      </div>

      {actuator === 'oled_msg' || actuator === 'voice_tts' ? (
        <>
          <input
            type="text"
            className="input"
            maxLength={actuator === 'voice_tts' ? 160 : 32}
            disabled={readOnly}
            placeholder={actuator === 'voice_tts' ? '输入要现场大喇叭念出的中文内容' : '输入屏显警示短文本'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="chip-row">
            {(actuator === 'voice_tts'
              ? ['警告，主轴震动偏高请立即核查', '高值仪器校准中，请勿靠近', '巡检正常，运行状态良好']
              : ['LAB SAFE', 'CHECK VIB', 'STOP MACHINE']
            ).map((preset) => (
              <button
                type="button"
                key={preset}
                disabled={readOnly}
                className="btn btn-preset-sm"
                onClick={() => setDraft(preset)}
              >
                {preset.length > 14 ? `${preset.slice(0, 12)}…` : preset}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary full"
            disabled={readOnly || phase === 'pending' || draft.trim().length === 0}
            onClick={() => confirm(true)}
          >
            {actuator === 'voice_tts' ? '🗣️ 下发现场中文语音播报' : '下发屏显文本'}
          </button>
        </>
      ) : (
        <div className="btn-row">
          <button
            type="button"
            className={`btn ${actuator === 'buzzer' || actuator === 'alarm_strobe' ? 'btn-critical' : 'btn-primary'} flex-1`}
            disabled={readOnly || phase === 'pending'}
            onClick={() => confirm(true)}
          >
            开启
          </button>
          <button
            type="button"
            className="btn btn-tint flex-1"
            disabled={readOnly || phase === 'pending'}
            onClick={() => confirm(false)}
          >
            关闭
          </button>
        </div>
      )}

      <div className="step-track">
        <div className="step-item active-primary">
          <div className="step-bar" />
          <span>就绪</span>
        </div>
        <div className={`step-item ${phase !== 'idle' ? 'active-primary' : ''}`}>
          <div className="step-bar" />
          <span>下发中</span>
        </div>
        <div className={`step-item ${phase !== 'idle' && phase !== 'pending' ? `active-${phaseTone}` : ''}`}>
          <div className="step-bar" />
          <span>{phase === 'failed' || phase === 'timeout' ? phaseLabel : '硬件已回执'}</span>
        </div>
      </div>

      <div className={`phase-msg tone-text-${phaseTone}`}>{message}</div>

      <button type="button" className="cmd-box" onClick={() => void copyCmdId()} title="点击复制 cmdId">
        <span>cmdId  {cmdId || '—'}</span>
        {copied && <span className="copied-tag">已复制</span>}
      </button>

      {phase === 'timeout' && cmdId && (
        <button type="button" className="btn btn-tint" onClick={() => void pollStatus(cmdId, 1)}>
          刷新状态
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

  const nodes: InstrumentNode[] = detail?.nodes ?? instrument?.nodes ?? [];
  const myRole = detail?.myRole ?? instrument?.myRole ?? 'viewer';
  const readOnly = myRole === 'viewer';
  const envNode = nodes.find((n) => n.nodeKind === 'hi3861');
  const phoneNode = nodes.find((n) => n.nodeKind === 'phone');

  const saveMode = async (node: InstrumentNode, target: string) => {
    if (busyDevice || readOnly) return;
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
  };

  const confirmMode = (node: InstrumentNode, target: string) => {
    if (readOnly || busyDevice || node.controlMode === target) return;
    onRequestModal(
      {
        title: target === 'auto' ? '切换到自动模式？' : '切换到手动模式？',
        message:
          `${node.deviceId} (${nodeKindLabel(node.nodeKind)}) · ${target === 'auto' ? '恢复常规自动联动。' : '暂停常规自动联动。'}\n` +
          '自动模式下手动指令优先 60 秒；烟雾/危险告警安全联动始终优先。',
        confirmText: '确认切换',
        cancelText: '取消',
        tone: target === 'manual' ? 'warn' : 'primary',
      },
      () => {
        void saveMode(node, target);
      },
    );
  };

  if (!instrument) {
    return (
      <div className="page">
        <h1 className="page-title">远程控制</h1>
        <div className="card empty-card">请先在「概览」页创建或选择一台高值仪器</div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="inline-head">
            <h1 className="page-title">远程控制</h1>
            <HelpTip
              title="五态闭环控制与 AUTO/MANUAL 说明"
              body={'• 每条指令分配唯一 cmdId 并严格经历「就绪 → 下发中 → 硬件已回执 / 失败 / 超时」，杜绝“点亮界面即默认成功”的假控制；\n• 已终态指令受数据库行锁保护，网络重传绝不会覆写历史成功结果；\n• 自动模式 (AUTO) 下支持边缘安全联锁，烟雾危急时板端会拒收远程误关（LOCAL_ALARM_ACTIVE）；\n• 手机节点开启声光警报会同步驱动后置 LED 闪光灯爆闪与中文警报语音。'}
              onOpenModal={onRequestModal}
            />
          </div>
          <p className="hint-text">{instrument.name} · 按节点路由执行器指令</p>
        </div>
        <Chip tone={readOnly ? 'muted' : 'primary'}>{roleLabel(myRole)}</Chip>
      </div>

      {readOnly && (
        <div className="error-line">当前账号在该仪器上为只读权限（Viewer），仅可查看状态，不能切换模式或下发指令。</div>
      )}

      {nodes.length === 0 ? (
        <div className="card empty-card">该仪器尚未绑定任何硬件/手机传感节点，请先在「概览」页完成绑定。</div>
      ) : (
        <>
          <div className="two-col">
            {nodes.map((node) => (
              <article className="card stack-12" key={node.deviceId}>
                <div className="card-head">
                  <div>
                    <h2 className="card-title">{nodeKindLabel(node.nodeKind)} · 控制模式</h2>
                    <div className="hint-text mono">{node.deviceId}</div>
                  </div>
                  <Chip tone={node.status === 'online' ? 'safe' : 'muted'}>
                    {node.status === 'online' ? '在线' : '离线'}
                  </Chip>
                </div>

                <div className="segmented-pill">
                  <button
                    type="button"
                    className={node.controlMode === 'auto' ? 'seg-active' : ''}
                    disabled={readOnly || networkOffline || busyDevice === node.deviceId}
                    onClick={() => confirmMode(node, 'auto')}
                  >
                    自动模式 (AUTO)
                  </button>
                  <button
                    type="button"
                    className={node.controlMode === 'manual' ? 'seg-active' : ''}
                    disabled={readOnly || networkOffline || busyDevice === node.deviceId}
                    onClick={() => confirmMode(node, 'manual')}
                  >
                    手动模式 (MANUAL)
                  </button>
                </div>
              </article>
            ))}
          </div>

          {modeError && <div className="error-line">{modeError}</div>}

          <p className="hint-text">仅在收到目标节点真实回执后显示指令成功</p>

          <div className="two-col">
            {envNode && (
              <>
                <ActuatorCard
                  key={`${envNode.deviceId}:buzzer`}
                  deviceId={envNode.deviceId}
                  nodeLabel="环境盒 Hi3861"
                  actuator="buzzer"
                  title="PWM0 声光蜂鸣器"
                  readOnly={readOnly}
                  onRequestModal={onRequestModal}
                />
                <ActuatorCard
                  key={`${envNode.deviceId}:oled_msg`}
                  deviceId={envNode.deviceId}
                  nodeLabel="环境盒 Hi3861"
                  actuator="oled_msg"
                  title="I2C0 0.96寸 OLED 屏显"
                  readOnly={readOnly}
                  onRequestModal={onRequestModal}
                />
              </>
            )}

            {phoneNode && (
              <>
                <ActuatorCard
                  key={`${phoneNode.deviceId}:alarm_strobe`}
                  deviceId={phoneNode.deviceId}
                  nodeLabel="手机声振节点"
                  actuator="alarm_strobe"
                  title="🔦 声光 + 后置闪光灯停机警报"
                  readOnly={readOnly}
                  onRequestModal={onRequestModal}
                />
                <ActuatorCard
                  key={`${phoneNode.deviceId}:voice_tts`}
                  deviceId={phoneNode.deviceId}
                  nodeLabel="手机声振节点"
                  actuator="voice_tts"
                  title="🗣️ 远程中文语音喊话广播 (TTS)"
                  readOnly={readOnly}
                  onRequestModal={onRequestModal}
                />
                <ActuatorCard
                  key={`${phoneNode.deviceId}:oled_msg`}
                  deviceId={phoneNode.deviceId}
                  nodeLabel="手机声振节点"
                  actuator="oled_msg"
                  title="移动端现场警示牌文字"
                  readOnly={readOnly}
                  onRequestModal={onRequestModal}
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
