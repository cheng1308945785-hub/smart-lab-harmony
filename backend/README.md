# 中间服务端与数据库目录 — Node.js + MySQL 8.0

## 目录规划
```text
backend/
├── sql/init.sql    # MySQL 8.0 建表脚本（7 张核心表 + 日聚合表 + 演示种子数据）
├── mock/           # M0 零依赖本地 Mock 服务 + 自动化测试（兼容 /api/v1 与 Day 1 课件路由）
└── src/            # 正式 Node.js (TypeScript) + Express + MySQL + MQTT 服务端
```

## 快速命令
```bash
# 启动 M0 Mock 服务（监听 0.0.0.0:3000）
npm run mock

# 运行 Mock 接口自动化测试
npm test
```
