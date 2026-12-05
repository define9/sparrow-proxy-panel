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

## 解决什么痛点：节点部署

面板本身没什么稀奇 —— 难的是**节点**。传统做法每加一台机器都要重复一遍手工活，加到第 5 台就开始出错：

| 节点上的活 | 传统做法 | Sparrow |
|---|---|---|
| 装内核 | 手抄 sing-box / xray 安装命令，版本各凭记忆 | `install.sh` 按平台自动装，sha256 校验 |
| 写配置 | 手改 JSON，字段错了内核直接 FATAL | 面板渲染，只下发能力矩阵内的组合 |
| 证书 / REALITY 密钥 | 生成、落盘、分发、过期轮换 | 面板生成，私钥加密落库，证书**内联进配置**，节点不落盘 |
| 加用户 / 改端口 | 登机器改文件、重启 | 面板点一下，Agent 30s 内拉走生效 |
| 判断「是不是真活着」 | `systemctl status` 显示 running 就以为在线 | 重启后 1.5s 探活，失败把**内核自己的报错**上报（`coreError`） |
| 升级内核 / Agent | 逐台下载替换，失败了回不去 | Agent 自更新：sha256 + ed25519 验签 + 原子替换 + 失败回滚 |
| 面板挂了 | 节点跟着废 | 内核是独立进程，Agent 掉线**不影响转发** |

一句话：**节点侧零手工配置**。装 Agent 跑两条命令，之后节点的一切（配置、证书、端口、内核版本）都由面板推。

## 最精简部署

### 面板（1 台，2 分钟 + 构建 3~8 分钟）

宿主机只需要 Docker —— 数据库、应用、HTTPS 全在容器里。

```bash
# ① 装环境（Docker + compose + git），可选 --swap / --firewall / --ipv6
ssh root@<服务器> 'bash -s -- --swap' < deploy/bootstrap.sh

# ② 拉代码 + 起服务（自动生成 .env 密钥、自动申请证书）
git clone https://github.com/sparrow-proxy/sparrow-proxy-panel.git /opt/sparrow/app
cd /opt/sparrow/app/deploy && sudo ./up.sh --domain panel.example.com
```

打开 `https://panel.example.com/setup`，用 `.env` 里的 `SETUP_TOKEN` 建管理员：

```bash
sudo grep SETUP_TOKEN /opt/sparrow/app/deploy/.env
```

> ⚠️ **备份 `/opt/sparrow/app/deploy/.env`**：里面的 `MASTER_KEY` 丢了，库里加密的节点私钥就解不开了。

### 节点（N 台，每台 2 条命令）

面板「节点管理 → 新建节点」→ 页头「安装 Agent」，弹窗里直接复制：

```bash
# ① 装 Agent + 内核（不需要令牌，重复跑等于升级）
curl -fsSL https://panel.example.com/agent/install.sh | sudo sh -s -- --url https://panel.example.com --no-register --no-start

# ② 注册到面板（一次性令牌，24h 内有效，用一次作废）
sudo sparrow-agent register --url https://panel.example.com --token <令牌> && sudo systemctl restart sparrow-agent
```

装完就不用再登这台机器了。之后：

- **改配置 / 端口 / 证书** → 面板点，Agent 约 30s 自愈
- **升内核 / Agent** → 面板下发命令，或 Agent 自己更新
- **看状态** → 节点详情页；内核起不来会直接显示内核的原话

⚠️ **面板与节点同机时 443 一定被面板的 Caddy 占着**，内核会 `bind: address already in use`。在节点详情页把「接入端口」改成 8443 之类，并确认云安全组放行（ufw 关着也没用，安全组是前置的）。

### 之后升级面板

```bash
cd /opt/sparrow/app/deploy && sudo ./update.sh
```

`update.sh` = `git pull --ff-only` → 迁移前 `pg_dump` 备份（失败即中断）→ `compose up -d --build` → 等面板健康 → 打印迁移摘要与回滚命令。

<details>
<summary>部署变体（外部反代 / IPv6 直连 / 忘记密码）</summary>

```bash
sudo ./up.sh --no-caddy --domain panel.example.com     # 已有统一 Caddy/Nginx：只跑 DB + 面板（127.0.0.1:3000）
sudo ./up.sh --no-caddy --site-url 'http://[240e::1]:8080' --bind '' --port 8080   # IPv6 / 无反代直连
sudo ./reset-password.sh admin@example.com 'NewPass123'  # 忘了管理员密码（跑在容器里，不需要 Node）
```

`up.sh --help` / `update.sh --help` 有完整参数。详细手册见 [docs/deploy-ubuntu.md](docs/deploy-ubuntu.md) 与 [docs/deploy-ipv6-home.md](docs/deploy-ipv6-home.md)。

</details>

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
