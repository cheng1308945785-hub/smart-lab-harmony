export type CommandUiState = 'idle' | 'pending' | 'succeeded' | 'failed' | 'timeout';
export type InstrumentRole = 'owner' | 'operator' | 'viewer';
export type NodeKind = 'hi3861' | 'phone';

export interface ApiError { code: string; message: string; }
export interface ApiEnvelope<T> { ok: boolean; data: T | null; error: ApiError | null; traceId: string; serverTime: string; }
export interface MqttHealthInfo { enabled: boolean; running: boolean; port: number; publicEndpoint?: string; }
export interface ControlModeRequest { controlMode: string; }
export interface HealthData { status: string; mode: string; db: string; uptimeSec: number; mqtt?: MqttHealthInfo; }
export interface User { userId: number; username: string; displayName: string; role: string; }
export interface LoginRequest { username: string; password: string; }
export interface RegisterRequest { username: string; password: string; displayName: string; }
export interface LoginData { accessToken: string; expiresInSec: number; tokenType: string; user: User; }
export interface Device { deviceId: string; name: string; hardwareModel: string; firmwareVersion: string; boardProfile: string; capabilities: string[]; instrumentId?: number | null; nodeKind?: string | null; controlMode: string; status: string; lastSeenAt: string | null; }
export interface DeviceDetail extends Device { actualState: Record<string, Record<string, Object>>; }
export interface InstrumentNode { deviceId: string; name: string; hardwareModel: string; firmwareVersion: string; boardProfile: string; capabilities: string[]; instrumentId: number | null; nodeKind: string | null; controlMode: string; status: string; lastSeenAt: string | null; }
export interface InstrumentSummary { instrumentId: number; name: string; location: string; ownerUserId: number; myRole: string; createdAt: string; updatedAt: string; nodes: InstrumentNode[]; openAlarmCount: number; ackedAlarmCount?: number; overallStatus: string; }
export interface LatestTelemetry { sensorKey: string; value: number; unit: string; rawValue: number | null; quality: string; sampledAt: string | null; receivedAt: string; }
export interface InstrumentReading { sensorKey: string; value: number; unit: string; rawValue: number | null; quality: string; sampledAt: string | null; receivedAt: string; deviceId: string; nodeKind: string | null; }
export interface InstrumentMember { userId: number; username: string; displayName: string; role: string; createdAt: string; }
export interface InstrumentSnapshotMeta {
  snapshotId: number;
  instrumentId: number;
  deviceId: string;
  alarmId: number | null;
  triggerType: string;
  sizeBytes: number;
  capturedAt: string;
}
export interface SnapshotListResponse {
  snapshots: InstrumentSnapshotMeta[];
  previewAvailable: boolean;
  previewCapturedAt: string | null;
}
export interface FacilityItem { on: boolean; label: string; mode: string; locked: boolean; source: string; updatedAt: string; }
export interface FacilityMap { power_breaker: FacilityItem; lighting: FacilityItem; ac: FacilityItem; exhaust_fan: FacilityItem; dehumidifier: FacilityItem; }
export interface ScheduleRule { id: string; name: string; time: string; enabled: boolean; melody: string; tts: string; lightingOn: boolean | null; }
export interface DiagnosisItem { code: string; severity: string; message: string; detectedAt: string; simulated?: boolean; }
export interface AutomationState { autoLinkageEnabled: boolean; nightGuardEnabled: boolean; scheduleEnabled: boolean; virtualEstop: boolean; estopReason: string | null; estopAt: string | null; facilities: FacilityMap; schedules: ScheduleRule[]; activeDiagnosis: DiagnosisItem | null; updatedAt: string; }
export interface AutomationConfigPatch { autoLinkageEnabled?: boolean; nightGuardEnabled?: boolean; scheduleEnabled?: boolean; schedules?: ScheduleRule[]; }
export interface FacilityControlRequest { on: boolean; mode?: string; }
export interface SimulateScenarioRequest { scenario: string; }
export interface InstrumentDetail { instrumentId: number; name: string; location: string; ownerUserId: number; myRole: string; createdAt: string; updatedAt: string; overallStatus: string; openAlarmCount: number; ackedAlarmCount?: number; nodes: InstrumentNode[]; latestReadings: InstrumentReading[]; openAlarms: Alarm[]; members: InstrumentMember[]; latestSnapshots?: InstrumentSnapshotMeta[]; automation?: AutomationState; }
export interface InstrumentCreateRequest { name: string; location?: string; }
export interface InstrumentUpdateRequest { name?: string; location?: string; }
export interface InstrumentExportStats { telemetryCount: number; dailyCount: number; alarmCount: number; }
export interface InstrumentExportReport { filename: string; csv: string; stats: InstrumentExportStats; }
export interface WidgetSummaryData {
  instrumentId: number;
  instrumentName: string;
  location: string;
  overallStatus: string;
  statusText: string;
  tempText: string;
  humiText: string;
  vibText: string;
  noiseText: string;
  openAlarmCount: number;
  updatedAt: string;
}
export interface PairingCodeRequest { nodeKind: string; deviceName?: string; }
export interface PhonePairingCodeResponse { nodeKind: string; pairingCode: string; expiresAt: string; expiresInSec: number; instrumentId: number; }
export interface Hi3861ProvisionResponse { nodeKind: string; deviceId: string; deviceToken: string; instrumentId: number; mqttHost?: string; mqttPort: number; mqttEndpoint?: string; softApHint: string; }
export interface MemberUpsertRequest { username: string; role: string; }
export interface DeleteResult { instrumentId: number; deleted: boolean; }
export interface UnbindNodeResult { instrumentId: number; nodeKind: string; unboundDeviceId: string; }
export interface RemoveMemberResult { instrumentId: number; userId: number; removed: boolean; }
export interface TelemetryPoint { sampleId: string; bootId: string; seq: number; sensorKey: string; value: number; unit: string; rawValue: number | null; quality: string; sampledAt: string | null; receivedAt: string; }
export interface DailyTelemetry { day: string; deviceId: string; sensorKey: string; minValue: number; maxValue: number; avgValue: number; sampleCount: number; source: string; }
export interface Threshold { sensorKey: string; lowValue: number | null; highValue: number | null; hysteresis: number; debounceSamples: number; cooldownSeconds: number; enabled: boolean; version: number; updatedAt: string; }
export interface ThresholdUpdate { lowValue: number | null; highValue: number | null; hysteresis: number; debounceSamples: number; cooldownSeconds: number; enabled: boolean; }
export interface Alarm { alarmId: number; deviceId: string; sensorKey: string; sampleId: string; thresholdVersion: number; severity: string; state: string; triggerValue: number; thresholdLow?: number | null; thresholdHigh?: number | null; nodeKind?: string | null; deviceName?: string | null; message: string; openedAt: string; lastSeenAt: string; closedAt: string | null; occurrenceCount: number; }
export interface DesiredState { on?: boolean; duty?: number; melody?: string; color?: string; text?: string; torch?: boolean; reason?: string; lang?: string; clipId?: string; }
export interface CommandCreate { actuatorKey: string; desiredState: DesiredState; ttlSec: number; }
export interface CommandReceipt { cmdId: string; deviceId: string; actuatorKey: string; desiredState: DesiredState; status: string; createdAt: string; expiresAt: string; }
export interface CommandDetail extends CommandReceipt { sentAt: string | null; completedAt: string | null; resultCode: string | null; resultMessage: string | null; actualState: Record<string, Object> | null; }
export interface EventLog { eventId: number; occurredAt: string; level: string; actorType: string; actorId: string; deviceId: string | null; traceId: string; eventType: string; message: string; details: Record<string, Object> | null; }
export interface InstrumentSnapshot { detail: InstrumentDetail | null; points: TelemetryPoint[]; trendSensorKey: string; updated: string; error: string; chartError: boolean; }
