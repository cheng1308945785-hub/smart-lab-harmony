# 南向固件目录 — 润和 Pegasus (Hi3861V100 / OpenHarmony LiteOS-M)

## 目录规划
```text
hardware/
├── drivers/    # 硬件驱动：pin_map.h / i2c_bus_mgr.c / aht20_drv.c / mq2_drv.c / pir_light_drv.c / oled_drv.c / actuator_drv.c
├── services/   # 业务服务：sensor_filter.c / edge_alarm_fsm.c / actuator_arbiter.c
├── net/        # 网络通信：wifi_mgr.c / transport_http.c / transport_mqtt.c / json_codec.c
└── app/        # 入口任务：app_main.c（创建 4 任务 + 看门狗 + 串口打印 LAB_BOOT）
```

## 硬件与编译约束
- **主控**：Hi3861V100（仅支持 2.4GHz Wi-Fi，352KB SRAM）
- **引脚防撞车**：严禁将炫彩灯板/红绿灯板与环境监测板同时直插底板（`GPIO_09`、`GPIO_11` 冲突），接线细节见 [总体系统规划书.md](../docs/总体系统规划书.md) 第 6.1 节。
- **编译环境**：WSL2 + Ubuntu 22.04 编译 `.bin`，Windows 端 HiBurn 串口烧录（波特率 `115200`）。
- **分阶段策略**：M1 先跑通 `ENV`（AHT20 + 蜂鸣器 + OLED）单模式闭环；M2 再扩展第 6.4 节多子板通用固件。
