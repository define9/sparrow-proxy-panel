# Agent CLI 设计

## 0.1 Agent 的分发形态（为什么二进制不进面板）

Agent 与 Panel 是同一套协议、同一份签名向量，属于同一个产品，**面板引导安装是它的本职**；
但**面板不托管二进制**——7MB 文件 99.99% 的时间不参与运行，塞进镜像纯属浪费。

```
GitHub Release（唯一真相：tag agent/v*，每个资产自带 digest: sha256:…）
        │  GitHub REST API
        ▼
面板（只代理 + 带 TTL 缓存，不存储发布数据）
├── GET /agent/install.sh                     几 KB 纯文本，随面板构建期拷贝
└── GET /api/v1/public/agent/release          实时整理：版本 + 各平台 url + sha256
                    │
                    ▼ 节点执行
curl .../agent/install.sh | sudo sh -s -- --url <面板> --token <令牌>
                    │
                    ▼ 脚本按元信息从 GitHub Release 下载二进制，校验 sha256 后安装
```

| 方案 | 面板镜像 | 节点安装 | 结论 |
|---|---|---|---|
| 外挂 `agent-dist/` 目录 | 316MB | 需先在面板服务器跑 `build-agent.sh` | ❌ 多一步、易漏 |
| 产物内置镜像（已否决） | +20MB | 一条命令 | ❌ 镜像里 99.99% 用不到 |
| **面板给元信息 + GitHub Release（采用）** | +0MB | 一条命令 | ✅ 面板无负担，版本可独立发布 |

**边界**：
- 面板**不**托管二进制、**不**在运行期编译 Agent（编译是 CI 的活）
- 面板**不**执行任何来自第三方仓库的代码（见 [plugin-system](plugin-system.md) 安全红线）
- 面板**不**往数据库存发布元数据：版本、地址、sha256 都在 GitHub Release 里，
  面板只在内存里缓存整理后的结果（`AGENT_RELEASE_TTL`，默认 600 秒）。
  存 DB 会引入「面板说 0.1.0、GitHub 已 0.2.0」的双写不一致，且 DB 重建/多套部署都要重写

**为什么不是「发布时往面板写一次」**：双写反模式。发布流程只需
`gh release create`，面板下一次缓存过期自动跟上；忘了写面板这种故障根本不会发生。

## 0. 实现状态（2026-11）

已落地于 `src/agent/`（Go 1.24，单静态二进制，无第三方依赖，仅 yaml.v3）：

| 能力 | 状态 | 位置 |
|---|---|---|
| 配置解析 / 默认值 / 环境变量覆盖 / 凭据回写 | ✅ | `internal/config` |
| HMAC 签名（4 组固定向量） | ✅ | `internal/sign` |
| 签名 HTTP 客户端（含时钟偏差自愈、User-Agent、304） | ✅ | `internal/client` |
| 注册 / 心跳 / 配置轮询 / 流量上报 / 命令长轮询 | ✅ | `internal/agent` |
| 状态持久化（seq / configVersion / backlog，原子写） | ✅ | `internal/agent/state.go` |
| 累计值 → 增量、失败 backlog 合并重发 | ✅ | `internal/traffic` |
| 内核抽象与进程管理（sing-box / xray） | ✅ 真机验证 | `internal/core` |
| 内核启动探活 + 失败原因上报（`coreError`） | ✅ 真机验证 | `internal/core/process.go` |
| sing-box 统计（Clash API `/connections`） | ⚠️ 只能拿到全局总量，**拿不到 per-user** | `internal/core/singbox.go` |
| xray 统计（`xray api statsquery`） | ✅ 未真机联调 | `internal/core/xray.go` |
| 离线缓存（最后一份配置 + 证书） | ⚠️ 包已实现但**没有调用点** | `internal/cache` |
| 自更新（sha256 + ed25519 + 回滚） | ✅ 真机验证（0.2.0-rc.2 → 0.3.0） | `internal/update` |
| systemd 单元 / 安装脚本 / 发布脚本 | ✅ 真机验证 | `deploy/`、`scripts/` |
| 面板侧命令下发 `/api/v1/agent/commands` | ✅ | `src/panel/app/api/v1/agent/commands/` |

约定与面板保持一致的两处**易错点**：

1. 首次拉配置必须发 `X-Config-Version: -1`（面板 `configVersion` 从 0 开始，发 0 会命中 304，配置永远不下发）
2. `Apply` 前要注入统计所需的本机参数（sing-box 的 `experimental.clash_api`、xray 的 `api/stats/policy`），否则拿不到 per-user 流量

尚未完成：真机内核联调、灰度升级、`/download` 面板中转下载（已决定不做：二进制走 GitHub Release，
面板只提供 `/api/v1/public/agent/release` 元信息与 `/agent/install.sh`）。

## 1. 定位

`sparrow-agent` 是部署在代理节点上的**单二进制程序**，职责边界：

| 做 | 不做 |
|---|---|
| 注册、心跳、保持与面板的连接 | 不做售卖、账号、支付 |
| 拉取并应用本节点的内核配置 | 不决定用户配额（配额由面板判定后下发） |
| 采集并上报 per-user 流量 | 不自行累计计费（面板是唯一权威） |
| 管理内核进程（Xray / sing-box） | 不做中转调度（面板决定节点组与权重） |
| 自更新、插件拉取、健康检查 | 不存用户明文凭据（只有节点级密钥） |

## 2. 技术选型与产物

| 项 | 选择 |
|---|---|
| 语言 | Go 1.24+ |
| 产物 | 单静态二进制（CGO 关闭），约 15-25MB |
| 目标平台 | linux/amd64、linux/arm64、linux/armv7、linux/mips(softfloat)、darwin/amd64、darwin/arm64、windows/amd64 |
| 配置 | YAML（`gopkg.in/yaml.v3`） |
| HTTP | 标准库 `net/http`（HTTP/2 自带） |
| 日志 | `log/slog`（结构化 JSON） |
| 依赖 | 尽量只用标准库；HTTP 客户端用 `net/http`；仅在需要时引入 |

发布：`goreleaser` 打 tag `agent/vX.Y.Z`，产物进 GitHub Releases，面板可从 Releases 或自有源下载。

## 3. 目录结构

```
src/agent/
├── cmd/sparrow-agent/main.go      # 入口，解析子命令
├── internal/
│   ├── config/                    # YAML 加载、默认值、校验（env 覆盖）
│   ├── client/                    # 面板 API 客户端（手写薄封装 + 生成模型）
│   │   └── api.gen.go             # 由 oapi-codegen 从 openapi.json 生成，勿手改
│   ├── agent/                     # 主循环：心跳、配置拉取、流量上报、命令长轮询
│   ├── sign/                      # HMAC 签名与请求构造（与面板共享测试向量）
│   ├── core/                      # 内核抽象
│   │   ├── core.go                # interface: ApplyConfig / Stats / Restart / Version
│   │   ├── singbox.go
│   │   ├── xray.go
│   │   └── stats.go               # 流量统计解析（Clash API / gRPC）
│   ├── traffic/                   # 流量采集与本地聚合（防丢）
│   ├── cache/                     # 本地配置缓存（面板不可达时使用）
│   ├── update/                    # 自更新：下载、验签、原子替换、回滚
│   ├── health/                    # 自身健康检查、metrics 端点
│   └── logger/                    # slog 配置 + 日志轮转
├── testdata/
├── go.mod
└── Makefile
```

## 4. 配置文件

`/etc/sparrow-agent/config.yaml`：

```yaml
panel:
  url: "https://panel.example.com"
  # 注册后由面板下发并写入本文件（也可手工粘贴）
  node_id: "uuid"
  node_secret: "••••"

core:
  type: "sing-box"          # sing-box | xray
  binary: "/usr/local/bin/sing-box"
  config_path: "/etc/sparrow-agent/core.json"
  # 允许面板下发的内核版本范围
  version_constraint: ">=1.12.0 <2.0.0"

agent:
  data_dir: "/var/lib/sparrow-agent"
  heartbeat_interval: 30s
  config_poll_interval: 300s
  command_poll_timeout: 25s
  max_backoff: 5m
  log_level: "info"
  log_file: "/var/log/sparrow-agent.log"

tls:
  ca_file: ""               # 自签 CA
  insecure: false
  server_name: ""           # SNI 固定，防中间人

update:
  enabled: true
  channel: "stable"         # stable | beta
  source: "panel"           # panel | github | custom-url
  custom_url: ""
  public_key: "ed25519:…"   # 校验发布签名
```

环境变量覆盖（容器场景）：`SPARROW_PANEL_URL`、`SPARROW_NODE_ID`、`SPARROW_NODE_SECRET` 等，密钥类只从环境读，不进配置文件。

## 5. 子命令

```bash
sparrow-agent run                 # 前台运行（systemd ExecStart）
sparrow-agent run -c /path.yaml   # 指定配置
sparrow-agent register --url ... --token ...   # 注册并写入配置
sparrow-agent status              # 本地状态（当前配置版本、连接状态、累计流量）
sparrow-agent config              # 打印当前生效配置（脱敏）
sparrow-agent doctor              # 自检：配置、内核、网络、面板连通性、证书
sparrow-agent update --check      # 检查新版本
sparrow-agent update              # 执行自更新
sparrow-agent core status         # 内核类型、已装版本、面板最新版本
sparrow-agent core install        # 按面板清单安装/升级内核（--if-missing 跳过已装）
sparrow-agent version
```

## 6. 运行循环

```
启动
 ├─ 加载配置（校验；缺 node_id 则进入 register 流程）
 ├─ 启动内核（若已安装且配置存在；否则等待首次下发）
 └─ 主循环（每个 tick 并行推进）：
      ├─ 心跳 goroutine      每 30s  → POST /agent/heartbeat（含 CPU/内存/磁盘/流量、内核存活）
      ├─ 配置轮询 goroutine  每 300s → GET /agent/config（带版本号，304 跳过）
      │                        └─ 版本变化 → 校验 → 备份 → 应用内核 → 等 1.5s 探活 → 失败带 coreError 上报
      ├─ 流量采集 goroutine  每 30s  → 读内核统计 → 差值 → 本地聚合 → POST /agent/traffic
      └─ 命令长轮询 goroutine 25s   → GET /agent/commands → 执行 → POST ack
```

关键设计：

- **每个 goroutine 独立退避重连**，互不阻塞；失败退避 1s → 2s → … → 上限 5 分钟
- **流量差值语义**：Agent 维护"上次上报值"，只上报增量；内核重启后基线必须 Reset，否则增量会算成负数或重复
- **本地缓冲**：上报失败时增量进内存 backlog 并随 state 落盘，恢复后合并重发，`seq` 保证幂等
- **优雅退出**：收到 SIGTERM → 停止拉取 → 刷一次流量 → 停内核 → 退出（`timeout 30s`）

## 7. 配置下发与应用

面板下发的是**完整内核配置**（JSON），Agent 不再往配置里注入任何本机参数
（监听端口、证书内容都在面板渲染时定好）：

```
收到配置 → 为空则报错 → 内核类型不一致只 warn
        → core.BindUsers(kernel, rules.users)   // 注入 email → uid 映射（流量归因用）
        → 写临时文件 → rename → 内核 check（sing-box `check -c` / xray `run -test -c`）
        → 校验失败：回滚旧配置，返回「配置校验失败」
        → 校验通过：重启内核进程 → 等 1.5 秒探活
        → 探活失败：**不回滚**，把内核输出记下来随下次心跳的 coreError 上报
```

为什么启动失败不回滚：端口占用、证书无效这类问题回滚也修不好，只有管理员改面板配置才行。
把新配置留在盘上，改完端口后 Agent 下次心跳拉到新版本就会自愈。

`check` 只查语法，端口占用 / 缺证书 / tuic+REALITY 这类问题只有 `run` 才会暴露 ——
所以必须靠探活，而不是只看校验结果。

## 8. 流量统计

| 内核 | 统计来源 | 现状 |
|---|---|---|
| sing-box | Clash API `/connections`（需 `experimental.clash_api`）+ `/traffic` 兜底 | ⚠️ 拿不到 per-user，见下 |
| Xray | gRPC `stats.query`（`stats: true` + `api` 配置） | 已实现，未真机联调 |

**sing-box 这条链路目前拿不到 per-user 数据**：`/connections` 返回的 `metadata` 里只有
`network / type / sourceIP / destinationIP / sourcePort / destinationPort / host / dnsMode / processPath`，
**没有 `user` / `email`**（`experimental/clashapi/connections.go` 的 `connectionObject.MarshalJSON`
根本不输出这两个字段）。Agent 的 `Stats()` 按 `metadata.user` 归并，于是永远归并出 0 条，
退化成 `/traffic` 全局速率按用户占比分摊，而占比同样来自这个空集合 → 最终上报 0 条。
真机实测：`traffic_logs` 为空，「已用流量」恒为 0。

解法是启用 sing-box 的 `experimental.v2ray_api.stats`（配 `users: [...]`），它按
`user>>>email>>>traffic>>>uplink` 计数，但需要 gRPC 查询，Agent 目前没有 gRPC 依赖 —— 属于待办
（见 [roadmap](../roadmap.md) 风险登记）。

**已有的映射机制**（xray 侧可用）：

- 面板在 `rules.users` 里下发 `{email, uid}`，`email` 就是用户邮箱（同一邮箱多订阅时加 `#<uid>` 后缀）
- Agent 把内核计数里的用户标识（sing-box 的 `users[].name`、xray 的 `user>>>{email}`）映射回 `uid` 上报

```
拿到配置 → core.BindUsers(kernel, resp.Rules.Users)  // 注入 email → uid 映射
        → kernel.Apply(config)                        // 再让内核应用配置
```

`BindUsers` 在 `internal/core/core.go`，内核不支持该能力时返回 false（不影响主流程）。

## 9. 自更新

```
检查更新
 → 拉取版本清单（面板 / GitHub Releases / 自定义源）
 → 比对版本 + 校验平台与架构
 → 下载到临时文件
 → 校验 sha256
 → 校验 ed25519 签名（公钥内置于二进制 or 配置指定）
 → 备份当前二进制（/usr/local/bin/sparrow-agent.bak）
 → 原子替换（rename）
 → 重启自检（--version 探测 + 进程存活）
 → 失败 → 回滚到 .bak
```

要点：
- 内置**版本公钥**（编译进二进制），这是信任根；配置里的 `public_key` 只用于自建源
- systemd 下由 `sparrow-agent update` 自行下载，替换后 `systemctl restart sparrow-agent`（通过 `EXIT` 约定或调用 systemctl）
- 支持灰度：面板可指定节点分批升级（先 10% 观察 30 分钟）

### 9.1 发布元信息（面板只指路，不托管二进制）

二进制在 GitHub Release，面板镜像里**不放**二进制（7MB 只在安装/升级时用一次）。
面板对外提供 `GET /api/v1/public/agent/release`（公开，无需登录）：

```jsonc
{
  "version": "0.1.0",
  "channel": "stable",
  "source": "github",            // github（代理到的 Release）/ none（没有可用的 agent/* Release）
  "repo": "sparrow-proxy/sparrow-proxy-panel",
  "tag": "agent/v0.1.0",
  "assets": { "linux-amd64": { "url": "https://github.com/…/sparrow-agent-linux-amd64",
                               "sha256": "<64hex>",
                               "size": 7461424 } },
  "installScript": "/agent/install.sh",
  "signature": "",
  "fetchedAt": "2026-11-10T15:25:30.451Z"  // 抓取时间，便于判断缓存是否过期
}
```

- 平台键与 `internal/update.PlatformKey()` 一致
- 数据来源：**GitHub Release**（`GET /repos/{repo}/releases`，只取 tag 以 `agent/` 开头、
  非 draft、stable 通道排除 prerelease 的最新一条）。`url` 取自 `browser_download_url`，
  `sha256` 取自资产的 `digest: sha256:…`，**不需要下载 SHA256SUMS**
- 平台键由资产名推导：`sparrow-agent-linux-amd64` → `linux-amd64`（Windows 去掉 `.exe`）；
  `SHA256SUMS` 之类不匹配的资产自动忽略
- 面板内存在内存缓存（挂 `globalThis`，TTL 见 `AGENT_RELEASE_TTL`，默认 600s），
  进程重启即失效，不影响正确性
- Release 里没有可用资产 → `{ "source": "none", "assets": {} }` + HTTP 200
- GitHub 不可达 / 限流 / 仓库 404 → **HTTP 503**，错误信息给出 `--manifest` / `--from-url` 出路
  （未认证 60 次/小时/IP，可配 `GITHUB_TOKEN` 提高限额）
- `install.sh` 同时兼容两种清单：本接口的 `{ url, sha256 }` 对象，和旧 `latest.json` 的
  `assets[platform] = url` + `sha256[platform] = hex`；清单来源依次尝试
  `--manifest` → `/api/v1/public/agent/release` → `/agent/latest.json`
- 相关环境变量：`AGENT_RELEASE_REPO`（默认 `sparrow-proxy/sparrow-proxy-panel`）、
  `AGENT_RELEASE_TTL`（秒）、`GITHUB_TOKEN`（可选，仅用于提高 GitHub 限额）

### 9.2 版本号来源

Agent 自报的版本号来自 `internal/model.Version`，发布时由 Makefile 注入：

```bash
make cross VERSION=0.2.0        # LDFLAGS 带 -X 'sparrow/agent/internal/model.Version=0.2.0'
sh scripts/release.sh --upload  # 内部就是 make cross VERSION="$VERSION"
```

所以**不能用 `go build` 直接产发布物**——不注入的话二进制自报包里写的默认值，
面板「Agent 版本」列会一直停在旧版本号。

### 9.3 内核管理（由 Agent 安装与升级）

内核（sing-box / Xray-core）由 Agent 自己装，**不打包进 Agent 二进制或面板镜像**。
面板同样只做「元信息代理 + 下载中转」：

```
GET /api/v1/public/core/release?kind=sing-box|xray
GET /api/v1/public/core/download/{kind}/{version}/{platform}
```

- `release` 代理 `SagerNet/sing-box` 与 `XTLS/Xray-core` 的 GitHub Release，带 TTL 缓存；
  返回 `assets[platform] = { url, upstream, sha256, size, archive, binary }`
  - `url` 指向面板中转下载（国内节点直连 GitHub 经常超时）
  - `upstream` 是 GitHub 直链，面板中转失败时 Agent 退而直连
  - `sha256` 取自资产的 `digest: sha256:…`；sing-box 的 `-glibc` / `-musl` / `-legacy-*`
    变体与 `.deb` / `.rpm` / `.apk` 会被过滤，只保留主流归档
- `download` 只放行清单里出现过的 `kind/version/platform` 三元组（白名单，防被当作开放代理），
  流式转发上游响应，响应头带 `x-sparrow-sha256`

Agent 侧安装流程（`internal/coreinstall`）：

```
拉清单 → 选平台 → 下载（主地址失败退 upstream）→ 校验 sha256
      → 解压取出二进制 → chmod 0755 → 执行 `<bin> version` 自检
      → 备份现有二进制为 .bak → rename 原子替换 → 失败回滚
```

- 临时目录建在**目标同分区**（`/usr/local/bin` 下），保证 `rename` 原子
- 自检用 `version` 子命令而不是 `--version`：sing-box 只认前者
- `install.sh` 注册成功后会执行 `sparrow-agent core install --if-missing`；
  内核装失败只 warn，不影响 Agent 本身接入，并打印补装命令
- 运维接口：面板节点详情「运维操作」下发 `restart_core` / `upgrade_core` / `update_agent`
  命令，Agent 在命令长轮询里执行并回执

## 10. 可观测性

| 能力 | 说明 |
|---|---|
| 结构化日志 | `log/slog` JSON 输出到 stdout（systemd journal）与文件（自动轮转） |
| 本地端点 | 只在设置了 `SPARROW_METRICS_ADDR`（如 `127.0.0.1:9095`）时才起 HTTP 服务：`/healthz` 返回 `{"ok":true,"at":"<RFC3339>"}`，`/metrics` 把 `Runner.Status()` 平铺成 `sparrow_agent_<key> <value>` |
| 健康检查 | `sparrow-agent doctor` 做四项：配置文件 / 内核二进制 / 内核是否在跑 / 面板连通 |
| 面板侧可见 | 节点在线状态、Agent 版本、内核版本、CPU / 内存 / 磁盘 / 网络、在线人数，以及内核启动失败时的 `coreError` 原文 |

> 注意：`/metrics` 不是标准 Prometheus 计数器（没有 `# HELP` / `# TYPE`，也没有心跳成功率这类聚合指标），
> 只适合人肉 `curl` 看当前状态。端口别选 `9090`——那是 sing-box 的 Clash API。

## 11. systemd 单元

```ini
[Unit]
Description=Sparrow Proxy Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/sparrow-agent run
Restart=always
RestartSec=5
LimitNOFILE=65535
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/sparrow-agent /etc/sparrow-agent /usr/local/bin
PrivateTmp=true
# /usr/local/bin 必须可写：升级内核时 Agent 要把新二进制 rename 到 /usr/local/bin/sing-box

[Install]
WantedBy=multi-user.target
```

## 12. 安装方式

| 方式 | 命令 |
|---|---|
| 一键脚本 | `curl -fsSL https://panel.example.com/agent/install.sh \| sudo sh -s -- --url https://panel.example.com --token <token>` |
| 一键脚本（不装内核） | 同上加 `--no-core`；换内核 `--core xray` |
| 手动 | 下载二进制（GitHub Release）→ 写配置 → `systemctl enable --now sparrow-agent` |
| Docker | `docker run -d --name sparrow-agent -v /etc/sparrow-agent:/etc/sparrow-agent -v /var/lib/sparrow-agent:/var/lib/sparrow-agent <image>` |

安装脚本必须校验二进制 sha256（来自面板发布元信息 / latest.json）。

## 13. 测试策略

| 层 | 内容 |
|---|---|
| 单元 | 签名 canonical 构造、配置解析、流量差值、版本比对、备份回滚 |
| 契约 | **共享测试向量**：面板与 Agent 各跑同一组 HMAC 签名用例，防止 canonical 拼接不一致 |
| 集成 | 起一个假面板（mock server），跑完整注册→配置→上报→命令流程 |
| 端到端 | 真机（Docker + sing-box）验证配置应用与流量统计准确性 |

> 契约测试是本项目最重要的一类测试：签名与字段不一致会导致所有节点失联。
