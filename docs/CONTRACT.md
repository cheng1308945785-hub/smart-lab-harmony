# 四端统一接口与通信契约（CONTRACT v2.5）

> **状态**：现行权威契约（与 `backend/src/`、Hi3861 固件、HarmonyOS 26.0.1 App、Android APK 同步）  
> **适用范围**：南向 Hi3861 环境盒 + 闲置安卓 MEMS 声振节点、中间 Node.js + MySQL 8.0 + 内嵌 Aedes MQTT 后端、北向鸿蒙 / 安卓双端  
> **变更规则**：任何字段改名或删除必须先更新本文档并通知全组，严禁私自改字段导致联调崩溃。

---

## 1. 全局约定

### 1.1 Base URL 与端口
- 正式 REST API 前缀：`/api/v1`（本机监听 `0.0.0.0:3000`，公网穿透自动 HTTPS `https://yd.frp-cat.com:51694`）
- 内嵌 MQTT 3.1.1 Broker：`0.0.0.0:1883`（公网穿透 `frp-cat.com:44315`）
- Day 1 课件兼容别名：`GET /api/sensor/latest?deviceId=lab001`（现已接入 JWT 登录态与 `viewer` 仪器权限核验，杜绝跨租户泄露）

### 1.2 时间格式铁律
- 后端数据库全部使用 `DATETIME(3)` 存储 **UTC** 时间（`daily_telemetry.day` 按 UTC 自然日归档）；
- `/api/v1/*` 接口统一返回 ISO-8601 UTC 时间字符串（如 `"2026-12-25T01:00:05.120Z"`）；
- `/api/sensor/latest` 兼容接口返回带 `+08:00` 偏移量的 ISO-8601 字符串（如 `"2026-12-25T09:00:05+08:00"`）；
- 客户端统一将时间格式化为东八区（北京时间）展示。

### 1.3 全链路可追溯四 ID
- `instrumentId`：高值仪器 / 机床资产唯一数字主键（聚合 `1` 台 `hi3861` 环境盒 + `1` 台 `phone` 声振边缘节点）
- `deviceId`：物理/边缘节点唯一编号（存量演示 `lab001`/`lab002`，自助入网自动签发 48-bit 随机编号 `hw-<12hex>` / `mob-<12hex>`）
- `sampleId` + `(bootId, seq)`：采样唯一样本号 + 上电周期单调序号（复合主键与唯一索引幂等防重）
- `cmdId`：控制指令全局 UUID（重发复用同一 `cmdId`，板端维护最近 16 条环形缓存防重触发）

### 1.4 统一响应信封（`/api/v1/*`）
成功：
```json
{
  "ok": true,
  "data": {},
  "error": null,
  "traceId": "9c3a7e10-1111-4222-8333-444455556666",
  "serverTime": "2026-12-25T01:00:05.120Z"
}
```
失败：
```json
{
  "ok": false,
  "data": null,
  "error": {
    "code": "FORBIDDEN",
    "message": "Insufficient instrument permission",
    "details": {}
  },
  "traceId": "9c3a7e10-1111-4222-8333-444455556666",
  "serverTime": "2026-12-25T01:00:05.120Z"
}
```

### 1.5 标准错误码表
| 错误码 | HTTP 状态码 | 含义 |
|---|---|---|
| `AUTH_REQUIRED` | 401 | 未登录、JWT 缺失或已过期/注销 |
| `FORBIDDEN` | 403 | 跨账号无权访问目标仪器/节点、仪器角色不足、设备已解绑或 `X-Device-Token` 错误 |
| `VALIDATION_ERROR` | 400 / 404 | 参数校验失败、或目标仪器/告警/指令/成员不存在 |
| `INVALID_PAIRING_CODE` | 400 | 6 位手机配对码无效、已使用或超过 10 分钟有效期 |
| `DEVICE_NOT_FOUND` | 404 | 指定 `deviceId` 不存在或该槽位未绑定节点 |
| `DUPLICATE_SAMPLE` | 409 | 重复提交相同 `sampleId` 或 `(deviceId, bootId, seq)` |
| `DEVICE_OFFLINE` | 409 | 节点离线，拒绝下发远程控制指令 |
| `SAFETY_INTERLOCK_ACTIVE` | 409 | 边缘安全联锁（软急停或活跃烟雾告警）生效中，禁止远程强行合闸或未排查前直接复位 |
| `COMMAND_EXPIRED` | 410 | 控制指令已超过 `expiresAt` 失效 |
| `COMMAND_CONFLICT` | 409 | 同一节点的同一执行器存在未结束的在途指令 |
| `RATE_LIMITED` | 429 | 登录、注册或配对码核销触发滑动窗口限流，响应头含 `Retry-After`（秒） |
| `INTERNAL_ERROR` | 500 | 服务端内部错误 |

### 1.6 企业级多租户隔离与仪器分级权限（Per-Instrument RBAC）
所有用户（包括 `admin`）均严格隔离，仅可访问**自己创建的**或**被显式共享的**高值仪器及其下属节点、遥测、告警、指令与审计事件：

| 仪器角色 | 允许操作 | 拦截动作（返回 `403 FORBIDDEN`） |
|---|---|---|
| `owner`（创建者） | 全部读写控制 + 生成 6 位手机配对码 + 签发 Hi3861 凭据 + 解绑节点 + 添加/移除协作成员 + 删除仪器 | 无（跨账号仍严格隔离） |
| `operator`（受邀操作员） | 全部读写 + 修改阈值 + 切换 `auto/manual` 模式 + 下发全部执行器指令 + 确认告警（`ack`） | 禁止生成配对码/签发硬件凭据、解绑节点、管理成员、删除仪器 |
| `viewer`（受邀只读成员） | 查看仪器详情、实时遥测、热历史与冷数据日趋势、告警、指令回执与审计日志 | 禁止任何写入/控制/阈值修改/模式切换/告警确认 |

- **防爆破限流**：`POST /api/v1/auth/login`、`POST /api/v1/auth/register`、`POST /api/v1/pairing/redeem` 分别启用有界滑动窗口限流（默认每 IP 每路由 60 秒最多 20 次），超限返回 `429 RATE_LIMITED` + `Retry-After`。
- **解绑即吊销**：解绑节点或删除仪器时在数据库事务内轮换 `device_token_hash`、作废在途指令、置空 `instrument_id`，并立即通过 MQTT Broker `disconnectDevice` 踢断在线会话（含 `revocationGen` 世代校验封堵异步认证 TOCTOU），同时完整保留历史遥测数据。

---

## 2. REST API 详细契约

### 2.1 健康检查与存储观测
- **`GET /api/v1/health`**（同时支持 `GET /health`，免鉴权）
- 返回数据库、内嵌 MQTT 1883 状态及热/冷存储水位统计 `storage`。

### 2.2 用户认证（App）
- **`POST /api/v1/auth/register`**（限流）：Body `{ "username": "stu01", "password": "******", "displayName": "张同学" }`，自助注册后即可创建自己的高值仪器并绑定传感套餐。
- **`POST /api/v1/auth/login`**（限流）：Body `{ "username": "admin", "password": "******" }`，返回 JWT Bearer Token 与 `user`。
- **`POST /api/v1/auth/logout`**（需登录）：将当前会话 JWT 的 `jti` 写入 MySQL `revoked_tokens` 持久化吊销（重启/多实例不失效，且不影响同一账号其他已登录终端），`sweepMaintenance()` 自动清理已过期记录。
- **`GET /api/v1/auth/me`**（需登录）：返回当前用户信息。

### 2.3 高值仪器资产、自助配网与成员共享（App / 边缘手机节点）
- **`GET /api/v1/instruments`**（需登录）  
  返回当前账号可见（自建 + 受邀共享）的全部高值仪器列表，每项含 `instrumentId`, `name`, `location`, `ownerUserId`, `myRole`, `nodes[]`, `openAlarmCount`（仅统计未确认 `open` 告警）, `ackedAlarmCount`（已确认待恢复 `acked` 告警数）, `overallStatus` (`"alarm" | "online" | "offline"`，仅 `openAlarmCount > 0` 标红)。
- **`POST /api/v1/instruments`**（需登录，`201`）  
  Body `{ "name": "2号数控机床", "location": "工训楼 B202" }`，创建者自动成为 `owner`。
- **`GET /api/v1/instruments/:instrumentId`**（需 `viewer`+）  
  返回单台高值仪器统一驾驶舱聚合数据：`nodes[]`（含各节点独立在线态、心跳与 `actualState`）、`latestReadings[]`（跨节点合并最新读数并标注来源 `deviceId` 与 `nodeKind`）、`openAlarms[]`（含生效阈值 `thresholdLow/thresholdHigh` 与节点元信息）与 `members[]`（仅 `owner` 返回成员列表）。
- **`PATCH /api/v1/instruments/:instrumentId`**（需 `owner`）  
  Body `{ "name"?: "...", "location"?: "..." }`（至少传一项），修改高值仪器名称或安装位置并记审计日志 `INSTRUMENT_UPDATED`。
- **`GET /api/v1/instruments/:instrumentId/export?format=csv|json&days=7`**（需 `viewer`+，`days` 1–90）  
  导出该高值仪器巡检报表（UTF-8 BOM 编码、RFC-4180 转义 + 防 Excel 公式注入清洗，含机床概况、冷热日统计、近期热采样与历史告警）；`format=csv` 直接附件下载，`format=json` 返回 `{ filename, csv, stats }` 信封供鸿蒙/安卓端落盘或剪贴板复制。
- **`DELETE /api/v1/instruments/:instrumentId`**（需 `owner`）  
  事务解绑全部下属节点并吊销其 Token、断开 MQTT、删除仪器。
- **`POST /api/v1/instruments/:instrumentId/pairing-codes`**（需 `owner`，`201`）
  - Body `{ "nodeKind": "phone" }`：事务作废该仪器旧未用码，生成 6 位加密随机配对码（库内仅存 SHA-256 `BINARY(32)` 摘要，10 分钟有效，一次性核销），返回 `{ nodeKind: "phone", pairingCode, expiresAt, expiresInSec: 600, instrumentId }`。
  - Body `{ "nodeKind": "hi3861", "deviceName"?: "..." }`：事务解绑旧环境盒槽位（如有），签发 `hw-<12hex>` + 48 位随机 `deviceToken`（库内仅存 SHA-256），自动写入默认 `temp/humi/smoke` 阈值，一次性返回 `{ nodeKind: "hi3861", deviceId, deviceToken, instrumentId, mqttHost, mqttPort, mqttEndpoint, softApHint: "192.168.5.1" }`（其中 `mqttHost`/`mqttPort` 由后端 `.env` `PUBLIC_MQTT_HOST` / `PUBLIC_MQTT_PORT` 下发，同时暴露于 `/api/v1/health` `mqtt.publicEndpoint`）。
- **`POST /api/v1/pairing/redeem`**（**公开免登录** + `authRateLimit`，`201`）  
  Body `{ "pairingCode": "482917", "deviceName"?: "主轴箱K60" }`。事务加锁核验并一次性消费 6 位码，自动解绑该仪器旧手机槽位，签发 `mob-<12hex>` + 随机 `deviceToken`，写入默认 `vib`（上限 `3.5`）/`noise`（上限 `75`）阈值，返回 `{ deviceId, deviceToken, instrumentId, instrumentName, nodeKind: "phone", boardProfile: "MOBILE" }`。
- **`DELETE /api/v1/instruments/:instrumentId/nodes/:nodeKind`**（需 `owner`，`nodeKind` 为 `hi3861` 或 `phone`）  
  解绑目标槽位节点、轮换吊销 Token、作废在途指令并踢断 MQTT，保留历史数据。
- **`POST /api/v1/instruments/:instrumentId/members`**（需 `owner`，`201`）  
  Body `{ "username": "stu02", "role": "viewer" | "operator" }`，按用户名邀请或变更协作成员角色。
- **`DELETE /api/v1/instruments/:instrumentId/members/:userId`**（需 `owner`）  
  移除指定协作成员，立即收回其访问权限。

### 2.4 节点遥测、热历史与冷日聚合（受租户权限隔离）
- **`GET /api/v1/devices`**（需登录）：仅返回当前账号有权访问仪器下的绑定节点（含 `instrumentId`, `nodeKind`）。
- **`GET /api/v1/devices/:deviceId`**（需 `viewer`+）：单节点详情与 `actualState`。
- **`PATCH /api/v1/devices/:deviceId/mode`**（需 `operator`+）：Body `{ "controlMode": "auto" | "manual" }`，同步写库与 MQTT Retained `/state`。
- **`POST /api/v1/devices/:deviceId/telemetry`**（设备 `X-Device-Token` 鉴权，且要求 `instrument_id IS NOT NULL`）
  支持 `boardProfile: "ENV"`（`temp`/`humi`/`smoke`）、`"MOBILE"`（`vib`/`noise`）与 `"COLORFUL"`（`light`/`pir`）。
- **`GET /api/v1/devices/:deviceId/telemetry/latest`**（需 `viewer`+）
- **`GET /api/sensor/latest?deviceId=...`**（需登录 + `viewer`+）
- **`GET /api/v1/devices/:deviceId/telemetry?sensor=&from=&to=&limit=50`**（需 `viewer`+）
- **`GET /api/v1/devices/:deviceId/telemetry/daily?sensor=&from=&to=&limit=30`**（需 `viewer`+）：单快照冷热精准加权日聚合，返回 `source: "cold" | "live" | "merged"`。

### 2.5 阈值、告警、远程控制与审计（受租户权限隔离）
- **`GET /api/v1/devices/:deviceId/thresholds`**（需 `viewer`+）
- **`PUT /api/v1/devices/:deviceId/thresholds/:sensorKey`**（需 `operator`+）：更新规则并 `version++` 同步 MQTT Retained `/thresholds`。
- **`GET /api/v1/alarms?deviceId=&state=&from=&to=`**（需登录）：若传 `deviceId` 则校验 `viewer`+（越权返 `403`）；否则仅聚合当前账号可见节点的告警。
- **`POST /api/v1/alarms/:alarmId/ack`**（需 `operator`+）：将 `open` 告警确认为 `acked`（立即清空首页未处理红标，仍保留在观察状态直至读数回落自动恢复）。
- **`POST /api/v1/alarms/:alarmId/resolve`**（需 `operator`+）：手动将 `open`/`acked` 告警解除为 `resolved` 并记录 `ALARM_RESOLVED` 审计事件（兜底节点离线卡死场景）。
- **`POST /api/v1/devices/:deviceId/commands`**（需 `operator`+，`201`）：支持 `buzzer`（`{ on: boolean, duty?: 1..99, melody?: string }`，内置 15 种无源蜂鸣器非阻塞旋律/音效：`siren_dual` / `boot_ok` / `resolved` / `c4_bomb` / `mario` / `imperial` / `coffin` / `faded` / `megalovania` / `bad_apple` / `kanon_rock` / `guyongzhe` / `qifengle` / `qingtian` / `daoxiang`；Hi3861 上云首次连接自动播放 `boot_ok`，真实烟雾告警自动强制循环 `siren_dual` 并拒关 `LOCAL_ALARM_ACTIVE`，告警解除自动播放 `resolved`）、`oled_msg`、`alarm_strobe`（含可选 `torch: boolean` 后置闪光灯）、`rgb`、`camera_snap`（`reason: 'manual' | 'preview_on' | 'preview_off'`）、`voice_tts`（`text: 1..160字`）、`voice_play`（`clipId`）。
- **`GET /api/v1/devices/:deviceId/commands/pending`** & **`POST /api/v1/devices/:deviceId/commands/:cmdId/result`**（设备 `X-Device-Token` 鉴权）：
  - `pending` 返回 `queued` 或超过 3 秒未回执且未过期的 `sent` 指令（防 HTTP 回包丢失卡死），并附带 `expiresAt`；
  - `result` 使用数据库行锁（`FOR UPDATE`）保证已终态指令（`succeeded`/`failed`/`expired`）绝对不可被重复回调覆写。
- **`GET /api/v1/commands/:cmdId`**（需 `viewer`+）
- **`GET /api/v1/events?deviceId=&traceId=&from=&to=&limit=50`**（需登录）：严格限制在当前账号可见节点事件或本人用户级事件内（禁止跨租户借 `traceId` 窥探）。

### 2.6 现场抓拍、准实时看护与短语音对讲（v2.2 媒体接口）
- **`POST /api/v1/devices/:deviceId/snapshots`**（设备 `X-Device-Token` + 活跃仪器绑定鉴权，`201`）：  
  Body `{ imageBase64, trigger?: 'manual' | 'alarm' | 'preview', alarmId?, capturedAt? }`。严格校验 JPEG 魔数（`FF D8 FF`）与 `≤ 300 KB` 上限；`preview` 仅更新后端内存帧（15s TTL，不落盘）；`manual/alarm` 写入有界目录 `backend/uploads/snapshots/`（单仪器最多滚动保留 50 张，全局最多 100 张，不存入 MySQL BLOB）。
- **`GET /api/v1/instruments/:instrumentId/snapshots`**（需 `viewer`+）：返回近期抓拍元信息列表及内存预览帧可用状态（同时在 `GET /api/v1/instruments/:instrumentId` 中附带最近 5 条 `latestSnapshots`）。
- **`GET /api/v1/instruments/:instrumentId/snapshots/:snapshotId/image`** & **`GET /api/v1/instruments/:instrumentId/snapshots/preview`**（需 `viewer`+）：校验归属仪器与安全文件名正则后返回 `image/jpeg`。
- **`POST /api/v1/instruments/:instrumentId/voice`**（需 `operator`+，`201`）：  
  Body `{ audioBase64, mimeType, durationMs? }`（限 `≤ 250 KB`，仅允许标准音频 MIME），存入后端内存环形缓冲（最多 20 条、5 分钟 TTL）并自动向该仪器绑定手机节点下发 `voice_play` 指令。
- **`GET /api/v1/devices/:deviceId/voice/:clipId`**（设备 `X-Device-Token` 鉴权，严格校验 `clip.instrumentId === device.instrumentId`）：返回音频二进制供传感手机播报。

### 2.7 告警引擎与热表保留口径（v2.2 加固）
- **告警判定**：自动忽略 `quality` 为 `invalid` / `warming` 的读数；严格校验最近**连续** `debounceSamples` 条有效读数全部超限才触发；支持 `cooldownSeconds` 恢复后冷却防刷屏。
- **热表与冷归档**：默认 `TELEMETRY_MAX_ROWS = 200000`（双节点 5s+2.5s 满载约保留 ~40 小时全量原始明细，单节点约 160 小时；超 7 天或超行上限分批 500 行原子加权归档至 `daily_telemetry`），`EVENT_LOG_MAX_ROWS = 50000`。

### 2.8 多源故障诊断、数字孪生电器设施、软急停与定时作息（v2.5）
- **`GET /api/v1/instruments/:instrumentId`**（已扩展）：额外返回 `automation` 字段（`autoLinkageEnabled`, `nightGuardEnabled`, `scheduleEnabled`, `virtualEstop`, `estopReason`, `estopAt`, `facilities`, `schedules`, `activeDiagnosis`）。
- **`PATCH /api/v1/instruments/:instrumentId/automation`**（需 `owner`）：配置自动联动总开关、夜间安防开关（22:00–07:00）、定时作息开关及早/午/晚定时曲库与播报规则。
- **`POST /api/v1/instruments/:instrumentId/facilities/:facilityKey`**（需 `operator`+）：远程控制实验室 5 类数字孪生设施（`power_breaker` 仪器主电闸、`lighting` 实验室照明、`ac` 精密空调、`exhaust_fan` 强力排风机、`dehumidifier` 工业除湿机），Body `{ on: boolean, mode?: string }`；当 `virtualEstop === true` 或存在活跃烟雾告警时强行合闸返回 **`409 SAFETY_INTERLOCK_ACTIVE`**。
- **`POST /api/v1/instruments/:instrumentId/estop/reset`**（需 `operator`+）：现场排查并处理未确认烟雾告警后复位软急停锁止，解锁 `power_breaker`（遵循 LOTO 安全规程保持断开态，由操作员显式确认后再合闸）。
- **`POST /api/v1/instruments/:instrumentId/automation/simulate`**（需 `owner`）：触发答辩演示剧本（`fire_estop` | `temp_cooling` | `impact_collision` | `night_intrusion` | `clear_demo`），全链路下发真实指令并在诊断结果与日志中显式标注 `simulated: true`。
- **`GET /api/v1/devices/:deviceId/facility-twin`** & **`POST /api/v1/devices/:deviceId/facilities/:facilityKey`**（设备 `X-Device-Token` 鉴权）：供备用安卓传感手机同步展示实验室 5 大设施实时开关态、软急停锁定态与当前多源故障诊断，并支持现场一键直控开关（仍受软急停 `409 SAFETY_INTERLOCK_ACTIVE` 安全联锁保护）。

---

## 3. MQTT 3.1.1 主题契约与主题级 ACL 白名单

### 3.1 主题矩阵
| 主题 | 方向 | QoS | Retained | 说明 |
|---|---|---|---|---|
| `lab/v1/devices/{deviceId}/telemetry` | 板端 → 后端 | 1 | `false` | 遥测上报，带 `sampleId`/`bootId`/`seq` 去重 |
| `lab/v1/devices/{deviceId}/availability` | 板端 → 后端 | 1 | `true` | 上线发 `online`，LWT 遗嘱发 `offline` |
| `lab/v1/devices/{deviceId}/state` | 后端 ↔ 板端 | 1 | `true` | 控制模式 `controlMode`（`auto`/`manual`）与执行器状态 |
| `lab/v1/devices/{deviceId}/thresholds` | 后端 → 板端 | 1 | `true` | 最新阈值与 `version`，断网重连自动拉齐 |
| `lab/v1/devices/{deviceId}/commands` | 后端 → 板端 | 1 | **`false`（严禁 true）** | 下行控制指令，带 `cmdId` 与 `expiresAt` |
| `lab/v1/devices/{deviceId}/command-results` | 板端 → 后端 | 1 | `false` | 板端执行回执与真实硬件状态（烟雾告警拒关返 `LOCAL_ALARM_ACTIVE`） |

### 3.2 Broker 主题级白名单与实时吊销
- **认证**：校验 `devices.instrument_id IS NOT NULL` + SHA-256 `timingSafeEqual` + `revocationGen` 世代号。
- **发布白名单（`authorizePublish`）**：仅允许向自身 `deviceId` 的 `telemetry`、`availability`、`command-results` 发布。
- **订阅白名单（`authorizeSubscribe`）**：仅允许订阅自身 `deviceId` 的 `commands`、`thresholds`、`state`，禁止 `+`/`#` 通配符。
- **解绑踢线**：调用 `disconnectDevice(deviceId)` 递增世代号并立即关闭该设备所有活跃 TCP MQTT 会话。
