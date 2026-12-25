import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createCommand, fetchCommand, fetchDevice, HttpClientError, updateControlMode } from '../services/httpClient';
import { Chip } from '../components/Icons';
import type { CommandUiState, DesiredState, ModalRequest } from '../types';

function ActuatorCard({
  deviceId,
  actuator,
  title,
  nativeBoard,
  onRequestModal,
}: {
  deviceId: string;
  actuator: string;
  title: string;
  nativeBoard: boolean;
  onRequestModal: ModalRequest;
}) {
  const [phase, setPhase] = useState<CommandUiState>('idle');
  const [cmdId, setCmdId] = useState('');
  const [message, setMessage] = useState('等待操作');
  const [draft, setDraft] = useState('LAB SAFE');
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
            setMessage(`${actionLabelRef.current} · ${detail.resultMessage || '板端已确认'}`);
            return;
          }
          if (detail.status === 'failed') {
            setPhase('failed');
            setMessage(detail.resultMessage || '板端执行失败');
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
    if (phase === 'pending' || disposedRef.current) return;
    setPhase('pending');
    actionLabelRef.current = label;
    setMessage('正在提交指令…');
    setCmdId('');
    try {
      const res = await createCommand(deviceId, { actuatorKey: actuator, desiredState: desired, ttlSec: 15 });
      if (disposedRef.current) return;
      if (!res.data?.cmdId) throw new Error('未获取指令编号');
      setCmdId(res.data.cmdId);
      setMessage('已入队，等待板端回执');
      void pollStatus(res.data.cmdId, 15);
    } catch (err) {
      if (disposedRef.current) return;
      setPhase('failed');
      setMessage(err instanceof HttpClientError ? err.apiError.message : '未获取指令编号，请核实设备状态');
    }
  };

  const confirm = (on: boolean) => {
    const label = actuator === 'oled_msg' ? draft.trim() : on ? '开启' : '关闭';
    const desired: DesiredState = {};
    if (actuator === 'oled_msg') {
      desired.text = label;
    } else {
      desired.on = on;
      if (actuator === 'rgb') desired.color = '#22C55E';
    }
    onRequestModal(
      {
        title: '确认下发指令',
        message: `${deviceId} · ${title}\n${label}`,
        confirmText: '确认下发',
        cancelText: '取消',
        tone: actuator === 'buzzer' && on ? 'critical' : 'primary',
      },
      () => {
        void send(desired, label);
      },
    );
  };

  const phaseTone =
    phase === 'succeeded' ? 'safe' : phase === 'failed' ? 'critical' : phase === 'timeout' ? 'warn' : phase === 'pending' ? 'primary' : 'muted';
  const phaseLabel =
    phase === 'succeeded' ? '已回执' : phase === 'failed' ? '失败' : phase === 'timeout' ? '超时待查' : phase === 'pending' ? '下发中' : '就绪';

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
        <h2 className="card-title">{title}</h2>
        <div className="chip-row">
          <Chip tone={nativeBoard ? 'primary' : 'muted'}>{nativeBoard ? '板载' : '非板载'}</Chip>
          <Chip tone={phaseTone}>{phaseLabel}</Chip>
        </div>
      </div>

      {actuator === 'oled_msg' ? (
        <>
          <input
            type="text"
            className="input"
            maxLength={32}
            placeholder="输入屏显短文本"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="chip-row">
            {(title.includes('终端') ? ['NORMAL RUN', 'CHECK VIB', 'STOP MACHINE'] : ['LAB SAFE', 'CHECK VIB', 'STOP MACHINE']).map((preset) => (
              <button
                type="button"
                key={preset}
                className="btn btn-preset-sm"
                onClick={() => setDraft(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary full"
            disabled={phase === 'pending' || draft.trim().length === 0}
            onClick={() => confirm(true)}
          >
            发送至 OLED
          </button>
        </>
      ) : (
        <div className="btn-row">
          <button
            type="button"
            className={`btn ${actuator === 'buzzer' || actuator === 'alarm_strobe' ? 'btn-critical' : 'btn-primary'} flex-1`}
            disabled={phase === 'pending'}
            onClick={() => confirm(true)}
          >
            开启
          </button>
          <button
            type="button"
            className="btn btn-tint flex-1"
            disabled={phase === 'pending'}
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
  deviceId,
  networkOffline,
  onRequestModal,
}: {
  deviceId: string;
  networkOffline: boolean;
  onRequestModal: ModalRequest;
}) {
  const [mode, setMode] = useState('');
  const [profile, setProfile] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const disposedRef = useRef(false);

  const loadMode = useCallback(async () => {
    if (networkOffline) return;
    setBusy(true);
    try {
      const res = await fetchDevice(deviceId);
      if (disposedRef.current) return;
      const dev = res.data;
      if (!dev || dev.deviceId !== deviceId) throw new Error();
      setProfile(dev.boardProfile);
      setMode(dev.controlMode);
      setError('');
    } catch {
      if (!disposedRef.current) setError('无法读取设备模式');
    } finally {
      if (!disposedRef.current) setBusy(false);
    }
  }, [deviceId, networkOffline]);

  useEffect(() => {
    disposedRef.current = false;
    void loadMode();
    return () => {
      disposedRef.current = true;
    };
  }, [loadMode]);

  const saveMode = async (target: string) => {
    if (busy || disposedRef.current) return;
    setBusy(true);
    setError('');
    try {
      const res = await updateControlMode(deviceId, target);
      if (disposedRef.current) return;
      if (!res.data || res.data.controlMode !== target) throw new Error();
      setMode(target);
    } catch (err) {
      setMode('');
      setError(err instanceof HttpClientError ? err.apiError.message : '切换结果未确认，请重新读取');
    } finally {
      if (!disposedRef.current) setBusy(false);
    }
  };

  const confirmMode = (target: string) => {
    if (busy || target === mode || !mode) return;
    onRequestModal(
      {
        title: target === 'auto' ? '切换到自动模式？' : '切换到手动模式？',
        message:
          `${deviceId} · ${target === 'auto' ? '恢复常规自动联动。' : '暂停常规自动联动。'}\n` +
          '自动模式下，手动指令优先 60 秒。烟雾达到危险阈值时，安全联动始终优先。',
        confirmText: '确认切换',
        cancelText: '取消',
        tone: target === 'manual' ? 'warn' : 'primary',
      },
      () => {
        void saveMode(target);
      },
    );
  };

  const isMobile = profile === 'MOBILE';
  const isColorful = profile === 'COLORFUL';
  const actuators = isMobile ? ['alarm_strobe', 'oled_msg', 'buzzer'] : isColorful ? ['rgb', 'buzzer', 'oled_msg'] : ['buzzer', 'oled_msg', 'rgb'];
  const actuatorTitle = (key: string) =>
    key === 'alarm_strobe' ? '移动端声光震动警报' : key === 'oled_msg' && isMobile ? '终端屏显警示牌' : key === 'rgb' ? 'PWM 三色指示灯' : key === 'buzzer' ? 'PWM0 声光蜂鸣器' : 'I2C0 0.96寸屏显';

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">远程控制</h1>
        <Chip tone="primary">{deviceId}</Chip>
      </div>

      <article className="card stack-12">
        <div className="card-head">
          <h2 className="card-title">控制模式</h2>
          {busy ? (
            <span className="spinner" aria-label="同步中" />
          ) : error ? (
            <button type="button" className="btn btn-tint btn-sm" onClick={() => void loadMode()}>
              重新读取
            </button>
          ) : (
            <Chip tone="muted">{profile || '待同步'}</Chip>
          )}
        </div>

        <div className="segmented-pill">
          <button
            type="button"
            className={mode === 'auto' ? 'seg-active' : ''}
            disabled={busy || networkOffline || !mode}
            onClick={() => confirmMode('auto')}
          >
            自动模式 (AUTO)
          </button>
          <button
            type="button"
            className={mode === 'manual' ? 'seg-active' : ''}
            disabled={busy || networkOffline || !mode}
            onClick={() => confirmMode('manual')}
          >
            手动模式 (MANUAL)
          </button>
        </div>

        <p className="hint-text">自动模式下，手动指令优先 60 秒。危险烟雾告警在两种模式下均可抢占控制。</p>
        {error && <div className="error-line">{error}</div>}
      </article>

      <p className="hint-text">仅在收到开发板真实回执后显示指令成功</p>

      <div className="two-col">
        {actuators.map((key) => (
          <ActuatorCard
            key={`${deviceId}:${key}`}
            deviceId={deviceId}
            actuator={key}
            title={actuatorTitle(key)}
            nativeBoard={isMobile ? key !== 'rgb' : isColorful === (key === 'rgb')}
            onRequestModal={onRequestModal}
          />
        ))}
      </div>
    </div>
  );
}
