import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  MAX_OFFLINE_QUEUE,
  formatBeijingTime,
  getOfflineQueue,
  getServerUrl,
  saveOfflineQueue,
  setNodeConfig,
  type NodeConfig,
  type QueuedTelemetryItem,
} from '../config';
import {
  HttpClientError,
  controlDeviceFacility,
  fetchDeviceFacilityTwin,
  fetchDeviceVoiceClip,
  postCommandResult,
  postDeviceSnapshot,
  postDeviceTelemetry,
  pullPendingCommands,
  redeemPairingCode,
  type DeviceCommandResultPayload,
  type DeviceTelemetryPayload,
  type DeviceTelemetryReading,
} from '../services/httpClient';
import type { DeviceFacilityTwin, FacilityKey } from '../types';
import { Chip, UiIcon } from '../components/Icons';
import { loadSensorConfig, ServerPanel } from './LoginView';

interface NativeHardwareBridge {
  hasTorch?: () => boolean;
  setTorch?: (on: boolean) => boolean;
  speak?: (text: string) => boolean;
  stopSpeak?: () => void;
}

declare global {
  interface Window {
    SmartLabNative?: NativeHardwareBridge;
  }
}

type NodeCommand = {
  cmdId: string;
  actuatorKey: string;
  expiresAt?: string;
  desiredState?: {
    on?: boolean;
    color?: string;
    text?: string;
    torch?: boolean;
    reason?: string;
    lang?: string;
    clipId?: string;
    mimeType?: string;
  };
};

const uuid = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4000-8000-${Math.random().toString(16).slice(2, 14)}`;

function speakChinese(text: string): boolean {
  const safe = text.trim().slice(0, 160);
  if (!safe) return false;
  try {
    if (window.SmartLabNative?.speak?.(safe)) return true;
  } catch {
    // fall through to Web Speech API
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(safe);
      utter.lang = 'zh-CN';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function SensorNodeView({ onExit }: { onExit: () => void }) {
  const [config, setConfig] = useState<NodeConfig>(loadSensorConfig);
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
  const [demoImpact, setDemoImpact] = useState<'active' | 'notice' | null>(null);
  const impactTimer = useRef<number>();
  const [micStatus, setMicStatus] = useState<'ready' | 'prompt' | 'denied'>('prompt');
  const [vib, setVib] = useState(0);
  const [vibPeak, setVibPeak] = useState(0);
  const [noise, setNoise] = useState(32);
  const [noisePeak, setNoisePeak] = useState(32);
  const [remoteText, setRemoteText] = useState('INSTRUMENT NORMAL');
  const [strobe, setStrobe] = useState(false);
  const [torchSupported] = useState(() => Boolean(window.SmartLabNative?.hasTorch?.()));
  const [torchOn, setTorchOn] = useState(false);
  const [previewActive, setPreviewActive] = useState(false);
  const [lastSnapLabel, setLastSnapLabel] = useState('--');
  const [batteryText, setBatteryText] = useState('');
  const [helpDialog, setHelpDialog] = useState<{ title: string; body: string } | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [bootId] = useState(() => `m-${uuid().slice(0, 12)}`);
  const [seq, setSeq] = useState(0);
  const [lastUpload, setLastUpload] = useState('--');
  const [lastCommand, setLastCommand] = useState('--');
  const [draft, setDraft] = useState(config);
  const [facilityTwin, setFacilityTwin] = useState<DeviceFacilityTwin | null>(null);
  const [twinBusyKey, setTwinBusyKey] = useState('');
  const [twinError, setTwinError] = useState('');

  const mountedRef = useRef(false);
  const sessionGenRef = useRef(0);
  const runningRef = useRef(false);
  const twinTimerRef = useRef<number | null>(null);
  const configRef = useRef(config);
  const flushingRef = useRef(false);
  const uploadInFlightRef = useRef(false);
  const lastBurstAtRef = useRef(0);
  const lastAutoSnapAtRef = useRef(0);
  const lastLocalTtsAtRef = useRef(0);
  const micMutedForPlaybackRef = useRef(false);
  const handledCmdsRef = useRef<Set<string>>(new Set());
  const vibRef = useRef(0);
  const vibPeakRef = useRef(0);
  const noiseRef = useRef(32);
  const noisePeakRef = useRef(32);
  const micReadyRef = useRef(false);
  const seqRef = useRef(0);
  const gravityRef = useRef({ x: 0, y: 0, z: 0 });
  const uploadTimerRef = useRef<number | null>(null);
  const commandTimerRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewStopAtRef = useRef<number>(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const micGenRef = useRef(0);
  const beepTimerRef = useRef<number | null>(null);
  const torchTimerRef = useRef<number | null>(null);
  const torchPhaseRef = useRef(false);

  const sessionActive = useCallback((gen: number, deviceId: string) =>
    mountedRef.current && runningRef.current && sessionGenRef.current === gen &&
    configRef.current.deviceId === deviceId, []);

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (k: string, fn: () => void) => void }>;
    };
    if (!nav.getBattery) return;
    let active = true;
    void nav.getBattery().then((bat) => {
      if (!active) return;
      const update = () => {
        setBatteryText(`${bat.charging ? '充电 ' : ''}${Math.round(bat.level * 100)}%`);
      };
      update();
      bat.addEventListener('levelchange', update);
      bat.addEventListener('chargingchange', update);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const stopTorchStrobe = useCallback(() => {
    if (torchTimerRef.current !== null) window.clearInterval(torchTimerRef.current);
    torchTimerRef.current = null;
    torchPhaseRef.current = false;
    setTorchOn(false);
    try {
      window.SmartLabNative?.setTorch?.(false);
    } catch {
      // ignore
    }
  }, []);

  const startTorchStrobe = useCallback(() => {
    stopTorchStrobe();
    if (!window.SmartLabNative?.hasTorch?.()) return;
    setTorchOn(true);
    const toggle = () => {
      torchPhaseRef.current = !torchPhaseRef.current;
      try {
        window.SmartLabNative?.setTorch?.(torchPhaseRef.current);
      } catch {
        // ignore
      }
    };
    toggle();
    torchTimerRef.current = window.setInterval(toggle, 350);
  }, [stopTorchStrobe]);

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
    (on: boolean, color = '#E11D48', useTorch = true) => {
      setStrobe(on);
      if (on) {
        startBeep();
        if (useTorch) startTorchStrobe();
        navigator.vibrate?.([300, 150, 300]);
      } else {
        stopBeep();
        stopTorchStrobe();
      }
      document.documentElement.style.setProperty('--node-alarm-color', color);
    },
    [startBeep, startTorchStrobe, stopBeep, stopTorchStrobe],
  );

  const acknowledge = () => {
    applyStrobe(false);
    try {
      window.SmartLabNative?.stopSpeak?.();
    } catch {
      // ignore
    }
  };

  const captureAndUploadSnapshot = useCallback(
    async (trigger: 'manual' | 'alarm' | 'preview'): Promise<boolean> => {
      if (!navigator.mediaDevices?.getUserMedia) return false;
      const cfg = configRef.current;
      if (!cfg.deviceId || !cfg.deviceToken) return false;
      const gen = sessionGenRef.current;
      const active = () => sessionActive(gen, cfg.deviceId);
      if (!active()) return false;
      // Pause torch momentarily so back camera can open cleanly
      const wasTorch = torchTimerRef.current !== null;
      if (wasTorch) stopTorchStrobe();
      let stream: MediaStream | null = null;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 360 } },
            audio: false,
          });
        } catch {
          if (!active()) return false;
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (!active()) return false;
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        if (!active()) return false;
        await new Promise((resolve) => window.setTimeout(resolve, 260));
        if (!active()) return false;
        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 360;
        const targetW = Math.min(640, vw);
        const targetH = Math.max(180, Math.round((vh / vw) * targetW));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return false;
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', trigger === 'preview' ? 0.56 : 0.68);
        const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
        await postDeviceSnapshot(cfg.deviceId, cfg.deviceToken, {
          imageBase64: base64,
          trigger,
          capturedAt: new Date().toISOString(),
        });
        if (!active()) return false;
        setLastSnapLabel(
          `${trigger === 'preview' ? '看护帧' : trigger === 'alarm' ? '告警抓拍' : '手动抓拍'} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
        );
        return true;
      } catch {
        return false;
      } finally {
        stream?.getTracks().forEach((t) => t.stop());
        if (wasTorch && active()) startTorchStrobe();
      }
    },
    [sessionActive, startTorchStrobe, stopTorchStrobe],
  );

  const stopPreviewLoop = useCallback(() => {
    if (previewTimerRef.current !== null) window.clearInterval(previewTimerRef.current);
    previewTimerRef.current = null;
    setPreviewActive(false);
  }, []);

  const startPreviewLoop = useCallback(
    (durationSec = 60) => {
      stopPreviewLoop();
      setPreviewActive(true);
      previewStopAtRef.current = Date.now() + durationSec * 1000;
      let busy = false;
      const tick = async () => {
        if (!runningRef.current || Date.now() >= previewStopAtRef.current) {
          stopPreviewLoop();
          return;
        }
        if (busy) return;
        busy = true;
        try {
          await captureAndUploadSnapshot('preview');
        } finally {
          busy = false;
        }
      };
      void tick();
      previewTimerRef.current = window.setInterval(() => void tick(), 1400);
    },
    [captureAndUploadSnapshot, stopPreviewLoop],
  );

  const enqueueOffline = useCallback((deviceId: string, payload: DeviceTelemetryPayload) => {
    const current = getOfflineQueue();
    if (current.some((x) => x.payload.sampleId === payload.sampleId)) return;
    const next = saveOfflineQueue([...current, { deviceId, payload }]);
    setQueueCount(next.length);
  }, []);

  // Race-free queue flush: removes only explicitly synced sampleIds from live storage
  const flushOfflineQueue = useCallback(async (maxBatch = 10): Promise<boolean> => {
    if (!mountedRef.current || flushingRef.current) return false;
    const snapshot = getOfflineQueue();
    if (snapshot.length === 0) {
      setQueueCount(0);
      return true;
    }
    const cfg = configRef.current;
    const gen = sessionGenRef.current;
    flushingRef.current = true;
    setFlushing(true);
    const completedIds = new Set<string>();
    let halted = false;

    try {
      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i];
        if (item.deviceId !== cfg.deviceId) {
          continue;
        }
        if (halted || completedIds.size >= maxBatch) break;
        try {
          await postDeviceTelemetry(cfg.deviceId, cfg.deviceToken, item.payload);
          if (!mountedRef.current || gen !== sessionGenRef.current) return false;
          completedIds.add(item.payload.sampleId);
        } catch (err) {
          if (!mountedRef.current || gen !== sessionGenRef.current) return false;
          if (err instanceof HttpClientError && err.apiError.code === 'DUPLICATE_SAMPLE') {
            completedIds.add(item.payload.sampleId);
            continue;
          }
          if (err instanceof HttpClientError && (err.statusCode === 401 || err.statusCode === 403 || err.statusCode === 404)) {
            setNetworkError(`[${err.apiError.code}] ${err.apiError.message}（凭据已失效，请重新配对）`);
            halted = true;
            break;
          }
          halted = true;
          break;
        }
      }
      // Re-read live storage: preserve other-device entries and newly appended samples
      const liveQueue = getOfflineQueue();
      const merged = liveQueue.filter(
        (item) => item.deviceId !== cfg.deviceId || !completedIds.has(item.payload.sampleId),
      );
      const saved = saveOfflineQueue(merged);
      setQueueCount(saved.length);
      if (completedIds.size > 0) {
        setFlushNotice(`已自动补传 ${completedIds.size} 条断网缓存采样`);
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
    const gen = sessionGenRef.current;
    try {
      const cfg = configRef.current;
      await postCommandResult(cfg.deviceId, cfg.deviceToken, command.cmdId, payload);
    } catch (err) {
      if (!mountedRef.current || gen !== sessionGenRef.current) return;
      setNetworkError(err instanceof HttpClientError ? err.apiError.message : '回执上报失败');
    }
  }, []);

  const handleCommand = useCallback(
    async (command: NodeCommand, active: () => boolean) => {
      if (handledCmdsRef.current.has(command.cmdId)) return;
      if (command.expiresAt && Date.parse(command.expiresAt) <= Date.now()) return;
      handledCmdsRef.current.add(command.cmdId);
      if (handledCmdsRef.current.size > 64) {
        const first = handledCmdsRef.current.values().next().value;
        if (first) handledCmdsRef.current.delete(first);
      }

      const desired = command.desiredState ?? {};
      setLastCommand(`${command.actuatorKey} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);

      if (command.actuatorKey === 'alarm_strobe' || command.actuatorKey === 'rgb') {
        const on = desired.on === true;
        const color = desired.color || '#E11D48';
        const useTorch = desired.torch !== false;
        applyStrobe(on, color, useTorch);
        if (on) speakChinese('警告，高值实验仪器触发远程声光告警，请现场人员立即核查！');
        await postReceipt(command, {
          status: 'succeeded',
          resultCode: 'OK',
          resultMessage: on ? (useTorch && torchSupported ? '声光+闪光灯警示已开启' : '声光警示已开启') : '声光警示已关闭',
          actualState: { on, color, torch: on && useTorch && torchSupported },
        });
      } else if (command.actuatorKey === 'oled_msg') {
        const text = desired.text?.trim() || 'INSTRUMENT NORMAL';
        setRemoteText(text);
        await postReceipt(command, {
          status: 'succeeded',
          resultCode: 'OK',
          resultMessage: '警示牌文本已更新',
          actualState: { text },
        });
      } else if (command.actuatorKey === 'voice_tts') {
        const text = desired.text?.trim() || '';
        if (text) {
          setRemoteText(text);
          micMutedForPlaybackRef.current = true;
          const ok = speakChinese(text);
          window.setTimeout(() => {
            micMutedForPlaybackRef.current = false;
          }, Math.min(8000, Math.max(2500, text.length * 240)));
          await postReceipt(command, {
            status: 'succeeded',
            resultCode: 'OK',
            resultMessage: ok ? '现场已语音播报' : '已上屏（系统 TTS 暂不可用）',
            actualState: { text, spoken: ok },
          });
        } else {
          await postReceipt(command, {
            status: 'failed',
            resultCode: 'VALIDATION_ERROR',
            resultMessage: '播报文本不能为空',
            actualState: {},
          });
        }
      } else if (command.actuatorKey === 'voice_play') {
        const clipId = desired.clipId?.trim() || '';
        const cfg = configRef.current;
        if (!clipId) {
          await postReceipt(command, { status: 'failed', resultCode: 'VALIDATION_ERROR', resultMessage: '缺少语音编号', actualState: {} });
          return;
        }
        try {
          const dataUrl = await fetchDeviceVoiceClip(cfg.deviceId, cfg.deviceToken, clipId, desired.mimeType || 'audio/webm');
          if (!active()) return;
          micMutedForPlaybackRef.current = true;
          setRemoteText('正在播放远程对讲语音…');
          const audio = new Audio(dataUrl);
          const resumeMic = () => {
            if (!active()) return;
            micMutedForPlaybackRef.current = false;
            setRemoteText('INSTRUMENT NORMAL');
          };
          audio.onended = resumeMic;
          audio.onerror = resumeMic;
          await audio.play();
          if (!active()) return;
          window.setTimeout(resumeMic, 12000);
          await postReceipt(command, {
            status: 'succeeded',
            resultCode: 'OK',
            resultMessage: '现场已播放对讲语音',
            actualState: { clipId, played: true },
          });
        } catch {
          if (!active()) return;
          micMutedForPlaybackRef.current = false;
          await postReceipt(command, {
            status: 'failed',
            resultCode: 'PLAYBACK_ERROR',
            resultMessage: '语音拉取或播放失败',
            actualState: { clipId, played: false },
          });
        }
      } else if (command.actuatorKey === 'camera_snap') {
        const reason = desired.reason || 'manual';
        if (reason === 'preview_on') {
          startPreviewLoop(60);
          await postReceipt(command, {
            status: 'succeeded',
            resultCode: 'OK',
            resultMessage: '已开启 1fps 准实时看护（60 秒自动停止）',
            actualState: { preview: true },
          });
        } else if (reason === 'preview_off') {
          stopPreviewLoop();
          await postReceipt(command, {
            status: 'succeeded',
            resultCode: 'OK',
            resultMessage: '已关闭准实时看护',
            actualState: { preview: false },
          });
        } else {
          const ok = await captureAndUploadSnapshot('manual');
          if (!active()) return;
          await postReceipt(command, {
            status: ok ? 'succeeded' : 'failed',
            resultCode: ok ? 'OK' : 'CAMERA_UNAVAILABLE',
            resultMessage: ok ? '已上传最新现场抓拍照片' : '相机权限未授权或摄像头不可用',
            actualState: { captured: ok },
          });
        }
      } else {
        await postReceipt(command, {
          status: 'failed',
          resultCode: 'UNSUPPORTED_ACTUATOR',
          resultMessage: `Unsupported actuator ${command.actuatorKey}`,
          actualState: {},
        });
      }
    },
    [applyStrobe, captureAndUploadSnapshot, postReceipt, startPreviewLoop, stopPreviewLoop, torchSupported],
  );

  const pollCommands = useCallback(async () => {
    if (!runningRef.current) return;
    try {
      const cfg = configRef.current;
      const gen = sessionGenRef.current;
      const activeDeviceId = cfg.deviceId;
      const active = () => sessionActive(gen, activeDeviceId);
      const response = await pullPendingCommands(activeDeviceId, cfg.deviceToken);
      if (!active()) return;
      const commands = Array.isArray(response.data) ? (response.data as NodeCommand[]) : [];
      for (const command of commands) {
        await handleCommand(command, active);
        if (!active()) return;
      }
    } catch {
      // telemetry loop reports network state & caches offline readings
    }
  }, [handleCommand, sessionActive]);

  const uploadWindow = useCallback(async () => {
    if (!runningRef.current || uploadInFlightRef.current) return;
    const gen = sessionGenRef.current;
    uploadInFlightRef.current = true;
    try {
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
        if (!sessionActive(gen, cfg.deviceId)) return;
        if (!ok) {
          enqueueOffline(cfg.deviceId, payload);
          setNetworkError(`网络离线 · 采样已自动缓存到本地队列（最多 ${MAX_OFFLINE_QUEUE} 条），恢复后自动补传`);
          return;
        }
      }

      try {
        await postDeviceTelemetry(cfg.deviceId, cfg.deviceToken, payload);
        if (!sessionActive(gen, cfg.deviceId)) return;
        setLastUpload(formatBeijingTime(timestamp).slice(-8));
        setNetworkError('');
      } catch (err) {
        if (!sessionActive(gen, cfg.deviceId)) return;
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
    } finally {
      uploadInFlightRef.current = false;
    }
  }, [bootId, enqueueOffline, flushOfflineQueue, sessionActive]);

  // Change-of-Value (COV) burst + local alarm auto-snap/TTS
  const triggerAnomalyActions = useCallback(
    (curVib: number, curNoise: number) => {
      if (!runningRef.current) return;
      const now = Date.now();
      if ((curVib >= 2.5 || curNoise >= 75) && now - lastBurstAtRef.current >= 1000) {
        lastBurstAtRef.current = now;
        void uploadWindow();
      }
      if (curVib >= 3.5) {
        if (now - lastAutoSnapAtRef.current >= 30_000) {
          lastAutoSnapAtRef.current = now;
          void captureAndUploadSnapshot('alarm');
        }
        if (now - lastLocalTtsAtRef.current >= 20_000) {
          lastLocalTtsAtRef.current = now;
          micMutedForPlaybackRef.current = true;
          speakChinese(`警告，仪器震动异常，峰值 ${curVib.toFixed(1)} 米每二次方秒`);
          window.setTimeout(() => {
            micMutedForPlaybackRef.current = false;
          }, 3500);
        }
      }
    },
    [captureAndUploadSnapshot, uploadWindow],
  );

  const onMotion = useCallback(
    (event: DeviceMotionEvent) => {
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
      if (value >= 2.5) triggerAnomalyActions(value, noiseRef.current);
    },
    [triggerAnomalyActions],
  );

  const acquireMic = useCallback(async () => {
    const gen = ++micGenRef.current;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      micReadyRef.current = false;
      setMicStatus('denied');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!runningRef.current || gen !== micGenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = stream;
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        void audioContextRef.current.close();
      }
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = ctx;
      analyserRef.current = analyser;
      micReadyRef.current = true;
      setMicStatus('ready');
    } catch {
      if (gen === micGenRef.current) {
        micReadyRef.current = false;
        setMicStatus('denied');
      }
    }
  }, []);

  useEffect(() => {
    if (!running) return undefined;
    const sampleNoise = () => {
      if (micMutedForPlaybackRef.current) return;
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
      if (value >= 75) triggerAnomalyActions(vibRef.current, value);
    };
    const timer = window.setInterval(sampleNoise, 120);
    return () => window.clearInterval(timer);
  }, [running, triggerAnomalyActions]);

  const pollFacilityTwin = useCallback(async () => {
    const cfg = configRef.current;
    if (!cfg.deviceId || !cfg.deviceToken) return;
    try {
      const res = await fetchDeviceFacilityTwin(cfg.deviceId, cfg.deviceToken);
      if (mountedRef.current && cfg === configRef.current && res.data) setFacilityTwin(res.data);
    } catch {
      // ignore transient twin sync error
    }
  }, []);

  const handleDirectToggleFacility = async (key: FacilityKey) => {
    const cfg = configRef.current;
    if (!cfg.deviceId || !cfg.deviceToken || !facilityTwin || twinBusyKey) return;
    const item = facilityTwin.facilities[key];
    if (!item) return;
    setTwinBusyKey(key);
    setTwinError('');
    try {
      const res = await controlDeviceFacility(cfg.deviceId, cfg.deviceToken, key, { on: !item.on });
      if (mountedRef.current && cfg === configRef.current && res.data) setFacilityTwin(res.data);
    } catch (err) {
      if (cfg !== configRef.current) return;
      setTwinError(err instanceof HttpClientError ? err.apiError.message : `${item.label}现场切换失败`);
    } finally {
      setTwinBusyKey('');
    }
  };

  useEffect(() => {
    void pollFacilityTwin();
  }, [config.deviceId, config.deviceToken, pollFacilityTwin]);

  const stop = useCallback(() => {
    window.clearTimeout(impactTimer.current);
    setDemoImpact(null);
    sessionGenRef.current++;
    runningRef.current = false;
    setPairBusy(false);
    micMutedForPlaybackRef.current = false;
    stopBeep();
    setStrobe(false);
    micGenRef.current += 1;
    setRunning(false);
    stopPreviewLoop();
    stopTorchStrobe();
    window.removeEventListener('devicemotion', onMotion);
    if (uploadTimerRef.current !== null) window.clearInterval(uploadTimerRef.current);
    if (commandTimerRef.current !== null) window.clearInterval(commandTimerRef.current);
    if (twinTimerRef.current !== null) window.clearInterval(twinTimerRef.current);
    uploadTimerRef.current = null;
    commandTimerRef.current = null;
    twinTimerRef.current = null;
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
    analyserRef.current = null;
    micReadyRef.current = false;
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      void audioContextRef.current.close();
    }
    audioContextRef.current = null;
  }, [onMotion, stopBeep, stopPreviewLoop, stopTorchStrobe]);

  const start = useCallback(async () => {
    if (!mountedRef.current || runningRef.current || !configRef.current.deviceToken) return;
    runningRef.current = true;
    setRunning(true);
    setNetworkError('');
    window.addEventListener('devicemotion', onMotion);
    uploadTimerRef.current = window.setInterval(() => void uploadWindow(), configRef.current.intervalMs);
    commandTimerRef.current = window.setInterval(() => void pollCommands(), 1500);
    twinTimerRef.current = window.setInterval(() => void pollFacilityTwin(), 3000);
    void acquireMic();
    void uploadWindow();
    void pollFacilityTwin();
  }, [acquireMic, onMotion, pollCommands, pollFacilityTwin, uploadWindow]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stop();
    };
  }, [stop]);

  const resetDeviceSession = () => {
    stop();
    handledCmdsRef.current.clear();
    setFacilityTwin(null);
    setTwinError('');
    setNetworkError('');
    setPairSuccess('');
    setRemoteText('INSTRUMENT NORMAL');
    setLastUpload('--');
    setLastCommand('--');
    setLastSnapLabel('--');
    seqRef.current = 0;
    setSeq(0);
    saveOfflineQueue([]);
    setQueueCount(0);
    setFlushNotice('');
  };

  const handleServerSwitched = () => {
    resetDeviceSession();
    const next = loadSensorConfig();
    configRef.current = next;
    setConfig(next);
    setDraft(next);
    setPairCode('');
    setPairAlias('');
    setPairOpen(true);
  };

  const handleRedeem = async () => {
    const cleanCode = pairCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      setNetworkError('请输入主控端生成的 6 位数字配对码');
      return;
    }
    const gen = ++sessionGenRef.current;
    setPairBusy(true);
    setNetworkError('');
    setPairSuccess('');
    try {
      const res = await redeemPairingCode({
        pairingCode: cleanCode,
        deviceName: pairAlias.trim() || undefined,
      });
      if (!mountedRef.current || sessionGenRef.current !== gen) return;
      const data = res.data;
      if (!data) throw new Error('配对响应异常');
      resetDeviceSession();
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
      if (!mountedRef.current || sessionGenRef.current !== gen) return;
      setNetworkError(err instanceof HttpClientError ? err.apiError.message : '配对失败，请确认配对码未过期且服务器可达');
    } finally {
      if (mountedRef.current && sessionGenRef.current === gen) setPairBusy(false);
    }
  };

  const simulateImpact = () => {
    const value = 5.8;
    window.clearTimeout(impactTimer.current);
    setDemoImpact('active');
    impactTimer.current = window.setTimeout(() => {
      setDemoImpact('notice');
      impactTimer.current = window.setTimeout(() => setDemoImpact(null), 3550);
    }, 450);
    vibPeakRef.current = Math.max(vibPeakRef.current, value);
    setVibPeak(vibPeakRef.current);
    triggerAnomalyActions(value, noiseRef.current);
  };

  const saveConfig = () => {
    if (!draft.deviceId.trim() || !draft.deviceToken.trim()) {
      setNetworkError('请输入设备编号和令牌');
      return;
    }
    const changed = draft.deviceId.trim() !== config.deviceId || draft.deviceToken.trim() !== config.deviceToken;
    if (changed) resetDeviceSession();
    const next = setNodeConfig({
      ...(changed ? { instrumentName: undefined, pairedAt: undefined } : {}),
      deviceId: draft.deviceId,
      deviceToken: draft.deviceToken,
      intervalMs: draft.intervalMs,
    });
    configRef.current = next;
    setConfig(next);
    setDraft(next);
    setConfigOpen(false);
  };

  const statusText = networkError ? '缓存待续传' : running ? '采集中' : '待启动';
  const displayedVib = demoImpact === 'active' ? 5.8 : vib;

  return (
    <div className="gnode-page">
      {demoImpact && (
        <div role="status" style={{
          position: 'fixed', bottom: 'calc(20px + env(safe-area-inset-bottom))',
          left: '50%', transform: 'translateX(-50%)', zIndex: 10000, pointerEvents: 'none',
          width: 'max-content', maxWidth: '90vw', textAlign: 'center', fontSize: 14,
          background: '#422D0A', color: '#FFEDBB', borderRadius: 18, padding: '10px 16px',
        }}>
          已注入演示模拟冲击 · 仅用于答辩演练，非真实机械故障
        </div>
      )}
      {strobe && (
        <div
          className="node-strobe"
          style={{ backgroundColor: 'var(--node-alarm-color, #E11D48)' }}
          onClick={acknowledge}
        >
          <div className="node-strobe-title">仪器异常 · 远程声光告警</div>
          <div className="node-strobe-sub">
            {remoteText} · {torchOn ? '闪光灯爆闪中 · ' : ''}轻触屏幕本地消音
          </div>
        </div>
      )}

      {/* Fixed Google Material 3 Frosted Top Bar */}
      <header className="gnode-topbar">
        <button className="gnode-icon-btn" type="button" onClick={onExit} aria-label="返回主控台">
          <UiIcon name="back" size={18} />
          <span>主控台</span>
        </button>

        <div className={`gnode-status-chip ${networkError ? 'is-warn' : running ? 'is-live' : ''}`}>
          <i className="gnode-status-dot" />
          <span>{statusText}</span>
        </div>

        <div className="gnode-top-right">
          {batteryText && (
            <span className="gnode-bat-tag">
              <UiIcon name="battery" size={13} />
              <span>{batteryText}</span>
            </span>
          )}
          <button
            className="gnode-pair-toggle"
            type="button"
            onClick={() => setPairOpen((v) => !v)}
          >
            {pairOpen ? '收起' : '配对'}
          </button>
        </div>
      </header>

      <div className="gnode-scroll">
        <div className="gnode-shell">
          {/* Minimalist Google / Antigravity Hero Surface */}
          <section className={`gnode-card gnode-hero ${running ? 'is-live' : ''}`}>
            <div className="gnode-hero-head">
              <div className="gnode-hero-meta">
                <div className="gnode-eyebrow-row">
                  <span className="gnode-eyebrow">SENSOR NODE · {config.deviceId}</span>
                  <button
                    type="button"
                    className="help-tip-btn"
                    aria-label="节点模式说明"
                    onClick={() =>
                      setHelpDialog({
                        title: '边缘传感节点模式说明',
                        body: '本模式将本机作为绑定在仪器旁的独立物理传感器：\n1. 免登录个人账号，仅凭 6 位配对码领取单设备 Token，严格隔离；\n2. 平时按稳态周期上报，遇异常震动/高噪音 0 延迟突发秒推；\n3. 支持远程后置 LED 闪光灯爆闪、中文语音喊话、对讲播放及故障现场抓拍；\n4. 断网自动缓存最多 50 条样本，恢复联网按原 sampleId 幂等补传。',
                      })
                    }
                  >
                    ?
                  </button>
                </div>
                <h1 className="gnode-title">{config.instrumentName || '未绑定高值仪器'}</h1>
                <p className="gnode-desc">
                  {running
                    ? `稳态 ${(config.intervalMs / 1000).toFixed(1)}s · 突变秒推 · 最近上报 ${lastUpload}`
                    : isBound
                      ? '已就绪，点击下方按钮开始采集并同步主控端'
                      : '输入主控端生成的 6 位配对码，一键绑定上线'}
                </p>
              </div>
            </div>

            <button
              type="button"
              className={`gnode-primary-cta ${running ? 'is-running' : ''}`}
              disabled={!isBound && !config.deviceToken}
              onClick={() => void (running ? stop() : start())}
            >
              <UiIcon name={running ? 'stop' : 'play'} size={17} />
              <span>{running ? '停止实时采集' : '启动实时采集'}</span>
            </button>

            <div className="gnode-cap-row">
              <span className={`gnode-cap-pill ${torchSupported ? 'is-ready' : ''}`}>
                <UiIcon name="flashlight" size={13} />
                <span>{torchSupported ? '闪光灯就绪' : '无闪光灯'}</span>
              </span>
              <span className="gnode-cap-pill is-ready">
                <UiIcon name="speaker" size={13} />
                <span>中文播报</span>
              </span>
              <span className={`gnode-cap-pill ${previewActive ? 'is-active' : ''}`}>
                <UiIcon name="camera" size={13} />
                <span>{previewActive ? '1fps 看护中' : `抓拍 ${lastSnapLabel}`}</span>
              </span>
            </div>

            {pairSuccess && <div className="gnode-notice is-ok">{pairSuccess}</div>}
            {networkError && <div className="gnode-notice is-err">{networkError}</div>}
          </section>

          {/* Clean 6-digit Pairing Sheet */}
          {pairOpen && (
            <section className="gnode-card gnode-pair-card">
              <div className="gnode-section-head">
                <div>
                  <div className="gnode-eyebrow">SELF-SERVICE PAIRING</div>
                  <h2 className="gnode-h2">6 位配对码快速绑定</h2>
                </div>
              </div>
              <p className="gnode-desc">在平板/主控端「硬件管理」生成 6 位配对码，输入后自动领凭据并上线。</p>
              <div className="gnode-pair-form">
                <input
                  className="gnode-code-input"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
                <input
                  className="input"
                  maxLength={60}
                  placeholder="节点备注（选填，如：主轴箱手机）"
                  value={pairAlias}
                  onChange={(e) => setPairAlias(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-lg full btn-pill"
                  disabled={pairBusy || pairCode.length !== 6}
                  onClick={() => void handleRedeem()}
                >
                  {pairBusy ? '正在配对…' : '确认配对并启动'}
                </button>
              </div>
            </section>
          )}

          {/* Offline Cache Queue Bar */}
          {(queueCount > 0 || flushNotice) && (
            <section className="gnode-card gnode-queue-card">
              <div className="gnode-queue-left">
                <Chip tone={queueCount > 0 ? 'warn' : 'safe'}>
                  断网缓存 {queueCount}/{MAX_OFFLINE_QUEUE}
                </Chip>
                {flushNotice && <span className="gnode-flush-text">{flushNotice}</span>}
              </div>
              {queueCount > 0 && (
                <button
                  type="button"
                  className="btn btn-tint btn-xs btn-pill"
                  disabled={flushing}
                  onClick={() => void flushOfflineQueue(50)}
                >
                  {flushing ? '补传中…' : '立即补传'}
                </button>
              )}
            </section>
          )}

          {/* Two Clean Side-by-Side Telemetry Cards (Google Pixel style) */}
          <div className="gnode-metrics-grid">
            <article className="gnode-card gnode-metric">
              <div className="gnode-metric-head">
                <span className="gnode-metric-icon tone-indigo">
                  <UiIcon name="waveform" size={16} />
                </span>
                <div className="gnode-metric-titles">
                  <span className="gnode-metric-name">仪器震动</span>
                  <span className="gnode-metric-sub">
                    {demoImpact === 'active' ? <Chip tone="warn">演示注入</Chip> : 'MEMS 三轴'}
                  </span>
                </div>
              </div>
              <div className="gnode-metric-val">
                <span>{displayedVib.toFixed(2)}</span>
                <small>m/s²</small>
              </div>
              <div className="gnode-bar">
                <i className="bar-indigo" style={{ width: `${Math.min(100, (displayedVib / 10) * 100)}%` }} />
              </div>
              <div className="gnode-metric-foot">
                <span>峰值 {vibPeak.toFixed(2)}</span>
                <button type="button" className="gnode-mini-action" onClick={simulateImpact}>
                  模拟撞击
                </button>
              </div>
            </article>

            <article className="gnode-card gnode-metric">
              <div className="gnode-metric-head">
                <span className="gnode-metric-icon tone-sky">
                  <UiIcon name="mic" size={16} />
                </span>
                <div className="gnode-metric-titles">
                  <span className="gnode-metric-name">运行噪音</span>
                  <span className="gnode-metric-sub">相对声压</span>
                </div>
              </div>
              <div className="gnode-metric-val">
                <span>{Math.round(noise)}</span>
                <small>dB</small>
              </div>
              <div className="gnode-bar">
                <i className="bar-sky" style={{ width: `${Math.min(100, Math.max(0, ((noise - 30) / 80) * 100))}%` }} />
              </div>
              <div className="gnode-metric-foot">
                <span>峰值 {Math.round(noisePeak)}</span>
                <span className={`gnode-mic-pill ${micStatus === 'ready' ? 'is-ok' : ''}`}>
                  {micStatus === 'ready' ? '采集中' : micStatus === 'prompt' ? '待启动' : '未授权'}
                </span>
              </div>
            </article>
          </div>

          {/* Digital Twin Lab Facility & Safety Interlock Display */}
          {facilityTwin && (
            <section className={`gnode-card gnode-twin-card ${facilityTwin.virtualEstop ? 'is-estop' : ''}`}>
              <div className="gnode-eyebrow-row">
                <span className="gnode-eyebrow">实验室数字孪生设施屏 · {facilityTwin.instrumentName}</span>
                <Chip tone={facilityTwin.virtualEstop ? 'critical' : facilityTwin.activeDiagnosis ? 'warn' : 'safe'}>
                  {facilityTwin.virtualEstop ? '软急停联锁断电' : facilityTwin.activeDiagnosis ? '联动处置中' : '设施正常'}
                </Chip>
              </div>
              {facilityTwin.virtualEstop && (
                <div className="gnode-estop-alert">
                  <strong>边缘安全联锁已触发（模拟主电闸锁定断开）</strong>
                  <span>{facilityTwin.estopReason || '检测到高危烟雾/火情，需排查现场后在主控端复位'}</span>
                </div>
              )}
              {facilityTwin.activeDiagnosis && (
                <div className={`gnode-diag-pill tone-${facilityTwin.activeDiagnosis.severity}`}>
                  <strong>
                    {facilityTwin.activeDiagnosis.simulated ? '[模拟演练] ' : ''}
                    {facilityTwin.activeDiagnosis.code}
                  </strong>
                  <span>{facilityTwin.activeDiagnosis.message}</span>
                </div>
              )}
              {twinError && <div className="gnode-notice is-err">{twinError}</div>}
              <div className="gnode-twin-grid">
                {(['power_breaker', 'lighting', 'ac', 'exhaust_fan', 'dehumidifier'] as FacilityKey[]).map((key) => {
                  const f = facilityTwin.facilities[key];
                  if (!f) return null;
                  const locked = f.locked || (key === 'power_breaker' && facilityTwin.virtualEstop);
                  const busy = twinBusyKey === key;
                  return (
                    <button
                      type="button"
                      key={key}
                      className={`gnode-twin-tile ${locked ? 'is-locked' : f.on ? 'is-on' : 'is-off'}`}
                      disabled={busy}
                      onClick={() => void handleDirectToggleFacility(key)}
                    >
                      <div className="gnode-twin-top">
                        <strong>{f.label}</strong>
                        <span className="gnode-twin-state">{busy ? '切换中' : locked ? '联锁断开' : f.on ? '运行中' : '已关闭'}</span>
                      </div>
                      <span className="gnode-twin-mode">{f.mode} · 点此直控</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Field Signboard & Manual Snapshot */}
          <section className="gnode-card gnode-sign-card">
            <div className="gnode-sign-body">
              <span className="gnode-eyebrow">远程警示牌</span>
              <strong className="gnode-sign-text">{remoteText}</strong>
            </div>
            <button
              type="button"
              className="btn btn-tint btn-sm btn-pill"
              disabled={!running}
              onClick={() => void captureAndUploadSnapshot('manual')}
            >
              <UiIcon name="camera" size={14} />
              <span>拍一张</span>
            </button>
          </section>

          {/* Compact Telemetry Footer Strip */}
          <section className="gnode-stats-strip">
            <div className="gnode-stat-cell">
              <span>序号</span>
              <strong>#{seq}</strong>
            </div>
            <div className="gnode-stat-cell">
              <span>缓存</span>
              <strong>{queueCount}/{MAX_OFFLINE_QUEUE}</strong>
            </div>
            <div className="gnode-stat-cell">
              <span>上报</span>
              <strong>{lastUpload}</strong>
            </div>
            <div className="gnode-stat-cell">
              <span>指令</span>
              <strong>{lastCommand}</strong>
            </div>
          </section>

          {/* Collapsible Advanced Config & Server Drawer */}
          <section className="gnode-card compact-card">
            <button
              type="button"
              className="server-toggle"
              onClick={() => setConfigOpen((v) => !v)}
            >
              <UiIcon name="gear" size={15} className="text-secondary" />
              <span className="server-label">
                高级参数与服务器 · {getServerUrl().replace(/^https?:\/\//, '')}
              </span>
              <Chip tone="primary">{configOpen ? '收起 ⌃' : '展开 ⌄'}</Chip>
            </button>
            {configOpen && (
              <div className="server-body" style={{ paddingTop: 10 }}>
                <label className="gnode-field">
                  <span>设备编号 deviceId</span>
                  <input
                    className="input"
                    value={draft.deviceId}
                    onChange={(e) => setDraft({ ...draft, deviceId: e.target.value })}
                  />
                </label>
                <label className="gnode-field">
                  <span>设备令牌 Device Token</span>
                  <input
                    className="input"
                    value={draft.deviceToken}
                    onChange={(e) => setDraft({ ...draft, deviceToken: e.target.value })}
                  />
                </label>
                <label className="gnode-field">
                  <span>稳态上报周期（毫秒，突变仍秒推）</span>
                  <input
                    className="input"
                    type="number"
                    min="1000"
                    max="60000"
                    value={draft.intervalMs}
                    onChange={(e) => setDraft({ ...draft, intervalMs: Number(e.target.value) })}
                  />
                </label>
                <ServerPanel onServerSwitched={handleServerSwitched} />
                <button type="button" className="btn btn-primary full btn-pill" onClick={saveConfig}>
                  保存配置
                </button>
              </div>
            )}
          </section>
        </div>
      </div>

      {helpDialog && (
        <div className="modal-backdrop" onClick={() => setHelpDialog(null)}>
          <section className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-pill tone-primary" />
            <h2 className="modal-title">{helpDialog.title}</h2>
            <p className="modal-message">{helpDialog.body}</p>
            <div className="modal-actions">
              <button type="button" className="btn-modal-confirm tone-primary" onClick={() => setHelpDialog(null)}>
                我知道了
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
