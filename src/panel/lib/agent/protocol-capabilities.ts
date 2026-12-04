/**
 * 协议能力矩阵：哪些协议支持 TLS / REALITY / 传输层。
 *
 * 这张表是照 sing-box v1.14.7 的 inbound 结构 + 真机 `check`/`run` 实测结论定的：
 *
 * - shadowsocks 的 inbound/outbound 结构里根本没有 tls 和 transport 字段，
 *   带上内核直接报 `json: unknown field`；
 * - hysteria2/tuic 走 QUIC，TLS 必填（缺了报 `TLS required`），并且不支持 transport；
 * - REALITY 只在 TCP 系协议上有实现：tuic 带 reality 能通过 `check`，
 *   `run` 时才报 `unsupported usage for reality`；
 * - v2ray transport 只有 http/ws/grpc（kcp 在内核里根本不存在）。
 *
 * 面板侧三处都要走这里的判定：下发内核配置（lib/agent/config.ts）、
 * 渲染订阅（lib/subscription/render.ts）、建节点表单（components/admin/node）。
 * 否则会出现「面板上能选、内核起不来」。
 *
 * 注意：本模块不带 `server-only` —— 客户端组件也要 import。
 */

export const NODE_PROTOCOLS = [
  'vless',
  'vmess',
  'trojan',
  'shadowsocks',
  'hysteria2',
  'tuic'
] as const

export type NodeProtocol = (typeof NODE_PROTOCOLS)[number]

/** sing-box 真实支持的传输层；面板不再提供 kcp/quic。 */
export const NODE_NETWORKS = ['tcp', 'ws', 'grpc', 'http'] as const

export type NodeNetwork = (typeof NODE_NETWORKS)[number]

export const NODE_TLS_MODES = ['none', 'tls', 'reality'] as const

export type NodeTlsMode = (typeof NODE_TLS_MODES)[number]

export interface ProtocolCapability {
  /** 是否支持 TLS（shadowsocks 结构里没有 tls 字段） */
  tls: boolean
  /** 是否必须开启 TLS（QUIC 系协议） */
  tlsRequired: boolean
  /** 是否支持 REALITY */
  reality: boolean
  /** 是否支持 v2ray transport（ws/grpc/http） */
  transport: boolean
}

const CAPABILITIES: Record<NodeProtocol, ProtocolCapability> = {
  vless: { tls: true, tlsRequired: false, reality: true, transport: true },
  vmess: { tls: true, tlsRequired: false, reality: true, transport: true },
  trojan: { tls: true, tlsRequired: false, reality: true, transport: true },
  shadowsocks: { tls: false, tlsRequired: false, reality: false, transport: false },
  hysteria2: { tls: true, tlsRequired: true, reality: false, transport: false },
  tuic: { tls: true, tlsRequired: true, reality: false, transport: false }
}

export function isNodeProtocol(value: string): value is NodeProtocol {
  return (NODE_PROTOCOLS as readonly string[]).includes(value)
}

export function capabilityOf(protocol: string): ProtocolCapability | null {
  return isNodeProtocol(protocol) ? CAPABILITIES[protocol] : null
}

export function supportsTls(protocol: string): boolean {
  return capabilityOf(protocol)?.tls ?? false
}

export function requiresTls(protocol: string): boolean {
  return capabilityOf(protocol)?.tlsRequired ?? false
}

export function supportsReality(protocol: string): boolean {
  return capabilityOf(protocol)?.reality ?? false
}

export function supportsTransport(protocol: string): boolean {
  return capabilityOf(protocol)?.transport ?? false
}

/** 表单里该协议可选的传输层 */
export function availableNetworks(protocol: string): NodeNetwork[] {
  return supportsTransport(protocol) ? [...NODE_NETWORKS] : ['tcp']
}

/** 表单里该协议可选的 TLS 模式 */
export function availableTlsModes(protocol: string): NodeTlsMode[] {
  const capability = capabilityOf(protocol)
  if (!capability?.tls) return ['none']
  if (capability.tlsRequired) return ['tls']
  return capability.reality ? ['none', 'tls', 'reality'] : ['none', 'tls']
}

/**
 * 把库里的传输层收敛成该协议合法的值。
 * kcp/quic 这类历史值、以及 shadowsocks/QUIC 系协议上配的传输层，一律退到 tcp。
 */
export function normalizeNetwork(protocol: string, network: string | null | undefined): NodeNetwork {
  if (!supportsTransport(protocol)) return 'tcp'
  const value = (network ?? 'tcp').toLowerCase()
  return (NODE_NETWORKS as readonly string[]).includes(value) ? (value as NodeNetwork) : 'tcp'
}

/**
 * 把库里的 TLS 模式收敛成该协议合法的值。
 * - shadowsocks 一律 none（内核没有 tls 字段）
 * - hysteria2/tuic 一律 tls（缺了内核起不来）
 * - 不支持 REALITY 的协议上配了 reality 时退到 tls
 */
export function normalizeTlsMode(protocol: string, tlsMode: string | null | undefined): NodeTlsMode {
  const capability = capabilityOf(protocol)
  if (!capability?.tls) return 'none'
  if (capability.tlsRequired) return 'tls'
  const value = (tlsMode ?? '').toLowerCase()
  if (value === 'none') return 'none'
  if (value === 'reality') return capability.reality ? 'reality' : 'tls'
  return 'tls'
}

/** 组合是否合法；合法返回 null，否则返回给前端看的中文原因 */
export function describeCombinationError(
  protocol: string,
  network: string | null | undefined,
  tlsMode: string | null | undefined
): string | null {
  const capability = capabilityOf(protocol)
  if (!capability) return `不支持的协议：${protocol}`

  const actualNetwork = (network ?? 'tcp').toLowerCase()
  if (!supportsTransport(protocol) && actualNetwork !== 'tcp') {
    return `${protocol} 不支持传输层（只能是 tcp）`
  }
  if (supportsTransport(protocol) && !(NODE_NETWORKS as readonly string[]).includes(actualNetwork)) {
    return `${protocol} 不支持传输层 ${actualNetwork}（可选：${NODE_NETWORKS.join(' / ')}）`
  }

  const actualTls = (tlsMode ?? 'none').toLowerCase()
  if (!capability.tls && actualTls !== 'none') {
    return `${protocol} 不支持 TLS`
  }
  // REALITY 的判定放在 tlsRequired 前面：tuic + reality 报「不支持 REALITY」比「必须开启 TLS」更准
  if (actualTls === 'reality' && !capability.reality) {
    return `${protocol} 不支持 REALITY`
  }
  if (capability.tlsRequired && actualTls !== 'tls') {
    return `${protocol} 必须开启 TLS`
  }
  if (!['none', 'tls', 'reality'].includes(actualTls)) {
    return `不支持的 TLS 模式：${tlsMode}`
  }
  return null
}
