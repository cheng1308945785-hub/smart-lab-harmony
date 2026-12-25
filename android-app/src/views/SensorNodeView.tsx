import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_OFFLINE_QUEUE,
  formatBeijingTime,
  getNodeConfig,
  getOfflineQueue,
  getServerUrl,
  saveOfflineQueue,
  setNodeConfig,
  type NodeConfig,
  type QueuedTelemetryItem,
} from '../config';
import {
  HttpClientError,
  postCommandResult,
  postDeviceTelemetry,
  pullPendingCommands,
  redeemPairingCode,
  type DeviceCommandResultPayload,
  type DeviceTelemetryPayload,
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
  const isBound = Boolean(config.instrumentName || (config.deviceId && config.deviceId !== 'lab002' && config.deviceToken));
  const [running, setRunning] = useState(false);
  const [networkError, setNetworkError] = useState('');
  const [pairOpen, setPairOpen] = useState(() => !isBound);
  const [pairCode, setPairCode] = useState('');
  const [pairAlias, setPairAlias] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairSuccess, setPairSuccess] = useState('');
  const [queueCount, setQueueCount] = useState(() => getOfflineQueue().length);
  const [flushing, setFlushing] = useState(false);
  const [flushNotice, setFlushNotice] = useState('');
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
  const configRef = useRef(config);
  const flushingRef = useRef(false);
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

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const stopBeep = useCallback(() => {
    if (beepTimerRef.current !== null) window.clearInterval(beepTimerRef.current);
    beepTimerRef.current = null;
  }, []);

  const startBeep = useCallback(() => {
    stopBeep();
    const play = () => {
      const AudioCtor =
        window.AudioContext ||
        (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

  const enqueueOffline = useCallback((deviceId: string, payload: DeviceTelemetryPayload) => {
    const current = getOfflineQueue();
    const next = saveOfflineQueue([...current, { deviceId, payload }]);
    setQueueCount(next.length);
  }, []);

  const flushOfflineQueue = useCallback(async (maxBatch = 10): Promise<boolean> => {
    if (flushingRef.current) return true;
    const queue = getOfflineQueue();
    if (queue.length === 0) {
      setQueueCount(0);
      return true;
    }
    const cfg = configRef.current;
    flushingRef.current = true;
    setFlushing(true);
    let synced = 0;
    const remaining: QueuedTelemetryItem[] = [];
    let halted = false;

    try {
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        if (item.deviceId !== cfg.deviceId) continue;
        if (halted || synced >= maxBatch) {
          remaining.push(item);
          continue;
        }
        try {
          await postDeviceTelemetry(cfg.deviceId, cfg.deviceToken, item.payload);
          synced += 1;
        } catch (err) {
          if (err instanceof HttpClientError && err.apiError.code === 'DUPLICATE_SAMPLE') {
            synced += 1;
            continue;
          }
          if (err instanceof HttpClientError && (err.statusCode === 401 || err.statusCode === 403 || err.statusCode === 404)) {
            setNetworkError(`[${err.apiError.code}] ${err.apiError.message}（凭据已失效，请重新配对）`);
            remaining.push(item);
            halted = true;
            continue;
          }
          remaining.push(item);
          halted = true;
        }
      }
      const saved = saveOfflineQueue(remaining);
      setQueueCount(saved.length);
      if (synced > 0) {
        setFlushNotice(`已自动补传 ${synced} 条断网缓存采样`);
        window.setTimeout(() => setFlushNotice(''), 4000);
      }
      return !halted;
    } finally {
      flushingRef.current = false;
      setFlushing(false);
    }
  }, []);

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue(50);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushOfflineQueue]);

  const postReceipt = useCallback(async (command: NodeCommand, payload: DeviceCommandResultPayload) => {
    try {
      const cfg = configRef.current;
      await postCommandResult(cfg.deviceId, cfg.deviceToken, command.cmdId, payload);
    } catch (err) {
      setNetworkError(err instanceof HttpClientError ? err.apiError.message : '回执上报失败');
    }
  }, []);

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
      const cfg = configRef.current;
      const response = await pullPendingCommands(cfg.deviceId, cfg.deviceToken);
      const commands = Array.isArray(response.data) ? (response.data as NodeCommand[]) : [];
      for (const command of commands) await handleCommand(command);
    } catch {
      // telemetry loop reports network state & caches offline readings
    }
  }, [handleCommand]);

  const uploadWindow = useCallback(async () => {
    if (!runningRef.current) return;
    const cfg = configRef.current;
    const timestamp = new Date().toISOString();
    const vibValue = Number((vibPeakRef.current || vibRef.current).toFixed(2));
    const noiseValue = Math.round(noisePeakRef.current || noiseRef.current);
    vibPeakRef.current = 0;
    noisePeakRef.current = 32;
    const nextSeq = seqRef.current + 1;
    seqRef.current = nextSeq;
    setSeq(nextSeq);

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

    const payload: DeviceTelemetryPayload = {
      sampleId: uuid().slice(0, 36),
      bootId,
      seq: nextSeq,
      boardProfile: 'MOBILE',
      sampledAt: timestamp,
      readings,
    };

    if (getOfflineQueue().length > 0) {
      const ok = await flushOfflineQueue(10);
      if (!ok) {
        enqueueOffline(cfg.deviceId, payload);
        setNetworkError(`网络离线 · 采样已自动缓存到本地队列（最多 ${MAX_OFFLINE_QUEUE} 条），恢复后自动补传`);
        return;
      }
    }

    try {
      await postDeviceTelemetry(cfg.deviceId, cfg.deviceToken, payload);
      setLastUpload(formatBeijingTime(timestamp).slice(-8));
      setNetworkError('');
    } catch (err) {
      if (err instanceof HttpClientError && (err.statusCode === 401 || err.statusCode === 403 || err.statusCode === 404)) {
        setNetworkError(`[${err.apiError.code}] ${err.apiError.message}（设备已解绑或凭据失效，请重新配对）`);
        return;
      }
      enqueueOffline(cfg.deviceId, payload);
      setNetworkError(
        err instanceof HttpClientError
          ? `[${err.apiError.code}] 上报暂失败，已缓存至本地续传队列`
          : `网络中断 · 已将采样 #${nextSeq} 存入本地缓存，恢复后按原 sampleId 自动补传`,
      );
    }
  }, [bootId, enqueueOffline, flushOfflineQueue]);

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

  const stop = useCallback(() => {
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
  }, [onMotion]);

  const start = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setNetworkError('');
    window.addEventListener('devicemotion', onMotion);
    // Start telemetry & command polling immediately without blocking on OS mic permission dialog
    uploadTimerRef.current = window.setInterval(() => void uploadWindow(), configRef.current.intervalMs);
    commandTimerRef.current = window.setInterval(() => void pollCommands(), 1500);
    void acquireMic();
    void uploadWindow();
  }, [acquireMic, onMotion, pollCommands, uploadWindow]);

  useEffect(
    () => () => {
      stop();
      stopBeep();
      void audioContextRef.current?.close();
    },
    [stop, stopBeep],
  );

  const handleRedeem = async () => {
    const cleanCode = pairCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      setNetworkError('请输入主控端生成的 6 位数字配对码');
      return;
    }
    setPairBusy(true);
    setNetworkError('');
    setPairSuccess('');
    try {
      const res = await redeemPairingCode({
        pairingCode: cleanCode,
        deviceName: pairAlias.trim() || undefined,
      });
      const data = res.data;
      if (!data) throw new Error('配对响应异常');
      stop();
      seqRef.current = 0;
      setSeq(0);
      saveOfflineQueue([]);
      setQueueCount(0);
      const next = setNodeConfig({
        deviceId: data.deviceId,
        deviceToken: data.deviceToken,
        instrumentName: data.instrumentName,
        pairedAt: new Date().toISOString(),
      });
      configRef.current = next;
      setConfig(next);
      setDraft(next);
      setPairCode('');
      setPairAlias('');
      setPairOpen(false);
      setPairSuccess(`已绑定「${data.instrumentName}」并自动开始实时上报！`);
      window.setTimeout(() => setPairSuccess(''), 5000);
      void start();
    } catch (err) {
      setNetworkError(err instanceof HttpClientError ? err.apiError.message : '配对失败，请确认配对码未过期且服务器可达');
    } finally {
      setPairBusy(false);
    }
  };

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
    const next = setNodeConfig({
      deviceId: draft.deviceId,
      deviceToken: draft.deviceToken,
      intervalMs: draft.intervalMs,
    });
    configRef.current = next;
    setConfig(next);
    setDraft(next);
    setConfigOpen(false);
  };

  const statusText = networkError ? '缓存待续传' : running ? '在线采集中' : '已就绪 · 待启动';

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

      <div className="node-shell">
        <header className="node-topbar">
          <button className="btn-node-ghost" type="button" onClick={onExit}>
            ← 返回主控端
          </button>
          <div className="node-topbar-right">
            <span className={`node-status-pill ${networkError ? 'tone-warn' : running ? 'tone-live' : 'tone-idle'}`}>
              <i className="node-status-dot" />
              {statusText}
            </span>
            <button className="btn-node-ghost" type="button" onClick={() => setPairOpen((v) => !v)}>
              {pairOpen ? '收起配对' : '更换机床'}
            </button>
          </div>
        </header>

        <section className={`node-hero-card ${running ? 'node-hero-live' : ''}`}>
          <div className="node-hero-top">
            <div className="node-hero-meta">
              <span className="eyebrow">EDGE SENSOR NODE · {config.deviceId}</span>
              <h1>{config.instrumentName || '尚未绑定高值仪器'}</h1>
              <p>
                {running
                  ? `已连入中台 · 每 ${(config.intervalMs / 1000).toFixed(1)}s 上报 · 最近 ${lastUpload}`
                  : isBound
                    ? '已领取专属设备凭据，点下方按钮立刻开始采集并同步平板'
                    : '请在下方输入主控端平板生成的 6 位配对码，绑定后自动上线'}
              </p>
            </div>
          </div>

          <div className="node-hero-actions">
            <button
              type="button"
              className={`btn-node-primary ${running ? 'is-running' : ''}`}
              disabled={!isBound && !config.deviceToken}
              onClick={() => void (running ? stop() : start())}
            >
              {running ? '■ 停止采集与上报' : '▶ 启动实时采集与上报'}
            </button>
          </div>

          {pairSuccess && <div className="node-success-box">{pairSuccess}</div>}
          {networkError && <div className="node-error-box">{networkError}</div>}
        </section>

        {pairOpen && (
          <section className="node-pairing-card">
            <div>
              <span className="eyebrow">SELF-SERVICE PAIRING</span>
              <h2>6 位配对码一键接入机床</h2>
              <p>在平板或主控端手机点「生成 6 位配对码」，输入后自动领取专属 Token 并立刻上线</p>
            </div>
            <div className="node-pairing-form">
              <input
                className="node-pairing-input"
                inputMode="numeric"
                maxLength={6}
                placeholder="6 位配对码"
                value={pairCode}
                onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <input
                className="input node-alias-input"
                maxLength={60}
                placeholder="节点备注（选填，如：主轴箱K60）"
                value={pairAlias}
                onChange={(e) => setPairAlias(e.target.value)}
              />
              <button
                type="button"
                className="btn-node-pair"
                disabled={pairBusy || pairCode.length !== 6}
                onClick={() => void handleRedeem()}
              >
                {pairBusy ? '正在配对…' : '一键配对并上线'}
              </button>
            </div>
          </section>
        )}

        {(queueCount > 0 || flushNotice) && (
          <div className="node-queue-bar">
            <div className="node-queue-info">
              <Chip tone={queueCount > 0 ? 'warn' : 'safe'}>
                断网续传缓存：{queueCount} / {MAX_OFFLINE_QUEUE} 条
              </Chip>
              {flushNotice && <span className="node-flush-ok">{flushNotice}</span>}
            </div>
            {queueCount > 0 && (
              <button
                type="button"
                className="btn-node-ghost"
                disabled={flushing}
                onClick={() => void flushOfflineQueue(50)}
              >
                {flushing ? '补传中…' : '立即补传'}
              </button>
            )}
          </div>
        )}

        <div className="node-gauges">
          <article className="node-gauge node-vib">
            <div className="node-gauge-head">
              <div>
                <span className="eyebrow">MEMS 三轴加速度</span>
                <h2>
                  仪器震动 <small>m/s²</small>
                </h2>
              </div>
              <span className="node-big-value">{vib.toFixed(2)}</span>
            </div>
            <div className="node-meter">
              <span style={{ width: `${Math.min(100, (vib / 10) * 100)}%` }} />
            </div>
            <div className="node-gauge-foot">
              <span>实时 {vib.toFixed(2)} m/s²</span>
              <span>峰值 {vibPeak.toFixed(2)} m/s²</span>
            </div>
            {!motionSeen && (
              <button type="button" className="btn-node-impact" onClick={simulateImpact}>
                模拟一次冲击（5.80 m/s² 测试告警）
              </button>
            )}
          </article>

          <article className="node-gauge node-noise">
            <div className="node-gauge-head">
              <div>
                <span className="eyebrow">声学分贝监测</span>
                <h2>
                  运行噪音 <small>dB</small>
                </h2>
              </div>
              <span className="node-big-value">{Math.round(noise)}</span>
            </div>
            <div className="node-meter">
              <span style={{ width: `${Math.min(100, Math.max(0, ((noise - 30) / 80) * 100))}%` }} />
            </div>
            <div className="node-gauge-foot">
              <span>实时 {Math.round(noise)} dB</span>
              <span>峰值 {Math.round(noisePeak)} dB</span>
            </div>
            <div className="node-mic-tag">
              <span className={`node-mic-dot ${micStatus === 'ready' ? 'is-ok' : 'is-warn'}`} />
              {micStatus === 'ready'
                ? '麦克风实时采集中'
                : micStatus === 'prompt'
                  ? '启动采集后自动开启麦克风'
                  : '麦克风未授权（当前仅上报震动）'}
            </div>
          </article>
        </div>

        <section className="node-banner">
          <div className="node-banner-left">
            <span className="eyebrow">远程警示牌</span>
            <strong>{remoteText}</strong>
          </div>
          <span className="node-server-tag">{getServerUrl().replace(/^https?:\/\//, '')}</span>
        </section>

        <section className="node-drawer">
          <button type="button" className="node-drawer-toggle" onClick={() => setConfigOpen((v) => !v)}>
            <span>高级参数与服务器连接</span>
            <span>{configOpen ? '收起 ⌃' : '展开 ⌄'}</span>
          </button>
          {configOpen && (
            <div className="node-config">
              <label>
                设备编号 deviceId
                <input
                  className="input node-dark-input"
                  value={draft.deviceId}
                  onChange={(e) => setDraft({ ...draft, deviceId: e.target.value })}
                />
              </label>
              <label>
                设备令牌 Device Token
                <input
                  className="input node-dark-input"
                  value={draft.deviceToken}
                  onChange={(e) => setDraft({ ...draft, deviceToken: e.target.value })}
                />
              </label>
              <label>
                上报周期（毫秒）
                <input
                  className="input node-dark-input"
                  type="number"
                  min="1000"
                  max="60000"
                  value={draft.intervalMs}
                  onChange={(e) => setDraft({ ...draft, intervalMs: Number(e.target.value) })}
                />
              </label>
              <ServerPanel />
              <button type="button" className="btn-node-pair" onClick={saveConfig}>
                保存手动配置
              </button>
            </div>
          )}
        </section>

        <footer className="node-stats">
          <span>
            序号 <b>#{seq}</b>
          </span>
          <span>
            缓存 <b>{queueCount}/{MAX_OFFLINE_QUEUE}</b>
          </span>
          <span>
            上报 <b>{lastUpload}</b>
          </span>
          <span>
            指令 <b>{lastCommand}</b>
          </span>
        </footer>
      </div>
    </div>
  );
}
