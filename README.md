# Smart Lab Harmony — 基于鸿蒙的高值实验仪器运行状态监测与告警系统

> 扬州大学电子信息工程专业大四校内综合实习项目仓库（正式选题：表 5-1 **第 28 题**）  
> **架构闭环**：异构南向感知控制（润和 Pegasus **Hi3861V100 环境盒** + **安卓 MEMS 声振边缘节点**） + 企业级多租户中台（**Node.js TS + Express + MySQL 8.0 + 内嵌 Aedes MQTT 1883**） + 北向双端协同（**MatePad 11.5 S / HarmonyOS 7.0.0 · API 26.0.1 原生应用 & 2×4 桌面服务卡片** + **Android APK**）  
> **在线进度看板（GitHub Pages）**：https://cheng1308945785-hub.github.io/smart-lab-harmony/  
> **最新安卓安装包（GitHub Releases）**：https://github.com/cheng1308945785-hub/smart-lab-harmony/releases/tag/android-latest

---

## 1. 系统全链路架构（v2.1 多租户多机床生态）

```text
   ┌─────────────────────────────────┬───────────────────────────────────┐
   │  鸿蒙北向主控端 (ArkTS Stage)    │   安卓协同端 (Capacitor + React)   │
   │  MatePad 11.5 S · API 26.0.1    │   SmartLab-Android.apk (双模式)    │
   │  多机床驾驶舱 / 2×4 桌面服务卡片 │   主控驾驶舱 / 一键切边缘传感节点  │
   │  五态回执控制 / 趋势 / CSV 导出  │   6 位码入网 / 断网 50 条缓存续传  │
   └────────────────┬────────────────┴─────────────────┬─────────────────┘
                    │  公网 HTTPS / 局域网 REST (/api/v1)
                    │  JWT (MySQL jti 持久化吊销) + 仪器级 RBAC (owner/operator/viewer)
                    ▼                                  ▼
   ┌─────────────────────────────────────────────────────────────────────┐
   │       Node.js (TS) + Express + 内嵌 Aedes MQTT 3.1.1 (:1883)        │
   │  · 多租户严格隔离 · 6 位配对码核销 · 主题白名单 ACL · 登录 429 限流 │
   │  · 7 天热数据滚动覆盖 + 原子冷日聚合 (daily_telemetry) + CSV 导出   │
   └────────────────┬──────────────────────────────────┬─────────────────┘
                    │ SQL (UTC)                        │ MQTT 3.1.1 / HTTPS
                    ▼                                  │
       [ MySQL 8.0 唯一真相源 ]                         │
     (instruments / members / devices /                │
      pairing_codes / telemetry / alarms /             │
      commands / daily_telemetry / revoked_tokens)     │
                                                       ▼
   ┌─────────────────────────────────┬───────────────────────────────────┐
   │  槽位 1：Hi3861 机箱环境盒       │  槽位 2：安卓手机声振边缘节点      │
   │  润和 Pegasus Hi3861V100 + OLED  │  同一 APK 免登录 6 位配对码秒接管  │
   │  AHT20 温湿度 / MQ-2 气体烟雾    │  三轴 MEMS 去重力震动 (m/s²)      │
   │  蜂鸣器本地安全联动 + 10s 看门狗 │  麦克风运行噪音 (dB) + 断网续传   │
   │  SoftAP 192.168.5.1 动态配网     │  远程全屏声光警示 + 大字警示牌    │
   └─────────────────────────────────┴───────────────────────────────────┘
```

---

## 2. 仓库目录结构（Monorepo）

```text
smart-lab-harmony/
├── README.md                       # 本文件：第 28 题系统总览、快速启动与协作规范
├── HANDOFF.md                      # 实时工程进度、真机排雷实证与交接总纲
├── .gitignore                      # 严格排除 .env、签名证书、构建产物与临时日志
├── .env.example                    # 环境变量模板（含 PUBLIC_MQTT_HOST / PORT）
├── docs/
│   ├── index.html                  # GitHub Pages 在线项目进度看板
│   ├── CONTRACT.md                 # ★ 四端统一 REST/MQTT/多租户数据契约（CONTRACT v2.0）
│   ├── 总体系统规划书.md            # 系统规划基线与引脚防撞车参考
│   ├── 扬州大学电子信息实习计划.pdf  # 课程原版实习计划与考核标准
│   └── evidence/                   # 实测截图与运行证据留存
├── backend/
│   ├── sql/init.sql                # ★ MySQL 8.0 完整建表脚本（含多租户/冷日聚合/JTI 吊销表）
│   ├── mock/                       # M0 零依赖 Mock 服务（兼容 Day 1 课件路由）
│   ├── src/                        # 正式 Node.js (TS) + Express + 内嵌 Aedes MQTT 后端
│   └── test/                       # 真实 MySQL 8.0 + 真实 TCP MQTT 端到端集成测试（10/10）
├── hardware/
│   ├── firmware_hi3861/            # Hi3861V100 LiteOS-M 固件（SoftAP 动态配网 + 10s 看门狗 + MQTT）
│   ├── scripts/                    # WSL2 Ubuntu-20.04 一键编译脚本
│   └── sim/                        # 双节点虚拟开发板模拟器
├── app/                            # ★ 北向 HarmonyOS 26.0.1 Stage 应用（含 2×4 原生桌面服务卡片）
└── android-app/                    # ★ 跨生态安卓双模客户端（主控端 + 边缘声振节点 + 云端 APK CI）
```

---

## 3. 核心文档入口

1. **[四端统一接口契约 CONTRACT.md](docs/CONTRACT.md)**：前后端、Hi3861 与手机边缘节点的唯一通信权威契约（v2.0+）。
2. **[项目状态与交接总纲 HANDOFF.md](HANDOFF.md)**：全链路里程碑实测记录、真机排雷清单与一键启停命令。
3. **[在线进度看板](https://cheng1308945785-hub.github.io/smart-lab-harmony/)**：实时呈现各层完成度与已验证证据。

---

## 4. 快速启动与测试

### 4.1 正式后端（Node.js 18+ & MySQL 8.0）

复制 `.env.example` 为 `.env` 填入本地数据库与 `PUBLIC_MQTT_HOST` / `PUBLIC_MQTT_PORT` 后执行：

```bash
cd backend
npm install
npm run build
npm test          # 运行 10/10 真实 MySQL 8.0 + 真实 TCP MQTT 集成测试
npm start         # 启动 REST (:3000) + 内嵌 Aedes MQTT (:1883)
```

### 4.2 零依赖 Mock 服务（无数据库快速体验）

```bash
cd backend
npm run mock      # 监听 http://0.0.0.0:3000
npm run test:mock
```

### 4.3 多端联调与接入方式

- **公网跨网模式（推荐）**：本机后端 + SakuraFrp 公网穿透（HTTPS API + MQTT），MatePad 11.5 S 与安卓手机在任意 5G / Wi-Fi 下直接访问，Hi3861 经 SoftAP (`192.168.5.1`) 填入一次签发的 `hw-<id>` 凭据接入公网 MQTT，备用安卓手机免登录输入主控端生成的 **6 位配对码** 即可秒变声振边缘节点；
- **纯局域网兜底模式**：电脑、平板、手机与开发板接入同一 2.4GHz 热点或路由器，填入电脑局域网 IP（不可填 `localhost`）；
- **校园网 USB 反向调试**：`hdc rport tcp:3000 tcp:3000` 后平板直连 `http://127.0.0.1:3000`。

---

## 5. 协作与安全红线

1. **各自用个人账号开发与提交**，按 `hardware/`、`backend/`、`app/`、`android-app/`、`docs/` 分目录协作，提交前务必 `git diff --staged` 核对。
2. **严禁提交任何敏感信息**：`.env`、数据库密码、Wi-Fi 密码、鸿蒙签名证书（`app/.sign/`、`.p12`/`.cer`/`.p7b`）、SakuraFrp Token 及私钥 `.key`。
3. **硬件安全红线**：严禁带电热插拔 Hi3861 功能子板；严禁误删本机备用鸿蒙模拟器镜像 `MyApplication2`。
