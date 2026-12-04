import { apiFetch, type ListResponse } from './client'

/** 与 lib/api/node-record.ts 的 AdminNodeRecord 对齐 */
export interface AdminNode {
  id: string
  name: string
  groupId: string
  groupName: string
  groupRegion: string
  protocol: 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2' | 'tuic'
  /** 对外接入地址；未注册（尚未回填 IP）时为 null */
  host: string | null
  port: number
  serverPort: number | null
  network: 'tcp' | 'ws' | 'grpc' | 'http' | 'kcp' | 'quic'
  tlsMode: 'none' | 'tls' | 'reality'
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
  status: 'online' | 'offline' | 'maintenance'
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
  /** 内核最近一次启动/运行失败的原始输出；正常时为 null */
  coreError: string | null
  agentRegistered: boolean
  lastSeenAt: string | null
  createdAt: string
  remark: string | null
}

export interface AgentEventRecord {
  id: string
  type: string
  level: 'info' | 'warn' | 'error' | string
  message: string | null
  payload: string | null
  createdAt: string
}

export interface AgentCommandRecord {
  id: string
  command: string
  payload: string | null
  status: string
  issuedAt: string
  finishedAt: string | null
  result: string | null
}

export interface AdminNodeDetail extends AdminNode {
  registrationToken: string | null
  events: AgentEventRecord[]
  commands: AgentCommandRecord[]
}

export interface AdminNodeGroup {
  id: string
  name: string
  region: string
  sort: number
  remark: string | null
  createdAt: string
  nodeCount: number
  onlineCount: number
  avgLatency: number | null
}

export interface AdminCertificate {
  id: string
  name: string
  type: string
  issuer: string | null
  notBefore: string | null
  notAfter: string | null
  daysLeft: number | null
  source: string
  autoRenew: boolean
  createdAt: string
}

export interface NodeFilters {
  q?: string
  groupId?: string
  status?: string
  page?: number
  pageSize?: number
}

export interface NodeInput {
  name: string
  groupId: string
  protocol: AdminNode['protocol']
  /** 对外域名/IP；留空则注册时按来源 IP 自动回填 */
  host?: string
  port: number
  network: AdminNode['network']
  tlsMode: AdminNode['tlsMode']
  /** REALITY 伪装目标（SNI）；不填则用节点的对外域名 */
  realityServer?: string
  trafficRate?: number
  status?: AdminNode['status']
  remark?: string
}

export interface NodeUpdateInput extends Partial<NodeInput> {
  /** 重新生成 REALITY 密钥对（旧密钥立即失效） */
  rotateRealityKey?: boolean
}

export interface NodeGroupInput {
  name: string
  region: string
  sort?: number
  remark?: string | null
}

export interface CertificateInput {
  name: string
  type: string
  cert: string
  key: string
  notAfter?: string | null
}

function qs(filters: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === '' || value === 'all') continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function fetchNodes(filters: NodeFilters = {}) {
  return apiFetch<ListResponse<AdminNode>>(`/api/v1/admin/nodes${qs({ ...filters })}`)
}

export function fetchNode(id: string) {
  return apiFetch<AdminNodeDetail>(`/api/v1/admin/nodes/${id}`)
}

export function createNode(input: NodeInput) {
  return apiFetch<AdminNode & { registrationToken: string }>('/api/v1/admin/nodes', {
    method: 'POST',
    body: input
  })
}

export function updateNode(id: string, input: NodeUpdateInput) {
  return apiFetch<AdminNode>(`/api/v1/admin/nodes/${id}`, { method: 'PATCH', body: input })
}

export function deleteNode(id: string) {
  return apiFetch<void>(`/api/v1/admin/nodes/${id}`, { method: 'DELETE' })
}

export function syncNode(id: string) {
  return apiFetch<{ configVersion: number; commandId: string; syncedAt: string }>(
    `/api/v1/admin/nodes/${id}/sync`,
    { method: 'POST' }
  )
}

export type NodeCommandName = 'reload_config' | 'restart_core' | 'upgrade_core' | 'update_agent'

export function issueNodeCommand(id: string, command: NodeCommandName) {
  return apiFetch<{ commandId: string; command: string; status: string; issuedAt: string }>(
    `/api/v1/admin/nodes/${id}/commands`,
    { method: 'POST', body: { command } }
  )
}

export function fetchNodeGroups() {
  return apiFetch<{ data: AdminNodeGroup[] }>('/api/v1/admin/node-groups')
}

export function createNodeGroup(input: NodeGroupInput) {
  return apiFetch<AdminNodeGroup>('/api/v1/admin/node-groups', { method: 'POST', body: input })
}

export function updateNodeGroup(id: string, input: Partial<NodeGroupInput>) {
  return apiFetch<AdminNodeGroup>('/api/v1/admin/node-groups', {
    method: 'PATCH',
    body: { id, ...input }
  })
}

export function fetchCertificates() {
  return apiFetch<{ data: AdminCertificate[]; meta: { total: number; usageCount: number } }>(
    '/api/v1/admin/node-certificates'
  )
}

export function createCertificate(input: CertificateInput) {
  return apiFetch<AdminCertificate>('/api/v1/admin/node-certificates', {
    method: 'POST',
    body: input
  })
}

export function deleteCertificate(id: string) {
  return apiFetch<void>(`/api/v1/admin/node-certificates/${id}`, { method: 'DELETE' })
}

/** 管理端展示用的注册命令：注册完成后顺手把服务拉起来，凭据才生效 */
export function buildRegisterCommand(panelUrl: string, token: string) {
  return `sudo sparrow-agent register --url ${panelUrl} --token ${token} && sudo systemctl restart sparrow-agent`
}

/**
 * 安装 Agent 与内核的命令（面板托管的 install.sh）。
 *
 * 用 --no-register --no-start：安装和注册分成两步。此时还没拿到 node_secret，
 * 服务起来也只会不停报「尚未注册」，所以先不启动；注册命令末尾会 restart 把它拉起。
 */
export function buildInstallCommand(panelUrl: string) {
  return `curl -fsSL ${panelUrl}/agent/install.sh | sudo sh -s -- --url ${panelUrl} --no-register --no-start`
}
