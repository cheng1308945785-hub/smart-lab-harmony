import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { Aedes, type Client } from 'aedes';
import { verifyDeviceToken } from '../middleware/auth.js';
import * as labService from '../services/labService.js';
import { z } from 'zod';

export interface MqttBroker {
  readonly port: number;
  readonly isRunning: boolean;
  close(): Promise<void>;
  publishCommand(deviceId: string, command: unknown): Promise<void>;
  publishThreshold(deviceId: string, threshold: unknown): Promise<void>;
  publishState(deviceId: string, state: unknown): Promise<void>;
  disconnectDevice(deviceId: string): void;
}

function decodeJson(payload: Buffer | string): any {
  return JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
}

function reportInboundFailure(topic: string, error: unknown): void {
  if ((error as { code?: string } | null)?.code === 'DUPLICATE_SAMPLE') return;
  console.error(`MQTT message handling failed for ${topic}`, error);
}

const commandResultSchema = z.object({
  cmdId: z.string().min(1).max(64),
  status: z.enum(['succeeded', 'failed']),
  resultCode: z.string().min(1).max(32),
  resultMessage: z.string().max(255).optional(),
  actualState: z.record(z.string(), z.unknown())
});

const mqttTelemetrySchema = z.object({
  sampleId: z.string().min(1).max(36),
  bootId: z.string().min(1).max(64),
  seq: z.number().int().nonnegative(),
  boardProfile: z.string().min(1).max(32),
  sampledAt: z.string().datetime().optional(),
  readings: z.array(z.object({
    sensorKey: z.string().min(1).max(32),
    value: z.number().finite(),
    unit: z.string().min(1).max(16),
    rawValue: z.number().finite().min(-2147483648).max(2147483647).nullable().optional().transform(v => (v == null ? undefined : Math.round(v))),
    quality: z.string().min(1).max(16).default('ok')
  })).min(1).max(20)
});

export async function startMqttBroker(options: { host?: string; port?: number } = {}): Promise<MqttBroker> {
  const host = options.host ?? '0.0.0.0';
  const requestedPort = options.port ?? 1883;
  const authenticatedDevices = new WeakMap<Client, string>();
  const deviceClients = new Map<string, Set<Client>>();
  const revocationGen = new Map<string, number>();
  const broker = await Aedes.createBroker({
    authenticate(client, username, password, done) {
      if (!username || !password) {
        done(null, false);
        return;
      }
      const genBefore = revocationGen.get(username) ?? 0;
      void verifyDeviceToken(username, password.toString('utf8')).then(() => {
        if ((revocationGen.get(username) ?? 0) !== genBefore) {
          done(null, false);
          return;
        }
        authenticatedDevices.set(client, username);
        let group = deviceClients.get(username);
        if (!group) {
          group = new Set<Client>();
          deviceClients.set(username, group);
        }
        group.add(client);
        done(null, true);
      }).catch(() => done(null, false));
    },
    authorizePublish(client, packet, callback) {
      if (!client) return callback(null);
      const deviceId = authenticatedDevices.get(client);
      const prefix = 'lab/v1/devices/' + deviceId + '/';
      if (deviceId && ['telemetry', 'availability', 'command-results'].some(
        suffix => packet.topic === prefix + suffix
      )) return callback(null);
      callback(new Error('MQTT publish forbidden by topic ACL'));
    },
    authorizeSubscribe(client, subscription, callback) {
      const deviceId = authenticatedDevices.get(client);
      const prefix = 'lab/v1/devices/' + deviceId + '/';
      if (deviceId && !/[+#]/.test(deviceId) && ['commands', 'thresholds', 'state'].some(
        suffix => subscription.topic === prefix + suffix
      )) return callback(null, subscription);
      callback(new Error('MQTT subscribe forbidden by topic ACL'), null);
    }
  });

  broker.on('clientDisconnect', (client) => {
    const deviceId = authenticatedDevices.get(client);
    if (!deviceId) return;
    const group = deviceClients.get(deviceId);
    if (!group) return;
    group.delete(client);
    if (group.size === 0) deviceClients.delete(deviceId);
  });

  const syncDeviceConfig = async (deviceId: string) => {
    const [thresholds] = await (await import('../db/pool.js')).pool.execute<any[]>('SELECT sensor_key sensorKey,low_value lowValue,high_value highValue,hysteresis,debounce_samples debounceSamples,cooldown_seconds cooldownSeconds,enabled,version,updated_at updatedAt FROM thresholds WHERE device_id=? AND enabled=TRUE',[deviceId]);
    for (const row of thresholds) await publisher.publishThreshold(deviceId,{...row,enabled:Boolean(row.enabled),updatedAt:new Date(row.updatedAt).toISOString()});
    const state=await labService.getDeviceDetail(deviceId);
    await publisher.publishState(deviceId,{boardProfile:state.boardProfile,capabilities:state.capabilities,controlMode:state.controlMode,actualState:state.actualState});
  };
  broker.on('clientReady', client => { const deviceId=authenticatedDevices.get(client); if(deviceId) void syncDeviceConfig(deviceId).catch(error=>console.error('MQTT config sync failed',error)); });

  broker.on('publish', (packet, client) => {
    const match = /^lab\/v1\/devices\/([^/]+)\/(telemetry|availability|command-results)$/.exec(packet.topic);
    if (!match) return;
    const [, deviceId, kind] = match;
    if (client) {
      if (authenticatedDevices.get(client) !== deviceId) return;
    } else if (kind !== 'availability') {
      return;
    }
    const traceId = randomUUID();
    if (kind === 'telemetry') {
      if (packet.payload.length > 16 * 1024) { reportInboundFailure(packet.topic,new Error('MQTT telemetry payload exceeds 16 KB')); return; }
      void Promise.resolve().then(() => {
        const parsed = mqttTelemetrySchema.safeParse(decodeJson(packet.payload));
        if (!parsed.success) {
          throw new Error(`Invalid MQTT telemetry payload: ${JSON.stringify(parsed.error.issues)}`);
        }
        return labService.ingestTelemetry(deviceId, parsed.data, traceId);
      }).catch(error => reportInboundFailure(packet.topic, error));
    } else if (kind === 'availability') {
      void Promise.resolve().then(() => {
        const raw = typeof packet.payload === 'string' ? packet.payload : packet.payload.toString('utf8');
        const value = raw.trim().startsWith('{') ? decodeJson(packet.payload)?.status : raw.trim();
        if (value !== 'online' && value !== 'offline') return;
        return labService.setDeviceAvailability(deviceId, value, traceId);
      }).catch(error => reportInboundFailure(packet.topic, error));
    } else {
      void Promise.resolve().then(() => {
        const { cmdId, ...result } = commandResultSchema.parse(decodeJson(packet.payload));
        return labService.submitCommandResult(deviceId, cmdId, result, traceId);
      }).catch(error => reportInboundFailure(packet.topic, error));
    }
  });

  const server: Server = createServer(broker.handle);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(requestedPort, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('MQTT server did not expose a TCP port');
  const port = address.port;
  let running = true;
  const publisher = {
    publishCommand: (deviceId: string, command: unknown) => publish(`lab/v1/devices/${deviceId}/commands`, command, false),
    publishThreshold: (deviceId: string, threshold: unknown) => publish(`lab/v1/devices/${deviceId}/thresholds`, threshold, true),
    publishState: (deviceId: string, state: unknown) => publish(`lab/v1/devices/${deviceId}/state`, state, true),
    disconnectDevice: (deviceId: string) => {
      revocationGen.set(deviceId, (revocationGen.get(deviceId) ?? 0) + 1);
      const group = deviceClients.get(deviceId);
      if (!group) return;
      for (const client of [...group]) {
        try {
          client.close();
        } catch {
          // ignore disconnect errors
        }
      }
      deviceClients.delete(deviceId);
    }
  };
  function publish(topic: string, value: unknown, retain: boolean): Promise<void> {
    if (!running) return Promise.reject(new Error('MQTT broker is closed'));
    return new Promise((resolve, reject) => broker.publish({ cmd: 'publish', dup: false, topic, payload: Buffer.from(JSON.stringify(value)), qos: 1, retain }, error => error ? reject(error) : resolve()));
  }
  labService.setMqttPublisher(publisher, port);

  return {
    port,
    get isRunning() { return running; },
    close() {
      if (!running) return Promise.resolve();
      running = false;
      labService.setMqttPublisher(null);
      return new Promise<void>((resolve, reject) => {
        broker.close(() => {
          if (!server.listening) {
            resolve();
            return;
          }
          server.close(error => error ? reject(error) : resolve());
        });
      });
    },
    ...publisher
  };
}
