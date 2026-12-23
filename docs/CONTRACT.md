# 四端统一接口与通信契约（CONTRACT v1.0）

> **状态**：M0 冻结基准（与 [总体系统规划书.md](总体系统规划书.md) 第 4–5 章 100% 对齐）  
> **适用范围**：南向 Hi3861 固件、中间 Node.js 后端 / Mock 服务、北向鸿蒙 26.0.1 App  
> **变更规则**：任何字段改名或删除必须先更新本文档并通知全组，严禁私自改字段导致联调崩溃。

---

## 1. 全局约定

### 1.1 Base URL 与端口
- 正式 REST API 前缀：`/api/v1`（默认监听 `0.0.0.0:3000`）
- Day 1 课件兼容别名：`GET /api/sensor/latest?deviceId=lab001`（直接返回课件约定扁平 JSON，与正式接口共享同一份数据源）

### 1.2 时间格式铁律
- 后端数据库全部使用 `DATETIME(3)` 存储 **UTC** 时间；
- `/api/v1/*` 接口统一返回 ISO-8601 UTC 时间字符串（如 `"2026-12-23T14:00:05.120Z"`）；
- `/api/sensor/latest` 兼容接口返回带 `+08:00` 偏移量的 ISO-8601 字符串（如 `"2026-12-23T22:00:05+08:00"`），严格符合 Day 1 课件示例；
- App 端统一将时间格式化为东八区（北京时间）展示。

### 1.3 全链路可追溯三 ID
- `deviceId`：设备唯一编号（如 `lab001`、`lab002`）
- `sampleId` + `(bootId, seq)`：采样唯一样本号 + 上电周期单调序号（幂等防重）
- `cmdId`：控制指令全局 UUID（重发必须复用同一个 `cmdId`，板端维护最近 16 条环形缓存防重复触发）

### 1.4 统一响应信封（`/api/v1/*`）
成功：
```json
{
  "ok": true,
  "data": {},
  "error": null,
  "traceId": "9c3a7e10-1111-4222-8333-444455556666",
  "serverTime": "2026-12-23T14:00:05.120Z"
}
```
失败：
```json
{
  "ok": false,
  "data": null,
  "error": {
    "code": "DEVICE_OFFLINE",
    "message": "设备已离线，无法下发指令",
    "details": {}
  },
  "traceId": "9c3a7e10-1111-4222-8333-444455556666",
  "serverTime": "2026-12-23T14:00:05.120Z"
}
```

### 1.5 标准错误码表
| 错误码 | HTTP 状态码 | 含义 |
|---|---|---|
| `AUTH_REQUIRED` | 401 | 未登录、Token 缺失或已过期/吊销 |
| `FORBIDDEN` | 403 | 已认证但无权操作（含设备 Token 错误） |
| `VALIDATION_ERROR` | 400 | 参数缺失、类型错误或超出合理物理范围 |
| `DEVICE_NOT_FOUND` | 404 | 指定 `deviceId` 不存在 |
| `DUPLICATE_SAMPLE` | 409 | 重复提交相同 `sampleId` 或 `(deviceId, bootId, seq)` |
| `DEVICE_OFFLINE` | 409 | 设备离线，拒绝下发远程控制指令 |
| `COMMAND_EXPIRED` | 410 | 控制指令已超过 `expiresAt` 失效 |
| `COMMAND_CONFLICT` | 409 | 同一设备的同一执行器存在未结束的在途指令 |
| `RATE_LIMITED` | 429 | 请求频率超限 |
| `INTERNAL_ERROR` | 500 | 服务端内部错误 |

---

## 2. REST API 详细契约

### 2.1 健康检查
- **`GET /api/v1/health`**（同时支持 `GET /health`）
- 鉴权：无
- 返回 `data`：
  ```json
  {
    "status": "up",
    "mode": "mock",
    "db": "memory",
    "uptimeSec": 12
  }
  ```

### 2.2 用户认证（App）
- **`POST /api/v1/auth/register`**：Body `{ "username": "stu01", "password": "******", "displayName": "张同学" }`
- **`POST /api/v1/auth/login`**：Body `{ "username": "admin", "password": "******" }`  
  返回 `data`：`{ "accessToken": "...", "tokenType": "Bearer", "expiresInSec": 86400, "user": { "userId": 1, "username": "admin", "displayName": "实验室管理员", "role": "admin" } }`
- **`POST /api/v1/auth/logout`**：Header `Authorization: Bearer <token>`，吊销当前 Token
- **`GET /api/v1/auth/me`**：Header `Authorization: Bearer <token>`，返回当前用户信息

### 2.3 设备管理（App）
- **`GET /api/v1/devices`**：返回设备列表（含 `deviceId`, `name`, `hardwareModel`, `firmwareVersion`, `boardProfile`, `capabilities`, `controlMode`, `status`, `lastSeenAt`）
- **`GET /api/v1/devices/:deviceId`**：返回单设备详情与最新执行器状态快照

### 2.4 遥测上报与查询（Hi3861 / App）
- **`POST /api/v1/devices/:deviceId/telemetry`**（Header `X-Device-Token: <token>`）
  请求体：
  ```json
  {
    "sampleId": "s101",
    "bootId": "b-20261223-01",
    "seq": 101,
    "boardProfile": "ENV",
    "readings": [
      { "sensorKey": "temp", "value": 26.4, "unit": "C", "quality": "ok" },
      { "sensorKey": "humi", "value": 55.0, "unit": "%", "quality": "ok" },
      { "sensorKey": "smoke", "value": 180, "unit": "adc", "rawValue": 180, "quality": "ok" }
    ]
  }
  ```
- **`GET /api/v1/devices/:deviceId/telemetry/latest`**（App，需鉴权）  
  返回该设备各传感器最新读数对象与 `receivedAt`。
- **`GET /api/sensor/latest?deviceId=lab001`**（Day 1 课件兼容别名，免鉴权以便 Apifox/浏览器直测）  
  返回扁平 JSON：
  ```json
  {
    "deviceId": "lab001",
    "temperatureC": 26.4,
    "humidityPct": 55,
    "sampledAt": "2026-12-23T22:00:05+08:00"
  }
  ```
- **`GET /api/v1/devices/:deviceId/telemetry?sensor=temp&from=&to=&limit=50`**（App，需鉴权）  
  有界历史分页查询（`limit` 默认 50，最大 200）。

### 2.5 阈值配置与告警中心（App / Hi3861）
- **`GET /api/v1/devices/:deviceId/thresholds`**：返回该设备所有传感器阈值及 `version`
- **`PUT /api/v1/devices/:deviceId/thresholds/:sensorKey`**（App，需鉴权）  
  Body：`{ "lowValue": 10, "highValue": 32, "hysteresis": 1.0, "debounceSamples": 3, "cooldownSeconds": 60, "enabled": true }`  
  更新后自动递增 `version` 并记录审计日志。
- **`GET /api/v1/alarms?deviceId=&state=&from=&to=`**：查询告警列表（`state`: `open` / `acked` / `resolved`）
- **`POST /api/v1/alarms/:alarmId/ack`**：人工确认告警（`open → acked`）

### 2.6 远程控制与闭环回执（App / Hi3861）
- **`POST /api/v1/devices/:deviceId/commands`**（App，需鉴权）  
  Body：`{ "actuatorKey": "buzzer", "desiredState": { "on": true, "duty": 50 }, "ttlSec": 15 }`  
  校验设备在线 & 同执行器无在途指令，返回 `cmdId` 与 `status: "queued"`。
- **`GET /api/v1/devices/:deviceId/commands/pending`**（Hi3861 一阶段轮询，`X-Device-Token`）  
  返回未过期 `queued` 指令，并将其状态置为 `sent`。
- **`POST /api/v1/devices/:deviceId/commands/:cmdId/result`**（Hi3861 一阶段回传，`X-Device-Token`）  
  Body：`{ "status": "succeeded", "resultCode": "OK", "resultMessage": "buzzer on", "actualState": { "on": true } }`
- **`GET /api/v1/commands/:cmdId`**（App 轮询回执，需鉴权）  
  返回指令最新状态（`queued` / `sent` / `acknowledged` / `succeeded` / `failed` / `expired`）及板端真实 `actualState`。

### 2.7 系统审计日志（App）
- **`GET /api/v1/events?deviceId=&traceId=&from=&to=&limit=50`**（App，需鉴权）

---

## 3. 二阶段 MQTT 主题契约（Mosquitto / EMQX）

| 主题 | 方向 | QoS | Retained | 说明 |
|---|---|---|---|---|
| `lab/v1/devices/{deviceId}/telemetry` | 板端 → 后端 | 1 | `false` | 遥测上报，带 `sampleId`/`bootId`/`seq` 去重 |
| `lab/v1/devices/{deviceId}/availability` | 板端 → 后端 | 1 | `true` | 上线发 `online`，LWT 遗嘱发 `offline` |
| `lab/v1/devices/{deviceId}/state` | 板端 → 后端 | 1 | `true` | 当前执行器真实状态 + `boardProfile` + `capabilities` |
| `lab/v1/devices/{deviceId}/thresholds` | 后端 → 板端 | 1 | `true` | 最新阈值与 `version`，断网重连自动拉齐 |
| `lab/v1/devices/{deviceId}/commands` | 后端 → 板端 | 1 | **`false`（严禁 true）** | 下行控制指令，带 `cmdId` 与 `expiresAt` |
| `lab/v1/devices/{deviceId}/command-results` | 板端 → 后端 | 1 | `false` | 板端执行回执与真实硬件状态 |
