<p align="center">
  <img src="docs/assets/banner.svg" alt="Sparrow Proxy Panel" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-000?logo=next.js" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Go-1.24-00ADD8?logo=go&logoColor=white" alt="Go 1.24">
  <img src="https://img.shields.io/badge/PostgreSQL-17-336791?logo=postgresql&logoColor=white" alt="PostgreSQL 17">
  <img src="https://img.shields.io/badge/MCP-41_tools-2ea06b" alt="MCP 41 tools">
</p>

自托管代理服务运营面板。**Panel** 管售卖、配额、订阅与节点，**Agent** 装在节点上拉配置、守内核、报状态。

<p align="center">
  <img src="docs/assets/architecture.svg" alt="架构" width="100%">
</p>

## 两个亮点

<table>
<tr>
<td width="50%" valign="top">

### 1️⃣ 节点零配置，自动监控

新节点上线只要**两条命令**，之后不用再登这台机器。

```
装 Agent → 注册 → 自动装内核 → 拉配置 → 起转发
              ↓
        30s 心跳上报（CPU/内存/流量/存活）
              ↓
     90s 无心跳 → 面板自动标离线、剔除订阅
              ↓
   改配置 → 下次心跳自动拉取 → 1.5s 探活
              ↓
   起不来？把内核原话报给面板（coreError）
```

| 节点上的活 | 传统做法 | Sparrow |
|---|---|---|
| 装内核 | 手抄安装命令 | `install.sh` 按平台自动装，sha256 校验 |
| 写配置 | 手改 JSON，错了直接 FATAL | 面板渲染，只下发能力矩阵内的组合 |
| 证书 / REALITY | 生成、落盘、分发、轮换 | 面板生成，私钥加密落库，证书内联进配置 |
| 加用户 / 改端口 | 登机器改文件重启 | 面板点一下，下次心跳生效 |
| 判断是否真活着 | `systemctl status` 显示 running | 重启后 1.5s 探活，失败上报内核报错 |
| 升级内核 / Agent | 逐台下载替换 | 面板下发命令，验签 + 失败回滚 |

</td>
<td width="50%" valign="top">

### 2️⃣ 用 Agent 运维（MCP）

后台管理动作全部暴露成 **41 个 MCP 工具**，直接用自然语言让本地 Agent 干活：

```
› "新增一张元旦 8 折优惠券，10 张，1 月 3 日到期"

✓ coupon_create
  { code: NEWYEAR2027, type: percent,
    value: 20, quota: 10 }
```

覆盖：优惠券 · 商品 · 订单 · 订阅 · 节点 · 证书 · 用户 · 统计 · 日志

**刻意保守的设计**

| 关注点 | 处理 |
|---|---|
| 凭据 | 独立 `spm_` Token，只存 sha256，可吊销、可设过期 |
| 权限 | Token scopes ∩ 角色权限点，建议只勾必要域 |
| 破坏性操作 | 删除/退款必须显式 `confirm: true` |
| 追溯 | 写操作全落审计，标记 `via: mcp` + Token 名 |
| 限流 | 单 Token 120 次/分钟 |

```bash
export SPARROW_MCP_TOKEN=spm_xxx
opencode mcp add sparrow-panel --global \
  --url https://panel.example.com/api/v1/mcp \
  --header 'Authorization: Bearer {env:SPARROW_MCP_TOKEN}'
```

不暴露：插件安装、支付密钥、权限维护、站点初始化、登录注册。

</td>
</tr>
</table>

## 最精简部署

### 面板（1 台）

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

⚠️ **面板与节点同机时 443 一定被面板的 Caddy 占着**，内核会 `bind: address already in use`。在节点详情页把「接入端口」改成 8443 之类，并确认云安全组放行（ufw 关着也没用，安全组是前置的）。

<details>
<summary>升级面板 / 部署变体（外部反代 · IPv6 · 忘记密码）</summary>

```bash
cd /opt/sparrow/app/deploy && sudo ./update.sh    # git pull → pg_dump 备份 → 重建 → 等健康 → 打印回滚命令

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
| 节点零配置 + 自动监控（30s 心跳 / 90s 掉线判定 / 远程运维命令） | ✅ |
| MCP 运营端点（41 工具 / `spm_` 凭据 / 权限交集 / 审计 / 限流） | ✅ |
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
  lib/mcp/            MCP 工具层（41 个工具，只调 services）
src/agent/            Go Agent：注册/心跳/配置/流量/命令/自更新/内核安装
packages/contracts/   跨端契约：zod 类型与权限点
deploy/               compose、bootstrap/up/update/reset-password、Caddy 模板
docs/                 产品 / 架构 / 前端 / 部署文档
```

## 文档

- 索引：[docs/README.md](docs/README.md)
- 进度（唯一记录）：[docs/roadmap.md](docs/roadmap.md)
- 部署手册：[docs/deploy-ubuntu.md](docs/deploy-ubuntu.md) · 家庭 IPv6：[docs/deploy-ipv6-home.md](docs/deploy-ipv6-home.md)
- 后端分层：[docs/architecture/backend-layers.md](docs/architecture/backend-layers.md)
- Agent：[docs/architecture/agent-cli.md](docs/architecture/agent-cli.md)
- MCP 运营端点：[docs/architecture/mcp-server.md](docs/architecture/mcp-server.md)
- 接口与能力矩阵：[docs/architecture/api-design.md](docs/architecture/api-design.md)

> 文档里的 `panel.example.com` 是占位符，替换成你的域名。
