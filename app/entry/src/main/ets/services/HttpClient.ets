import { http } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';
import { getAccessToken, getServerUrl, getBundledCaPath, clearAuth } from '../common/config';
import {
  ApiEnvelope,
  ApiError,
  ControlModeRequest,
  HealthData,
  LoginData,
  LoginRequest,
  RegisterRequest,
  User,
  Device,
  DeviceDetail,
  InstrumentSummary,
  InstrumentDetail,
  InstrumentCreateRequest,
  InstrumentUpdateRequest,
  InstrumentExportReport,
  PairingCodeRequest,
  PhonePairingCodeResponse,
  Hi3861ProvisionResponse,
  MemberUpsertRequest,
  InstrumentMember,
  DeleteResult,
  UnbindNodeResult,
  RemoveMemberResult,
  LatestTelemetry,
  TelemetryPoint,
  DailyTelemetry,
  Threshold,
  ThresholdUpdate,
  Alarm,
  CommandCreate,
  CommandReceipt,
  CommandDetail,
  EventLog,
  SnapshotListResponse,
  AutomationState,
  AutomationConfigPatch,
  FacilityControlRequest,
  SimulateScenarioRequest
} from '../models/types';

export class HttpClientError extends Error {
  public apiError: ApiError;
  public statusCode: number;
  public traceId: string;
  constructor(apiError: ApiError, statusCode: number, traceId: string) {
    super(apiError.message);
    this.apiError = apiError;
    this.statusCode = statusCode;
    this.traceId = traceId;
  }
}

interface RequestHeaders { 'Content-Type': string; Authorization?: string; }
interface QueryOptions { sensor?: string; limit?: number; deviceId?: string; state?: string; from?: string; to?: string; }
export interface LogoutResult { loggedOut: boolean; }
export interface AckResult { alarmId: number; state: string; }

let unauthorizedHandler: (() => void) | undefined = undefined;
export function setUnauthorizedHandler(handler: () => void): void { unauthorizedHandler = handler; }

function endpoint(path: string): string { return `${getServerUrl().replace(/\/$/, '')}${path}`; }

function parseEnvelope<T>(raw: string): ApiEnvelope<T> {
  try {
    return JSON.parse(raw) as ApiEnvelope<T>;
  } catch (error) {
    return {
      ok: false,
      data: null,
      error: { code: 'PARSE_ERROR', message: 'Invalid server response' },
      traceId: '',
      serverTime: ''
    };
  }
}

async function request<T>(path: string, method: http.RequestMethod, body?: Object): Promise<ApiEnvelope<T>> {
  const requestObject: http.HttpRequest = http.createHttp();
  try {
    const headers: RequestHeaders = { 'Content-Type': 'application/json' };
    const token: string = getAccessToken();
    if (token.length > 0) headers.Authorization = `Bearer ${token}`;
    const url: string = endpoint(path);
    const options: http.HttpRequestOptions = {
      method,
      connectTimeout: 8000,
      readTimeout: 8000,
      expectDataType: http.HttpDataType.STRING,
      header: headers,
      extraData: body === undefined ? undefined : JSON.stringify(body)
    };
    const caPath: string = getBundledCaPath();
    if (url.toLowerCase().startsWith('https://') && url.toLowerCase().includes('frp-cat.com') && caPath.length > 0) {
      options.caPath = caPath;
    }
    let response: http.HttpResponse;
    try {
      response = await requestObject.request(url, options);
    } catch (error) {
      const count: number = AppStorage.get<number>('networkRetryCount') ?? 0;
      AppStorage.setOrCreate<string>('networkErrorMsg', (error as Error).message || '无法连接服务器');
      AppStorage.setOrCreate<number>('networkRetryCount', count + 1);
      AppStorage.setOrCreate<boolean>('networkOffline', true);
      throw error as Error;
    }
    AppStorage.setOrCreate<number>('networkRetryCount', 0);
    AppStorage.setOrCreate<string>('networkErrorMsg', '');
    AppStorage.setOrCreate<boolean>('networkOffline', false);
    const envelope: ApiEnvelope<T> = parseEnvelope<T>(String(response.result));
    if (response.responseCode === 401) {
      clearAuth();
      if (unauthorizedHandler !== undefined) unauthorizedHandler();
    }
    if (!envelope.ok || response.responseCode < 200 || response.responseCode >= 300) {
      const error: ApiError = envelope.error ?? { code: `HTTP_${response.responseCode}`, message: 'Request failed' };
      throw new HttpClientError(error, response.responseCode, envelope.traceId);
    }
    return envelope;
  } finally {
    requestObject.destroy();
  }
}

function query(options: QueryOptions): string {
  const values: string[] = [];
  if (options.sensor !== undefined) values.push(`sensor=${encodeURIComponent(options.sensor)}`);
  if (options.limit !== undefined) values.push(`limit=${options.limit}`);
  if (options.deviceId !== undefined) values.push(`deviceId=${encodeURIComponent(options.deviceId)}`);
  if (options.state !== undefined) values.push(`state=${encodeURIComponent(options.state)}`);
  if (options.from !== undefined) values.push(`from=${encodeURIComponent(options.from)}`);
  if (options.to !== undefined) values.push(`to=${encodeURIComponent(options.to)}`);
  return values.length > 0 ? `?${values.join('&')}` : '';
}

export async function checkHealth(): Promise<ApiEnvelope<HealthData>> { return request<HealthData>('/api/v1/health', http.RequestMethod.GET); }
export async function login(payload: LoginRequest): Promise<ApiEnvelope<LoginData>> { return request<LoginData>('/api/v1/auth/login', http.RequestMethod.POST, payload as Object); }
export async function register(payload: RegisterRequest): Promise<ApiEnvelope<User>> { return request<User>('/api/v1/auth/register', http.RequestMethod.POST, payload as Object); }
export async function logout(): Promise<ApiEnvelope<LogoutResult>> { return request<LogoutResult>('/api/v1/auth/logout', http.RequestMethod.POST); }
export async function me(): Promise<ApiEnvelope<User>> { return request<User>('/api/v1/auth/me', http.RequestMethod.GET); }

// Enterprise Instruments & Self-Service Pairing
export async function fetchInstruments(): Promise<ApiEnvelope<InstrumentSummary[]>> {
  return request<InstrumentSummary[]>('/api/v1/instruments', http.RequestMethod.GET);
}
export async function createInstrument(payload: InstrumentCreateRequest): Promise<ApiEnvelope<InstrumentSummary>> {
  return request<InstrumentSummary>('/api/v1/instruments', http.RequestMethod.POST, payload as Object);
}
export async function fetchInstrumentDetail(instrumentId: number): Promise<ApiEnvelope<InstrumentDetail>> {
  return request<InstrumentDetail>(`/api/v1/instruments/${instrumentId}`, http.RequestMethod.GET);
}
export async function updateInstrument(instrumentId: number, payload: InstrumentUpdateRequest): Promise<ApiEnvelope<InstrumentDetail>> {
  return request<InstrumentDetail>(`/api/v1/instruments/${instrumentId}`, http.RequestMethod.PATCH, payload as Object);
}
export async function exportInstrumentReport(instrumentId: number, days: number = 7): Promise<ApiEnvelope<InstrumentExportReport>> {
  return request<InstrumentExportReport>(`/api/v1/instruments/${instrumentId}/export?format=json&days=${days}`, http.RequestMethod.GET);
}
export async function deleteInstrument(instrumentId: number): Promise<ApiEnvelope<DeleteResult>> {
  return request<DeleteResult>(`/api/v1/instruments/${instrumentId}`, http.RequestMethod.DELETE);
}
export async function createPhonePairingCode(instrumentId: number): Promise<ApiEnvelope<PhonePairingCodeResponse>> {
  const payload: PairingCodeRequest = { nodeKind: 'phone' };
  return request<PhonePairingCodeResponse>(`/api/v1/instruments/${instrumentId}/pairing-codes`, http.RequestMethod.POST, payload as Object);
}
export async function provisionHi3861Node(instrumentId: number): Promise<ApiEnvelope<Hi3861ProvisionResponse>> {
  const payload: PairingCodeRequest = { nodeKind: 'hi3861' };
  return request<Hi3861ProvisionResponse>(`/api/v1/instruments/${instrumentId}/pairing-codes`, http.RequestMethod.POST, payload as Object);
}
export async function unbindInstrumentNode(instrumentId: number, nodeKind: string): Promise<ApiEnvelope<UnbindNodeResult>> {
  return request<UnbindNodeResult>(`/api/v1/instruments/${instrumentId}/nodes/${encodeURIComponent(nodeKind)}`, http.RequestMethod.DELETE);
}
export async function upsertInstrumentMember(instrumentId: number, payload: MemberUpsertRequest): Promise<ApiEnvelope<InstrumentMember>> {
  return request<InstrumentMember>(`/api/v1/instruments/${instrumentId}/members`, http.RequestMethod.POST, payload as Object);
}
export async function removeInstrumentMember(instrumentId: number, userId: number): Promise<ApiEnvelope<RemoveMemberResult>> {
  return request<RemoveMemberResult>(`/api/v1/instruments/${instrumentId}/members/${userId}`, http.RequestMethod.DELETE);
}

// Device APIs
export async function fetchDevices(): Promise<ApiEnvelope<Device[]>> { return request<Device[]>('/api/v1/devices', http.RequestMethod.GET); }
export async function fetchDevice(deviceId: string): Promise<ApiEnvelope<DeviceDetail>> { return request<DeviceDetail>(`/api/v1/devices/${encodeURIComponent(deviceId)}`, http.RequestMethod.GET); }
export async function updateControlMode(deviceId: string, controlMode: string): Promise<ApiEnvelope<Device>> {
  const payload: ControlModeRequest = { controlMode };
  return request<Device>(`/api/v1/devices/${encodeURIComponent(deviceId)}/mode`, http.RequestMethod.PATCH, payload as Object);
}
export async function fetchLatest(deviceId: string): Promise<ApiEnvelope<LatestTelemetry[]>> { return request<LatestTelemetry[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry/latest`, http.RequestMethod.GET); }
export async function fetchHistory(deviceId: string, sensor: string, limit: number, from?: string): Promise<ApiEnvelope<TelemetryPoint[]>> { return request<TelemetryPoint[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry${query({ sensor, limit, from })}`, http.RequestMethod.GET); }
export async function fetchDailyTelemetry(deviceId: string, sensor?: string, limit: number = 30): Promise<ApiEnvelope<DailyTelemetry[]>> { return request<DailyTelemetry[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry/daily${query({ sensor, limit })}`, http.RequestMethod.GET); }
export async function fetchThresholds(deviceId: string): Promise<ApiEnvelope<Threshold[]>> { return request<Threshold[]>(`/api/v1/devices/${encodeURIComponent(deviceId)}/thresholds`, http.RequestMethod.GET); }
export async function updateThreshold(deviceId: string, sensor: string, payload: ThresholdUpdate): Promise<ApiEnvelope<Threshold>> { return request<Threshold>(`/api/v1/devices/${encodeURIComponent(deviceId)}/thresholds/${encodeURIComponent(sensor)}`, http.RequestMethod.PUT, payload as Object); }
export async function fetchAlarms(deviceId?: string, state?: string): Promise<ApiEnvelope<Alarm[]>> { return request<Alarm[]>(`/api/v1/alarms${query({ deviceId, state })}`, http.RequestMethod.GET); }
export async function ackAlarm(alarmId: number): Promise<ApiEnvelope<AckResult>> { return request<AckResult>(`/api/v1/alarms/${alarmId}/ack`, http.RequestMethod.POST); }
export async function resolveAlarm(alarmId: number): Promise<ApiEnvelope<AckResult>> { return request<AckResult>(`/api/v1/alarms/${alarmId}/resolve`, http.RequestMethod.POST); }
export async function updateAutomationConfig(instrumentId: number, payload: AutomationConfigPatch): Promise<ApiEnvelope<AutomationState>> {
  return request<AutomationState>(`/api/v1/instruments/${instrumentId}/automation`, http.RequestMethod.PATCH, payload as Object);
}
export async function controlFacility(instrumentId: number, facilityKey: string, payload: FacilityControlRequest): Promise<ApiEnvelope<AutomationState>> {
  return request<AutomationState>(`/api/v1/instruments/${instrumentId}/facilities/${encodeURIComponent(facilityKey)}`, http.RequestMethod.POST, payload as Object);
}
export async function resetVirtualEstop(instrumentId: number): Promise<ApiEnvelope<AutomationState>> {
  return request<AutomationState>(`/api/v1/instruments/${instrumentId}/estop/reset`, http.RequestMethod.POST);
}
export async function triggerSimulatedScenario(instrumentId: number, payload: SimulateScenarioRequest): Promise<ApiEnvelope<AutomationState>> {
  return request<AutomationState>(`/api/v1/instruments/${instrumentId}/automation/simulate`, http.RequestMethod.POST, payload as Object);
}
export async function createCommand(deviceId: string, payload: CommandCreate): Promise<ApiEnvelope<CommandReceipt>> { return request<CommandReceipt>(`/api/v1/devices/${encodeURIComponent(deviceId)}/commands`, http.RequestMethod.POST, payload as Object); }
export async function fetchCommand(cmdId: string): Promise<ApiEnvelope<CommandDetail>> { return request<CommandDetail>(`/api/v1/commands/${encodeURIComponent(cmdId)}`, http.RequestMethod.GET); }
export async function fetchEvents(deviceId?: string, limit: number = 50): Promise<ApiEnvelope<EventLog[]>> { return request<EventLog[]>(`/api/v1/events${query({ deviceId, limit })}`, http.RequestMethod.GET); }

export async function fetchInstrumentSnapshots(instrumentId: number, limit: number = 10): Promise<ApiEnvelope<SnapshotListResponse>> {
  return request<SnapshotListResponse>(`/api/v1/instruments/${instrumentId}/snapshots?limit=${limit}`, http.RequestMethod.GET);
}

async function fetchBinaryDataUrl(path: string, fallbackMime: string): Promise<string> {
  const requestObject: http.HttpRequest = http.createHttp();
  try {
    const headers: RequestHeaders = { 'Content-Type': 'application/octet-stream' };
    const token: string = getAccessToken();
    if (token.length > 0) headers.Authorization = `Bearer ${token}`;
    const url: string = endpoint(path);
    const options: http.HttpRequestOptions = {
      method: http.RequestMethod.GET,
      connectTimeout: 8000,
      readTimeout: 10000,
      expectDataType: http.HttpDataType.ARRAY_BUFFER,
      header: headers
    };
    const caPath: string = getBundledCaPath();
    if (url.toLowerCase().startsWith('https://') && url.toLowerCase().includes('frp-cat.com') && caPath.length > 0) {
      options.caPath = caPath;
    }
    let response: http.HttpResponse;
    try {
      response = await requestObject.request(url, options);
    } catch (reqErr) {
      throw reqErr as Error;
    }
    if (response.responseCode < 200 || response.responseCode >= 300) {
      throw new HttpClientError({ code: `HTTP_${response.responseCode}`, message: `媒体拉取失败 (${response.responseCode})` }, response.responseCode, '');
    }
    const buf: ArrayBuffer = response.result as ArrayBuffer;
    const bytes: Uint8Array = new Uint8Array(buf);
    if (bytes.byteLength === 0) {
      throw new Error('媒体内容为空');
    }
    let b64: string = '';
    try {
      const helper: util.Base64Helper = new util.Base64Helper();
      b64 = helper.encodeToStringSync(bytes);
    } catch (encodeErr) {
      throw new Error('媒体编码失败');
    }
    return `data:${fallbackMime};base64,${b64}`;
  } finally {
    requestObject.destroy();
  }
}

export async function fetchSnapshotImageDataUrl(instrumentId: number, snapshotId: number): Promise<string> {
  return fetchBinaryDataUrl(`/api/v1/instruments/${instrumentId}/snapshots/${snapshotId}/image`, 'image/jpeg');
}

export async function fetchPreviewImageDataUrl(instrumentId: number): Promise<string> {
  return fetchBinaryDataUrl(`/api/v1/instruments/${instrumentId}/snapshots/preview?t=${Date.now()}`, 'image/jpeg');
}
