import { http } from '@kit.NetworkKit';

export interface HealthData {
  status: string;
  mode: string;
  db: string;
  uptimeSec?: number;
}

export interface HealthResult {
  statusCode: number;
  ok: boolean;
  data: HealthData;
  traceId: string;
  serverTime: string;
  raw: string;
}

export interface SensorResult {
  statusCode: number;
  deviceId: string;
  temperatureC: number;
  humidityPct: number;
  sampledAt: string;
  raw: string;
}

interface HealthEnvelope {
  ok?: boolean;
  data?: HealthData;
  traceId?: string;
  serverTime?: string;
}

function requestOptions(): http.HttpRequestOptions {
  return {
    method: http.RequestMethod.GET,
    connectTimeout: 5000,
    readTimeout: 5000,
    expectDataType: http.HttpDataType.STRING
  };
}

export async function checkHealth(baseUrl: string): Promise<HealthResult> {
  const httpRequest: http.HttpRequest = http.createHttp();
  try {
    const response: http.HttpResponse = await httpRequest.request(
      `${baseUrl.replace(/\/$/, '')}/api/v1/health`, requestOptions());
    const raw: string = String(response.result);
    const parsed: HealthEnvelope = JSON.parse(raw) as HealthEnvelope;
    const data: HealthData = parsed.data ?? { status: 'unknown', mode: 'unknown', db: 'unknown' };
    return {
      statusCode: response.responseCode,
      ok: parsed.ok ?? (response.responseCode >= 200 && response.responseCode < 300),
      data,
      traceId: parsed.traceId ?? '',
      serverTime: parsed.serverTime ?? '',
      raw
    };
  } finally {
    httpRequest.destroy();
  }
}

export async function fetchLatestSensor(baseUrl: string, deviceId: string): Promise<SensorResult> {
  const httpRequest: http.HttpRequest = http.createHttp();
  try {
    const url: string = `${baseUrl.replace(/\/$/, '')}/api/sensor/latest?deviceId=${encodeURIComponent(deviceId)}`;
    const response: http.HttpResponse = await httpRequest.request(url, requestOptions());
    const raw: string = String(response.result);
    const parsed: SensorResult = JSON.parse(raw) as SensorResult;
    return {
      statusCode: response.responseCode,
      deviceId: parsed.deviceId,
      temperatureC: parsed.temperatureC,
      humidityPct: parsed.humidityPct,
      sampledAt: parsed.sampledAt,
      raw
    };
  } finally {
    httpRequest.destroy();
  }
}
