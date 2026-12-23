# Smart Lab Harmony — 基于鸿蒙的智慧实验室多源环境监测与边缘告警系统

> 扬州大学电子信息工程专业大四校内综合实习项目仓库（默认 1 号主线案例）  
> **架构闭环**：南向边缘感知控制（润和 Pegasus Hi3861V100） + 中间服务中枢（Node.js + MySQL 8.0 + MQTT） + 北向鸿蒙真机平板（**MatePad 11.5 S / HarmonyOS 7.0.0 · API 26.0.1**）  
> **在线进度看板（GitHub Pages，手机/电脑直开）**：https://cheng1308945785-hub.github.io/smart-lab-harmony/

---

## 1. 系统全链路架构

```text
           [ 鸿蒙 App ]  （北向：MatePad 11.5 S 真机 / API 26.0.1 · ArkTS）
                ▲
                │  HTTP REST（登录、实时驾驶舱、历史趋势、阈值配置、五态回执控制）
                ▼
         [ Node.js 后端 ] ◄════ SQL ════► [ MySQL 8.0 ]
       （统一业务服务中枢）                （7 张核心表，唯一真相源）
                ▲
                │  Wi-Fi 2.4GHz（一阶段 HTTP REST → 二阶段 Mosquitto MQTT）
                ▼
      [ Hi3861 开发板主控 ] （南向：LiteOS-M 滤波 + 本地边缘声光联动 + OLED）
           ▲          │
   I2C/ADC │          │ GPIO/PWM
           │          ▼
    [ 传感器模块 ]  [ 执行器模块 ]
  AHT20 / MQ-2 / PIR  蜂鸣器 / RGB / OLED
```

---

## 2. 仓库目录结构（Monorepo）

```text
smart-lab-harmony/
├── README.md                       # 本文件：项目总览、环境要求与队友协作指南
├── HANDOFF.md                      # 项目实时状态、环境核查与排雷交接总纲
├── .gitignore                      # 严格排除 .env、签名证书、构建产物与临时日志
├── .env.example                    # 环境变量配置模板（复制为 .env 后本地填写）
├── docs/
│   ├── 总体系统规划书.md            # ★ 全组开发总宪章（物理拓扑/引脚排雷/DB/固件/App/测试/答辩）
│   ├── CONTRACT.md                 # ★ M0 冻结：四端统一 REST/MQTT/数据模型与错误码契约
│   ├── 扬州大学电子信息实习计划.pdf  # 课程原版实习计划与评分标准
│   └── evidence/                   # 每日实测截图与日志留存（供实习日记与 5000+ 字报告复用）
├── backend/
│   ├── sql/init.sql                # ★ MySQL 8.0 建表脚本（7 张核心表 + 日聚合表 + 演示种子数据）
│   ├── mock/                       # ★ M0 零依赖 Mock 服务（同时兼容正式 /api/v1 与 Day 1 课件路由）
│   └── src/                        # 正式 Node.js (TypeScript) + Express 后端源码目录
├── hardware/                       # 南向 Hi3861V100 LiteOS-M 固件（drivers / services / net / app）
└── app/                            # 北向 HarmonyOS 26.0.1 Stage 应用接入说明与工程目录
```

---

## 3. 核心文档入口（队友必看）

1. **[总体系统规划书](docs/总体系统规划书.md)**：必读！含 7 项基础必做 / 5 项冲优拓展、润和 Pegasus 6 块板引脚防撞车接线图、多子板通用固件设计、12 个实战排雷清单与答辩 Runbook。
2. **[统一接口契约 CONTRACT.md](docs/CONTRACT.md)**：前后端与板端联调唯一标准，所有 JSON 字段名、状态机、错误码以此为准。
3. **[项目状态总纲 HANDOFF.md](HANDOFF.md)**：当前环境进度、Day 1 讲义自查标准答案与待办事项。

---

## 4. 快速启动 M0 Mock 服务（零依赖，10 秒跑通）

只需安装 **Node.js 18+**（本机已验证 Node v24），无需安装任何第三方包即可启动完整 Mock 服务：

```bash
cd backend
npm run mock
```

启动后默认监听 `http://0.0.0.0:3000`：
- 健康检查：`GET http://localhost:3000/api/v1/health`
- Day 1 课件兼容接口：`GET http://localhost:3000/api/sensor/latest?deviceId=lab001`
- 正式最新遥测接口：`GET http://localhost:3000/api/v1/devices/lab001/telemetry/latest`

运行 Mock 自动化测试：

```bash
cd backend
npm test
```

> **MatePad 11.5 S 真机联调注意**：
> - 无线局域网（如 nova 7 2.4GHz 热点）下，平板请填写开发电脑的局域网 IP（通过 `ipconfig` 查看，例如 `http://192.168.43.xxx:3000`），不可填电脑以外的 `localhost`；
> - 若在**校园网（存在 AP 隔离）**下插 USB 线调试，可执行 `hdc rport tcp:3000 tcp:3000` 打通反向通道，平板端直接填 `http://127.0.0.1:3000` 即可零延迟直连本机后端。

---

## 5. 团队 Git 协作规范

1. **各自用个人账号提交**：组长在仓库 `Settings → Collaborators` 邀请队友，切勿共用账号。
2. **分模块开发防冲突**：
   - 南向固件：`hardware/`（分支 `dev-hardware`）
   - 后端与数据库：`backend/`（分支 `dev-backend`）
   - 鸿蒙应用：`app/`（分支 `dev-app`）
   - 文档与证据：`docs/`
3. **每日三步曲**：开工前 `git pull` → 只 `git add` 源码与必要资源 → `git diff --staged` 核对无误后再 `git commit` & `git push`。
4. **安全红线**：**严禁提交** `.env`、数据库真实密码、Wi-Fi 密码、鸿蒙签名证书（`.p12`/`.cer`/`.p7b`）、编译产物（`build/`、`oh_modules/`、`node_modules/`）。
5. **里程碑 Tag**：`v0.1-m0-init` → `v0.2-mvp` → `v0.8-baseline` → `v1.0-release`。
