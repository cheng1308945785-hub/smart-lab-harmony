import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
export const DEFAULT_MQTT_URL = process.env.MQTT_BROKER_URL ?? 'mqtt://127.0.0.1:1883';

export const DUAL_NODE_PROFILES = [
  {
    deviceId: process.env.DEVICE_ID ?? 'lab001',
    token: process.env.DEVICE_TOKEN ?? 'demo-device-token-lab001',
    boardProfile: 'ENV',
    actuators: ['buzzer', 'oled_msg']
  },
  {
    deviceId: 'lab002',
    token: 'demo-device-token-lab002',
    boardProfile: 'COLORFUL',
    actuators: ['rgb']
  }
];

export class CmdDedupRing {
  constructor(limit = 16) {
    this.limit = limit;
    this.items = [];
  }
  seen(cmdId) {
    return this.items.includes(cmdId);
  }
  remember(cmdId) {
    if (!cmdId || this.seen(cmdId)) return false;
    if (this.items.length >= this.limit) this.items.shift();
    this.items.push(cmdId);
    return true;
  }
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function createTelemetryGenerator(profile = 'ENV', seed = {}) {
  if (profile === 'COLORFUL') {
    let light = seed.light ?? 420;
    let tick = 0;
    return function nextColorful() {
      tick++;
      light = clamp(Math.round(light + (Math.random() - 0.5) * 36), 320, 560);
      const pir = tick % 4 === 0 ? 1 : 0;
      return { light, pir };
    };
  }
  let temp = seed.temp ?? 26.4;
  let humi = seed.humi ?? 54;
  let smoke = seed.smoke ?? 172;
  return function nextEnv({ spikeSmoke = false } = {}) {
    temp = clamp(Number((temp + (Math.random() - 0.5) * 0.35).toFixed(2)), 25.5, 27.5);
    humi = clamp(Math.round(humi + (Math.random() - 0.5) * 2.2), 50, 58);
    smoke = spikeSmoke ? 420 : clamp(Math.round(smoke + (Math.random() - 0.5) * 10), 155, 195);
    return { temp, humi, smoke };
  };
}

export function buildTelemetryPayload({ bootId, seq, boardProfile = 'ENV', values, sampleId = randomUUID() }) {
  const readings = boardProfile === 'COLORFUL'
    ? [
        { sensorKey: 'light', value: values.light, unit: 'lux', rawValue: values.light, quality: 'ok' },
        { sensorKey: 'pir', value: values.pir, unit: 'state', rawValue: values.pir, quality: 'ok' }
      ]
    : [
        { sensorKey: 'temp', value: values.temp, unit: 'C', quality: 'ok' },
        { sensorKey: 'humi', value: values.humi, unit: '%', quality: 'ok' },
        { sensorKey: 'smoke', value: values.smoke, unit: 'adc', rawValue: values.smoke, quality: 'ok' }
      ];
  return {
    sampleId,
    bootId,
    seq,
    boardProfile,
    sampledAt: new Date().toISOString(),
    readings
  };
}

export function executeActuator(nodeState, command) {
  const key = command.actuatorKey;
  const desired = command.desiredState ?? {};
  let actualState;
  let resultMessage;
  if (key === 'buzzer') {
    const on = Boolean(desired.on);
    actualState = { on, duty: on ? (desired.duty ?? 50) : 0 };
    resultMessage = on ? '蜂鸣器已开启 (PWM0)' : '蜂鸣器已关闭 (PWM0)';
  } else if (key === 'rgb') {
    const on = Boolean(desired.on);
    actualState = { on, color: desired.color ?? (on ? '#22C55E' : '#000000') };
    resultMessage = on ? `RGB 灯已点亮 (${actualState.color})` : 'RGB 灯已熄灭';
  } else if (key === 'oled_msg') {
    const text = String(desired.text ?? 'LAB SAFE').slice(0, 32);
    actualState = { text };
    resultMessage = `OLED 屏已刷新：${text}`;
  } else {
    actualState = { ...desired };
    resultMessage = `执行器 ${key} 已更新`;
  }
  nodeState.actuators[key] = actualState;
  return {
    cmdId: command.cmdId,
    status: 'succeeded',
    resultCode: 'OK',
    resultMessage,
    actualState
  };
}

function loadMqttModule() {
  try {
    const backendPkg = path.resolve(__dirname, '../../backend/package.json');
    const req = createRequire(backendPkg);
    return req('mqtt');
  } catch {
    return null;
  }
}

export function parseArgs(argv) {
  const modeIdx = argv.indexOf('--mode');
  const mode = modeIdx >= 0 && argv[modeIdx + 1] ? argv[modeIdx + 1] : 'mqtt';
  return {
    mode: mode === 'http' ? 'http' : 'mqtt',
    single: argv.includes('--single'),
    once: argv.includes('--once'),
    spikeSmoke: argv.includes('--spike-smoke')
  };
}

async function httpRequest(baseUrl, token, route, method = 'GET', body) {
  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-device-token': token },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${json?.error?.code ?? ''}`);
  return json?.data ?? json;
}

class VirtualNode {
  constructor(profile, options) {
    this.profile = profile;
    this.options = options;
    this.bootId = `sim-${profile.deviceId}-${randomUUID().slice(0, 8)}`;
    this.seq = 0;
    this.dedup = new CmdDedupRing(16);
    this.nextValues = createTelemetryGenerator(profile.boardProfile);
    this.state = { actuators: {} };
    this.spikeSmokePending = false;
    this.mqttClient = null;
    this.timers = [];
  }

  async publishTelemetry() {
    this.seq++;
    const values = this.nextValues({ spikeSmoke: this.spikeSmokePending });
    this.spikeSmokePending = false;
    const payload = buildTelemetryPayload({
      bootId: this.bootId,
      seq: this.seq,
      boardProfile: this.profile.boardProfile,
      values
    });
    const summary = this.profile.boardProfile === 'COLORFUL'
      ? `light=${values.light}lux pir=${values.pir}`
      : `temp=${values.temp}C humi=${values.humi}% smoke=${values.smoke}`;
    if (this.mqttClient?.connected) {
      this.mqttClient.publish(`lab/v1/devices/${this.profile.deviceId}/telemetry`, JSON.stringify(payload), { qos: 1, retain: false });
      console.log(`[mqtt:telemetry] ${this.profile.deviceId} seq=${this.seq} ${summary}`);
      return;
    }
    try {
      await httpRequest(this.options.baseUrl, this.profile.token, `/devices/${encodeURIComponent(this.profile.deviceId)}/telemetry`, 'POST', payload);
      console.log(`[http:telemetry] ${this.profile.deviceId} seq=${this.seq} ${summary}`);
    } catch (err) {
      console.error(`[http:telemetry] ${this.profile.deviceId} failed: ${err.message}`);
    }
  }

  async handleCommand(command, viaMqtt = false) {
    if (!command?.cmdId) return;
    if (!this.dedup.remember(command.cmdId)) {
      console.log(`[dedup] ${this.profile.deviceId} skipped duplicate cmdId=${command.cmdId}`);
      return;
    }
    const receipt = executeActuator(this.state, command);
    console.log(`[actuator] ${this.profile.deviceId} ${command.actuatorKey} -> ${receipt.resultMessage} (cmdId=${command.cmdId})`);
    if (viaMqtt && this.mqttClient?.connected) {
      this.mqttClient.publish(`lab/v1/devices/${this.profile.deviceId}/command-results`, JSON.stringify(receipt), { qos: 1, retain: false });
      return;
    }
    try {
      await httpRequest(
        this.options.baseUrl,
        this.profile.token,
        `/devices/${encodeURIComponent(this.profile.deviceId)}/commands/${encodeURIComponent(command.cmdId)}/result`,
        'POST',
        receipt
      );
    } catch (err) {
      console.error(`[http:result] ${this.profile.deviceId} failed: ${err.message}`);
    }
  }

  async pollHttpCommands() {
    try {
      const list = await httpRequest(this.options.baseUrl, this.profile.token, `/devices/${encodeURIComponent(this.profile.deviceId)}/commands/pending`);
      const commands = Array.isArray(list) ? list : [];
      for (const cmd of commands) await this.handleCommand(cmd, false);
    } catch (err) {
      console.error(`[http:commands] ${this.profile.deviceId} ${err.message}`);
    }
  }

  async start() {
    console.log(`LAB_BOOT v0.3.0 board=Hi3861V100 device=${this.profile.deviceId} profile=${this.profile.boardProfile} mode=${this.options.mode}`);
    const mqttLib = this.options.mode === 'mqtt' ? loadMqttModule() : null;
    if (mqttLib) {
      await new Promise((resolve) => {
        const client = mqttLib.connect(this.options.mqttUrl, {
          clientId: `hi3861-${this.profile.deviceId}-${randomUUID().slice(0, 6)}`,
          username: this.profile.deviceId,
          password: this.profile.token,
          clean: true,
          reconnectPeriod: 3000,
          will: {
            topic: `lab/v1/devices/${this.profile.deviceId}/availability`,
            payload: Buffer.from('offline'),
            qos: 1,
            retain: true
          }
        });
        this.mqttClient = client;
        client.once('connect', () => {
          console.log(`[mqtt:connected] ${this.profile.deviceId} -> ${this.options.mqttUrl}`);
          client.publish(`lab/v1/devices/${this.profile.deviceId}/availability`, 'online', { qos: 1, retain: true });
          client.subscribe(`lab/v1/devices/${this.profile.deviceId}/commands`, { qos: 1 });
          resolve();
        });
        client.on('message', (topic, message) => {
          if (topic.endsWith('/commands')) {
            try {
              const cmd = JSON.parse(message.toString('utf8'));
              void this.handleCommand(cmd, true);
            } catch (err) {
              console.error(`[mqtt:cmd-parse] ${err.message}`);
            }
          }
        });
        client.on('error', (err) => console.error(`[mqtt:error] ${this.profile.deviceId} ${err.message}`));
        setTimeout(resolve, 2500);
      });
    }

    if (this.options.once) {
      await this.publishTelemetry();
      if (!this.mqttClient?.connected) await this.pollHttpCommands();
      this.stop();
      return;
    }

    await this.publishTelemetry();
    this.timers.push(setInterval(() => void this.publishTelemetry(), 5000));
    if (!this.mqttClient?.connected) {
      await this.pollHttpCommands();
      this.timers.push(setInterval(() => void this.pollHttpCommands(), 1500));
    }
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.mqttClient) {
      try {
        this.mqttClient.publish(`lab/v1/devices/${this.profile.deviceId}/availability`, 'offline', { qos: 1, retain: true });
        this.mqttClient.end(true);
      } catch {}
      this.mqttClient = null;
    }
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const profiles = args.single ? [DUAL_NODE_PROFILES[0]] : DUAL_NODE_PROFILES;
  const nodes = profiles.map(p => new VirtualNode(p, {
    mode: args.mode,
    once: args.once,
    baseUrl: DEFAULT_BASE_URL,
    mqttUrl: DEFAULT_MQTT_URL
  }));
  if (args.spikeSmoke && nodes[0]) nodes[0].spikeSmokePending = true;
  await Promise.all(nodes.map(n => n.start()));
  if (args.once) return;

  const shutdown = () => {
    for (const n of nodes) n.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log('Commands: spike-smoke | sample | quit');
    rl.on('line', (line) => {
      const cmd = line.trim();
      if (cmd === 'spike-smoke' && nodes[0]) { nodes[0].spikeSmokePending = true; void nodes[0].publishTelemetry(); }
      else if (cmd === 'sample') { nodes.forEach(n => void n.publishTelemetry()); }
      else if (cmd === 'quit') { rl.close(); shutdown(); }
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
