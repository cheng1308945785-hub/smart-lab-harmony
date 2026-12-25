import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatBeijingTime, getNodeConfig, getServerUrl, setNodeConfig, type NodeConfig } from '../config';
import {
  HttpClientError,
  postCommandResult,
  postDeviceTelemetry,
  pullPendingCommands,
  type DeviceCommandResultPayload,
  type DeviceTelemetryReading,
} from '../services/httpClient';
import { Chip } from '../components/Icons';
import { ServerPanel } from './LoginView';

type NodeCommand = {
  cmdId: string;
  actuatorKey: string;
  desiredState?: { on?: boolean; color?: string; text?: string };
};

const uuid = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4000-8000-${Math.random().toString(16).slice(2, 14)}`;

export function SensorNodeView({ onExit }: { onExit: () => void }) {
  const [config, setConfig] = useState<NodeConfig>(() => getNodeConfig());
  const [running, setRunning] = useState(false);
  const [networkError, setNetworkError] = useState('');
  const [motionSeen, setMotionSeen] = useState(false);
  const [micStatus, setMicStatus] = useState<'ready' | 'prompt' | 'denied'>('prompt');
  const [vib, setVib] = useState(0);
  const [vibPeak, setVibPeak] = useState(0);
  const [noise, setNoise] = useState(32);
  const [noisePeak, setNoisePeak] = useState(32);
  const [remoteText, setRemoteText] = useState('INSTRUMENT NORMAL');
  const [strobe, setStrobe] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [bootId] = useState(() => `m-${uuid().slice(0, 12)}`);
  const [seq, setSeq] = useState(0);
  const [lastUpload, setLastUpload] = useState('--');
  const [lastCommand, setLastCommand] = useState('--');
  const [draft, setDraft] = useState(config);

  const runningRef = useRef(false);
  const vibRef = useRef(0);
  const vibPeakRef = useRef(0);
  const noiseRef = useRef(32);
  const noisePeakRef = useRef(32);
  const micReadyRef = useRef(false);
  const seqRef = useRef(0);
  const motionSeenRef = useRef(false);
  const gravityRef = useRef({ x: 0, y: 0, z: 0 });
  const uploadTimerRef = useRef<number | null>(null);
  const commandTimerRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const beepTimerRef = useRef<number | null>(null);

  const stopBeep = useCallback(() => {
    if (beepTimerRef.current !== null) window.clearInterval(beepTimerRef.current);
    beepTimerRef.current = null;
  }, []);

  const startBeep = useCallback(() => {
    stopBeep();
    const play = () => {
      const AudioCtor =
        window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      const ctx = audioContextRef.current ?? new AudioCtor();
      audioContextRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const now = ctx.currentTime;
      [880, 660].forEach((frequency, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + index * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.18, now + index * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.16 + 0.14);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + index * 0.16);
        osc.stop(now + index * 0.16 + 0.15);
      });
    };
    play();
    beepTimerRef.current = window.setInterval(play, 1200);
  }, [stopBeep]);

  const applyStrobe = useCallback(
    (on: boolean, color = '#E11D48') => {
      setStrobe(on);
      if (on) {
        startBeep();
        navigator.vibrate?.([300, 150, 300]);
      } else {
        stopBeep();
      }
      document.documentElement.style.setProperty('--node-alarm-color', color);
    },
    [startBeep, stopBeep],
  );

  const acknowledge = () => applyStrobe(false);

  const postReceipt = useCallback(
    async (command: NodeCommand, payload: DeviceCommandResultPayload) => {
      try {
        await postCommandResult(config.deviceId, config.deviceToken, command.cmdId, payload);
      } catch (err) {
        setNetworkError(err instanceof HttpClientError ? err.apiError.message : '回执上报失败');
      }
    },
    [config.deviceId, config.deviceToken],
  );

  const handleCommand = useCallback(
    async (command: NodeCommand) => {
      const desired = command.desiredState ?? {};
      setLastCommand(`${command.actuatorKey} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);
      if (command.actuatorKey === 'alarm_strobe' || command.actuatorKey === 'rgb') {
        const on = desired.on === true;
        const color = desired.color || '#E11D48';
        applyStrobe(on, color);
        await postReceipt(command, {
          status: 'succeeded',
          resultCode: 'OK',
          resultMessage: on ? 'Mobile strobe alarm ON' : 'Mobile strobe alarm OFF',
          actualState: { on, color },
        });
      } else if (command.actuatorKey === 'oled_msg') {
        const text = desired.text?.trim() || 'INSTRUMENT NORMAL';
        setRemoteText(text);
        await postReceipt(command, {
          status: 'succeeded',
          resultCode: 'OK',
          resultMessage: 'Terminal banner updated',
          actualState: { text },
        });
      } else {
        await postReceipt(command, {
          status: 'failed',
          resultCode: 'UNSUPPORTED_ACTUATOR',
          resultMessage: `Unsupported actuator ${command.actuatorKey}`,
          actualState: {},
        });
      }
    },
    [applyStrobe, postReceipt],
  );

  const pollCommands = useCallback(async () => {
    if (!runningRef.current) return;
    try {
      const response = await pullPendingCommands(config.deviceId, config.deviceToken);
      const commands = Array.isArray(response.data) ? (response.data as NodeCommand[]) : [];
      for (const command of commands) await handleCommand(command);
      setNetworkError('');
    } catch (err) {
      setNetworkError(err instanceof HttpClientError ? `[${err.apiError.code}] ${err.apiError.message}` : '指令通道连接异常');
    }
  }, [config.deviceId, config.deviceToken, handleCommand]);

  const uploadWindow = useCallback(async () => {
    if (!runningRef.current) return;
    const timestamp = new Date().toISOString();
    const vibValue = Number((vibPeakRef.current || vibRef.current).toFixed(2));
    const noiseValue = Math.round(noisePeakRef.current || noiseRef.current);
    vibPeakRef.current = 0;
    noisePeakRef.current = 32;
    const nextSeq = seqRef.current + 1;

    const readings: DeviceTelemetryReading[] = [
      {
        sensorKey: 'vib',
        value: vibValue,
        unit: 'm/s²',
        rawValue: Math.round(vibValue * 100),
        quality: 'ok',
      },
    ];
    if (micReadyRef.current) {
      readings.push({
        sensorKey: 'noise',
        value: noiseValue,
        unit: 'dB',
        rawValue: noiseValue,
        quality: 'ok',
      });
    }

    try {
      await postDeviceTelemetry(config.deviceId, config.deviceToken, {
        sampleId: uuid().slice(0, 36),
        bootId,
        seq: nextSeq,
        boardProfile: 'MOBILE',
        sampledAt: timestamp,
        readings,
      });
      seqRef.current = nextSeq;
      setSeq(nextSeq);
      setLastUpload(formatBeijingTime(timestamp).slice(-8));
      setNetworkError('');
    } catch (err) {
      setNetworkError(err instanceof HttpClientError ? `[${err.apiError.code}] ${err.apiError.message}` : '遥测上报失败，请检查服务器与 Token');
    }
  }, [bootId, config.deviceId, config.deviceToken]);

  const onMotion = useCallback((event: DeviceMotionEvent) => {
    motionSeenRef.current = true;
    setMotionSeen(true);
    const raw = event.acceleration;
    let x = raw?.x ?? 0;
    let y = raw?.y ?? 0;
    let z = raw?.z ?? 0;
    if (raw?.x == null || raw?.y == null || raw?.z == null) {
      const incl = event.accelerationIncludingGravity;
      const next = { x: incl?.x ?? 0, y: incl?.y ?? 0, z: incl?.z ?? 0 };
      gravityRef.current = {
        x: 0.8 * gravityRef.current.x + 0.2 * next.x,
        y: 0.8 * gravityRef.current.y + 0.2 * next.y,
        z: 0.8 * gravityRef.current.z + 0.2 * next.z,
      };
      x = next.x - gravityRef.current.x;
      y = next.y - gravityRef.current.y;
      z = next.z - gravityRef.current.z;
    }
    const value = Math.min(20, Math.max(0, Math.hypot(x, y, z)));
    vibRef.current = value;
    vibPeakRef.current = Math.max(vibPeakRef.current, value);
    setVib(value);
    setVibPeak(vibPeakRef.current);
  }, []);

  const acquireMic = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      micReadyRef.current = false;
      setMicStatus('denied');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = ctx;
      analyserRef.current = analyser;
      micReadyRef.current = true;
      setMicStatus('ready');
    } catch {
      micReadyRef.current = false;
      setMicStatus('denied');
    }
  }, []);

  useEffect(() => {
    if (!running) return undefined;
    const sampleNoise = () => {
      const analyser = analyserRef.current;
      if (!analyser) return;
      const data = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const item of data) {
        const normalized = (item - 128) / 128;
        sum += normalized * normalized;
      }
      const rms = Math.sqrt(sum / data.length);
      const value = Math.min(115, Math.max(30, 20 * Math.log10(rms + 1e-6) + 94));
      noiseRef.current = value;
      noisePeakRef.current = Math.max(noisePeakRef.current, value);
      setNoise(value);
      setNoisePeak(noisePeakRef.current);
    };
    const timer = window.setInterval(sampleNoise, 100);
    return () => window.clearInterval(timer);
  }, [running]);

  const start = async () => {
    runningRef.current = true;
    setRunning(true);
    setNetworkError('');
    window.addEventListener('devicemotion', onMotion);
    await acquireMic();
    await uploadWindow();
    uploadTimerRef.current = window.setInterval(() => void uploadWindow(), config.intervalMs);
    commandTimerRef.current = window.setInterval(() => void pollCommands(), 1500);
  };

  const stop = () => {
    runningRef.current = false;
    setRunning(false);
    window.removeEventListener('devicemotion', onMotion);
    if (uploadTimerRef.current !== null) window.clearInterval(uploadTimerRef.current);
    if (commandTimerRef.current !== null) window.clearInterval(commandTimerRef.current);
    uploadTimerRef.current = null;
    commandTimerRef.current = null;
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
    analyserRef.current = null;
    micReadyRef.current = false;
  };

  useEffect(
    () => () => {
      stop();
      stopBeep();
      void audioContextRef.current?.close();
    },
    [stopBeep],
  );

  const simulateImpact = () => {
    const value = 5.8;
    vibRef.current = value;
    vibPeakRef.current = Math.max(vibPeakRef.current, value);
    setVib(value);
    setVibPeak(vibPeakRef.current);
    window.setTimeout(() => {
      vibRef.current = 0.25;
      setVib(0.25);
    }, 450);
  };

  const saveConfig = () => {
    const next = setNodeConfig(draft);
    setConfig(next);
    setDraft(next);
    setConfigOpen(false);
  };

  const statusText = networkError ? '网络异常' : running ? '采集中 · 在线' : '已停止';

  return (
    <div className="node-page">
      {strobe && (
        <div
          className="node-strobe"
          style={{ backgroundColor: 'var(--node-alarm-color, #E11D48)' }}
          onClick={acknowledge}
        >
          <div className="node-strobe-title">!! 仪器异常 · 远程声光告警 !!</div>
          <div className="node-strobe-sub">{remoteText} · 轻触屏幕本地消音</div>
        </div>
      )}

      <header className="node-header">
        <div>
          <div className="eyebrow">EDGE SENSOR NODE · {config.deviceId}</div>
          <h1>高值仪器声振边缘节点</h1>
          <p>MEMS 三轴震动 + 声学分贝采集 · 支持远程声光停机告警</p>
        </div>
        <div className="node-actions">
          <Chip tone={networkError ? 'critical' : running ? 'safe' : 'muted'}>{statusText}</Chip>
          <button className="btn btn-muted" type="button" onClick={onExit}>
            退出节点模式
          </button>
        </div>
      </header>

      <main className="node-main">
        <div className="node-banner">
          <strong>{remoteText}</strong>
          <span>Server · {getServerUrl()}</span>
        </div>

        {networkError && <div className="error-box">{networkError}</div>}

        <div className="node-gauges">
          <article className="node-gauge node-vib">
            <div className="node-gauge-head">
              <div>
                <span className="eyebrow">MEMS 三轴加速度</span>
                <h2>
                  仪器震动 <small>vib · m/s²</small>
                </h2>
              </div>
              <span className="node-big-value">{vib.toFixed(2)}</span>
            </div>
            <div className="node-meter">
              <span style={{ width: `${Math.min(100, (vib / 10) * 100)}%` }} />
            </div>
            <div className="node-gauge-foot">
              <span>实时 {vib.toFixed(2)} m/s²</span>
              <span>窗口峰值 {vibPeak.toFixed(2)} m/s²</span>
            </div>
            {!motionSeen && (
              <button type="button" className="btn btn-critical-soft full" onClick={simulateImpact}>
                模拟冲击测试（桌面调试）
              </button>
            )}
          </article>

          <article className="node-gauge node-noise">
            <div className="node-gauge-head">
              <div>
                <span className="eyebrow">声学分贝监测</span>
                <h2>
                  运行噪音 <small>noise · dB</small>
                </h2>
              </div>
              <span className="node-big-value">{Math.round(noise)}</span>
            </div>
            <div className="node-meter">
              <span style={{ width: `${Math.min(100, Math.max(0, ((noise - 30) / 80) * 100))}%` }} />
            </div>
            <div className="node-gauge-foot">
              <span>实时 {Math.round(noise)} dB</span>
              <span>窗口峰值 {Math.round(noisePeak)} dB</span>
            </div>
            <Chip tone={micStatus === 'ready' ? 'safe' : 'warn'}>
              {micStatus === 'ready'
                ? '麦克风已就绪'
                : micStatus === 'prompt'
                  ? '启动采集后自动申请麦克风'
                  : '麦克风未授权（仅上报震动）'}
            </Chip>
          </article>
        </div>

        <section className="node-control card">
          <div className="btn-row">
            <button
              type="button"
              className={`btn ${running ? 'btn-critical' : 'btn-primary'} flex-1`}
              onClick={() => void (running ? stop() : start())}
            >
              {running ? '停止采集' : '启动采集与上报'}
            </button>
            <button type="button" className="btn btn-muted" onClick={() => setConfigOpen((v) => !v)}>
              节点配置 {configOpen ? '⌃' : '⌄'}
            </button>
          </div>
          {configOpen && (
            <div className="node-config">
              <label>
                设备编号 deviceId
                <input
                  className="input input-white"
                  value={draft.deviceId}
                  onChange={(e) => setDraft({ ...draft, deviceId: e.target.value })}
                />
              </label>
              <label>
                设备令牌 Device Token
                <input
                  className="input input-white"
                  value={draft.deviceToken}
                  onChange={(e) => setDraft({ ...draft, deviceToken: e.target.value })}
                />
              </label>
              <label>
                上报周期（毫秒）
                <input
                  className="input input-white"
                  type="number"
                  min="1000"
                  max="60000"
                  value={draft.intervalMs}
                  onChange={(e) => setDraft({ ...draft, intervalMs: Number(e.target.value) })}
                />
              </label>
              <ServerPanel />
              <button type="button" className="btn btn-primary" onClick={saveConfig}>
                保存节点配置
              </button>
            </div>
          )}
        </section>

        <footer className="node-stats">
          <span>
            bootId <b>{bootId}</b>
          </span>
          <span>
            seq <b>{seq}</b>
          </span>
          <span>
            最近上报 <b>{lastUpload}</b>
          </span>
          <span>
            最近指令 <b>{lastCommand}</b>
          </span>
        </footer>
      </main>
    </div>
  );
}
