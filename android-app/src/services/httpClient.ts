import { Capacitor, CapacitorHttp, type HttpOptions } from '@capacitor/core';
import { clearAuth, getAccessToken, getServerUrl } from '../config';
import type {
  Alarm,
  ApiEnvelope,
  ApiError,
  AutomationState,
  CommandCreate,
  CommandDetail,
  CommandReceipt,
  DailyTelemetry,
  Device,
  DeviceDetail,
  DeviceFacilityTwin,
  EventLog,
  FacilityKey,
  HealthData,
  Hi3861ProvisionResponse,
  InstrumentDetail,
  InstrumentExportReport,
  InstrumentMember,
  InstrumentSummary,
  LatestTelemetry,
  LoginData,
  LoginRequest,
  NodeKind,
  PhonePairingCodeResponse,
  RedeemPairingResponse,
  RegisterRequest,
  SnapshotListResponse,
  TelemetryPoint,
  Threshold,
  ThresholdUpdate,
  User,
  VoiceBroadcastResponse,
} from '../types';

export class HttpClientError extends Error {
  public readonly apiError: ApiError;
  public readonly statusCode: number;
  public readonly traceId: string;

  constructor(apiError: ApiError, statusCode: number, traceId: string) {
    super(apiError.message);
    this.apiError = apiError;
    this.statusCode = statusCode;
    this.traceId = traceId;
  }
}

export interface LogoutResult {
  loggedOut: boolean;
}

export interface AckResult {
  alarmId: number;
  state: string;
}

type NetworkListener = (offline: boolean, message: string) => void;
type UnauthorizedListener = () => void;

let networkListener: NetworkListener | undefined;
let unauthorizedListener: UnauthorizedListener | undefined;

export function setNetworkListener(listener?: NetworkListener): void {
  networkListener = listener;
}

export function setUnauthorizedHandler(listener?: UnauthorizedListener): void {
  unauthorizedListener = listener;
}

function endpoint(path: string): string {
  return `${getServerUrl().replace(/\/$/, '')}${path}`;
}

function parseEnvelope<T>(raw: unknown): ApiEnvelope<T> {
  if (raw && typeof raw === 'object' && 'ok' in (raw as Record<string, unknown>)) {
    return raw as ApiEnvelope<T>;
  }
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as ApiEnvelope<T>;
    } catch {
      // fall through
    }
  }
  return {
    ok: false,
    data: null,
    error: { code: 'PARSE_ERROR', message: '服务器响应格式无效' },
    traceId: '',
    serverTime: '',
  };
}

async function rawHttp<T>(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  headers: Record<string, string>,
  body?: unknown,
  trackNetwork = true,
  handle401 = true,
): Promise<ApiEnvelope<T>> {
  const url = endpoint(path);
  let statusCode = 0;
  let rawData: unknown;

  try {
    if (Capacitor.isNativePlatform()) {
      const options: HttpOptions = {
        url,
        method,
        headers,
        connectTimeout: 8000,
        readTimeout: 10000,
        responseType: 'text',
      };
      if (body !== undefined) {
        options.data = body;
      }
      const res = await CapacitorHttp.request(options);
      statusCode = res.status;
      rawData = res.data;
    } else {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
        statusCode = res.status;
        rawData = await res.text();
      } finally {
        window.clearTimeout(timeout);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '无法连接服务器';
    if (trackNetwork) networkListener?.(true, msg);
    throw err instanceof Error ? err : new Error(msg);
  }

  if (trackNetwork) networkListener?.(false, '');

  const envelope = parseEnvelope<T>(rawData);
  if (handle401 && statusCode === 401) {
    clearAuth();
    unauthorizedListener?.();
  }
  if (!envelope.ok || statusCode < 200 || statusCode >= 300) {
    const apiError: ApiError = envelope.error ?? {
      code: `HTTP_${statusCode}`,
      message: `请求失败 (${statusCode})`,
    };
    throw new HttpClientError(apiError, statusCode, envelope.traceId);
  }
  return envelope;
}

async function fetchBinaryDataUrl(
  path: string,
  headers: Record<string, string>,
  fallbackMime: string,
): Promise<string> {
  const url = endpoint(path);
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method: 'GET',
      headers,
      connectTimeout: 8000,
      readTimeout: 10000,
      responseType: 'blob',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new HttpClientError({ code: `HTTP_${res.status}`, message: `媒体拉取失败 (${res.status})` }, res.status, '');
    }
    const contentType =
      res.headers?.['content-type'] || res.headers?.['Content-Type'] || fallbackMime;
    const base64 = typeof res.data === 'string' ? res.data.replace(/\s+/g, '') : '';
    if (!base64) throw new Error('媒体内容为空');
    return base64.startsWith('data:') ? base64 : `data:${contentType.split(';')[0]};base64,${base64}`;
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) {
      throw new HttpClientError({ code: `HTTP_${res.status}`, message: `媒体拉取失败 (${res.status})` }, res.status, '');
    }
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('媒体解码失败'));
      reader.readAsDataURL(blob);
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token.length > 0) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function request<T>(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<ApiEnvelope<T>> {
  return rawHttp<T>(path, method, { 'Content-Type': 'application/json', ...authHeaders() }, body, true, true);
}

function publicRequest<T>(path: string, method: 'POST', body?: unknown): Promise<ApiEnvelope<T>> {
  return rawHttp<T>(path, method, { 'Content-Type': 'application/json' }, body, false, false);
}

function deviceRequest<T>(
  path: string,
  method: 'GET' | 'POST',
  deviceToken: string,
  body?: unknown,
): Promise<ApiEnvelope<T>> {
  return rawHttp<T>(
    path,
    method,
    { 'Content-Type': 'application/json', 'X-Device-Token': deviceToken },
    body,
    false,
    false,
  );
}

export interface DeviceTelemetryReading {
  sensorKey: string;
  value: number;
  unit: string;
  rawValue?: number;
  quality?: string;
}

export interface DeviceTelemetryPayload {
  sampleId: string;
  bootId: string;
  seq: number;
  boardProfile: string;
  sampledAt?: string;
  readings: DeviceTelemetryReading[];
}

export interface DeviceCommandResultPayload {
  status: 'succeeded' | 'failed';
  resultCode: string;
  resultMessage: string;
  actualState: Record<string, unknown>;
}

export const postDeviceTelemetry = (deviceId: string, deviceToken: string, payload: DeviceTelemetryPayload) =>
  deviceRequest<unknown>(`/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry`, 'POST', deviceToken, payload);
export const pullPendingCommands = (deviceId: string, deviceToken: string) =>
  deviceRequest<unknown[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/commands/pending`, 'GET', deviceToken);
export const postCommandResult = (
  deviceId: string,
  deviceToken: string,
  cmdId: string,
  payload: DeviceCommandResultPayload,
) =>
  deviceRequest<unknown>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/commands/${encodeURIComponent(cmdId)}/result`,
    'POST',
    deviceToken,
    payload,
  );
export const postDeviceSnapshot = (
  deviceId: string,
  deviceToken: string,
  payload: { imageBase64: string; trigger?: 'manual' | 'alarm' | 'preview'; alarmId?: number; capturedAt?: string },
) =>
  deviceRequest<unknown>(`/api/v1/devices/${encodeURIComponent(deviceId)}/snapshots`, 'POST', deviceToken, payload);
export const fetchDeviceVoiceClip = (deviceId: string, deviceToken: string, clipId: string, fallbackMime = 'audio/webm') =>
  fetchBinaryDataUrl(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/voice/${encodeURIComponent(clipId)}`,
    { 'X-Device-Token': deviceToken },
    fallbackMime,
  );
export const fetchDeviceFacilityTwin = (deviceId: string, deviceToken: string) =>
  deviceRequest<DeviceFacilityTwin>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/facility-twin`,
    'GET',
    deviceToken,
  );
export const controlDeviceFacility = (
  deviceId: string,
  deviceToken: string,
  facilityKey: FacilityKey,
  payload: { on: boolean; mode?: string },
) =>
  deviceRequest<DeviceFacilityTwin>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/facilities/${encodeURIComponent(facilityKey)}`,
    'POST',
    deviceToken,
    payload,
  );

function buildQuery(params: Record<string, string | number | undefined>): string {
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

export const checkHealth = () => rawHttp<HealthData>('/api/v1/health', 'GET', {}, undefined, true, false);
export const login = (payload: LoginRequest) => request<LoginData>('/api/v1/auth/login', 'POST', payload);
export const register = (payload: RegisterRequest) => request<User>('/api/v1/auth/register', 'POST', payload);
export const logout = () => request<LogoutResult>('/api/v1/auth/logout', 'POST');
export const me = () => request<User>('/api/v1/auth/me', 'GET');

// Enterprise Instruments, Pairing & Media
export const fetchInstruments = () => request<InstrumentSummary[]>('/api/v1/instruments', 'GET');
export const createInstrument = (payload: { name: string; location?: string }) =>
  request<InstrumentSummary>('/api/v1/instruments', 'POST', payload);
export const fetchInstrumentDetail = (instrumentId: number) =>
  request<InstrumentDetail>(`/api/v1/instruments/${instrumentId}`, 'GET');
export const updateInstrument = (instrumentId: number, payload: { name?: string; location?: string }) =>
  request<InstrumentDetail>(`/api/v1/instruments/${instrumentId}`, 'PATCH', payload);
export const exportInstrumentReport = (instrumentId: number, days = 7) =>
  request<InstrumentExportReport>(`/api/v1/instruments/${instrumentId}/export${buildQuery({ format: 'json', days })}`, 'GET');
export const deleteInstrument = (instrumentId: number) =>
  request<{ instrumentId: number; deleted: boolean }>(`/api/v1/instruments/${instrumentId}`, 'DELETE');
export const createPhonePairingCode = (instrumentId: number) =>
  request<PhonePairingCodeResponse>(`/api/v1/instruments/${instrumentId}/pairing-codes`, 'POST', {
    nodeKind: 'phone',
  });
export const provisionHi3861Node = (instrumentId: number, deviceName?: string) =>
  request<Hi3861ProvisionResponse>(`/api/v1/instruments/${instrumentId}/pairing-codes`, 'POST', {
    nodeKind: 'hi3861',
    deviceName,
  });
export const unbindInstrumentNode = (instrumentId: number, nodeKind: NodeKind) =>
  request<{ instrumentId: number; nodeKind: NodeKind; unboundDeviceId: string }>(
    `/api/v1/instruments/${instrumentId}/nodes/${nodeKind}`,
    'DELETE',
  );
export const upsertInstrumentMember = (
  instrumentId: number,
  payload: { username: string; role: 'viewer' | 'operator' },
) => request<InstrumentMember>(`/api/v1/instruments/${instrumentId}/members`, 'POST', payload);
export const removeInstrumentMember = (instrumentId: number, userId: number) =>
  request<{ instrumentId: number; userId: number; removed: boolean }>(
    `/api/v1/instruments/${instrumentId}/members/${userId}`,
    'DELETE',
  );
export const redeemPairingCode = (payload: { pairingCode: string; deviceName?: string }) =>
  publicRequest<RedeemPairingResponse>('/api/v1/pairing/redeem', 'POST', payload);

export const fetchInstrumentSnapshots = (instrumentId: number, limit = 10) =>
  request<SnapshotListResponse>(`/api/v1/instruments/${instrumentId}/snapshots${buildQuery({ limit })}`, 'GET');
export const fetchSnapshotImageDataUrl = (instrumentId: number, snapshotId: number) =>
  fetchBinaryDataUrl(`/api/v1/instruments/${instrumentId}/snapshots/${snapshotId}/image`, authHeaders(), 'image/jpeg');
export const fetchPreviewImageDataUrl = (instrumentId: number) =>
  fetchBinaryDataUrl(`/api/v1/instruments/${instrumentId}/snapshots/preview?t=${Date.now()}`, authHeaders(), 'image/jpeg');
export const sendVoiceBroadcast = (
  instrumentId: number,
  payload: { audioBase64: string; mimeType: string; durationMs?: number },
) => request<VoiceBroadcastResponse>(`/api/v1/instruments/${instrumentId}/voice`, 'POST', payload);

// Tenant-isolated Device Endpoints
export const fetchDevices = () => request<Device[]>('/api/v1/devices', 'GET');
export const fetchDevice = (deviceId: string) =>
  request<DeviceDetail>(`/api/v1/devices/${encodeURIComponent(deviceId)}`, 'GET');
export const updateControlMode = (deviceId: string, controlMode: string) =>
  request<Device>(`/api/v1/devices/${encodeURIComponent(deviceId)}/mode`, 'PATCH', { controlMode });
export const fetchLatest = (deviceId: string) =>
  request<LatestTelemetry[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry/latest`, 'GET');
export const fetchHistory = (deviceId: string, sensor: string, limit: number, from?: string) =>
  request<TelemetryPoint[]>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry${buildQuery({ sensor, limit, from })}`,
    'GET',
  );
export const fetchDailyTelemetry = (deviceId: string, sensor?: string, limit = 30) =>
  request<DailyTelemetry[]>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry/daily${buildQuery({ sensor, limit })}`,
    'GET',
  );
export const fetchThresholds = (deviceId: string) =>
  request<Threshold[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/thresholds`, 'GET');
export const updateThreshold = (deviceId: string, sensor: string, payload: ThresholdUpdate) =>
  request<Threshold>(
    `/api/v1/devices/${encodeURIComponent(deviceId)}/thresholds/${encodeURIComponent(sensor)}`,
    'PUT',
    payload,
  );
export const fetchAlarms = (deviceId?: string, state?: string) =>
  request<Alarm[]>(`/api/v1/alarms${buildQuery({ deviceId, state })}`, 'GET');
export const ackAlarm = (alarmId: number) => request<AckResult>(`/api/v1/alarms/${alarmId}/ack`, 'POST');
export const resolveAlarm = (alarmId: number) => request<AckResult>(`/api/v1/alarms/${alarmId}/resolve`, 'POST');
export const updateAutomationConfig = (
  instrumentId: number,
  payload: Partial<Pick<AutomationState, 'autoLinkageEnabled' | 'nightGuardEnabled' | 'scheduleEnabled' | 'schedules'>>,
) => request<AutomationState>(`/api/v1/instruments/${instrumentId}/automation`, 'PATCH', payload);
export const controlFacility = (
  instrumentId: number,
  facilityKey: FacilityKey,
  payload: { on: boolean; mode?: string },
) => request<AutomationState>(`/api/v1/instruments/${instrumentId}/facilities/${encodeURIComponent(facilityKey)}`, 'POST', payload);
export const resetVirtualEstop = (instrumentId: number) =>
  request<AutomationState>(`/api/v1/instruments/${instrumentId}/estop/reset`, 'POST');
export const triggerSimulatedScenario = (
  instrumentId: number,
  scenario: 'fire_estop' | 'temp_cooling' | 'impact_collision' | 'night_intrusion' | 'clear_demo',
) => request<AutomationState>(`/api/v1/instruments/${instrumentId}/automation/simulate`, 'POST', { scenario });
export const createCommand = (deviceId: string, payload: CommandCreate) =>
  request<CommandReceipt>(`/api/v1/devices/${encodeURIComponent(deviceId)}/commands`, 'POST', payload);
export const fetchCommand = (cmdId: string) =>
  request<CommandDetail>(`/api/v1/commands/${encodeURIComponent(cmdId)}`, 'GET');
export const fetchEvents = (deviceId?: string, limit = 50) =>
  request<EventLog[]>(`/api/v1/events${buildQuery({ deviceId, limit })}`, 'GET');
