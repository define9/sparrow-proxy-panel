import { describe, expect, it } from 'vitest'
import { type RenderNode, type RenderSubscription, render } from './render'

const subscription: RenderSubscription = { token: 'tok-test', name: '测试订阅' }

const node: RenderNode = {
  id: 'n1',
  name: '韩国-01',
  protocol: 'vless',
  host: '150.109.83.197',
  port: 443,
  network: 'tcp',
  tlsMode: 'tls'
}

function clashLines(): string[] {
  return render(subscription, [node], 'clash').split('\n')
}

describe('clash 渲染', () => {
  it('规则行的策略名不带引号', () => {
    // 曾经的 bug：写成 MATCH,"节点选择"，YAML 把整行当普通标量解析，
    // 引号成了策略名的一部分，Clash 内核报 proxy ["节点选择"] not found。
    const lines = clashLines()
    expect(lines).toContain('  - MATCH,节点选择')
    expect(lines.some((line) => line.includes('MATCH,"'))).toBe(false)
  })

  it('规则引用的分组存在于 proxy-groups 里', () => {
    const lines = clashLines()
    const rule = lines.find((line) => line.trimStart().startsWith('- MATCH,'))
    expect(rule).toBeDefined()
    const target = rule!.slice(rule!.indexOf('MATCH,') + 'MATCH,'.length).trim()
    expect(lines).toContain(`  - name: "${target}"`)
  })

  it('分组里的成员都来自 proxies', () => {
    const text = render(subscription, [node], 'clash')
    expect(text).toContain('- name: "韩国-01"')
    expect(text).toContain('proxies: ["韩国-01", "DIRECT"]')
  })

  it('没有可用节点时给出空 proxies 与仍合法的规则', () => {
    const text = render(subscription, [], 'clash')
    expect(text).toContain('  []')
    expect(text).toContain('  - MATCH,节点选择')
  })
})

function baseNode(overrides: Partial<RenderNode> = {}): RenderNode {
  return { id: 'n1', name: '节点', protocol: 'vless', host: '1.2.3.4', port: 443, ...overrides }
}

function singboxOutboundOf(node: RenderNode) {
  const config = JSON.parse(render(subscription, [node], 'singbox')) as {
    outbounds: Array<Record<string, unknown>>
  }
  return config.outbounds.find((item) => item.type === node.protocol)!
}

describe('协议能力矩阵收口（订阅侧）', () => {
  it('shadowsocks 出站不带 tls / transport', () => {
    // 曾经的面板 bug：singboxTls 对所有协议一律加 tls，
    // shadowsocks 的 outbound 结构里没有 tls 字段，内核直接报 unknown field。
    const outbound = singboxOutboundOf(
      baseNode({ protocol: 'shadowsocks', network: 'ws', tlsMode: 'tls', sni: 'a.com' })
    )
    expect(outbound.type).toBe('shadowsocks')
    expect(outbound.tls).toBeUndefined()
    expect(outbound.transport).toBeUndefined()
    expect(outbound.method).toBe('aes-256-gcm')
  })

  it('QUIC 系出站强制带 tls、不带 transport', () => {
    for (const protocol of ['hysteria2', 'tuic']) {
      const outbound = singboxOutboundOf(baseNode({ protocol, network: 'ws', tlsMode: 'none' }))
      expect(outbound.transport).toBeUndefined()
      expect((outbound.tls as { enabled: boolean }).enabled).toBe(true)
    }
  })

  it('tuic 上的 reality 退到 tls（内核不支持）', () => {
    const outbound = singboxOutboundOf(
      baseNode({
        protocol: 'tuic',
        tlsMode: 'reality',
        realityPublicKey: 'pub',
        realityShortId: 'ab'
      })
    )
    const tls = outbound.tls as Record<string, unknown>
    expect(tls.reality).toBeUndefined()
    expect(tls.enabled).toBe(true)
  })

  it('REALITY 出站带 reality + utls（内核要求 uTLS 必须开）', () => {
    const outbound = singboxOutboundOf(
      baseNode({
        protocol: 'vless',
        network: 'ws',
        path: '/x',
        tlsMode: 'reality',
        sni: 'www.cloudflare.com',
        realityPublicKey: 'pub',
        realityShortId: 'ab12'
      })
    )
    const tls = outbound.tls as Record<string, unknown>
    expect(tls).toMatchObject({
      enabled: true,
      server_name: 'www.cloudflare.com',
      reality: { enabled: true, public_key: 'pub', short_id: 'ab12' },
      utls: { enabled: true, fingerprint: 'chrome' }
    })
    expect(outbound.transport).toMatchObject({ type: 'ws', path: '/x' })
  })

  it('kcp / quic 传输层退到 tcp（内核里不存在）', () => {
    const outbound = singboxOutboundOf(baseNode({ network: 'kcp', tlsMode: 'none' }))
    expect(outbound.transport).toBeUndefined()
  })

  it('没绑证书的 TLS 节点，订阅里跳过证书校验', () => {
    // 服务端此时走内核自签（insecure: true），客户端不跳过就握不上。
    const outbound = singboxOutboundOf(baseNode({ tlsMode: 'tls' }))
    expect((outbound.tls as Record<string, unknown>).insecure).toBe(true)
  })

  it('绑了证书的 TLS 节点不跳过校验', () => {
    const outbound = singboxOutboundOf(baseNode({ tlsMode: 'tls', certificateId: 'cert-1' }))
    expect((outbound.tls as Record<string, unknown>).insecure).toBeUndefined()
  })
})

describe('clash 侧同样收口', () => {
  function clashProxyOf(node: RenderNode): string {
    const lines = render(subscription, [node], 'clash').split('\n')
    const start = lines.findIndex((line) => line.startsWith('  - name:'))
    const end = lines.findIndex((line, index) => index > start && line.startsWith('  - name:'))
    return lines.slice(start, end === -1 ? undefined : end).join('\n')
  }

  it('shadowsocks 不带 tls / network', () => {
    const proxy = clashProxyOf(baseNode({ protocol: 'shadowsocks', network: 'ws', tlsMode: 'tls' }))
    expect(proxy).not.toContain('tls: true')
    expect(proxy).not.toContain('network:')
  })

  it('tuic 上的 reality 退到 tls，且不带 reality-opts', () => {
    const proxy = clashProxyOf(
      baseNode({ protocol: 'tuic', tlsMode: 'reality', realityPublicKey: 'pub' })
    )
    expect(proxy).toContain('tls: true')
    expect(proxy).not.toContain('reality-opts')
  })

  it('没绑证书时带 skip-cert-verify', () => {
    expect(clashProxyOf(baseNode({ tlsMode: 'tls' }))).toContain('skip-cert-verify: true')
    expect(clashProxyOf(baseNode({ tlsMode: 'tls', certificateId: 'cert-1' }))).not.toContain(
      'skip-cert-verify'
    )
  })
})

describe('v2ray 侧同样收口', () => {
  function streamOf(node: RenderNode): Record<string, unknown> {
    const decoded = Buffer.from(render(subscription, [node], 'v2ray'), 'base64').toString('utf8')
    const config = JSON.parse(decoded) as {
      outbounds: Array<{ streamSettings: Record<string, unknown> }>
    }
    return config.outbounds[0]!.streamSettings
  }

  it('shadowsocks 的 security 为 none、network 为 tcp', () => {
    const stream = streamOf(baseNode({ protocol: 'shadowsocks', network: 'ws', tlsMode: 'tls' }))
    expect(stream.security).toBe('none')
    expect(stream.network).toBe('tcp')
    expect(stream.tlsSettings).toBeUndefined()
  })

  it('没绑证书时 allowInsecure 为 true', () => {
    expect(streamOf(baseNode({ tlsMode: 'tls' })).tlsSettings).toMatchObject({
      allowInsecure: true
    })
    expect(streamOf(baseNode({ tlsMode: 'tls', certificateId: 'c' })).tlsSettings).toMatchObject({
      allowInsecure: false
    })
  })
})
