# 北向鸿蒙应用目录 — HarmonyOS 26.0.1 (ArkTS Stage 模型)

## 环境要求
- **IDE**：DevEco Studio `26.0.1.450`
- **SDK**：HarmonyOS SDK `26.0.1`（`runtimeOS: "HarmonyOS"`，`@kit.*`）
- **运行目标**：DevEco Studio 本地模拟器（如 `Mate 90 Pro 7.0.0(26.0.1)`）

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
- 模拟器访问宿主机后端请填写电脑局域网 IP，**不可填 `localhost`**。
- 登录页底部提供动态服务器地址输入框与 `/health` 一键连通测试，换热点无需重编译。
- 远程控制按钮采用五态机（`idle → pending → succeeded / failed / timeout`），必须收到板端回执才切绿。
