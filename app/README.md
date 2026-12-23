# 北向鸿蒙应用目录 — MatePad 11.5 S 真机 (HarmonyOS 7.0.0 / API 26.0.1 Stage)

## 环境要求
- **IDE**：DevEco Studio `26.0.1.450`
- **SDK**：HarmonyOS SDK `26.0.1`（`runtimeOS: "HarmonyOS"`，`@kit.*`）
- **主用运行目标**：**`HUAWEI MatePad 11.5 S (SLG-W50)` 真机平板**（HarmonyOS `7.0.0` / API `26.0.1` / 2800×1840 11.5 寸大屏，暂不启本地模拟器以释放笔记本 16G 内存；`deviceTypes` 已配置为 `["phone", "tablet"]`）
- **离线备胎**：本地 `Mate 90 Pro (26.0.1)` 模拟器仅作平板不在手边时的备用

## 工程分层规范
```text
app/entry/src/main/ets/
├── entryability/   # 启动入口、LAB_APP + 组号 HiLog、初始化 Preferences
├── common/         # 动态服务器地址 config.ets / constants.ets / logger.ets
├── models/         # 与 docs/CONTRACT.md 100% 一致的接口类型
├── services/       # @kit.NetworkKit 统一封装（必调 destroy() 防泄漏）
├── repositories/   # DeviceRepo / TelemetryRepo / ControlRepo / AlarmRepo
├── components/     # SensorCard / DeviceCard / AlarmBadge / TrendChartCanvas
└── pages/          # Login / Home / DeviceDetail / History / Control / Alarm / Profile
```

## 联调注意事项
- 无线局域网（推荐 nova 7 2.4GHz 热点）下，平板请填宿主机局域网 IP，并放行 Windows 防火墙端口 `3000`；
- 校园网存在 AP 隔离时，插 USB 线执行 `hdc rport tcp:3000 tcp:3000`，平板直接填 `http://127.0.0.1:3000` 零延迟联调；
- 首次连接平板需在 `Signing Configs` 勾选自动签名，生成的 `app/.sign/` 已被 `.gitignore` 忽略，**严禁提交真机签名证书与密码**；
- 登录页底部提供动态服务器地址输入框与 `/health` 一键连通测试，换热点无需重编译；
- 页面按 **2800×1840 横屏大屏** 做响应式多列布局适配（同时兼容手机竖屏）；
- 远程控制按钮采用五态机（`idle → pending → succeeded / failed / timeout`），必须收到板端回执才切绿。
