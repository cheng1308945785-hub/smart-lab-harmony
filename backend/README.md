# 中间服务端与数据库目录 — Node.js (TypeScript) + Express + MySQL 8.0

## 目录规划
```text
backend/
├── sql/init.sql    # MySQL 8.0 建表脚本（7 张核心表 + 日聚合表 + 演示种子数据）
├── mock/           # M0 零依赖本地 Mock 服务 + 自动化测试（兼容 /api/v1 与 Day 1 课件路由）
├── src/            # ★ 正式 Node.js (TypeScript) + Express + MySQL 8.0 服务端源码
└── test/           # ★ 真实 MySQL 8.0 端到端集成测试
```

## 快速命令
```bash
# 安装依赖
npm install

# 编译正式 TypeScript 后端
npm run build

# 启动正式 MySQL 后端（需先启动 MySQL 8.0 并配置根目录 .env，默认监听 0.0.0.0:3000）
npm start
# 或开发模式热启动
npm run dev

# 运行真实 MySQL 8.0 集成测试
npm test

# 无需数据库时，启动零依赖 M0 Mock 服务 / 跑 Mock 单测
npm run mock
npm run test:mock
```
