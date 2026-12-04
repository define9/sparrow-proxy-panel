# Sparrow Proxy Panel

自托管代理服务运营面板。**Panel** 负责售卖、配额、订阅与节点管控，**Agent** 部署在节点上拉取配置、守护内核并上报状态与流量。

```
┌──────────────── Panel（Next.js 16）────────────────┐
│  用户端 9 页 · 管理端 13 页 · /api/v1（89 handler）  │
│  订阅渲染（clash / v2ray / sing-box）· 定时任务      │
└──────────┬────────────────────────────────┬────────┘
           │ HMAC 签名（注册/心跳/配置/流量/命令）  │ 节点管理
           ▼                                ▼
   ┌─────────────── Agent（Go 1.24）───────────────┐
   │  内核守护：sing-box / xray · 自动安装升级 · 自更新  │
   │  配置应用：校验 → 重启进程 → 1.5s 探活 → 失败上报    │
   └───────────────────────────────────────────────┘
```

技术栈：Next.js 16（App Router）· React 19 · TypeScript · Tailwind 4 · shadcn/ui · Drizzle ORM · PostgreSQL 17 · Go 1.24

## 能力一览

| 能力 | 状态 |
|---|---|
| 注册登录 / RBAC / 邮箱验证 / 找回密码 / 站点初始化向导 | ✅ |
| 商品、订单、订阅（演示支付 + 易支付渠道配置） | ✅ |
| 订阅输出三格式 + 10 组分流规则模板 | ✅ |
| 协议能力矩阵（vless / vmess / trojan / shadowsocks / hysteria2 / tuic） | ✅ |
| REALITY（面板生成 x25519 密钥对，私钥加密落库，可轮换） | ✅ |
| TLS（证书内联下发，未绑证书自动自签） | ✅ |
| Agent：注册 / 心跳 / 配置 / 命令 / 自更新 / 内核自动安装 | ✅ |
| 内核启动失败如实上报（不再假在线） | ✅ |
| 节点端口可改（解决同机 443 被面板占用） | ✅ |
| **per-user 流量统计** | ❌ sing-box Clash API 无用户标签，**已用流量恒为 0** |
| 设备数限制、真实支付网关、外部插件安装 | ❌ 见 [roadmap](docs/roadmap.md) |

> 进度以 [docs/roadmap.md](docs/roadmap.md) 为唯一记录。

## 快速开始（本地）

前置：[mise](https://mise.jdx.dev/)（自动装 node 24 / pnpm 12 / go 1.24 / postgres 17）+ Docker。

```bash
mise install
pnpm install

# 1. 数据库（已有 sparrow-postgres 容器可跳过）
docker network create web 2>/dev/null || true
docker compose -f deploy/compose.yaml up -d postgres

# 2. 环境变量 + 建表
cd src/panel && cp .env.example .env && pnpm db:migrate

# 3. 起服务
cd ../.. && pnpm dev        # http://localhost:3000
```

首次访问 `/setup` 创建管理员。想直接要演示数据：

```bash
pnpm --filter panel db:seed    # ⚠️ 会清空表
```

| 角色 | 账号 | 密码 |
|---|---|---|
| 超级管理员 | `admin@example.com` | `sparrow2026` |
| 普通用户 | `lily@example.com` | `lily2026` |

## 常用命令

```bash
pnpm dev | build | start          # 开发 / 构建 / 生产启动
pnpm typecheck | lint | test      # 类型 / Lint / 面板单测（vitest）
pnpm --filter panel check:layers  # 后端分层门禁：route 不得直连 DB
pnpm --filter panel db:generate | db:migrate | db:seed | db:studio
pnpm agent:build | agent:test     # 编译 Agent / Go 测试 + install.sh 自检
```

## 生产部署

宿主机只需要 Docker —— 数据库、应用、HTTPS 全在容器里。

```bash
# 1. 装环境（可选 --swap / --firewall / --ipv6）
ssh root@<服务器> 'bash -s -- --swap' < deploy/bootstrap.sh

# 2. 起服务（首次）
git clone git@github.com:define9/sparrow-proxy-panel.git /opt/sparrow/app
cd /opt/sparrow/app/deploy && sudo ./up.sh --domain panel.example.com

# 3. 之后每次升级
cd /opt/sparrow/app/deploy && sudo ./update.sh
```

`update.sh` = `git pull --ff-only` → 迁移前 `pg_dump` 备份（失败即中断）→ `compose up -d --build` → 等面板健康 → 打印迁移摘要与回滚命令。

常见变体：

```bash
sudo ./up.sh --no-caddy --domain panel.example.com     # 已有统一 Caddy/Nginx：只跑 DB + 面板（127.0.0.1:3000）
sudo ./up.sh --no-caddy --site-url 'http://[240e::1]:8080' --bind '' --port 8080   # IPv6 / 无反代直连
sudo ./reset-password.sh admin@example.com 'NewPass123'  # 忘了管理员密码（跑在容器里，不需要 Node）
```

`up.sh --help` / `update.sh --help` 有完整参数。

## 接入一个节点

面板「节点管理 → 新建节点」后点页头「安装 Agent」，弹窗给两步命令（只有复制按钮）：

```bash
# ① 装 Agent 与内核（不需要令牌，随时可跑，重复跑等于升级）
curl -fsSL https://panel.example.com/agent/install.sh | sudo sh -s -- --url https://panel.example.com --no-register --no-start

# ② 注册到面板（一次性令牌，24 小时内有效，用一次作废）
sudo sparrow-agent register --url https://panel.example.com --token <令牌> && sudo systemctl restart sparrow-agent
```

Agent 起来后：心跳（30s）→ 拉配置（5min，304 跳过）→ 校验 → 重启内核 → 1.5s 探活。内核起不来时，节点详情页会直接显示内核自己的报错（`coreError`）。

⚠️ **面板与节点同机时 443 一定被面板的 Caddy 占着**，内核会 `bind: address already in use`。在节点详情页把「接入端口」改成 8443 之类，并确认云安全组放行（ufw 关着也没用，安全组是前置的）。改完约 30 秒自愈。

## 目录

```
src/panel/            Next.js 全栈应用：页面 + /api/v1 + 定时任务
  lib/agent/          内核配置生成、协议能力矩阵、REALITY、签名
  lib/subscription/   订阅渲染（render.ts）与分流规则模板（rules.ts）
  lib/services/       业务逻辑（route 不得直连 DB，check:layers 强制）
src/agent/            Go Agent：注册/心跳/配置/流量/命令/自更新/内核安装
packages/contracts/   跨端契约：zod 类型与权限点
deploy/               compose、Dockerfile 引用、bootstrap/up/update/reset-password、Caddy 模板
docs/                 产品 / 架构 / 前端 / 部署文档
```

## 文档

- 索引：[docs/README.md](docs/README.md)
- 进度（唯一记录）：[docs/roadmap.md](docs/roadmap.md)
- 部署手册：[docs/deploy-ubuntu.md](docs/deploy-ubuntu.md) · 家庭 IPv6：[docs/deploy-ipv6-home.md](docs/deploy-ipv6-home.md)
- 后端分层：[docs/architecture/backend-layers.md](docs/architecture/backend-layers.md)
- Agent：[docs/architecture/agent-cli.md](docs/architecture/agent-cli.md)
- 接口与能力矩阵：[docs/architecture/api-design.md](docs/architecture/api-design.md)

> 文档里的 `panel.example.com` 是占位符，替换成你的域名。
