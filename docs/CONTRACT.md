# 四端统一接口与通信契约（CONTRACT v1.1）

> **状态**：现行权威契约（与 `backend/src/`、Hi3861 固件、HarmonyOS 26.0.1 App、Android APK 100% 同步）  
> **适用范围**：南向 Hi3861 固件、中间 Node.js + MySQL 8.0 + 内嵌 Aedes MQTT 后端、北向鸿蒙 / 安卓双端  
> **变更规则**：任何字段改名或删除必须先更新本文档并通知全组，严禁私自改字段导致联调崩溃。

---

## 1. 全局约定

### 1.1 Base URL 与端口
- 正式 REST API 前缀：`/api/v1`（本机监听 `0.0.0.0:3000`，公网穿透自动 HTTPS `https://yd.frp-cat.com:51694`）
- 内嵌 MQTT 3.1.1 Broker：`0.0.0.0:1883`（公网穿透 `frp-cat.com:44315`）
- Day 1 课件兼容别名：`GET /api/sensor/latest?deviceId=lab001`（返回课件约定扁平 JSON，与正式接口共享同一份数据源）

### 1.2 时间格式铁律
- 后端数据库全部使用 `DATETIME(3)` 存储 **UTC** 时间（`daily_telemetry.day` 按 UTC 自然日归档）；
- `/api/v1/*` 接口统一返回 ISO-8601 UTC 时间字符串（如 `"2026-12-25T01:00:05.120Z"`）；
- `/api/sensor/latest` 兼容接口返回带 `+08:00` 偏移量的 ISO-8601 字符串（如 `"2026-12-25T09:00:05+08:00"`），严格符合 Day 1 课件示例；
- 客户端统一将时间格式化为东八区（北京时间）展示。

### 1.3 全链路可追溯三 ID
- `deviceId`：设备唯一编号（如 `lab001`、`lab002`）
- `sampleId` + `(bootId, seq)`：采样唯一样本号 + 硬件 TRNG 上电周期单调序号（复合主键与唯一索引幂等防重）
- `cmdId`：控制指令全局 UUID（重发必须复用同一个 `cmdId`，板端维护最近 16 条环形缓存防重复触发）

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
    "code": "DEVICE_OFFLINE",
    "message": "设备已离线，无法下发指令",
    "details": {}
  },
  "traceId": "9c3a7e10-1111-4222-8333-444455556666",
  "serverTime": "2026-12-25T01:00:05.120Z"
}
```

### 1.5 标准错误码表
| 错误码 | HTTP 状态码 | 含义 |
|---|---|---|
| `AUTH_REQUIRED` | 401 | 未登录、Token 缺失或已过期/吊销 |
| `FORBIDDEN` | 403 | 已认证但角色权限不足（如非 `admin` 修改阈值/模式/蜂鸣器）或设备 Token 错误 |
| `VALIDATION_ERROR` | 400 | 参数缺失、类型错误或超出合理物理范围 |
| `DEVICE_NOT_FOUND` | 404 | 指定 `deviceId` 不存在 |
| `DUPLICATE_SAMPLE` | 409 | 重复提交相同 `sampleId` 或 `(deviceId, bootId, seq)` |
| `DEVICE_OFFLINE` | 409 | 设备离线，拒绝下发远程控制指令 |
| `COMMAND_EXPIRED` | 410 | 控制指令已超过 `expiresAt` 失效 |
| `COMMAND_CONFLICT` | 409 | 同一设备的同一执行器存在未结束的在途指令 |
| `RATE_LIMITED` | 429 | 认证接口（登录/注册）触发滑动窗口限流，响应头含 `Retry-After`（秒） |
| `INTERNAL_ERROR` | 500 | 服务端内部错误 |

### 1.6 角色权限边界（RBAC）与安全策略
| 角色 | 允许操作 | 拦截动作（返回 `403 FORBIDDEN`） |
|---|---|---|
| `admin` | 全部读写、修改阈值规则、切换 `auto/manual` 控制模式、控制全部执行器（含高危 `buzzer`） | 无 |
| `member` | 查看设备/实时遥测/历史与冷数据日趋势/告警/审计日志、确认告警（`ack`）、控制常规执行器（`oled_msg`、`rgb`） | 禁止 `PUT /thresholds/:sensorKey`、`PATCH /mode`、`POST /commands`（`actuatorKey="buzzer"`） |

- **认证防爆破限流**：`POST /api/v1/auth/login` 与 `POST /api/v1/auth/register` 分别启用有界滑动窗口限流（默认每 IP 每路由 60 秒最多 20 次，可通过 `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_SEC` 配置），超限返回 `429 RATE_LIMITED` 与 `Retry-After` 响应头。

---

## 2. REST API 详细契约

### 2.1 健康检查与存储观测
- **`GET /api/v1/health`**（同时支持 `GET /health`）
- 鉴权：无
- 返回 `data`：
  ```json
  {
    "status": "up",
    "mode": "mysql",
    "db": "up",
    "uptimeSec": 120,
    "mqtt": { "enabled": true, "running": true, "port": 1883 },
    "storage": {
      "telemetryRows": 11475,
      "eventLogRows": 5698,
      "dailySummaryRows": 12,
      "telemetryMaxRows": 50000,
      "telemetryRetentionDays": 7,
      "eventLogMaxRows": 20000,
      "lastSweepAt": "2026-12-25T01:00:00.000Z"
    }
  }
  ```

### 2.2 用户认证（App）
- **`POST /api/v1/auth/register`**（限流）：Body `{ "username": "stu01", "password": "******", "displayName": "张同学" }`，默认创建 `role: "member"`
- **`POST /api/v1/auth/login`**（限流）：Body `{ "username": "admin", "password": "******" }`  
  返回 `data`：`{ "accessToken": "...", "tokenType": "Bearer", "expiresInSec": 86400, "user": { "userId": 1, "username": "admin", "displayName": "实验室管理员", "role": "admin" } }`
- **`POST /api/v1/auth/logout`**：Header `Authorization: Bearer <token>`，吊销当前 Token
- **`GET /api/v1/auth/me`**：Header `Authorization: Bearer <token>`，返回当前用户信息

### 2.3 设备管理与控制模式（App）
- **`GET /api/v1/devices`**：返回设备列表（含 `deviceId`, `name`, `hardwareModel`, `firmwareVersion`, `boardProfile`, `capabilities`, `controlMode`, `status`, `lastSeenAt`）
- **`GET /api/v1/devices/:deviceId`**：返回单设备详情与最新执行器真实状态快照 `actualState`
- **`PATCH /api/v1/devices/:deviceId/mode`**（需 `admin` 角色）：Body `{ "controlMode": "auto" | "manual" }`  
  更新数据库 `control_mode`、记录 `CONTROL_MODE_UPDATED` 审计日志，并向 MQTT Retained 主题 `lab/v1/devices/{deviceId}/state` 下发最新模式供板端实时生效。

### 2.4 遥测上报、热历史与冷日聚合查询（Hi3861 / App）
- **`POST /api/v1/devices/:deviceId/telemetry`**（Header `X-Device-Token: <token>`）
  请求体：
  ```json
  {
    "sampleId": "s101",
    "bootId": "b-20261225-01",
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
  返回该设备各传感器最新读数数组与 `receivedAt`。
- **`GET /api/sensor/latest?deviceId=lab001`**（Day 1 课件兼容别名，免鉴权以便 Apifox/浏览器直测）  
  返回扁平 JSON：`{ "deviceId": "lab001", "temperatureC": 26.4, "humidityPct": 55, "sampledAt": "2026-12-25T09:00:05+08:00" }`
- **`GET /api/v1/devices/:deviceId/telemetry?sensor=temp&from=&to=&limit=50`**（App，需鉴权）  
  有界热数据历史分页查询（`limit` 默认 50，最大 200）。
- **`GET /api/v1/devices/:deviceId/telemetry/daily?sensor=temp&from=2026-12-01&to=2026-12-31&limit=30`**（App，需鉴权）  
  **冷热融合日聚合查询**：在同一查询中将 `daily_telemetry` 冷归档表与 `telemetry` 热表按 UTC 自然日加权合并（`limit` 1–365，默认 30），返回：
  ```json
  [
    {
      "day": "2026-12-25",
      "deviceId": "lab001",
      "sensorKey": "temp",
      "minValue": 19.8,
      "maxValue": 26.4,
      "avgValue": 22.7,
      "sampleCount": 1840,
      "source": "merged"
    }
  ]
  ```
  `source` 取值：`"cold"`（纯冷归档）、`"live"`（纯当日热数据）、`"merged"`（跨滚动清理的冷热精准加权合并）。

### 2.5 阈值配置与告警中心（App / Hi3861）
- **`GET /api/v1/devices/:deviceId/thresholds`**：返回该设备所有传感器阈值及 `version`
- **`PUT /api/v1/devices/:deviceId/thresholds/:sensorKey`**（需 `admin` 角色）  
  Body：`{ "lowValue": 10, "highValue": 32, "hysteresis": 1.0, "debounceSamples": 3, "cooldownSeconds": 60, "enabled": true }`  
  更新后自动递增 `version`、记审计日志，并推送至 MQTT Retained 主题 `thresholds`。
- **`GET /api/v1/alarms?deviceId=&state=&from=&to=`**：查询告警列表（`state`: `open` / `acked` / `resolved`）
- **`POST /api/v1/alarms/:alarmId/ack`**：人工确认告警（`open → acked`）

### 2.6 远程控制与闭环回执（App / Hi3861）
- **`POST /api/v1/devices/:deviceId/commands`**（App，需鉴权；`actuatorKey="buzzer"` 限 `admin` 角色）  
  Body：`{ "actuatorKey": "buzzer", "desiredState": { "on": true, "duty": 50 }, "ttlSec": 15 }`  
  校验设备在线 & 同执行器无在途指令，返回 `cmdId` 与 `status: "queued"`，并经 MQTT Non-Retained 主题下发。
- **`GET /api/v1/devices/:deviceId/commands/pending`**（HTTP 兜底轮询，`X-Device-Token`）
- **`POST /api/v1/devices/:deviceId/commands/:cmdId/result`**（HTTP 兜底回传，`X-Device-Token`）
- **`GET /api/v1/commands/:cmdId`**（App 轮询回执，需鉴权）  
  返回指令状态（`queued` / `sent` / `acknowledged` / `succeeded` / `failed` / `expired`）及板端真实 `actualState`。

### 2.7 系统审计日志（App）
- **`GET /api/v1/events?deviceId=&traceId=&from=&to=&limit=50`**（App，需鉴权）

---

## 3. MQTT 3.1.1 主题契约与主题级 ACL 白名单

### 3.1 主题矩阵
| 主题 | 方向 | QoS | Retained | 说明 |
|---|---|---|---|---|
| `lab/v1/devices/{deviceId}/telemetry` | 板端 → 后端 | 1 | `false` | 遥测上报，带 `sampleId`/`bootId`/`seq` 去重 |
| `lab/v1/devices/{deviceId}/availability` | 板端 → 后端 | 1 | `true` | 上线发 `online`，LWT 遗嘱发 `offline` |
| `lab/v1/devices/{deviceId}/state` | 后端 ↔ 板端 | 1 | `true` | 控制模式 `controlMode`（`auto`/`manual`）与执行器状态；板端解析 `controlMode` 实时生效 |
| `lab/v1/devices/{deviceId}/thresholds` | 后端 → 板端 | 1 | `true` | 最新阈值与 `version`，断网重连自动拉齐 |
| `lab/v1/devices/{deviceId}/commands` | 后端 → 板端 | 1 | **`false`（严禁 true）** | 下行控制指令，带 `cmdId` 与 `expiresAt` |
| `lab/v1/devices/{deviceId}/command-results` | 板端 → 后端 | 1 | `false` | 板端执行回执与真实硬件状态（烟雾告警拒关返 `LOCAL_ALARM_ACTIVE`） |

### 3.2 Broker 主题级白名单隔离（Deny-by-Default ACL）
- **认证**：设备以 `username = deviceId`、`password = deviceToken` 登录，后端通过 SHA-256 + `timingSafeEqual` 核验。
- **发布白名单（`authorizePublish`）**：仅允许客户端向 **自身** `deviceId` 的 `telemetry`、`availability`、`command-results` 三个精确主题发布，拒绝向其他设备或下行控制主题发布。
- **订阅白名单（`authorizeSubscribe`）**：仅允许客户端订阅 **自身** `deviceId` 的 `commands`、`thresholds`、`state` 三个精确主题，严禁 `+`/`#` 通配符订阅与跨设备监听。
