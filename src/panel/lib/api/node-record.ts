import { nodeHeartbeats, nodeGroups, nodes } from '@/lib/db/schema'

type NodeRow = typeof nodes.$inferSelect
type GroupRow = typeof nodeGroups.$inferSelect
type HeartbeatRow = typeof nodeHeartbeats.$inferSelect

export interface AdminNodeRecord {
  id: string
  name: string
  groupId: string
  groupName: string
  groupRegion: string
  protocol: NodeRow['protocol']
  /** 对外接入地址；未注册（尚未回填 IP）时为 null */
  host: string | null
  port: number
  serverPort: number | null
  network: NodeRow['network']
  tlsMode: NodeRow['tlsMode']
  sni: string | null
  path: string | null
  /** REALITY 伪装目标（SNI）；只有 tlsMode='reality' 时有意义 */
  realityServer: string | null
  /** REALITY 公钥（写进订阅给客户端）；私钥永不下发 */
  realityPublicKey: string | null
  /** REALITY short id（hex） */
  realityShortId: string | null
  rate: number
  trafficRate: string
  status: NodeRow['status']
  priority: number
  weight: number
  core: string
  configVersion: number
  agentVersion: string | null
  onlineUsers: number
  cpu: number
  memory: number
  disk: number
  netRx: string
  netTx: string
  /** 内核最近一次启动/运行失败的原始输出（端口占用、证书无效等）；正常时为 null */
  coreError: string | null
  agentRegistered: boolean
  lastSeenAt: string | null
  createdAt: string
  remark: string | null
}

/** 列表/详情统一的序列化：numeric 列转 number，时间转 ISO */
export function toAdminNode(
  node: NodeRow,
  group: Pick<GroupRow, 'name' | 'region'>,
  heartbeat?: HeartbeatRow | null
): AdminNodeRecord {
  return {
    id: node.id,
    name: node.name,
    groupId: node.groupId,
    groupName: group.name,
    groupRegion: group.region,
    protocol: node.protocol,
    host: node.host,
    port: node.port,
    serverPort: node.serverPort,
    network: node.network,
    tlsMode: node.tlsMode,
    sni: node.sni,
    path: node.path,
    realityServer: node.sni ?? node.host,
    realityPublicKey: node.realityPublicKey,
    realityShortId: node.realityShortId,
    rate: Number(node.trafficRate),
    trafficRate: node.trafficRate,
    status: node.status,
    priority: node.priority,
    weight: node.weight,
    core: node.core,
    configVersion: node.configVersion,
    agentVersion: node.agentVersion,
    onlineUsers: heartbeat?.onlineUsers ?? 0,
    cpu: heartbeat ? Number(heartbeat.cpu) : 0,
    memory: heartbeat ? Number(heartbeat.memory) : 0,
    disk: heartbeat ? Number(heartbeat.disk) : 0,
    netRx: heartbeat?.netRx ?? '0',
    netTx: heartbeat?.netTx ?? '0',
    coreError: heartbeat?.coreError ?? null,
    agentRegistered: Boolean(node.agentSecretHash),
    lastSeenAt: node.lastSeenAt?.toISOString() ?? null,
    createdAt: node.createdAt.toISOString(),
    remark: node.remark
  }
}
