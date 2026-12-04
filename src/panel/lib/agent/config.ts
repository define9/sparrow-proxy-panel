import 'server-only'
import { createHash } from 'node:crypto'
import { and, eq, gt } from 'drizzle-orm'
import { db } from '@/lib/db'
import { nodeCertificates, subscriptions, users } from '@/lib/db/schema'
import type { AgentNode } from './auth'
import { inboundUsers } from './inbound-users'
import { normalizeNetwork, normalizeTlsMode, supportsTransport } from './protocol-capabilities'
import { DEFAULT_REALITY_SERVER, openRealityPrivateKey } from './reality'

/** 面板要求的最低 Agent 版本（心跳/配置下发都会带上） */
export const MIN_AGENT_VERSION = '1.0.0'

/**
 * 订阅 → 节点内核用户 uid。
 * 用 sha256 派生，保证同一订阅在面板与内核侧稳定一致（Go Agent 不需要知道映射规则，
 * 只需要按 uid 上报流量，面板反查）。
 */
export function subscriptionUid(subscriptionId: string) {
  const digest = createHash('sha256').update(`sub:${subscriptionId}`).digest()
  return (digest.readUInt32BE(0) % 900_000) + 1000
}

export interface NodeConfigUser {
  email: string
  uid: number
  limit: number
  downloadSpeed: number
  uploadSpeed: number
}

/** 内部用：比 NodeConfigUser 多一个订阅 token（入站凭据要按订阅派生） */
interface NodeSubscriber extends NodeConfigUser {
  token: string
}

/** 该节点可承载的在线订阅用户（简化：全部 active 订阅） */
export async function loadNodeUsers(): Promise<NodeSubscriber[]> {
  const rows = await db
    .select({
      id: subscriptions.id,
      token: subscriptions.token,
      trafficLimit: subscriptions.trafficLimit,
      trafficUsed: subscriptions.trafficUsed,
      speedLimitMbps: subscriptions.speedLimitMbps,
      email: users.email
    })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(and(eq(subscriptions.status, 'active'), gt(subscriptions.expireAt, new Date())))

  // 同一邮箱可能开了多个订阅（不同套餐）。内核用 users[].name 标记用户，
  // name 必须能区分到订阅，否则流量会归到同一个 uid 上。
  const emailCounts = new Map<string, number>()
  for (const row of rows) {
    emailCounts.set(row.email, (emailCounts.get(row.email) ?? 0) + 1)
  }

  return rows.map((row) => {
    const limit = Number(row.trafficLimit)
    const used = Number(row.trafficUsed)
    const uid = subscriptionUid(row.id)
    const ambiguous = (emailCounts.get(row.email) ?? 0) > 1
    return {
      email: ambiguous ? `${row.email}#${uid}` : row.email,
      uid,
      limit: limit > 0 ? Math.max(limit - used, 0) : 0,
      downloadSpeed: row.speedLimitMbps,
      uploadSpeed: row.speedLimitMbps,
      token: row.token
    }
  })
}

async function loadNodeCertificates(node: AgentNode) {
  if (!node.certificateId) return []
  const rows = await db
    .select({ name: nodeCertificates.name, cert: nodeCertificates.cert, key: nodeCertificates.key })
    .from(nodeCertificates)
    .where(eq(nodeCertificates.id, node.certificateId))
    .limit(1)
  return rows
}

/**
 * sing-box 内核配置骨架：只把 nodes 字段拼到 inbound，够后续 Go Agent 对齐；
 * 不追求协议参数完备（出站、路由规则等留给后续任务）。
 */
export async function buildNodeConfig(node: AgentNode) {
  const [subscribers, certificates] = await Promise.all([
    loadNodeUsers(),
    loadNodeCertificates(node)
  ])

  // host 可能是 null（节点创建时留空、Agent 还没注册回填 IP）。
  // 这时候内核配置里不能出现 null 的 server_name / host。
  const host = node.host ?? ''
  const serverName = node.sni ?? host

  // 库里的历史值可能违反协议能力矩阵（shadowsocks 带 TLS、kcp 传输、tuic 带 REALITY…），
  // 下发给内核前必须先收敛，否则内核会直接拒绝启动。
  const network = normalizeNetwork(node.protocol, node.network)
  const tlsMode = normalizeTlsMode(node.protocol, node.tlsMode)

  const inbound: Record<string, unknown> = {
    type: node.protocol,
    tag: `in-${node.name}`,
    listen: '::',
    listen_port: node.serverPort ?? node.port,
    users: inboundUsers(node, subscribers)
  }

  // 只有 vless/vmess/trojan 有 transport 容器（shadowsocks、hysteria2、tuic 写进去内核会报 unknown field）。
  if (supportsTransport(node.protocol) && network !== 'tcp') {
    const transportHost = node.hostHeader ?? host
    inbound.transport =
      network === 'grpc'
        ? { type: 'grpc', service_name: node.path ?? 'grpc' }
        : network === 'ws'
          ? { type: 'ws', path: node.path ?? '/' }
          : {
              type: 'http',
              path: node.path ?? '/',
              ...(transportHost ? { host: [transportHost] } : {})
            }
  }

  // shadowsocks 用多用户模式时，加密方法在顶层 method（用户自带 password）。
  if (node.protocol === 'shadowsocks') {
    inbound.method = node.method ?? 'aes-256-gcm'
  }

  if (tlsMode === 'reality') {
    // REALITY 必须有私钥，sing-box 会拒绝 base64url 解码后不是 32 字节的 key。
    const privateKey = openRealityPrivateKey(node.realityPrivateKey)
    // server_name 既是证书允许名单，也是 REALITY 的伪装目标，不能为空。
    const realityServer = node.sni || host || DEFAULT_REALITY_SERVER
    inbound.tls = {
      enabled: true,
      server_name: realityServer,
      reality: {
        enabled: true,
        handshake: { server: realityServer, server_port: 443 },
        private_key: privateKey,
        ...(node.realityShortId ? { short_id: node.realityShortId } : {})
      }
    }
  } else if (tlsMode === 'tls') {
    // 证书直接内联下发（sing-box 的 tls 支持 certificate/key 数组）：
    // Agent 侧没有把证书落盘的逻辑，写文件路径必然报 missing certificate。
    const certificate = certificates[0]
    // QUIC 系协议（hysteria2/tuic）的 ALPN 由协议自己定（h3），不要替它指定。
    const alpn =
      node.alpn.length > 0
        ? node.alpn
        : supportsTransport(node.protocol)
          ? ['h2', 'http/1.1']
          : undefined
    inbound.tls = {
      enabled: true,
      ...(serverName ? { server_name: serverName } : {}),
      ...(alpn ? { alpn } : {}),
      // 没绑证书时退到自签（certificate/key 都为空 + insecure 时内核会自动生成），
      // 至少保证节点能起来；客户端要在订阅里跳过证书校验。
      ...(certificate
        ? { certificate: [certificate.cert], key: [certificate.key] }
        : { insecure: true })
    }
  }

  const rulesUsers: NodeConfigUser[] = subscribers.map((sub) => ({
    email: sub.email,
    uid: sub.uid,
    limit: sub.limit,
    downloadSpeed: sub.downloadSpeed,
    uploadSpeed: sub.uploadSpeed
  }))

  return {
    version: node.configVersion,
    core: node.core,
    config: {
      log: { level: 'info', timestamp: true },
      inbounds: [inbound],
      outbounds: [{ type: 'direct', tag: 'direct' }],
      route: { final: 'direct' }
    },
    rules: { users: rulesUsers },
    certificates: certificates.map((cert) => ({ name: cert.name, cert: cert.cert, key: cert.key })),
    reload: true
  }
}

/** 流量上报时 uid → 订阅/用户反查（订阅量小，直接全量扫描派生） */
export async function resolveUids(uids: number[]) {
  if (uids.length === 0) return new Map<number, { subscriptionId: string; userId: string }>()
  const all = await db
    .select({ id: subscriptions.id, userId: subscriptions.userId })
    .from(subscriptions)
  const map = new Map<number, { subscriptionId: string; userId: string }>()
  for (const row of all) {
    const uid = subscriptionUid(row.id)
    if (uids.includes(uid)) map.set(uid, { subscriptionId: row.id, userId: row.userId })
  }
  return map
}
