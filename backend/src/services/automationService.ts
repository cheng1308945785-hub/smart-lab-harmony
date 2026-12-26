import type mysql from 'mysql2/promise';
import { pool, toUtcMysqlDateTime } from '../db/pool.js';
import { AppError } from '../middleware/envelope.js';
import * as lab from './labService.js';
import { assertInstrumentRole } from './instrumentService.js';

export const facilityKeys = ['power_breaker', 'lighting', 'ac', 'exhaust_fan', 'dehumidifier'] as const;
export type FacilityKey = typeof facilityKeys[number];
export const melodies = ['siren_dual','boot_ok','resolved','c4_bomb','mario','imperial','coffin','faded','megalovania','guyongzhe','qifengle','qingtian','daoxiang','bad_apple','kanon_rock'] as const;
export interface Facility {
  on: boolean; label: string; mode: string; locked: boolean;
  source: 'manual' | 'automation' | 'schedule'; updatedAt: string;
}
export interface Schedule {
  id: string; name: string; time: string; enabled: boolean;
  melody: typeof melodies[number]; tts: string; lightingOn: boolean | null;
}
export interface Diagnosis {
  code: string; severity: 'critical' | 'urgent' | 'warn';
  message: string; detectedAt: string; simulated?: boolean;
}
export interface AutomationState {
  autoLinkageEnabled: boolean; nightGuardEnabled: boolean; scheduleEnabled: boolean;
  virtualEstop: boolean; estopReason: string | null; estopAt: string | null;
  facilities: Record<FacilityKey, Facility>; schedules: Schedule[];
  activeDiagnosis: Diagnosis | null; updatedAt: string;
}
interface InternalState extends AutomationState {
  cooldowns: Record<string, number>; scheduleRuns: Record<string, string>;
}
interface Node extends mysql.RowDataPacket {
  device_id: string; node_kind: 'hi3861' | 'phone'; control_mode: string; status: string;
}
interface Action { node: 'hi3861' | 'phone'; key: string; state: Record<string, unknown> }
type RuleCode = 'FIRE_SMOKE_HAZARD' | 'IMPACT_COLLISION' | 'MECH_ABNORMAL' | 'OVERLOAD_FRICTION' | 'NIGHT_INTRUSION' | 'TEMP_OVERHEAT' | 'HUMI_CONDENSATION';
export type Scenario = 'fire_estop' | 'temp_cooling' | 'impact_collision' | 'night_intrusion' | 'clear_demo';
const json = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
const iso = () => new Date().toISOString();
const mysqlNow = () => toUtcMysqlDateTime(new Date());

function defaultFacilities(): Record<FacilityKey, Facility> {
  const updatedAt = iso();
  const facility = (on: boolean, label: string, mode: string): Facility => ({ on, label, mode, locked: false, source: 'manual', updatedAt });
  return {
    power_breaker: facility(true, '仪器主电闸', '正常供电'),
    lighting: facility(true, '实验室照明', '常规照明'),
    ac: facility(false, '精密空调', '待机 24℃'),
    exhaust_fan: facility(false, '强力排风机', '待机'),
    dehumidifier: facility(false, '工业除湿机', '待机')
  };
}
function defaultSchedules(): Schedule[] {
  return [
    { id: 'morning', name: '早间开馆自检', time: '08:30', enabled: true, melody: 'boot_ok', tts: '早上好，高值仪器监测系统自检正常，祝实验顺利！', lightingOn: true },
    { id: 'midday', name: '午间安全巡检', time: '12:00', enabled: true, melody: 'resolved', tts: '午休时间到，请确认运行中仪器的安全状态。', lightingOn: null },
    { id: 'evening', name: '晚间离场核查', time: '21:00', enabled: true, melody: 'qifengle', tts: '晚间离场提醒：请检查仪器电源、散热与门禁安全。', lightingOn: false }
  ];
}
async function ensureRow(instrumentId: number) {
  await pool.execute(
    `INSERT IGNORE INTO instrument_automation
      (instrument_id,schedules_json,facilities_json,cooldowns_json,schedule_runs_json,updated_at)
     VALUES (?,?,?,JSON_OBJECT(),JSON_OBJECT(),?)`,
    [instrumentId, JSON.stringify(defaultSchedules()), JSON.stringify(defaultFacilities()), mysqlNow()]
  );
}
function decode(row: mysql.RowDataPacket): InternalState {
  return {
    autoLinkageEnabled: Boolean(row.auto_linkage_enabled), nightGuardEnabled: Boolean(row.night_guard_enabled),
    scheduleEnabled: Boolean(row.schedule_enabled), virtualEstop: Boolean(row.virtual_estop),
    estopReason: row.estop_reason ?? null, estopAt: row.estop_at ? new Date(row.estop_at).toISOString() : null,
    facilities: json(row.facilities_json), schedules: json(row.schedules_json),
    activeDiagnosis: row.active_diagnosis_json ? json(row.active_diagnosis_json) : null,
    cooldowns: json(row.cooldowns_json), scheduleRuns: json(row.schedule_runs_json),
    updatedAt: new Date(row.updated_at).toISOString()
  };
}
function publicState(state: InternalState): AutomationState {
  const { cooldowns, scheduleRuns, ...result } = state;
  return result;
}
export async function getAutomationState(instrumentId: number): Promise<AutomationState> {
  await ensureRow(instrumentId);
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT * FROM instrument_automation WHERE instrument_id=?', [instrumentId]);
  if (!rows[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');
  return publicState(decode(rows[0]));
}

// Serialize all state changes on the automation row. Dispatch only after releasing the connection.
async function mutate(instrumentId: number, fn: (s: InternalState, c: mysql.PoolConnection) => Promise<boolean | void>): Promise<AutomationState> {
  await ensureRow(instrumentId);
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.execute<mysql.RowDataPacket[]>('SELECT * FROM instrument_automation WHERE instrument_id=? FOR UPDATE', [instrumentId]);
    if (!rows[0]) throw new AppError(404, 'VALIDATION_ERROR', 'Instrument not found');
    const s = decode(rows[0]);
    if (await fn(s, c) !== false) {
      s.updatedAt = iso();
      await c.execute(
        `UPDATE instrument_automation SET auto_linkage_enabled=?,night_guard_enabled=?,schedule_enabled=?,
          virtual_estop=?,estop_reason=?,estop_at=?,facilities_json=?,schedules_json=?,active_diagnosis_json=?,
          cooldowns_json=?,schedule_runs_json=?,updated_at=? WHERE instrument_id=?`,
        [s.autoLinkageEnabled, s.nightGuardEnabled, s.scheduleEnabled, s.virtualEstop, s.estopReason,
          s.estopAt ? toUtcMysqlDateTime(new Date(s.estopAt)) : null, JSON.stringify(s.facilities), JSON.stringify(s.schedules),
          s.activeDiagnosis ? JSON.stringify(s.activeDiagnosis) : null, JSON.stringify(s.cooldowns), JSON.stringify(s.scheduleRuns),
          toUtcMysqlDateTime(new Date(s.updatedAt)), instrumentId]
      );
    }
    await c.commit();
    return publicState(s);
  } catch (error) {
    await c.rollback();
    throw error;
  } finally { c.release(); }
}
export async function updateAutomationConfig(instrumentId: number, userId: number,
  patch: Partial<Pick<AutomationState, 'autoLinkageEnabled' | 'nightGuardEnabled' | 'scheduleEnabled' | 'schedules'>>, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  const result = await mutate(instrumentId, async s => { Object.assign(s, patch); });
  await lab.recordEvent('AUTOMATION_UPDATED', 'Automation configuration updated', traceId, 'user', String(userId), undefined, { instrumentId, patch });
  return result;
}
async function boundNodes(instrumentId: number) {
  const [nodes] = await pool.execute<Node[]>('SELECT device_id,node_kind,control_mode,status FROM devices WHERE instrument_id=?', [instrumentId]);
  return nodes;
}
async function tryDispatchAutoCommand(deviceId: string, payload: { actuatorKey: string; desiredState: Record<string, unknown>; ttlSec: number }, actorUserId: number, traceId: string, opts?: { allowSafetyOverride: true }) {
  try { await lab.createCommand(deviceId, payload, actorUserId, traceId, opts); }
  catch (error) {
    if (error instanceof AppError && ['DEVICE_OFFLINE', 'COMMAND_CONFLICT', 'LOCAL_ALARM_ACTIVE'].includes(error.code)) return;
    console.info('Automation command skipped', deviceId, payload.actuatorKey, error);
  }
}
async function dispatch(instrumentId: number, actions: Action[], traceId: string, actorUserId?: number, opts?: { allowSafetyOverride: true }) {
  const nodes = await boundNodes(instrumentId);
  if (actorUserId === undefined) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT owner_user_id FROM instruments WHERE instrument_id=?', [instrumentId]);
    if (!rows[0]) return;
    actorUserId = Number(rows[0].owner_user_id);
  }
  for (const action of actions) {
    const node = nodes.find(n => n.node_kind === action.node && n.status === 'online');
    if (node) await tryDispatchAutoCommand(node.device_id, { actuatorKey: action.key, desiredState: action.state, ttlSec: 60 }, actorUserId, traceId, opts);
  }
}
async function hasLiveSmokeHazard(c: mysql.PoolConnection, instrumentId: number, includeAcked: boolean) {
  // Serialize with ingestion before taking the transaction's first consistent read.
  await c.execute('SELECT device_id FROM devices WHERE instrument_id=? FOR UPDATE', [instrumentId]);
  const [rows] = await c.execute<mysql.RowDataPacket[]>(
    `SELECT a.alarm_id FROM alarms a JOIN devices d ON d.device_id=a.device_id
      WHERE d.instrument_id=? AND a.sensor_key='smoke' AND a.state IN (${includeAcked ? "'open','acked'" : "'open'"}) LIMIT 1`, [instrumentId]);
  if (rows.length) return true;
  const [hazards] = await c.execute<mysql.RowDataPacket[]>(
    `SELECT 1 FROM devices d JOIN thresholds th ON th.device_id=d.device_id
      WHERE d.instrument_id=? AND th.sensor_key='smoke' AND th.enabled=1
        AND th.high_value < (
          SELECT t.\`value\` FROM telemetry t
           WHERE t.device_id=d.device_id AND t.sensor_key='smoke'
             AND t.received_at>=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 SECOND)
             AND COALESCE(t.sampled_at, t.received_at)>=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 90 SECOND)
             AND t.quality NOT IN ('invalid','warming','warming_up')
           ORDER BY t.received_at DESC, t.sample_id DESC LIMIT 1
        ) LIMIT 1`, [instrumentId]);
  return hazards.length > 0;
}
function interlock(message = '边缘安全联锁生效中：请先排查火情/烟雾并复位软急停后再合闸'): never {
  throw new AppError(409, 'SAFETY_INTERLOCK_ACTIVE', message);
}
function setFacility(s: AutomationState, key: FacilityKey, on: boolean, mode: string, source: Facility['source'] = 'automation', locked = false) {
  s.facilities[key] = { ...s.facilities[key], on, mode, locked, source, updatedAt: iso() };
}
export async function controlFacility(instrumentId: number, facilityKey: FacilityKey, input: { on: boolean; mode?: string }, userId: number, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'operator');
  if (!facilityKeys.includes(facilityKey)) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown facility');
  const result = await mutate(instrumentId, async (s, c) => {
    if (facilityKey === 'power_breaker' && input.on && (s.virtualEstop || await hasLiveSmokeHazard(c, instrumentId, true))) interlock();
    if (facilityKey === 'power_breaker' && s.virtualEstop) {
      // A manual OFF request must not silently release a fire-triggered lock.
      setFacility(s, facilityKey, false, s.facilities.power_breaker.mode, 'manual', true);
      return;
    }
    const defaults = defaultFacilities();
    const mode = input.mode ?? (input.on ? (facilityKey === 'power_breaker' ? '正常供电' : facilityKey === 'lighting' ? '常规照明' : '手动运行') : defaults[facilityKey].on ? '已关闭' : defaults[facilityKey].mode);
    setFacility(s, facilityKey, input.on, mode, 'manual');
  });
  await lab.recordEvent('FACILITY_CONTROLLED', 'Facility twin updated', traceId, 'user', String(userId), undefined, { instrumentId, facilityKey, ...input });
  await dispatch(instrumentId, [{ node: 'phone', key: 'oled_msg', state: { text: `${result.facilities[facilityKey].label} ${input.on ? '已开启' : '已关闭'}` } }], traceId, userId);
  return result;
}
const stopActions = (): Action[] => [
  { node: 'phone', key: 'alarm_strobe', state: { on: false, torch: false } },
  { node: 'hi3861', key: 'buzzer', state: { on: false } },
  { node: 'hi3861', key: 'oled_msg', state: { text: 'LAB SAFE' } },
  { node: 'phone', key: 'oled_msg', state: { text: 'LAB SAFE' } }
];
// Reserve the critical actuators under the same device locks used by createCommand.
type AfterCommit = () => Promise<unknown>;
async function queueFireCommands(c: mysql.PoolConnection, instrumentId: number, actions: Action[],
  traceId: string, publish: AfterCommit[], actorId?: number) {
  const [nodes] = await c.execute<Node[]>(
    'SELECT device_id,node_kind,status FROM devices WHERE instrument_id=? FOR UPDATE', [instrumentId]);
  await c.execute(
    `UPDATE commands cmd JOIN devices d ON d.device_id=cmd.device_id
        SET cmd.status='failed', cmd.completed_at=UTC_TIMESTAMP(3), cmd.result_code='SUPERSEDED_BY_SAFETY',
            cmd.result_message='Superseded by fire safety interlock'
      WHERE d.instrument_id=? AND cmd.actuator_key IN ('buzzer','oled_msg','alarm_strobe')
        AND cmd.status IN ('queued','dispatched','sent','acknowledged')`, [instrumentId]);
  if (actorId === undefined) {
    const [owners] = await c.execute<mysql.RowDataPacket[]>('SELECT owner_user_id FROM instruments WHERE instrument_id=?', [instrumentId]);
    actorId = Number(owners[0].owner_user_id);
  }
  const remaining: Action[] = [];
  for (const action of actions) {
    if (!['buzzer', 'oled_msg', 'alarm_strobe'].includes(action.key)) {
      remaining.push(action);
      continue;
    }
    const node = nodes.find(n => n.node_kind === action.node && n.status === 'online');
    if (node) publish.push(await lab.enqueueLockedCommand(c, node.device_id,
      { actuatorKey: action.key, desiredState: action.state, ttlSec: 60 }, actorId, traceId));
  }
  return remaining;
}

async function clearInflightStopTargets(c: mysql.PoolConnection, instrumentId: number) {
  await c.execute(
    `UPDATE commands cmd JOIN devices d ON d.device_id=cmd.device_id
        SET cmd.status='expired', cmd.completed_at=?, cmd.result_code='SUPERSEDED', cmd.result_message='Superseded by safety reset'
      WHERE d.instrument_id=?
        AND cmd.actuator_key IN ('alarm_strobe','buzzer','oled_msg')
        AND cmd.status IN ('queued','sent','acknowledged')`,
    [mysqlNow(), instrumentId]
  );
}
export async function resetVirtualEstop(instrumentId: number, userId: number, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'operator');
  const result = await mutate(instrumentId, async (s, c) => {
    if (await hasLiveSmokeHazard(c, instrumentId, false)) interlock('烟雾读数超限或存在未确认烟雾告警，请排查后再复位软急停');
    await clearInflightStopTargets(c, instrumentId);
    s.virtualEstop = false; s.estopReason = null; s.estopAt = null; s.activeDiagnosis = null;
    setFacility(s, 'power_breaker', false, '已解锁·待合闸', 'manual');
  });
  await dispatch(instrumentId, stopActions(), traceId, userId, { allowSafetyOverride: true });
  await lab.recordEvent('ESTOP_RESET', 'Virtual emergency stop reset, breaker remains off', traceId, 'user', String(userId), undefined, { instrumentId });
  return result;
}

// Real diagnosis and owner demonstrations share the same actions and facility transitions.
function applyRule(s: AutomationState, code: RuleCode, simulated = false): Action[] {
  const actions: Action[] = [];
  const phone = (key: string, state: Record<string, unknown>) => actions.push({ node: 'phone', key, state });
  const hw = (key: string, state: Record<string, unknown>) => actions.push({ node: 'hi3861', key, state });
  const voice = (text: string) => phone('voice_tts', { text });
  const oled = (text: string) => phone('oled_msg', { text });
  const snap = () => phone('camera_snap', { reason: 'alarm' });
  let severity: Diagnosis['severity'] = 'urgent';
  let message: string;
  switch (code) {
    case 'FIRE_SMOKE_HAZARD':
      severity = 'critical'; message = '烟雾火情，软急停已触发，电闸已断开';
      s.virtualEstop = true; s.estopReason = message; s.estopAt ??= iso();
      setFacility(s, 'power_breaker', false, '火情联锁断电', 'automation', true);
      setFacility(s, 'exhaust_fan', true, '火情强制排烟');
      hw('buzzer', { on: true, duty: 50, melody: 'siren_dual' }); hw('oled_msg', { text: '!! FIRE ESTOP !!' });
      phone('alarm_strobe', { on: true, color: '#E11D48', torch: true });
      voice('检测到烟雾火情，已触发软急停，请立即排查并安全撤离！');
      oled('[软急停] 烟雾火情已模拟拉闸'); snap();
      break;
    case 'IMPACT_COLLISION':
      message = '强烈碰撞，请检查仪器后再启动';
      snap(); voice('检测到强烈碰撞，请检查仪器，禁止直接重启！'); oled('[碰撞警告] 禁止直接重启');
      hw('oled_msg', { text: 'IMPACT! CHECK' }); hw('buzzer', { on: true, melody: 'resolved' });
      break;
    case 'MECH_ABNORMAL':
      message = '振动与噪声异常，建议停机检修';
      snap(); voice('检测到振动和噪声异常，建议停机检修！'); oled('[机械异常] 建议停机检修'); hw('oled_msg', { text: 'MECH FAULT!' });
      break;
    case 'OVERLOAD_FRICTION':
      message = '温度与振动异常，已启动过载散热';
      setFacility(s, 'ac', true, '过载强冷 20℃'); setFacility(s, 'exhaust_fan', true, '过载排风');
      voice(message); oled('[过载散热] 空调排风已启动'); hw('oled_msg', { text: 'OVERLOAD COOL' });
      break;
    case 'NIGHT_INTRUSION':
      message = '夜间非授权扰动';
      snap(); phone('alarm_strobe', { on: true, torch: true });
      voice('当前为夜间非开放时段，请勿触碰高值实验仪器，画面已同步管理员！'); oled('[夜间安防] 非授权扰动');
      break;
    case 'TEMP_OVERHEAT':
      severity = 'warn'; message = '温度过高，已启动自动散热';
      setFacility(s, 'ac', true, '自动制冷 22℃'); setFacility(s, 'exhaust_fan', true, '自动散热');
      voice(message); oled('[自动散热] 空调制冷中'); hw('oled_msg', { text: 'COOLING REQ' });
      break;
    case 'HUMI_CONDENSATION':
      severity = 'warn'; message = '湿度过高，已启动防潮除湿';
      setFacility(s, 'dehumidifier', true, '自动防潮除湿');
      voice(message); oled('[防潮除湿] 除湿机已启动'); hw('oled_msg', { text: 'DEHUMIDIFY ON' });
      break;
  }
  const previous = s.activeDiagnosis;
  s.activeDiagnosis = { code, severity, message, detectedAt: previous?.code === code && Boolean(previous.simulated) === simulated ? previous.detectedAt : iso(), simulated };
  return actions;
}

export async function evaluateInstrumentAutomation(deviceId: string, traceId: string): Promise<void> {
  try {
    const [devices] = await pool.execute<mysql.RowDataPacket[]>('SELECT instrument_id FROM devices WHERE device_id=?', [deviceId]);
    if (!devices[0]?.instrument_id) return;
    const instrumentId = Number(devices[0].instrument_id);
    let actions: Action[] = [];
    const publish: AfterCommit[] = [];
    let triggered: RuleCode | undefined;
    await mutate(instrumentId, async (s, c) => {
      const [nodes] = await c.execute<Node[]>('SELECT device_id,node_kind,control_mode,status FROM devices WHERE instrument_id=?', [instrumentId]);
      const [readings] = await c.execute<mysql.RowDataPacket[]>(
        `SELECT t.device_id,t.sensor_key,t.\`value\`,d.node_kind FROM telemetry t JOIN devices d ON d.device_id=t.device_id
          WHERE d.instrument_id=? AND t.received_at>=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 SECOND)
          AND COALESCE(t.sampled_at, t.received_at)>=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 90 SECOND)
          AND t.quality NOT IN ('invalid','warming','warming_up') ORDER BY t.received_at DESC,t.sample_id DESC`, [instrumentId]);
      if (!readings.length) return false;
      const [thresholds] = await c.execute<mysql.RowDataPacket[]>(
        `SELECT t.device_id,t.sensor_key,t.high_value FROM thresholds t JOIN devices d ON d.device_id=t.device_id
          WHERE d.instrument_id=? AND t.enabled=1`, [instrumentId]);
      const reading = (kind: string, key: string) => readings.find(r => r.node_kind === kind && r.sensor_key === key);
      const value = (kind: string, key: string) => { const r = reading(kind, key); return r ? Number(r.value) : undefined; };
      const high = (kind: string, key: string) => {
        const node = nodes.find(n => n.node_kind === kind);
        const threshold = thresholds.find(t => t.device_id === node?.device_id && t.sensor_key === key);
        return threshold?.high_value == null ? undefined : Number(threshold.high_value);
      };
      const temp = value('hi3861', 'temp'), humi = value('hi3861', 'humi'), smoke = value('hi3861', 'smoke');
      const vib = value('phone', 'vib'), noise = value('phone', 'noise');
      const tempHigh = high('hi3861', 'temp'), humiHigh = high('hi3861', 'humi'), smokeHigh = high('hi3861', 'smoke');
      const vibHigh = high('phone', 'vib'), noiseHigh = high('phone', 'noise');
      const above = (v: number | undefined, h: number | undefined) => v !== undefined && h !== undefined && v > h;
      const bjHour = (new Date().getUTCHours() + 8) % 24;
      let code: RuleCode | undefined;
      if (above(smoke, smokeHigh)) code = 'FIRE_SMOKE_HAZARD';
      else if (s.autoLinkageEnabled && !s.virtualEstop) {
        if (vib !== undefined && vib >= Math.max((vibHigh ?? 3.5) * 1.6, 5.5)) code = 'IMPACT_COLLISION';
        else if (above(vib, vibHigh) && above(noise, noiseHigh)) code = 'MECH_ABNORMAL';
        else if (above(temp, tempHigh) && above(vib, vibHigh)) code = 'OVERLOAD_FRICTION';
        else if (s.nightGuardEnabled && (bjHour >= 22 || bjHour < 7) && ((vib ?? -Infinity) >= 1.2 || (noise ?? -Infinity) >= 62)) code = 'NIGHT_INTRUSION';
        else if (nodes.some(n => n.node_kind === 'hi3861' && n.control_mode === 'auto')) {
          if (above(temp, tempHigh)) code = 'TEMP_OVERHEAT';
          else if (above(humi, humiHigh)) code = 'HUMI_CONDENSATION';
        }
      }
      if (!code) {
        if (!s.virtualEstop && s.activeDiagnosis && !s.activeDiagnosis.simulated) s.activeDiagnosis = null;
        else return false;
        return;
      }
      const newFire = code === 'FIRE_SMOKE_HAZARD' && (!s.virtualEstop || s.activeDiagnosis?.simulated);
      const commands = applyRule(s, code);
      if (newFire || Date.now() - (s.cooldowns[code] ?? 0) >= 60_000) {
        s.cooldowns[code] = Date.now(); triggered = code;
        actions = code === 'FIRE_SMOKE_HAZARD'
          ? await queueFireCommands(c, instrumentId, commands, traceId, publish)
          : commands;
      }
    });
    await Promise.all(publish.map(send => send()));
    if (triggered) await lab.recordEvent('AUTOMATION_TRIGGERED', triggered, traceId, 'system', undefined, deviceId, { instrumentId, code: triggered });
    await dispatch(instrumentId, actions, traceId);
  } catch (error) { console.error('Instrument automation evaluation failed', deviceId, error); }
}

export async function triggerSimulatedScenario(instrumentId: number, scenario: Scenario, userId: number, traceId: string) {
  await assertInstrumentRole(userId, instrumentId, 'owner');
  let actions: Action[] = [];
  const publish: AfterCommit[] = [];
  const rules: Record<Exclude<Scenario, 'clear_demo'>, RuleCode> = {
    fire_estop: 'FIRE_SMOKE_HAZARD', temp_cooling: 'TEMP_OVERHEAT', impact_collision: 'IMPACT_COLLISION', night_intrusion: 'NIGHT_INTRUSION'
  };
  const result = await mutate(instrumentId, async (s, c) => {
    if ((s.activeDiagnosis && !s.activeDiagnosis.simulated) ||
        (s.virtualEstop && !s.activeDiagnosis?.simulated) || await hasLiveSmokeHazard(c, instrumentId, true)) interlock();
    if (scenario === 'clear_demo') {
      if (!s.activeDiagnosis?.simulated) return false;
      await clearInflightStopTargets(c, instrumentId);
      s.virtualEstop = false; s.estopReason = null; s.estopAt = null; s.activeDiagnosis = null;
      const defaults = defaultFacilities();
      const breaker = s.facilities.power_breaker;
      if (breaker.locked) setFacility(s, 'power_breaker', false, '演练已结束·待合闸');
      for (const key of ['lighting', 'ac', 'exhaust_fan', 'dehumidifier'] as const) {
        s.facilities[key] = defaults[key];
      }
      actions = stopActions();
    } else {
      if (!(scenario in rules)) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown scenario');
      if (s.virtualEstop && scenario !== 'fire_estop') interlock();
      actions = applyRule(s, rules[scenario], true);
      if (scenario === 'fire_estop') actions = await queueFireCommands(c, instrumentId, actions, traceId, publish, userId);
    }
  });
  await Promise.all(publish.map(send => send()));
  if (actions.length) await dispatch(instrumentId, actions, traceId, userId,
    scenario === 'clear_demo' ? { allowSafetyOverride: true } : undefined);
  await lab.recordEvent('AUTOMATION_SIMULATED', 'Owner automation demonstration', traceId, 'user', String(userId), undefined, { instrumentId, scenario });
  return result;
}

export async function runScheduledAutomationSweep(): Promise<void> {
  const beijing = new Date(Date.now() + 8 * 3600_000).toISOString();
  const today = beijing.slice(0, 10), time = beijing.slice(11, 16), hour = Number(beijing.slice(11, 13));
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT instrument_id FROM instrument_automation WHERE schedule_enabled=1 AND virtual_estop=0');
  for (const row of rows) {
    const instrumentId = Number(row.instrument_id);
    try {
      const actions: Action[] = [], ran: string[] = [];
      await mutate(instrumentId, async (s, c) => {
        if (!s.scheduleEnabled || s.virtualEstop || (s.nightGuardEnabled && (hour >= 22 || hour < 7)) ||
          (s.activeDiagnosis && ['critical', 'urgent'].includes(s.activeDiagnosis.severity))) return false;
        const [nodes] = await c.execute<Node[]>('SELECT device_id,node_kind,control_mode,status FROM devices WHERE instrument_id=?', [instrumentId]);
        if (nodes.some(n => n.node_kind === 'hi3861' && n.control_mode === 'manual')) return false;
        for (const item of s.schedules) {
          if (!item.enabled || item.time !== time || s.scheduleRuns[item.id] === today) continue;
          s.scheduleRuns[item.id] = today; ran.push(item.id);
          if (item.lightingOn !== null) setFacility(s, 'lighting', item.lightingOn, item.lightingOn ? '定时开灯' : '定时关灯', 'schedule');
          actions.push({ node: 'hi3861', key: 'buzzer', state: { on: true, melody: item.melody } },
            { node: 'phone', key: 'voice_tts', state: { text: item.tts } });
        }
        if (!ran.length) return false;
      });
      await dispatch(instrumentId, actions, `schedule-${today}-${time.replace(':', '')}`);
      for (const scheduleId of ran) await lab.recordEvent('SCHEDULE_TRIGGERED', 'Beijing-time routine triggered', `schedule-${today}`, 'system', undefined, undefined, { instrumentId, scheduleId, date: today });
    } catch (error) { console.error('Scheduled instrument automation failed', instrumentId, error); }
  }
}
export async function controlFacilityByDevice(deviceId: string, facilityKey: FacilityKey, input: { on: boolean; mode?: string }, traceId: string) {
  if (!facilityKeys.includes(facilityKey)) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown facility');
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT i.instrument_id, i.name FROM devices d JOIN instruments i ON i.instrument_id=d.instrument_id WHERE d.device_id=?', [deviceId]);
  if (!rows[0]) throw new AppError(403, 'FORBIDDEN', 'Device is not bound to an instrument');
  const instrumentId = Number(rows[0].instrument_id);
  const result = await mutate(instrumentId, async (s, c) => {
    if (facilityKey === 'power_breaker' && input.on && (s.virtualEstop || await hasLiveSmokeHazard(c, instrumentId, true))) interlock();
    if (facilityKey === 'power_breaker' && s.virtualEstop) {
      setFacility(s, facilityKey, false, s.facilities.power_breaker.mode, 'manual', true);
      return;
    }
    const defaults = defaultFacilities();
    const mode = input.mode ?? (input.on ? (facilityKey === 'power_breaker' ? '现场供电' : facilityKey === 'lighting' ? '现场照明' : '现场开启') : defaults[facilityKey].on ? '已关闭' : defaults[facilityKey].mode);
    setFacility(s, facilityKey, input.on, mode, 'manual');
  });
  await lab.recordEvent('FACILITY_CONTROLLED', 'Facility twin updated directly from edge node', traceId, 'device', deviceId, deviceId, { instrumentId, facilityKey, ...input });
  return {
    instrumentId,
    instrumentName: String(rows[0].name),
    virtualEstop: result.virtualEstop,
    estopReason: result.estopReason,
    estopAt: result.estopAt,
    facilities: result.facilities,
    activeDiagnosis: result.activeDiagnosis,
    updatedAt: result.updatedAt
  };
}
export async function getDeviceFacilityTwin(deviceId: string) {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT i.instrument_id,i.name FROM devices d JOIN instruments i ON i.instrument_id=d.instrument_id WHERE d.device_id=?', [deviceId]);
  if (!rows[0]) throw new AppError(403, 'FORBIDDEN', 'Device is not bound to an instrument');
  const instrumentId = Number(rows[0].instrument_id);
  const { virtualEstop, estopReason, estopAt, facilities, activeDiagnosis, updatedAt } = await getAutomationState(instrumentId);
  return { instrumentId, instrumentName: String(rows[0].name), virtualEstop, estopReason, estopAt, facilities, activeDiagnosis, updatedAt };
}
