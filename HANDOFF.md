# 扬州大学电子信息工程专业实习 — 项目交接与工作总纲 (HANDOFF)

> 本文件由上一窗口自动交接生成，供新窗口直接接手干活。原实习计划 PDF 已同步存放于 `docs/扬州大学电子信息实习计划.pdf`。

## 1. 当前目标与背景
- **身份与课程**：大四电子信息工程专业，校内综合实习（鸿蒙北向应用开发 + 南向设备接入控制）。
- **目录说明**：本工作区 `C:\Users\cheng\Desktop\Antigravety\Internship` 刻意采用纯英文路径，避免 DevEco Studio / OpenHarmony / JDK / 烧录编译链因中文路径报错。
- **核心认知（已对齐）**：
  - 本实习本质是**经典物联网全栈闭环（嵌入式开发板 + 轻量后端/MySQL + 鸿蒙 App）**，并非从零手搓纯血鸿蒙分布式软总线或 HDF 源码编译。
  - **正式选题已拍板（表 5-1 第 28 题）**：**《基于鸿蒙的高值实验仪器运行状态监测与告警系统》**（初期基线参考 1 号题架构，现已全面升级为多租户多机床生态：Hi3861 机箱环境盒 + 闲置手机 MEMS 声振边缘节点 + 鸿蒙平板主控 & 2×4 桌面服务卡片 + 安卓协同端）。

## 2. 系统全链路与模块分工（已确认）
```text
[传感器们] ──I2C/ADC/GPIO──▶ [开发板主控(南向)] ◀══Wi-Fi (HTTP/MQTT)══▶ [笔记本后端 + MySQL] ◀══HTTP/MQTT══▶ [鸿蒙App(北向)]
[执行器们] ◀──GPIO/PWM──────  (本地边缘判断/联动)                         (存数据/管账号/转指令)              (看数据/点开关/改阈值)
```
1. **传感器模块**（温湿度、光照、烟雾/气体、人体红外）：只采信号（模拟电压或 I2C/单总线原始数字）。
2. **执行器模块**（LED、蜂鸣器、风扇、继电器、OLED）：受主控引脚 GPIO/PWM 驱动动作。
3. **开发板主控（南向）**：采集原始值 → 滤波换算 → 紧急超标本地边缘联动（不等网络直接蜂鸣器/红灯/排风）→ Wi-Fi 上报 JSON、接收控制指令并回传执行结果。
   - **已实锤发放硬件（2026-12-23 现场确认）**：**润和 Pegasus（HiSpark Wi-Fi IoT 套件，主控 `Hi3861V100`，32位 RISC-V @ 160MHz，2.4GHz Wi-Fi 4，只能跑 OpenHarmony LiteOS-M / RTOS，不支持 5GHz Wi-Fi）**，共 6 块板子：
     1. **底板**：扩展底板（供电、串口烧录、按键、功能子板排母插槽）
     2. **主板**：Hi3861V100 核心板
     3. **环境监测板**：温湿度传感器（AHT20，I2C）+ 烟雾/可燃气体传感器（MQ-2，ADC）+ 蜂鸣器（PWM）
     4. **红绿灯板**：红/黄/绿 LED（GPIO）+ 按键（部分批次含蜂鸣器）
     5. **OLED 板**：0.96 寸 SSD1306 OLED 显示屏（I2C，可与 AHT20 共总线）
     6. **炫彩灯板**：RGB 三色灯（PWM）+ 光敏电阻（光照，ADC）+ 人体红外传感器（PIR）
     - ⚠️ **硬件红线**：各功能子板存在部分 GPIO/PWM/ADC 引脚复用冲突，联调组合插板前必须核对润和手册引脚表；手机热点调试务必开启 **2.4GHz（最大兼容性）**。
4. **轻量后端（Spring Boot 或 Node.js，可选 Mosquitto/EMQX MQTT Broker）**：跑在本地笔记本局域网即可（无需云服务器）。负责登录鉴权、接收上报写库、离线心跳判断、转发控制指令与回执、给 App 提供 REST/MQTT 接口。
5. **数据库（MySQL）**：持久化 6 张核心表（用户表、设备表、传感器数据表、告警表、控制记录表、系统日志表）。
6. **鸿蒙 App（北向，ArkTS + Stage 模型）**：登录/注册/拦截、实时首页驾驶舱、历史趋势查询、阈值配置、带确认与回执的远程控制、告警中心、服务卡片（拓展）。

## 3. 必做底线 vs 冲优拓展（计划书表 3-5）
- **基础必做（7 项，验收底线）**：
  1. 用户登录/退出/未登录拦截与信息展示
  2. 设备接入与在线状态展示（设备号、名称、状态、最近上报时间、传感器类型）
  3. **≥3 类传感器**数据采集与实时/准实时展示
  4. **≥2 类执行器**远程控制，并带**执行结果回执反馈**
  5. 阈值设置、超限判断、告警记录与提示
  6. 按时间段查询历史数据/控制记录/告警记录
  7. 系统日志（上传、下发、响应、异常）
- **提高拓展（5 项，冲 90+ 优秀）**：MQTT 实时通信、多节点设备管理（≥2 台）、趋势图表可视化分析、断网重连与容错、手动/自动多条件联动策略。

## 4. 考核权重与红线（计划书表 4-1 ~ 4-6）
- **实习总结文档（40% — 最大头！）**：实习日记（20%）+ 个人实习报告（20%，**优秀硬指标 ≥5000 字**，良好 ≥4500 字，中等 ≥4000 字，及格 ≥3500 字），**每人单独撰写提交**。
- **实习任务成果（30%）**：项目计划表（3%）、需求分析说明书（4.5%）、系统设计说明书（4.5%）、数据库设计说明书（3%）、源代码和数据库脚本（15%）。
- **现场答辩（30%）**：答辩准备/PPT（6%）、答辩表达（6%）、项目实现（6%）、团队协作（6%）、实习总结（6%）。
- **硬红线**：
  - 各文档与代码评分中 **“是否按时提交”占 10%**，晚交一天直接降档，严禁卡点拖延。
  - 软硬件版本号/SDK 版本必须严格以带队老师或企业讲师发放的为准，禁止私自盲升最新版导致 API 不兼容。

## 5. 软件安装清单与策略
- **可提前装（通用工具，基本无版本坑）**：Git、VS Code、Postman（或 Apifox）、MySQL（及 Navicat / DBeaver）、串口调试助手（如 SSCOM / XCOM）+ CH340/CP210x 串口驱动、Node.js LTS（如后端选 Node）或 JDK 17 + IDEA（如后端选 Spring Boot）。
- **强烈建议等老师发指定版本包再装（版本坑极深）**：
  - **DevEco Studio + HarmonyOS/OpenHarmony SDK（API 版本极其敏感！）**
  - **南向编译工具链 / 虚拟机镜像 + 开发板烧录工具**（Hi3861 常用 HiBurn / DevEco Device Tool；RK3566/RK3568 常用 RKDevTool）。
  - 可选：EMQX 或 Mosquitto（如果确定做 MQTT 拓展）。
- **硬件准备**：留出 20–30GB 硬盘空间；备好 Type-C 转 USB-A 扩展坞；**不要自己提前买开发板和传感器**，等学校按组借发。

## 6. 当前状态与待确认项（开课后立即补充）
- [x] 已完整研读《扬州大学电子信息实习计划.pdf》并厘清全链路架构与考核权重。
- [x] 已创建纯英文工作目录 `C:\Users\cheng\Desktop\Antigravety\Internship` 并归档计划书至 `docs/扬州大学电子信息实习计划.pdf`。
- [x] 已实锤确认硬件套件：**润和 Pegasus（Hi3861V100）**，含底板、主板、环境监测板、红绿灯板、OLED 板、炫彩灯板。
- [x] 已吃透第 01 天讲义（1～8 节全部核心要点、排错方法、Git 协作规范与自查答案，见第 7 节）。
- [x] 已实锤核查本机鸿蒙环境（`C:\Users\cheng\DevEcoStudioProjects\MyApplication1`）：**DevEco Studio `26.0.1.450`，SDK `26.0.1`（`runtimeOS: "HarmonyOS"`，纯血鸿蒙 Stage 模型 `@kit.*`）**；本机 RAM 15.2GB（标称 16G）、C 盘余 432GB、`hvigorw`/`ohpm`/`node` 已在 PATH、`hdc` 位于 `C:\Program Files\Huawei\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe`。
- [x] **双脑架构拍板定型（2026-12-24 变更：主用 MatePad 11.5 S 纯血鸿蒙真机平板，暂不跑本地模拟器！）**：
  - **部署模式**：**单台笔记本全栈部署 + 真机平板客户端**（笔记本只跑 DevEco `26.0.1` + Node.js 后端 ~50MB + MySQL 8.0.45 ~200MB + 二阶段 Mosquitto ~10MB + WSL2 编译/HiBurn 串口；**暂不启动本地鸿蒙模拟器，彻底解放 16GB 内存**）。
  - **★ 客户端真机目标（已实拍核实，优先级最高）**：**`HUAWEI MatePad 11.5 S 灵动款 (SLG-W50)`**
    - 实拍规格：**HarmonyOS `7.0.0`**（`7.0.0.130 SP8`）、**`HongMeng Kernel 1.13.0`**、**API 版本 `26.0.1`**（与本机 DevEco `26.0.1` 100% 精确匹配！）、12GB RAM、2800×1840 11.5 寸大屏。
    - **新窗口立刻要做的平板迁移与测试事项**：
      1. 修改 `app/entry/src/main/module.json5`：将 `"deviceTypes": ["phone"]` 改为 **`["phone", "tablet"]`**（否则拒装到平板）；
      2. 协助用户开启平板开发者模式（关于本机连点软件版本 7 次）+ **USB 调试**，数据线连电脑后用 `hdc list targets` 确认识别 `SLG-W50`；
      3. 在 DevEco `Signing Configs` 勾选 **`Automatically generate signature`**（华为账号真机调试自动签名；仅装测试 `.hap`，不刷机不伤平板任何原有数据）；
      4. 将现有 `app/` M0 连通页装上平板真机实测：验证平板通过公网穿透 HTTPS / 2.4GHz 局域网 / USB 转发访问本机 `GET /api/v1/health` 与 `/api/sensor/latest`（非 USB 转发场景严禁填 `localhost`）；
      5. 后续 M1 页面按 **2800×1840 横屏大屏** 做响应式多列驾驶舱适配（兼容 `phone + tablet`）。
    - *备胎保留*：本机已建好的 `Mate 90 Pro (26.0.1)` 本地模拟器（镜像在 `C:\Users\cheng\DevEcoStudioProjects\MyApplication2\system-image`，**仍切记勿误删 `MyApplication2`**）当前暂不使用，仅留作平板不在手边时的备用。
  - **南向编译环境方案（已实测落地）**：采用**本机 `WSL2 + Ubuntu-20.04`（原生 Python 3.8.10）** 负责编译 Hi3861 固件（源码放 WSL 原生目录 `~/hi3861_src` 保证 15 秒全量极速编译），**Windows 端用 HiBurn 负责串口烧录**（零 Hyper-V 冲突，不与 DevEco 抢内存；避开 22.04/24.04 Python 3.10+/3.12 老 `hb/scons` 兼容坑）。
  - **接口兼容约定**：M0 Mock 与正式后端同时挂载 **Day 1 课件路由 `GET /api/sensor/latest?deviceId=lab001`** 与 **正式 REST 路由 `GET /api/v1/devices/:deviceId/telemetry/latest`**（别名复用同一处理函数），兼容作业与正式架构。
  - **网络拓扑（已升级为跨公网穿透 + 局域网双模）**：本机跑全栈服务（Node.js 后端 + 内嵌 Aedes MQTT 1883 + MySQL 8.0）+ **SakuraFrp TCP 公网穿透**（自动 HTTPS `https://yd.frp-cat.com:51694` 给平板任意 5G/Wi-Fi 跨城访问；公网 MQTT `frp-cat.com:44315` 给两块 Hi3861 接入）；两块 Hi3861 连任意能上网的 **2.4GHz Wi-Fi / 可开 2.4GHz 热点的手机或电脑移动热点 / 路由器**（配合 SoftAP 网页动态配网，换网免重烧）；同时保留纯 2.4GHz 局域网热点作为答辩断网兜底。
  - **润和 Pegasus 双板零冲突架构（已拍板）**：
    - `GPIO_13 / 14`（I2C0）：OLED（`0x3C`/`0x78`）与 AHT20（`0x38`）共总线✅兼容；
    - ❌ **实查冲突**：`GPIO_09`（环境板蜂鸣器 PWM0 vs 炫彩板光敏 ADC4）、`GPIO_11`（环境板 MQ-2 ADC5 vs 炫彩/红绿灯绿灯 PWM2）撞车；
    - ✅ **双板多节点最终方案（0 冲突、0 飞线）**：
      - **节点 1 (`lab001`)**：底板 + 主板 + 中间槽 OLED + 右侧槽 **环境监测板**（AHT20 温湿度 + MQ-2 烟雾 + 蜂鸣器 + OLED）
      - **节点 2 (`lab002`)**：底板 + 主板 + 右侧槽 **炫彩灯板**（光敏电阻 + PIR 人体红外 + RGB 三色灯）
      - 两板均内置 **SoftAP 网页动态配网（`SmartLab-001` / `SmartLab-002` + `KVStore` Flash 持久化 + 30s 防变砖回退）**。
  - **服务端与数据库**：**`Node.js (TypeScript) + Express + 内嵌 Aedes MQTT 1883 + MySQL 8.0.45`**。
  - **通信协议**：App ↔ 后端走 **REST (HTTPS/HTTP)**；Hi3861 ↔ 后端直接走 **MQTT 3.1.1（QoS 1 + LWT 遗嘱离线 + Non-Retained 控制下行）**。
- [x] 已完成双脑联合评审并更新完整《总体系统规划书》：`docs/总体系统规划书.md`。
- [x] 已建立公开 Monorepo GitHub 仓库：`https://github.com/cheng1308945785-hub/smart-lab-harmony`（初始 Tag `v0.1-m0-init`），落地 `README.md`、`.gitignore`、`.env.example`、`docs/CONTRACT.md`、`backend/sql/init.sql`（已将 `telemetry` 升级为复合主键 `(sample_id, sensor_key)`）、零依赖 `backend/mock/server.mjs`（4 组自动化测试全过）。
- [x] **M0-实验 A（明文 HTTP 通路实测）一次通过**：已将官方 `HarmonyOS 26.0.1` 模板迁入 `app/`，配齐 `INTERNET` 权限、`network_config.json`、`LAB_APP` 日志与 M0 连通页，`hvigorw assembleHap` 12.2s 编包通过；`Mate 90 Pro (26.0.1)` 本地模拟器实测调通本机 `10.135.12.68:3000` 的 `/api/v1/health` 与 `/api/sensor/latest`，截图已归档至 `docs/evidence/day01/m0_emulator_http_pass.png`。
- [x] **本机 MySQL 8.0.45 实测就绪**：已免弹窗安装官方绿色版至 `C:\Users\cheng\Tools\mysql-8.0.45-winx64`（`bin` 已加入用户 PATH，带 `start-mysql.cmd` / `stop-mysql.cmd`，`my.ini` 锁死 `127.0.0.1:3306` + `utf8mb4` + `default-time-zone=+00:00` + Strict Mode + 128M Buffer Pool）。已成功导入 `backend/sql/init.sql`，8 张表 + 种子数据 + 复合主键 `(sample_id, sensor_key)` 批量写库全部实测通过；本地 `.env` 已配置且经 `git check-ignore` 确认不入库。
- [x] **★ MatePad 11.5 S (`SLG-W50`, HarmonyOS 7.0.0 / API 26.0.1) 真机平板实测通关（2026-12-24）**：已将 `app/entry/src/main/module.json5` 扩展为 `["phone", "tablet"]`、修好 `Index.ets` 真实错误码显示、将 `app/.sign/` 加入 `.gitignore` 严防签名泄密；实测发现校园网 `10.135.x.x` 存在 AP 隔离，采用 `hdc -t 73ZUN26121G08744 rport tcp:3000 tcp:3000` 打通 USB 反向通道实测通关，2800×1840 实机截图归档至 `docs/evidence/day01/m0_tablet_http_pass.jpeg`；后续已进一步打通 **SakuraFrp 公网自动 HTTPS（`https://yd.frp-cat.com:51694`）**，App 内置公钥信任锚点（`resfile/certs/yd.frp-cat.com.pem`）与一键公网/本地切换按钮，已重新编包实装上平板。
- [x] **★ M1/M2 正式后端（Node.js TS + Express + MySQL 8.0）实测通关（2026-12-24）**：已在 `backend/src/` 完成完整分层实现（`config/env.ts`、`db/pool.ts`、`middleware/envelope.ts`、`middleware/auth.ts`、`services/labService.ts`、`routes/api.ts`、`app.ts`、`index.ts`），全面对齐 `docs/CONTRACT.md` 与 `backend/sql/init.sql`；实测排掉 `mysql2` `allowPublicKeyRetrieval`、`alarms` INSERT 列数与 `LIMIT` 预编译 3 处真库坑，`tsc` 严格编译通过、真实 MySQL 8.0.45 端到端集成测试（`npm test`）与旧 Mock 4 组测试（`npm run test:mock`）全部通过。
- [x] **★ 2026-12-24 阶段封顶（Tag `v0.8-software-complete`）：中台后端 100% + 北向 MatePad App 100% + E1/E3/E4/E5 冲优拓展全落地**：
  - **E1 真实 MQTT 3.1.1 通信**：`backend/src/mqtt/brokerAndBridge.ts` 内嵌 `aedes` TCP Broker（`0.0.0.0:1883`，免装外部软件），复用 `labService.ts` 零重复业务逻辑；支持设备凭据校验、QoS 1 遥测写 MySQL、严禁 Retained 的毫秒级 `commands` 推送、回执入库、以及 TCP 断连 LWT 遗嘱自动将 `devices.status` 置为 `offline`；`/api/v1/health` 实时汇报 `mqtt: { enabled, running, port: 1883 }`。
  - **E3 自动/手动模式闭环**：后端新增 `PATCH /api/v1/devices/:deviceId/mode` 写库并同步 MQTT `state`；平板控制页实装分段开关 + `SmartModal` 确认弹窗 + 60 秒手动覆盖与烟雾安全优先说明。
  - **E4 断网容错**：`HttpClient.ets` 自动追踪传输层断网并触发顶部优雅滑入提示条 + 指数退避重连（1s–30s）与一键立即重试。
  - **E5 双节点 MQTT 虚拟开发板**：`hardware/sim/virtual_hi3861.mjs` 默认同时启动 `lab001`（ENV：温湿度/烟雾/蜂鸣器/OLED）与 `lab002`（COLORFUL：光照/PIR/RGB）双节点实连 MQTT `1883`，3 组单测全过；后端实库 + 真实 TCP MQTT + LWT 端到端集成测试全部通过（`npm test`）。
  - **MatePad 11.5 S UI 5 项精修与统一动效弹窗体系**：`common/motion.ets`（按压微缩放区分 primary/secondary/card/danger/tab + 场景过渡 `TransitionEffect`）、`components/SmartModal.ets`（统一柔暗遮罩+弹簧缩放高质感自定义弹窗，彻底替换原生弹窗）、`ServerPanel` 默认收起点击丝滑展开；已将原 `Path`（受 `px` 物理像素坐标坑导致高分屏缩水偏左上）彻底重构为 HarmonyOS 原生系统符号 `SymbolGlyph` 成对图标（`theme.ets` + `Index.ets`），锁死 24×24 居中盒子与横屏 `VerticalAlign.Center` / 竖屏单层胶囊对齐，`hvigorw assembleHap` **0 报错 0 警告**重装 MatePad 11.5 S（`73ZUN26121G08744`）并实拍截屏验收通过。
- [x] **★ 本机 WSL2 `Ubuntu-20.04` + Hi3861 全套编译链实测通关（2026-12-24）**：
  - **版本拍板实证**：改选微软官方 WSL2 **`Ubuntu-20.04`（Focal LTS，原生 `Python 3.8.10`）**（避开 24.04/26.04 Python 3.12+ 及 22.04 Python 3.10 老 `hb` 兼容坑），已配置 `C:\Users\cheng\.wslconfig`（`memory=6GB`, `processors=6`）、阿里云 apt/pip 国内源、`/bin/sh -> bash`、华为云官方 `gcc_riscv32-7.3.0` + `gn 1717` + `ninja 1.11.0`（位于 `~/tools/` 并写入 `/etc/profile.d/hi3861.sh`）以及 `scons 4.3.0` / `kconfiglib` / `pycryptodome` / `ecdsa` / `hb 0.4.3`。
  - **首包 `.bin` 真机级编译实测通过**：已克隆海思官方精简仓 `HiSpark/hi3861_hdu_iot_application` 至 WSL 原生目录 `~/hi3861_src/hi3861_hdu_iot_application`；已在 `hardware/firmware_hi3861/` 落地完整双板固件（复用官方 `18_environment` AHT20/SSD1306 驱动、`third_party/paho.mqtt.embedded-c` `MQTTPacket`、`cJSON`、`KVStore` 与 `hardware/` 本地滤波/边缘告警/cmdId 去重）并集成 **SoftAP 网页动态配网（`SmartLab-001/002` + `192.168.5.1` + 30s 防变砖回退 + USER 按键 3s 触发）**；运行 `hardware/scripts/build_hi3861_wsl.sh` 已实测编出两份即烧固件并归档至桌面 `05_鸿蒙实习_烧录与工具\01_明天烧录用固件\`：
    - `lab001_env_oled_allinone.bin`（`725 KB`，MD5 `64fee72f754dff552d36bfd074ac4f1e`）
    - `lab002_colorful_allinone.bin`（`717.8 KB`，MD5 `8ad7501369ad7b0308085f684b12bf5c`）
    - 独立 Codex 盲审（`consult --mode review`）结论：`No material static defects found`；虚拟板单测 `3/3` 全绿。本机 Windows 端实查已自带 CH340（`CH341SER_A64`）与 CP210x 串口驱动。
- [x] **★ 本机公网穿透（SakuraFrp TCP + 自动 HTTPS）实测通关（2026-12-24）**：
  - 绿色单文件客户端归档在 `C:\Users\cheng\Tools\sakurafrp\`（MD5 校验通过，Token 仅存本地 `start-frp.cmd` 严禁入库）；加上 `--encrypt_dns` 自动绕过本机 Mihomo Fake-IP 代理直连江苏徐州三线节点；
  - 实测公网 HTTPS API `https://yd.frp-cat.com:51694/api/v1/health` 返回 200 JSON，公网 MQTT `frp-cat.com:44315` 双节点虚拟板实连并成功写库 MySQL 8.0；
  - 一键启停全套服务归档于 `C:\Users\cheng\Tools\smartlab\start-all.cmd` / `stop-all.cmd`。
- [x] **★ 真机四端合龙实测通关（2026-12-24，Tag `v0.95-real-hardware-online`）**：
  - **真板烧录 + 现场排雷实证**：`lab001`（润和 Pegasus Hi3861V100 + OLED + 环境板）已用 HiBurn 烧录实测跑通；现场排查并根治 4 个真实嵌入式/网络硬坑：① `frpc` 加 `--hosts` 锁死江苏移动直连 IP 绕过 Mihomo Fake-IP 断线；② HarmonyOS App 显式传 `caPath` 信任公网自签 HTTPS 证书；③ Hi3861 SoftAP 补齐 `RegisterWifiEvent` 等 `WIFI_HOTSPOT_ACTIVE` + `dhcps_stop/start` + `netifapi_netif_get_addr()` 避开 `liblwip.a` `struct netif` 偏移错位坑；④ 修复 `mqtt.c` 接收缓冲区 `sizeof(指针)=4` 导致频繁断连与浮点尾数过长问题（同步升级平板首页/历史页小数格式化）。
  - **真机实测结果**：`lab001` 经 SoftAP 手机浏览器动态配网接入 2.4GHz 热点 → 穿透公网 MQTT (`frp-cat.com:44315`) 持续稳定在线写入 MySQL 8.0 → **MatePad 11.5 S 经公网 HTTPS (`https://yd.frp-cat.com:51694`) 实时查看真温湿度/烟雾并隔空操控蜂鸣器与 OLED 屏幕 100% 通关**！
  - **高标准后端热数据滚动覆盖 + 冷数据自动日聚合（2026-12-24 落地）**：新增 `backend/src/services/retentionService.ts`，每 60 秒自动执行有界分批滚动清理（`telemetry` 7 天 / 50,000 行上限、`event_logs` 14 天 / 20,000 行上限、终态 `commands` 30 天上限且保留每设备每执行器最新状态命令）；所有淘汰的遥测行在同一事务内原子加权归档进 `daily_telemetry` 日聚合表（经独立 Codex 盲审修净 3 处 P0 + 4 处 P1 并发/事务风险），`/api/v1/health` 实时展示 `storage` 占用；`npm test` 6/6 真库端到端全绿。
- [x] **★ 跨生态多端协同（Android `.apk` + 双端丝滑体验升级，2026-12-24 落地）**：
  - **独立安卓客户端 `android-app/`（Capacitor 6 + Vite + React + TypeScript）**：1:1 复刻鸿蒙端全部 6 个视图、色板、SVG 图标、2D Canvas 曲线图、`SmartModal` 弹簧弹窗与断网退避提示条；网络层原生走 `CapacitorHttp`，并在 `network_security_config.xml` 严格单证书钉扎 `yd.frp-cat.com` 自签证书（`res/raw/yd_frp_cat_com.pem`）同时保留局域网 HTTP 兜底；配套 `.github/workflows/build-android.yml` 云端自动编译 3.66 MB `SmartLab-Android.apk` 并发布至公开 GitHub Release `android-latest`；已在 **Redmi K60 Pro（Android 16 / API 36）** 实机装包直连公网 HTTPS 通关（本机轻量 `adb` 安装于 `C:\Users\cheng\Tools\android-sdk\platform-tools\adb.exe`）。
  - **MatePad 11.5 S 鸿蒙端 `app/` & 安卓端 `android-app/` 双端丝滑体验同步升级**：
    1. **0 闪白顶层缓存与后台持续保活轮询**：将 `devices`、按设备映射的遥测/趋势/告警缓存提升至顶层，切去控制/告警/历史/设置再回概览 0ms 瞬显最新数据，切设备采用 Stale-While-Revalidate + 按设备防重立即刷新；
    2. **默认 `2.5 秒` 刷新 + 自定义调频（1–60s）**：支持在概览副标题快捷面板及「账号与设置」随手切换预设（1s/2.5s/5s/10s）或自定义秒数并持久化；
    3. **实验室自定义显示顺序**：支持在概览「排序」弹卡与设置页通过 `置顶 / ↑ / ↓ / 恢复默认` 自由排布实验室顺序，全端立即生效且启动默认进入用户排第 1 的实验室。
    - 鸿蒙端 `hvigorw assembleHap` 0 报错 0 警告编译签名并 `hdc` 直装 **MatePad 11.5 S（`73ZUN26121G08744`）** 实拍验收通过。
- [x] **★ 准工业级安全与双闭环加固（2026-12-25 落地）**：
  - **后端安全隔离与可读性重构**：`brokerAndBridge.ts` 补齐严格默认拒绝的 MQTT 主题级白名单 ACL（`authorizePublish` / `authorizeSubscribe` 锁死设备仅能读写自身精确主题，拦截跨设备与通配符）；`auth.ts` + `api.ts` 补齐真 RBAC（改阈值/切模式/控高危 `buzzer` 限 `admin` 角色，否则 `403 FORBIDDEN`）与登录/注册滑动窗口防爆破限流（`429 RATE_LIMITED` + `Retry-After`）；格式化 `labService.ts` / `api.ts` / `app.ts` 为清晰可读工程代码；`npm test` **9/9 真 MySQL 8.0.45 + 真 TCP MQTT 集成测试全绿**。
  - **冷热日聚合全链路闭环**：后端新增 `GET /api/v1/devices/:deviceId/telemetry/daily`（单快照精准加权合并 `daily_telemetry` 冷归档与 `telemetry` 当日热数据）；鸿蒙端与安卓端历史页同步上线「冷数据日趋势」切签（带异步乱序序号保护与来源标签 `冷归档`/`冷热合并`/`当日实时`）；`docs/CONTRACT.md` 同步升级至 `v1.1`。
  - **Hi3861 固件看门狗自愈 + AUTO/MANUAL 真硬件闭环**：`main.c` 接入 10 秒硬件看门狗（`hi_watchdog_set_timeout(10000)` + 定时喂狗）；`mqtt.c` + `board.c` 接通 `/state` 控制模式（`lab002` AUTO 下 PIR+光敏自动亮 RGB + 手动 60 秒优先覆盖、`lab001` OLED 显示 `[AUTO]`/`[MAN]`），并经独立盲审顺手根治了原 `mqtt.c` `/thresholds` 长度按 10 字节匹配（实际 11 字节）导致阈值下发丢弃的隐蔽 P1 漏洞；双板 `.bin` 已在 WSL2 重编并同步至桌面烧录目录。
- [x] **★ 正式选题拍板（官方表 5-1 第 28 题）& 异构边缘节点合龙（2026-12-25 落地）**：
  - **正式题目**：**《基于鸿蒙的高值实验仪器运行状态监测与告警系统》**（单块 Hi3861 真板固定为 `lab001` 机箱环境节点 + 闲置安卓手机变身 `lab002` MEMS 声振边缘节点 + 华为 MatePad 11.5 S 管理员主控大屏 + 另一台安卓手机成员端）。
  - **安卓端新增「边缘传感节点模式」（`android-app/src/views/SensorNodeView.tsx`）**：同一个 `SmartLab-Android.apk` 可从登录页/设置页一键切入边缘传感终端模式（`MainActivity.java` 启用 `FLAG_KEEP_SCREEN_ON` 屏幕常亮，Manifest 声明 `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS` / `VIBRATE`）；实时采集三轴 MEMS 去重力震动峰值（`vib`, `m/s²`）+ 麦克风声学分贝（`noise`, `dB`，拒权自动优雅降级纯震动），每 2.5s 以 `boardProfile: "MOBILE"` 上报公网 MySQL，并每 1.5s 拉取执行远程 `alarm_strobe`（全屏警灯爆闪+双音警报+机身震动）与 `oled_msg`（大字警示牌）指令并回传真实 `cmdId` 回执。
  - **双端与后端全量对齐**：后端 `init.sql` 预置 `lab002` 的 `vib > 3.5 m/s²`（`critical` 级别）与 `noise > 75 dB` 告警阈值，并将 `alarm_strobe` 纳入管控。
- [x] **★ 企业级多租户、多机床自主接入生态全面落地（2026-12-25 落地，CONTRACT v2.0）**：
  - **数据模型与无损启动迁移**：新增 `instruments`、`instrument_members`、`pairing_codes` 三张核心表与 `devices(instrument_id, node_kind)` 唯一槽位索引；`ensureEnterpriseSchema()` 在后端启动时幂等建表并自动将存量 `lab001`（`hi3861`）+ `lab002`（`phone`）无损归档至 `admin` 的默认机床 `「1号高值仪器 (默认演示)」`。
  - **严格跨租户隔离与仪器分级 RBAC**：全面替换全局 `admin` 门禁为按仪器分级角色（`owner > operator > viewer`），任意同学自助注册即可创建并完全掌控自己的多台机床，账号间零数据越权（连 `/api/sensor/latest`、`/alarms`、`/events`、`/commands/:cmdId` 均全链路隔离）；已通过独立 Codex 只读安全盲审（零新引入 P0/P1 漏洞）与 **10/10 真 MySQL 8.0.45 + 真 TCP MQTT 集成测试全绿**。
  - **6 位手机配对码原子核销 & Hi3861 一次性凭据签发**：主控端（鸿蒙平板 / 安卓手机）可一键生成 10 分钟一次性 6 位数字配对码（库内仅存 SHA-256 + 429 防爆破限流），备用手机在「边缘传感节点模式」免登录输入 6 位码即可自动领取 `mob-<12hex>` + 随机 48 字符 Token 入网；Hi3861 环境盒可一键签发 `hw-<12hex>` + 一次性 Token 填入 `192.168.5.1` SoftAP；解绑时事务吊销 Token 并通过 `revocationGen` + `disconnectDevice()` 立即踢断 MQTT。
  - **安卓 APK + 鸿蒙 MatePad 1:1 多机床驾驶舱**：双端全面升级为以高值仪器（机床）为中心的统一驾驶舱，每台机床同屏融合 5 传感器全景（温度/湿度/烟雾 + 仪器震动/运行噪音）并如实展示双槽位独立在线心跳、支持多机床新增/编辑/自定义排序/删除与 `Viewer/Operator` 协作成员共享。
- [x] **★ 工程级全面精修与全套收尾能力合龙（2026-12-25 落地，v2.1 工程封板）**：
  - **后端最后 4 项企业级补齐（独立 Codex 盲审 `NO P0/P1 FINDINGS` + `10/10` 真库+真 MQTT 全绿）**：① MySQL `revoked_tokens`（`jti`）持久化注销与过期自动清理（多端登出互不踢线且重启不失效）；② `.env` 统一配置 `PUBLIC_MQTT_HOST`/`PUBLIC_MQTT_PORT` 并在 `/health` 与 Hi3861 凭据接口动态下发；③ `PATCH /api/v1/instruments/:id` 拥有者编辑机床名称/位置；④ `GET /api/v1/instruments/:id/export` 真 CSV/JSON 巡检报表导出（UTF-8 BOM + 防 Excel 公式注入）+ 告警列表补齐 `thresholdLow`/`thresholdHigh`/`nodeKind`/`deviceName` 元信息。
  - **鸿蒙平板原生 2×4 桌面服务卡片（`FormExtensionAbility` + `InstrumentCard.ets`）**：在 `module.json5` 注册 `EntryFormAbility` 与 `form_config.json`，主应用轮询时通过 `formProvider.updateForm` 实时推送选中机床的温湿度/震动/噪音/告警状态至桌面卡片，点击卡片经 `EntryAbility` 路由直达概览或告警页。
  - **双端精修界面 + 真 CSV 导出 + 告警详情弹层 + 手机节点断网续传队列**：双端传感器卡升级微进度量程条与等宽防抖读数、大气渐变状态横幅、告警点击弹层（展示触发值 vs 生效阈值区间 + 一键 Ack）、真 CSV 导出（鸿蒙 `CoreFileKit` 落盘沙箱 + `pasteboard` 一键复制；安卓 Blob 下载 + 预览复制）；安卓 `SensorNodeView` 新增 50 条 `localStorage` 断网缓存队列，联网后按原 `sampleId` 自动补传（幂等兼容 `409 DUPLICATE_SAMPLE`）。
  - **全端构建与签名验证**：后端 `tsc` + 10/10 真库测试全绿；安卓 `tsc + vite build + cap sync android` + GitHub Actions 云端 APK 全绿；鸿蒙 `hvigorw assembleHap` **0 报错 0 警告**产出最新已签名 `.hap`。
- [x] **★ 通宵全三阶段企业级加固、旗舰交互重构与多模态外设合龙（2026-12-26 落地，v2.2 封板）**：
  - **后端 v2.2 正确性与多模态中台（Codex `run` + 13/13 真 MySQL/TCP MQTT 集成测试全绿 + 独立盲审 `NO P0/P1 FINDINGS`）**：
    - ① 告警引擎加固：过滤 `invalid`/`warming` 读数、严格连续 N 次防抖、落地 `cooldownSeconds` 冷却防刷屏；
    - ② 指令生命周期闭环：`submitCommandResult` 行锁 `FOR UPDATE` 保证终态指令不可覆写；`pullPendingCommands` 3 秒未回执自动重投并下发 `expiresAt`；MQTT 重连自动下发全量最新阈值与控制模式 + 在途排队指令定时重试 + 入站 MQTT Zod 严格校验；
    - ③ 容量扩容：`TELEMETRY_MAX_ROWS` 默认升至 `200,000`（双节点 5s/2.5s 满载约保留 ~40 小时全量原始明细）、`EVENT_LOG_MAX_ROWS` 升至 `50,000`；
    - ④ 媒体与声光接口（`mediaService.ts` + `instrument_snapshots` 表）：新增 `camera_snap`、`voice_tts`、`voice_play` 与 `alarm_strobe.torch`；JPEG 魔数+300KB 有界磁盘滚动（单仪器 50 张/全局 100 张，不入库 BLOB）、15s TTL 内存 1fps 预览帧、250KB 内存环形短语音对讲缓冲，全链路严格仪器 RBAC 隔离。
  - **Hi3861 固件加固（WSL2 双 `.bin` 已重编并同步至桌面烧录目录）**：`mqtt.c` 补齐 5 秒 Socket 读写超时防网络死锁掩盖看门狗、跨重连保留 `cmd_dedup` 去重缓存且重复指令不覆写终态、新增 **COV 突变秒推**（温度跳 ≥0.6℃ / 烟雾跳 ≥35 / 告警态变更 1.5s 内插队上报）。
  - **安卓端 & 鸿蒙端 1:1 Apple/Google 旗舰值班重构 + 全功能 `?` 问号解释 + 物理外设整活**：
    - 首屏大瘦身：低频配对/解绑收进「⚙ 硬件管理」弹窗，首屏专注**诚实四态健康横幅**（绿/琥珀部分失联或读数陈旧/红告警/灰离线，杜绝假绿灯）、快捷操作栏（`📸 抓拍现场`、`👁 1fps 看护`、`🎙 对讲 / 🗣️ 喊话`、`🚨 应急声光`）、可点击 5 维卡片（点任意卡直达该传感器真实时间戳曲线）与顶部浮动 Toast；
    - 安卓 `MainActivity.java` 新增原生 `SmartLabNative` 桥接：**🔦 后置 LED 闪光灯物理爆闪**（`CameraManager.setTorchMode`）+ **🗣️ 原生中文 `TextToSpeech` 语音广播**；`SensorNodeView.tsx` 修净断网续传队列竞态与重叠上传、新增 COV 突变秒推、告警自动抓拍、60s 自动停 1fps 看护、语音播报自动静音麦克风防啸叫及电池状态胶囊；
    - 双端 `TrendChart` 升级为**真实时间戳比例横轴 + 掉线断档虚线识别**，手机噪音诚实标注「相对声压估算（未标定）」；全局补齐 `?` 圆形解释按钮弹窗。
- [x] **★ 旗舰视觉精修、15 首蜂鸣器引擎、告警分流与 v2.5 多源智能诊断/数字孪生合龙（2026-12-26 落地，最新封板）**：
  - **真板 `lab001` 离线坑根治 & 旗舰粘性 UI 重构**：修复后端拒绝 Hi3861 浮点 `rawValue` 校验并补齐回归测试；双端全面重构为固定粘性顶栏 + 原地可滑动传感器趋势弹窗 + 320vp 电影感实时视口 + 紧凑分区控制矩阵；安卓边缘传感模式升级为 Google Material 3 极简视觉并彻底修复 `.device-pill` 胶囊样式。
  - **Hi3861 40MHz PWM 15 首无源蜂鸣器引擎（[buzzer_melody.c](hardware/firmware_hi3861/buzzer_melody.c)）**：切 `PWM_CLK_XTAL`（40MHz）+ 20ms 非阻塞步进，内置工业 3 件套（`siren_dual` / `boot_ok` / `resolved` 自动联动）+ 整活/电音/华语热歌共 15 首真实音高曲库（含 CS:GO `c4_bomb` 指数加速倒计时 + LFSR 爆炸扫频）；WSL2 `gcc -Werror` 15/15 严测全绿 + 双板 `.bin` 重编同步至桌面烧录目录（`lab001` MD5 `5242204DD5320DF5C9E6E118C4DBD1F8`）；双端控制页同步上线 4 分类 15 首点歌面板并修复平板 `layoutWeight(1)` 溢出。
  - **工业级告警分流（方案 A）**：首页红点/红标/桌面卡片仅统计未确认 `open` 告警，点「确认 Ack」立刻清红标并降级为温和琥珀色「已确认 · N 项观察中」，新增 `POST /api/v1/alarms/:alarmId/resolve` 手动解除兜底离线卡死告警。
  - **v2.5 多源故障诊断 + 5 大实验室数字孪生设施 + 软急停硬联锁 + 定时作息 + 演练剧本（[automationService.ts](backend/src/services/automationService.ts)）**：
    - 新增第 14 张表 `instrument_automation`（`FOR UPDATE` 行锁串行化），内置 7 条多源跨节点规则（P0 火情烟雾软急停、P1 剧烈碰撞/机械异常/过载过热/夜间安防、P2 高温散热/高湿除湿）+ 60 秒冷却；
    - 纳管实验室 5 大数字孪生设施（`power_breaker` 主电闸 / `lighting` 照明 / `ac` 精密空调 / `exhaust_fan` 排风机 / `dehumidifier` 除湿机），触发 P0 火情软急停时自动切断并锁止主电闸，强行合闸返回 `409 SAFETY_INTERLOCK_ACTIVE`（并经独立 Codex 盲审在通用指令接口加枚举白名单封死绕过路径）；LOTO 复位先解锁保持断开，人工确认后再合闸；
    - 新增东八区定时 15 首曲库作息调度、Owner 专属 5 个一键答辩演练剧本、以及 `GET /api/v1/devices/:deviceId/facility-twin` 供备用安卓传感手机大屏实时显示 5 大设施运行灯与软急停警告；
    - 后端 **15/15 真 MySQL 8.0.45 + 真 TCP MQTT 集成测试全绿**；鸿蒙平板最新 `.hap` 已 `hdc install -r` 实装 MatePad 11.5 S；安卓最新 v2.5 APK 已由 GitHub Actions 编译通过并同步覆盖至桌面 `05_鸿蒙实习_烧录与工具\SmartLab-Android.apk`。
  - **正式工程文档同步**：已完成并同步至 v2.5 的正式文档包括 [系统设计说明书](docs/系统设计说明书.md)、[数据库设计说明书](docs/数据库设计说明书.md)、[CONTRACT.md](docs/CONTRACT.md)、[architecture.html](docs/architecture.html) 与 [README.md](README.md)。
- [x] **★ v2.6 企业级全栈安全/并发加固 + 3人全套课程交付物与答辩资产合龙（2026-12-26 落地，已全量推送 GitHub）**：
  - **三路架构深审 + 全栈 P0/P1 加固（`f7e10a0`）**：
    - **Hi3861 固件 6 项 P1 修复**：修复 49.7 天 32-bit 溢出重触发 MQ-2 预热、防抖/恢复次数=1 越界、滞回>=阈值死锁、改阈值清旧计数、PWM 停止失败状态污染及失败指令误入去重表伪造成功；WSL2 零警告重编双 `.bin` 并同步至桌面（`lab001` MD5 `125EDBB40A25F4E645097211476B410C`，`lab002` MD5 `FDEE9893EB19642549FE96FCF0461432`）。
    - **后端 P0/P1 加固 + `25/25` 真库与 TCP MQTT 集成测试全绿**：根治 MySQL 10 连接池事务内调 `recordEvent` 死锁、`pullPendingCommands` 补齐回滚保护、统一历史防抖排除 `warming_up`、单点超标烟雾直接阻断急停复位/合闸、强阻断联锁期间手动静音返回 `409 LOCAL_ALARM_ACTIVE`、火情自动抢占冲突低优指令、`clear_demo` 绝不误合手动断闸且不覆盖真实故障、`redeemPairingCode` 统一先锁仪器防死锁、MQTT `/command-results` 接入 Zod 强校验。
    - **双端 P0/P1 并发加固**：根除安卓 3 项 P0（配对中途退出卸载仍启采集、按住对讲松手权限回调仍录音上传、切服凭据泄露及 `/health` 去鉴权）+ A1 停机晚到指令；修复鸿蒙 H1/H2/H4/H7（新建仪器快照对齐、弹窗锁定目标值、列表轮询防乱序、切仪器清编辑锁）；最新签名 `.hap` 已直装 **MatePad 11.5 S (`73ZUN26121G08744`)**；GitHub Actions 已产出最新 v2.6 `SmartLab-Android.apk` 并同步覆盖至桌面目录。
  - **70% 课程交付物（三人均分 `32% / 35% / 33%`）与展示资产全套完稿**：
    - 团队文档（`docs/deliverables/`）：`01_项目计划表.md`（2,516 字）、`02_需求分析说明书.md`（4,882 字）、`09_答辩严厉评委30问反杀手册.md`（7,791 字）、`10_校招简历项目写法与高频面试深挖包.md`（5,676 字）；
    - 3 人独立个人实习日记：`03` 成员A（3,612 字）/ `04` 成员B（3,728 字）/ `05` 成员C（3,782 字），预留 Day 6 现场实物验收槽位不造假；
    - 3 人独立 7,800+ 字个人实习报告：`06` 成员A（7,860 字）/ `07` 成员B（7,875 字）/ `08` 成员C（7,902 字），每份含 4 张紧凑 A4 可读 Mermaid 图与全解读表格；
    - 在线与答辩展示：`docs/defense_ppt.html`（15 页离线可用、Chrome 验证 15 页无溢出 PDF 导出答辩 PPT），以及 `docs/index.html` 与 `docs/architecture.html` 全量升级至 `v2.6`。
- [ ] **唯一剩余实物现场收尾（零代码改动，仅实操留证）**：
  1. **现场烧录与 120 秒一镜到底留证**：重启桌面 `02_一键启停服务` 拉起最新 `v2.6` 后端 → 用 HiBurn 烧录桌面最新 `lab001_env_oled_allinone.bin`（MD5 `125EDBB40A25F4E645097211476B410C`）→ 实测 15 首蜂鸣器与一键演练四端联动 → 录制 120 秒一镜到底视频、补填 3 份日记的 Day 6 实测记录并把 3 份占位姓名/学号替换为实名 → 导出 Word/PDF 提交！
- **启动本地全栈 & 编译命令备忘**：
  - 一键启停全套（MySQL + 后端/MQTT + SakuraFrp）：`C:\Users\cheng\Tools\smartlab\start-all.cmd`（停：`stop-all.cmd`）
  - 单独启 MySQL：`C:\Users\cheng\Tools\mysql-8.0.45-winx64\start-mysql.cmd`（停：`stop-mysql.cmd`）
  - 单独启后端 + MQTT 1883：`cd C:\Users\cheng\Desktop\Antigravety\Internship\backend && node dist/index.js`
  - 启双节点虚拟板：`cd C:\Users\cheng\Desktop\Antigravety\Internship && node hardware/sim/virtual_hi3861.mjs`
  - 校园网插线转发：`& "C:\Program Files\Huawei\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe" -t 73ZUN26121G08744 rport tcp:3000 tcp:3000`
  - WSL2 一键编译双板固件：`wsl -d Ubuntu-20.04 -u yyds -- bash /mnt/c/Users/cheng/Desktop/Antigravety/Internship/hardware/scripts/build_hi3861_wsl.sh`
  - 红线备忘：严禁删 `C:\Users\cheng\DevEcoStudioProjects\MyApplication2`（备用模拟器镜像）、严禁带电热插拔子板、严禁提交 `.env`、`app/.sign/` 与 SakuraFrp Token/私钥 `.key`。
  - **工作节奏硬约定（2026-12-24 用户明确要求）**：① **所有工程说明书、实习日记与报告统一放到软硬件全合龙之后最后再写**，当前全力攻克硬件固件与四端联调；② **每次完成一个有效修改/阶段成果必须立刻干净提交并推送到 GitHub**，不攒本地未推改动。

## 7. 第 01 天讲义精要、协作规范与自查归档（2026-12-23 补充）

### 7.1 技术栈与北向硬要求（已明确）
- **北向必须做鸿蒙 App（不可交安卓）**：必须使用 `DevEco Studio` + `ArkTS`（Stage 模型）。无华为真机时直接用 IDE 自带**本地鸿蒙模拟器**即可完成运行、联调与答辩验收。
- **涉及的 4 种语言 + 2 种配置/格式**：
  - 南向（Hi3861）：**C 语言** + `BUILD.gn` 编译脚本
  - 北向（鸿蒙 App）：**ArkTS**（基于 TypeScript）
  - 后端：**Java（Spring Boot）** 或 **JS/TS（Node.js）**（二选一；本机已装 `Node.js / Git / Python 3.14 / Cursor`，选 Node.js 最省事）
  - 数据库：**SQL（MySQL）**
  - 跨端数据信封：**JSON**

### 7.2 Git 多人协作规范（各自用自己的账号，严禁共用）
- **组队建库流程**：组长建 1 个总仓库（如 `smart-lab`）→ `Settings → Collaborators → Add people` 邀请队友账号 → 队友接受邀请 → 各自配置 `user.name / user.email` 并 `git clone`。
  - *校园网避坑*：若 GitHub 抽风且未全员配代理，全组直接改用 **Gitee（码云）**（`管理 → 仓库成员管理`），流程完全一致。
- **防冲突约定**：仓库按 `hardware/`、`app/`、`backend/`、`docs/` 分目录（或每人开独立分支），每天开工前与推送前各 `git pull` 一次。
- **干净提交红线**：仅把源码与必需资源加入暂存区（`git add <文件>` → `git diff --staged` 核对 → `git commit -m "..."`），严禁提交临时日志、编译产物、本机密码与私有配置。

### 7.3 Day 1（鸿蒙工程与开发环境 1～8 节）核心要点与自查标准答案
> Day 1 本质为 **宏观架构闭环 + 工具链排错 + 环境点火**，不写复杂业务代码，第 8 节有当日测验。

1. **四端架构与追踪闭环（第 1 节）**
   - 靠 `deviceId`（如 `lab001`）、`sampleId`（如 `s101`）、`cmdId`（如 `c101`）跨四端查账。
   - **界面变色 ≠ 设备真的执行了**，必须拿到开发板回执才算闭环。
   - *自查（数据库故障但板端仍采样）*：串口仍正常打印本地采样值（若服务端写库报 500，串口可能伴随上报失败提示）；App 历史页面加载失败/超时或查不到最新记录。
2. **DevEco Studio / SDK / 构建 / 运行目标（第 2 节）**
   - 排错先看 Build **第一条真正报错**：带文件行号 = 代码错；报 SDK/同步/依赖 = 环境版本未对齐。
   - *自查（IDE 能打开但 SDK 缺失）*：**工程同步（Sync）阶段最先受影响**（强行构建则在编译构建阶段立刻失败）。
3. **Stage 模型与启动定位链（第 3 节）**
   - 定位顺序：`entry/src/main/module.json5`（`mainElement`）→ `EntryAbility.ets`（`loadContent('pages/Index')`）→ `pages/Index.ets` → `resources/base/element/string.json`（`$r('app.string.xxx')`）。
   - *自查（首页编译通过却显示另一页）*：`EntryAbility` 的 `loadContent` 或 `module.json5` 入口指向了其他页面/Ability，或运行配置未指向当前修改页。
4. **三段排错与 HiLog（第 4 节）**
   - 严格区分 **构建（Build 产 `.hap`）→ 部署（安装/设备授权/签名）→ 启动（HiLog 异常与 `LAB_APP` 日志）**。
   - *自查（区分新旧日志）*：触发前先清空日志 + 核对时间戳 + 比对进程号 PID + 用 `LAB_APP`+组号 Tag 过滤。
5. **Git 版本一致性（第 5 节）**
   - *自查（同提交号两台机器画面不同）*：先查 ① 未提交本地修改/未跟踪本机配置（`git status` / `git diff`）；② 构建与运行环境差异（SDK/IDE 版本、设备分辨率、是否未重新构建部署、Mock 数据不同）。
6. **HTTP / Mock 与 `localhost` 陷阱（第 6 节）**
   - `404` 说明网络已通、路径错；超时/拒绝连接说明服务未启或主机不可达。真机/模拟器中 `localhost` 指向设备自身，必须改填开发电脑局域网 IP（`ipconfig`）。
   - *自查（路径对但主机错为何不能验证服务）*：请求先靠目标主机（IP+端口）寻址，主机错则请求根本送不到目标服务，只会超时或误打无关服务。
7. **Hi3861 固件与串口（第 7 节）**
   - 串口无输出查 COM 口/占用/复位键/数据线；乱码查波特率（常用 `115200`）与 `8-N-1`。
   - *自查（三条证据分别说明什么）*：固件文件存在 = 编译构建成功；写入成功 = 烧录链路写入 Flash 成功；串口输出 `LAB_BOOT` 标记 = 板卡复位启动且真正在运行该版本固件。
8. **控制变量排错与最小验收材料（第 8 节）**
   - 排错坚持**一次只改一个变量**，按 `证据 → 推测 → 验证 → 结论` 记录。
   - *自查（笔记仅留 4 种材料如何证明四端状态）*：① 应用：含设备名与修改文案的运行截图（或 `LAB_APP` 日志）；② 服务：含完整 URL、`200 OK` 与 JSON 响应体的接口截图；③ 仓库：`git log -1` + `git status`（干净工作区）输出截图；④ 板端：含端口/波特率与 `LAB_BOOT` 标记的串口日志截图。
