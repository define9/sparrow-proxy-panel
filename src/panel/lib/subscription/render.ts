/**
 * 订阅渲染：纯函数，无 IO。
 * render(subscription, nodes, format) → string
 *
 * - clash   : YAML（clash.meta 结构）
 * - v2ray   : base64(JSON)（xray/v2ray 出站配置）
 * - singbox : JSON（sing-box outbounds）
 *
 * 只保证结构正确，不追求内核参数完备；插件可通过 subscription.render hook 覆盖。
 */

import {
  normalizeNetwork,
  normalizeTlsMode,
  type NodeNetwork,
  type NodeTlsMode
} from '@/lib/agent/protocol-capabilities'
import { nodePassword, nodeUuid } from './credentials'
import {
  AD_GROUP,
  AUTO_GROUP,
  CN_GROUP,
  HEALTH_CHECK_URL,
  MAIN_GROUP,
  clashRules,
  clashServiceGroups,
  singboxRules,
  singboxServiceOutbounds
} from './rules'

export type SubscriptionFormat = 'clash' | 'v2ray' | 'singbox'

export interface RenderSubscription {
  token: string
  name: string
  deviceLimit?: number
  speedLimitMbps?: number
}

export interface RenderNode {
  id: string
  name: string
  protocol: string
  host: string
  port: number
  network?: string | null
  tlsMode?: string | null
  sni?: string | null
  path?: string | null
  hostHeader?: string | null
  alpn?: string[] | null
  allowInsecure?: boolean | null
  realityPublicKey?: string | null
  realityShortId?: string | null
  flow?: string | null
  method?: string | null
  /** 绑定的证书；为空说明服务端是自签证书，客户端只能跳过校验 */
  certificateId?: string | null
}

const PROXY_TYPES = new Set(['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic'])

function displayName(node: RenderNode) {
  return node.name || node.host
}

/** 协议不支持的传输层（kcp/quic、shadowsocks 上的 ws 等）一律退到 tcp，跟服务端保持一致 */
function transportOf(node: RenderNode): NodeNetwork {
  return normalizeNetwork(node.protocol, node.network)
}

function tlsModeOf(node: RenderNode): NodeTlsMode {
  return normalizeTlsMode(node.protocol, node.tlsMode)
}

function tlsEnabled(node: RenderNode) {
  return tlsModeOf(node) !== 'none'
}

function realityEnabled(node: RenderNode) {
  return tlsModeOf(node) === 'reality' && !!node.realityPublicKey
}

/**
 * 是否要跳过证书校验。
 * 面板没给节点绑证书时，服务端走的是内核自签（insecure: true），客户端不跳过就握不上。
 */
function tlsInsecure(node: RenderNode) {
  if (realityEnabled(node)) return false
  if (!tlsEnabled(node)) return false
  return !!node.allowInsecure || !node.certificateId
}

/** TLS 是否要跳过证书校验见 tlsInsecure；ALPN 用 node.alpn（面板默认不写，交给协议自己定） */

function json(value: unknown) {
  return JSON.stringify(value)
}

function yamlString(value: string) {
  return json(value)
}

function toBase64(input: string) {
  return Buffer.from(input, 'utf8').toString('base64')
}

function usableNodes(nodes: RenderNode[]) {
  return nodes.filter((node) => PROXY_TYPES.has(node.protocol) && !!node.host && node.port > 0)
}

/* ------------------------------------------------------------------ clash */

function clashProxy(subscription: RenderSubscription, node: RenderNode): string[] {
  const name = displayName(node)
  const lines: string[] = [
    `  - name: ${yamlString(name)}`,
    `    type: ${node.protocol}`,
    `    server: ${yamlString(node.host)}`,
    `    port: ${node.port}`,
    '    udp: true'
  ]

  switch (node.protocol) {
    case 'vless':
      lines.push(`    uuid: ${nodeUuid(subscription.token, node.id)}`)
      lines.push('    encryption: none')
      if (node.flow) lines.push(`    flow: ${node.flow}`)
      break
    case 'vmess':
      lines.push(`    uuid: ${nodeUuid(subscription.token, node.id)}`)
      lines.push('    alterId: 0')
      lines.push('    cipher: auto')
      break
    case 'trojan':
      lines.push(`    password: ${yamlString(nodePassword(subscription.token, node.id))}`)
      break
    case 'shadowsocks':
      lines.push(`    cipher: ${node.method ?? 'aes-256-gcm'}`)
      lines.push(`    password: ${yamlString(nodePassword(subscription.token, node.id))}`)
      break
    case 'hysteria2':
      lines.push(`    password: ${yamlString(nodePassword(subscription.token, node.id))}`)
      break
    case 'tuic':
      lines.push(`    uuid: ${nodeUuid(subscription.token, node.id)}`)
      lines.push(`    password: ${yamlString(nodePassword(subscription.token, node.id))}`)
      break
    default:
      break
  }

  if (tlsEnabled(node)) {
    lines.push('    tls: true')
    const serverName = node.sni ?? node.host
    if (serverName) lines.push(`    servername: ${yamlString(serverName)}`)
    if (node.alpn?.length) lines.push(`    alpn: [${node.alpn.map(yamlString).join(', ')}]`)
    if (tlsInsecure(node)) lines.push('    skip-cert-verify: true')
    if (node.protocol === 'vless' || node.protocol === 'vmess') {
      lines.push('    client-fingerprint: chrome')
    }
  }

  if (realityEnabled(node)) {
    lines.push('    reality-opts:')
    lines.push(`      public-key: ${yamlString(node.realityPublicKey ?? '')}`)
    if (node.realityShortId) lines.push(`      short-id: ${yamlString(node.realityShortId)}`)
  }

  const transport = transportOf(node)
  if (transport !== 'tcp') {
    lines.push(`    network: ${transport}`)
    if (transport === 'ws') {
      lines.push('    ws-opts:')
      lines.push(`      path: ${yamlString(node.path ?? '/')}`)
      if (node.hostHeader) {
        lines.push('      headers:')
        lines.push(`        Host: ${yamlString(node.hostHeader)}`)
      }
    } else if (transport === 'grpc') {
      lines.push('    grpc-opts:')
      lines.push(`      grpc-service-name: ${yamlString(node.path ?? 'grpc')}`)
    } else if (transport === 'http') {
      lines.push('    http-opts:')
      lines.push('      method: "GET"')
      lines.push(`      path: [${yamlString(node.path ?? '/')}]`)
      if (node.hostHeader) {
        lines.push('      headers:')
        lines.push(`        Host: [${yamlString(node.hostHeader)}]`)
      }
    }
  }

  return lines
}

/** Clash 的固定分组名；规则行与 proxy-groups 必须用同一个。 */
const CLASH_GROUP = MAIN_GROUP

function renderClash(subscription: RenderSubscription, nodes: RenderNode[]): string {
  const names = nodes.map(displayName)
  const lines: string[] = [
    '# generated by sparrow-panel',
    `# subscription: ${subscription.name}`,
    'port: 7890',
    'socks-port: 7891',
    'allow-lan: false',
    'mode: rule',
    'log-level: info',
    'proxies:'
  ]

  if (nodes.length === 0) {
    lines.push('  []')
  } else {
    for (const node of nodes) lines.push(...clashProxy(subscription, node))
  }

  lines.push('proxy-groups:')
  lines.push(`  - name: ${yamlString(CLASH_GROUP)}`)
  lines.push('    type: select')
  lines.push(`    proxies: [${[AUTO_GROUP, ...names, 'DIRECT'].map(yamlString).join(', ')}]`)

  lines.push(`  - name: ${yamlString(AUTO_GROUP)}`)
  lines.push('    type: url-test')
  lines.push(`    url: ${yamlString(HEALTH_CHECK_URL)}`)
  lines.push('    interval: 300')
  lines.push('    tolerance: 50')
  // url-test 至少得有一个成员，空订阅时退回 DIRECT，否则内核拒绝加载分组
  lines.push(`    proxies: [${(names.length ? names : ['DIRECT']).map(yamlString).join(', ')}]`)

  for (const group of clashServiceGroups()) lines.push(group)

  lines.push(`  - name: ${yamlString(CN_GROUP)}`)
  lines.push('    type: select')
  lines.push(`    proxies: [${['DIRECT', CLASH_GROUP, AUTO_GROUP].map(yamlString).join(', ')}]`)

  lines.push(`  - name: ${yamlString(AD_GROUP)}`)
  lines.push('    type: select')
  lines.push('    proxies: ["REJECT", "DIRECT"]')

  lines.push('rules:')
  // 规则是一整行逗号分隔的普通标量，写成 MATCH,"节点选择" 会让引号成为策略名的一部分，
  // Clash 内核会报 proxy ["节点选择"] not found。
  lines.push(...clashRules())
  lines.push(`  - MATCH,${CLASH_GROUP}`)

  return `${lines.join('\n')}\n`
}

/* ------------------------------------------------------------------ v2ray */

function v2rayStreamSettings(node: RenderNode) {
  const transport = transportOf(node)
  const stream: Record<string, unknown> = {
    network: transport,
    security: realityEnabled(node) ? 'reality' : tlsEnabled(node) ? 'tls' : 'none'
  }

  const serverName = node.sni ?? node.host

  if (tlsEnabled(node)) {
    stream.tlsSettings = {
      ...(serverName ? { serverName } : {}),
      allowInsecure: tlsInsecure(node),
      ...(node.alpn?.length ? { alpn: node.alpn } : {})
    }
  }

  if (realityEnabled(node)) {
    stream.realitySettings = {
      ...(serverName ? { serverName } : {}),
      publicKey: node.realityPublicKey,
      shortId: node.realityShortId ?? '',
      fingerprint: 'chrome'
    }
  }

  if (transport === 'ws') {
    stream.wsSettings = {
      path: node.path ?? '/',
      ...(node.hostHeader ? { headers: { Host: node.hostHeader } } : {})
    }
  } else if (transport === 'grpc') {
    stream.grpcSettings = { serviceName: node.path ?? 'grpc' }
  } else if (transport === 'http') {
    stream.httpSettings = {
      path: node.path ?? '/',
      ...(node.hostHeader ? { host: [node.hostHeader] } : {})
    }
  }

  return stream
}

function v2rayOutbound(subscription: RenderSubscription, node: RenderNode) {
  const base = {
    tag: displayName(node),
    settings: {} as Record<string, unknown>,
    streamSettings: v2rayStreamSettings(node)
  }

  switch (node.protocol) {
    case 'vless':
      return {
        ...base,
        protocol: 'vless',
        settings: {
          vnext: [
            {
              address: node.host,
              port: node.port,
              users: [
                {
                  id: nodeUuid(subscription.token, node.id),
                  encryption: 'none',
                  ...(node.flow ? { flow: node.flow } : {})
                }
              ]
            }
          ]
        }
      }
    case 'vmess':
      return {
        ...base,
        protocol: 'vmess',
        settings: {
          vnext: [
            {
              address: node.host,
              port: node.port,
              users: [
                {
                  id: nodeUuid(subscription.token, node.id),
                  alterId: 0,
                  security: 'auto'
                }
              ]
            }
          ]
        }
      }
    case 'trojan':
      return {
        ...base,
        protocol: 'trojan',
        settings: {
          servers: [
            {
              address: node.host,
              port: node.port,
              password: nodePassword(subscription.token, node.id)
            }
          ]
        }
      }
    case 'shadowsocks':
      return {
        ...base,
        protocol: 'shadowsocks',
        settings: {
          servers: [
            {
              address: node.host,
              port: node.port,
              method: node.method ?? 'aes-256-gcm',
              password: nodePassword(subscription.token, node.id)
            }
          ]
        }
      }
    default:
      return {
        ...base,
        protocol: 'trojan',
        settings: {
          servers: [
            {
              address: node.host,
              port: node.port,
              password: nodePassword(subscription.token, node.id)
            }
          ]
        }
      }
  }
}

function renderV2ray(subscription: RenderSubscription, nodes: RenderNode[]): string {
  // xray 不支持 hysteria2/tuic，这里跳过，避免客户端解析失败
  const supported = nodes.filter((node) => node.protocol !== 'hysteria2' && node.protocol !== 'tuic')
  const config = {
    remarks: subscription.name,
    outbounds: supported.map((node) => v2rayOutbound(subscription, node))
  }
  return toBase64(JSON.stringify(config, null, 2))
}

/* ---------------------------------------------------------------- singbox */

function singboxTls(node: RenderNode) {
  if (!tlsEnabled(node)) return undefined
  const serverName = node.sni ?? node.host
  return {
    enabled: true,
    ...(serverName ? { server_name: serverName } : {}),
    ...(node.alpn?.length ? { alpn: node.alpn } : {}),
    ...(tlsInsecure(node) ? { insecure: true } : {}),
    ...(realityEnabled(node)
      ? {
          reality: {
            enabled: true,
            public_key: node.realityPublicKey,
            short_id: node.realityShortId ?? ''
          },
          // REALITY 客户端必须开 uTLS，否则内核报 uTLS is required by reality client
          utls: { enabled: true, fingerprint: 'chrome' }
        }
      : {})
  }
}

function singboxTransport(node: RenderNode) {
  const transport = transportOf(node)
  if (transport === 'ws') {
    return {
      type: 'ws',
      path: node.path ?? '/',
      ...(node.hostHeader ? { headers: { Host: node.hostHeader } } : {})
    }
  }
  if (transport === 'grpc') {
    return { type: 'grpc', service_name: node.path ?? 'grpc' }
  }
  if (transport === 'http') {
    return {
      type: 'http',
      path: node.path ?? '/',
      ...(node.hostHeader ? { host: [node.hostHeader] } : {})
    }
  }
  return undefined
}

function singboxOutbound(subscription: RenderSubscription, node: RenderNode) {
  const common = {
    tag: displayName(node),
    server: node.host,
    server_port: node.port,
    ...(singboxTransport(node) ? { transport: singboxTransport(node) } : {}),
    ...(singboxTls(node) ? { tls: singboxTls(node) } : {})
  }

  switch (node.protocol) {
    case 'vless':
      return {
        ...common,
        type: 'vless',
        uuid: nodeUuid(subscription.token, node.id),
        ...(node.flow ? { flow: node.flow } : {})
      }
    case 'vmess':
      return {
        ...common,
        type: 'vmess',
        uuid: nodeUuid(subscription.token, node.id),
        security: 'auto',
        alter_id: 0
      }
    case 'trojan':
      return {
        ...common,
        type: 'trojan',
        password: nodePassword(subscription.token, node.id)
      }
    case 'shadowsocks':
      return {
        ...common,
        type: 'shadowsocks',
        method: node.method ?? 'aes-256-gcm',
        password: nodePassword(subscription.token, node.id)
      }
    case 'hysteria2':
      return {
        ...common,
        type: 'hysteria2',
        password: nodePassword(subscription.token, node.id)
      }
    case 'tuic':
      return {
        ...common,
        type: 'tuic',
        uuid: nodeUuid(subscription.token, node.id),
        password: nodePassword(subscription.token, node.id)
      }
    default:
      return {
        ...common,
        type: 'trojan',
        password: nodePassword(subscription.token, node.id)
      }
  }
}

function renderSingbox(subscription: RenderSubscription, nodes: RenderNode[]): string {
  const outbounds = nodes.map((node) => singboxOutbound(subscription, node))
  const tags = nodes.map(displayName)

  const config = {
    log: { level: 'info', timestamp: true },
    dns: {
      // sing-box 1.12 起旧的 {tag, address} 写法已移除，必须用带 type 的新格式
      servers: [{ type: 'https', tag: 'dns-remote', server: '1.1.1.1' }],
      final: 'dns-remote'
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: 2080
      }
    ],
    outbounds: [
      {
        type: 'selector',
        tag: MAIN_GROUP,
        outbounds: [AUTO_GROUP, ...tags, 'direct'],
        default: AUTO_GROUP
      },
      {
        // url-test 至少要有一个成员，空订阅时退回 direct
        type: 'urltest',
        tag: AUTO_GROUP,
        outbounds: tags.length ? tags : ['direct'],
        url: HEALTH_CHECK_URL,
        interval: '5m',
        tolerance: 50
      },
      ...singboxServiceOutbounds(),
      ...outbounds,
      { type: 'direct', tag: 'direct' }
    ],
    route: {
      rules: singboxRules(),
      final: MAIN_GROUP,
      auto_detect_interface: true
    }
  }

  return `${JSON.stringify(config, null, 2)}\n`
}

/* ------------------------------------------------------------------ entry */

export function render(
  subscription: RenderSubscription,
  nodes: RenderNode[],
  format: SubscriptionFormat
): string {
  const list = usableNodes(nodes)
  switch (format) {
    case 'v2ray':
      return renderV2ray(subscription, list)
    case 'singbox':
      return renderSingbox(subscription, list)
    case 'clash':
    default:
      return renderClash(subscription, list)
  }
}

/** 订阅输出统一 text/plain：客户端只认内容，不认 mime */
export function contentTypeFor() {
  return 'text/plain; charset=utf-8'
}
