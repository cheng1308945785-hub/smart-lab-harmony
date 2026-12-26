# Smart Lab Harmony — 基于鸿蒙的高值实验仪器运行状态监测与告警系统

> 扬州大学电子信息工程专业大四校内综合实习项目仓库（正式选题：表 5-1 **第 28 题**）  
> **架构闭环**：异构南向感知控制（润和 Pegasus **Hi3861V100 环境盒** + **安卓 MEMS 声振边缘节点**） + 企业级多租户中台（**Node.js TS + Express + MySQL 8.0 + 内嵌 Aedes MQTT 1883**） + 北向双端协同（**MatePad 11.5 S / HarmonyOS 7.0.0 · API 26.0.1 原生应用 & 2×4 桌面服务卡片** + **Android APK**）  
> **在线进度看板（GitHub Pages）**：https://cheng1308945785-hub.github.io/smart-lab-harmony/  
> **最新安卓安装包（GitHub Releases）**：https://github.com/cheng1308945785-hub/smart-lab-harmony/releases/tag/android-latest

---

## 1. 系统全链路架构（v2.5 多源智能诊断 + 数字孪生设施 + 多租户生态）

```text
   ┌─────────────────────────────────┬───────────────────────────────────┐
   │  鸿蒙北向主控端 (ArkTS Stage)    │   安卓协同端 (Capacitor + React)   │
   │  MatePad 11.5 S · API 26.0.1    │   SmartLab-Android.apk (双模式)    │
   │  数字孪生 5 设施 / 软急停复位    │   主控驾驶舱 / 一键切边缘传感节点  │
   │  15 首蜂鸣器点歌 / 演练 / 卡片  │   备用机实时数字孪生设施屏 + 续传  │
   └────────────────┬────────────────┴─────────────────┬─────────────────┘
                    │  公网 HTTPS / 局域网 REST (/api/v1)
                    │  JWT (MySQL jti 持久化吊销) + 仪器级 RBAC (owner/operator/viewer)
                    ▼                                  ▼
   ┌─────────────────────────────────────────────────────────────────────┐
   │       Node.js (TS) + Express + 内嵌 Aedes MQTT 3.1.1 (:1883)        │
   │  · 7 条多源故障交叉诊断 · 5 设施数字孪生 + 软急停 LOTO 硬锁闸 (409)  │
   │  · 东八区定时 15 首曲库作息 · 告警分流(open/acked) + 手动解除        │
   │  · 7 天/20万行热表滚动覆盖 + 500 行原子冷日聚合 + 防注入 CSV 导出    │
   └────────────────┬──────────────────────────────────┬─────────────────┘
                    │ SQL (UTC)                        │ MQTT 3.1.1 / HTTPS
                    ▼                                  │
       [ MySQL 8.0 唯一真相源 · 14 张表 ]               │
     (instruments / members / devices /                │
      instrument_automation / pairing_codes /          │
      telemetry / daily_telemetry / alarms /           │
      commands / snapshots / event_logs / revoked)     │
                                                       ▼
   ┌─────────────────────────────────┬───────────────────────────────────┐
   │  槽位 1：Hi3861 机箱环境盒       │  槽位 2：安卓手机声振边缘节点      │
   │  润和 Pegasus Hi3861V100 + OLED  │  同一 APK 免登录 6 位配对码秒接管  │
   │  AHT20 温湿度 / MQ-2 气体烟雾    │  MEMS 震动 / 相对声压 / 1fps 抓拍  │
   │  40MHz PWM 15 首无源蜂鸣器引擎   │  原生闪光灯爆闪 / 中文 TTS / 对讲  │
   │  SoftAP 192.168.5.1 + 10s 看门狗 │  大屏同步展示实验室 5 设施与急停态 │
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
│   ├── architecture.html           # 交互式技术架构白皮书
│   ├── CONTRACT.md                 # ★ 四端统一 REST/MQTT/自动化/设施契约（v2.5）
│   ├── 系统设计说明书.md            # ★ 正式系统设计说明书（v2.5 全栈架构与状态机）
│   ├── 数据库设计说明书.md          # ★ 正式数据库设计说明书（v2.5 · 14 张表与 ER 图）
│   ├── 蜂鸣器旋律与音效预研方案.md   # Hi3861 40MHz PWM 15 首蜂鸣器曲库方案（已合入）
│   ├── 总体系统规划书.md            # 系统规划基线与引脚防撞车参考
│   ├── 扬州大学电子信息实习计划.pdf  # 课程原版实习计划与考核标准
│   └── evidence/                   # 实测截图与运行证据留存
├── backend/
│   ├── sql/init.sql                # ★ MySQL 8.0 完整建表脚本（14 张表，含自动化与冷日聚合）
│   ├── mock/                       # M0 零依赖 Mock 服务（兼容 Day 1 课件路由）
│   ├── src/                        # 正式 Node.js (TS) + Express + 内嵌 Aedes MQTT 后端
│   └── test/                       # 真实 MySQL 8.0 + 真实 TCP MQTT 端到端集成测试（15/15）
├── hardware/
│   ├── firmware_hi3861/            # Hi3861V100 LiteOS-M 固件（SoftAP + 看门狗 + 15 首蜂鸣器）
│   ├── scripts/                    # WSL2 Ubuntu-20.04 一键编译脚本
│   └── sim/                        # 双节点虚拟开发板模拟器
├── app/                            # ★ 北向 HarmonyOS 26.0.1 Stage 应用（含 2×4 原生桌面服务卡片）
└── android-app/                    # ★ 跨生态安卓双模客户端（主控端 + 边缘声振节点 + 云端 APK CI）
```

---

## 3. 核心文档入口

1. **[系统设计说明书](docs/系统设计说明书.md)**：四层物理架构、Hi3861 固件/手机边缘/中枢/鸿蒙双端详细设计、多源故障联动与安全体系（v2.5）。
2. **[数据库设计说明书](docs/数据库设计说明书.md)**：14 张 MySQL 8.0 InnoDB 表字典、ER 图、行级并发锁、500 行原子冷热折叠数学推导（v2.5）。
3. **[四端统一接口契约 CONTRACT.md](docs/CONTRACT.md)**：前后端、Hi3861 与手机边缘节点的唯一通信权威契约（v2.5）。
4. **[项目状态与交接总纲 HANDOFF.md](HANDOFF.md)**：全链路里程碑实测记录、真机排雷清单与一键启停命令。
5. **[在线进度看板](https://cheng1308945785-hub.github.io/smart-lab-harmony/)** & **[技术架构白皮书](https://cheng1308945785-hub.github.io/smart-lab-harmony/architecture.html)**。

---

## 4. 快速启动与测试

### 4.1 正式后端（Node.js 18+ & MySQL 8.0）

复制 `.env.example` 为 `.env` 填入本地数据库与 `PUBLIC_MQTT_HOST` / `PUBLIC_MQTT_PORT` 后执行：

```bash
cd backend
npm install
npm run build
npm test          # 运行 15/15 真实 MySQL 8.0 + 真实 TCP MQTT 集成测试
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
