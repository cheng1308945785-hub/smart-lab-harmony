export type CommandUiState = 'idle' | 'pending' | 'succeeded' | 'failed' | 'timeout';
export type ModalTone = 'primary' | 'warn' | 'critical';
export type ToastTone = 'primary' | 'safe' | 'warn' | 'critical';
export type TabKey = 'dashboard' | 'control' | 'alarms' | 'history' | 'account';
export type InstrumentRole = 'owner' | 'operator' | 'viewer';
export type NodeKind = 'hi3861' | 'phone';

export interface ModalSpec {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  tone: ModalTone;
}

export type ModalRequest = (spec: ModalSpec, confirm: () => void) => void;
export type ToastNotify = (text: string, tone?: ToastTone) => void;

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data: T | null;
  error: ApiError | null;
  traceId: string;
  serverTime: string;
}

export interface MqttHealthInfo {
  enabled: boolean;
  running: boolean;
  port: number;
  publicEndpoint?: string;
}

export interface HealthData {
  status: string;
  mode: string;
  db: string;
  uptimeSec: number;
  mqtt?: MqttHealthInfo;
}

export interface User {
  userId: number;
  username: string;
  displayName: string;
  role: string;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface RegisterRequest {
  username: string;
  password: string;
  displayName: string;
}

export interface LoginData {
  accessToken: string;
  expiresInSec: number;
  tokenType: string;
  user: User;
}

export interface Device {
  deviceId: string;
  name: string;
  hardwareModel: string;
  firmwareVersion: string;
  boardProfile: string;
  capabilities: string[];
  instrumentId?: number | null;
  nodeKind?: NodeKind | null;
  controlMode: string;
  status: string;
  lastSeenAt: string | null;
}

export interface DeviceDetail extends Device {
  actualState: Record<string, Record<string, unknown>>;
}

export interface InstrumentNode extends Device {
  instrumentId: number | null;
  nodeKind: NodeKind | null;
  actualState?: Record<string, Record<string, unknown>>;
}

export interface InstrumentSummary {
  instrumentId: number;
  name: string;
  location: string;
  ownerUserId: number;
  myRole: InstrumentRole;
  createdAt: string;
  updatedAt: string;
  nodes: InstrumentNode[];
  openAlarmCount: number;
  ackedAlarmCount?: number;
  overallStatus: 'alarm' | 'online' | 'offline';
}

export interface LatestTelemetry {
  sensorKey: string;
  value: number;
  unit: string;
  rawValue: number | null;
  quality: string;
  sampledAt: string | null;
  receivedAt: string;
}

export interface InstrumentReading extends LatestTelemetry {
  deviceId: string;
  nodeKind: NodeKind | null;
}

export interface InstrumentMember {
  userId: number;
  username: string;
  displayName: string;
  role: 'viewer' | 'operator';
  createdAt: string;
}

export interface InstrumentSnapshotMeta {
  snapshotId: number;
  instrumentId: number;
  deviceId: string;
  alarmId: number | null;
  triggerType: 'manual' | 'alarm' | 'preview';
  sizeBytes: number;
  capturedAt: string;
}

export interface SnapshotListResponse {
  snapshots: InstrumentSnapshotMeta[];
  previewAvailable: boolean;
  previewCapturedAt: string | null;
}

export interface VoiceBroadcastResponse {
  clipId: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: string;
  command: CommandReceipt;
}

export type FacilityKey = 'power_breaker' | 'lighting' | 'ac' | 'exhaust_fan' | 'dehumidifier';

export interface FacilityItem {
  on: boolean;
  label: string;
  mode: string;
  locked: boolean;
  source: 'manual' | 'automation' | 'schedule';
  updatedAt: string;
}

export interface ScheduleRule {
  id: string;
  name: string;
  time: string;
  enabled: boolean;
  melody: string;
  tts: string;
  lightingOn: boolean | null;
}

export interface DiagnosisItem {
  code: string;
  severity: 'critical' | 'urgent' | 'warn';
  message: string;
  detectedAt: string;
  simulated?: boolean;
}

export interface AutomationState {
  autoLinkageEnabled: boolean;
  nightGuardEnabled: boolean;
  scheduleEnabled: boolean;
  virtualEstop: boolean;
  estopReason: string | null;
  estopAt: string | null;
  facilities: Record<FacilityKey, FacilityItem>;
  schedules: ScheduleRule[];
  activeDiagnosis: DiagnosisItem | null;
  updatedAt: string;
}

export interface DeviceFacilityTwin {
  instrumentId: number;
  instrumentName: string;
  virtualEstop: boolean;
  estopReason: string | null;
  estopAt: string | null;
  facilities: Record<FacilityKey, FacilityItem>;
  activeDiagnosis: DiagnosisItem | null;
  updatedAt: string;
}

export interface InstrumentDetail {
  instrumentId: number;
  name: string;
  location: string;
  ownerUserId: number;
  myRole: InstrumentRole;
  createdAt: string;
  updatedAt: string;
  overallStatus: 'alarm' | 'online' | 'offline';
  openAlarmCount: number;
  ackedAlarmCount?: number;
  nodes: InstrumentNode[];
  latestReadings: InstrumentReading[];
  openAlarms: Alarm[];
  members: InstrumentMember[];
  latestSnapshots?: InstrumentSnapshotMeta[];
  automation?: AutomationState;
}

export interface InstrumentSnapshot {
  detail: InstrumentDetail | null;
  points: TelemetryPoint[];
  trendSensorKey: string;
  trendDeviceId: string;
  updatedAt: string;
  error: string;
  chartError: boolean;
}

export interface PhonePairingCodeResponse {
  nodeKind: 'phone';
  pairingCode: string;
  expiresAt: string;
  expiresInSec: number;
  instrumentId: number;
}

export interface Hi3861ProvisionResponse {
  nodeKind: 'hi3861';
  deviceId: string;
  deviceToken: string;
  instrumentId: number;
  mqttHost?: string;
  mqttPort: number;
  mqttEndpoint?: string;
  softApHint: string;
}

export interface InstrumentExportReport {
  filename: string;
  csv: string;
  stats: {
    telemetryCount: number;
    dailyCount: number;
    alarmCount: number;
  };
}

export interface RedeemPairingResponse {
  deviceId: string;
  deviceToken: string;
  instrumentId: number;
  instrumentName: string;
  nodeKind: 'phone';
  boardProfile: 'MOBILE';
}

export interface TelemetryPoint {
  sampleId: string;
  bootId: string;
  seq: number;
  sensorKey: string;
  value: number;
  unit: string;
  rawValue: number | null;
  quality: string;
  sampledAt: string | null;
  receivedAt: string;
}

export interface DailyTelemetry {
  day: string;
  deviceId: string;
  sensorKey: string;
  minValue: number;
  maxValue: number;
  avgValue: number;
  sampleCount: number;
  source: string;
}

export interface Threshold {
  sensorKey: string;
  lowValue: number | null;
  highValue: number | null;
  hysteresis: number;
  debounceSamples: number;
  cooldownSeconds: number;
  enabled: boolean;
  version: number;
  updatedAt: string;
}

export interface ThresholdUpdate {
  lowValue: number | null;
  highValue: number | null;
  hysteresis: number;
  debounceSamples: number;
  cooldownSeconds: number;
  enabled: boolean;
}

export interface Alarm {
  alarmId: number;
  deviceId: string;
  sensorKey: string;
  sampleId: string;
  thresholdVersion: number;
  severity: string;
  state: string;
  triggerValue: number;
  thresholdLow?: number | null;
  thresholdHigh?: number | null;
  nodeKind?: string | null;
  deviceName?: string | null;
  message: string;
  openedAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  occurrenceCount: number;
}

export interface DesiredState {
  on?: boolean;
  duty?: number;
  melody?: string;
  color?: string;
  text?: string;
  torch?: boolean;
  reason?: string;
  lang?: string;
  clipId?: string;
  mimeType?: string;
  durationMs?: number;
}

export interface CommandCreate {
  actuatorKey: string;
  desiredState: DesiredState;
  ttlSec: number;
}

export interface CommandReceipt {
  cmdId: string;
  deviceId: string;
  actuatorKey: string;
  desiredState: DesiredState;
  status: string;
  createdAt: string;
  expiresAt: string;
}

export interface CommandDetail extends CommandReceipt {
  sentAt: string | null;
  completedAt: string | null;
  resultCode: string | null;
  resultMessage: string | null;
  actualState: Record<string, unknown> | null;
}

export interface EventLog {
  eventId: number;
  occurredAt: string;
  level: string;
  actorType: string;
  actorId: string;
  deviceId: string | null;
  traceId: string;
  eventType: string;
  message: string;
  details: Record<string, unknown> | null;
}
