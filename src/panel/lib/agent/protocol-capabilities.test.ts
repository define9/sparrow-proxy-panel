import { describe, expect, it } from 'vitest'
import {
  availableNetworks,
  availableTlsModes,
  capabilityOf,
  describeCombinationError,
  normalizeNetwork,
  normalizeTlsMode,
  NODE_NETWORKS,
  NODE_PROTOCOLS,
  requiresTls,
  supportsReality,
  supportsTls,
  supportsTransport
} from './protocol-capabilities'

describe('协议能力矩阵', () => {
  it('覆盖全部协议', () => {
    expect(NODE_PROTOCOLS).toEqual(['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic'])
    for (const protocol of NODE_PROTOCOLS) {
      expect(capabilityOf(protocol)).not.toBeNull()
    }
    expect(capabilityOf('ssr')).toBeNull()
  })

  it('传输层只有内核真的支持的四个', () => {
    expect(NODE_NETWORKS).toEqual(['tcp', 'ws', 'grpc', 'http'])
  })

  it('shadowsocks 不支持 TLS / REALITY / 传输层', () => {
    expect(supportsTls('shadowsocks')).toBe(false)
    expect(supportsReality('shadowsocks')).toBe(false)
    expect(supportsTransport('shadowsocks')).toBe(false)
    expect(requiresTls('shadowsocks')).toBe(false)
  })

  it('QUIC 系协议必须 TLS，且不支持 REALITY / 传输层', () => {
    for (const protocol of ['hysteria2', 'tuic']) {
      expect(supportsTls(protocol)).toBe(true)
      expect(requiresTls(protocol)).toBe(true)
      expect(supportsReality(protocol)).toBe(false)
      expect(supportsTransport(protocol)).toBe(false)
    }
  })

  it('vless/vmess/trojan 三个能力全开', () => {
    for (const protocol of ['vless', 'vmess', 'trojan']) {
      expect(supportsTls(protocol)).toBe(true)
      expect(requiresTls(protocol)).toBe(false)
      expect(supportsReality(protocol)).toBe(true)
      expect(supportsTransport(protocol)).toBe(true)
    }
  })
})

describe('表单可选值', () => {
  it('shadowsocks 只能 tcp + 无 TLS', () => {
    expect(availableNetworks('shadowsocks')).toEqual(['tcp'])
    expect(availableTlsModes('shadowsocks')).toEqual(['none'])
  })

  it('QUIC 系只能 tcp + TLS', () => {
    expect(availableNetworks('hysteria2')).toEqual(['tcp'])
    expect(availableTlsModes('hysteria2')).toEqual(['tls'])
    expect(availableNetworks('tuic')).toEqual(['tcp'])
    expect(availableTlsModes('tuic')).toEqual(['tls'])
  })

  it('vless 给全量组合', () => {
    expect(availableNetworks('vless')).toEqual(['tcp', 'ws', 'grpc', 'http'])
    expect(availableTlsModes('vless')).toEqual(['none', 'tls', 'reality'])
  })
})

describe('历史数据收敛', () => {
  it('kcp/quic 退到 tcp', () => {
    expect(normalizeNetwork('vless', 'kcp')).toBe('tcp')
    expect(normalizeNetwork('vless', 'quic')).toBe('tcp')
    expect(normalizeNetwork('vless', 'ws')).toBe('ws')
    expect(normalizeNetwork('vless', null)).toBe('tcp')
  })

  it('不支持传输层的协议上的传输层退到 tcp', () => {
    expect(normalizeNetwork('shadowsocks', 'ws')).toBe('tcp')
    expect(normalizeNetwork('tuic', 'grpc')).toBe('tcp')
  })

  it('shadowsocks 上的 TLS 退到 none', () => {
    expect(normalizeTlsMode('shadowsocks', 'tls')).toBe('none')
    expect(normalizeTlsMode('shadowsocks', 'reality')).toBe('none')
  })

  it('QUIC 系强制 TLS', () => {
    expect(normalizeTlsMode('hysteria2', 'none')).toBe('tls')
    expect(normalizeTlsMode('tuic', 'reality')).toBe('tls')
  })

  it('不支持 REALITY 的协议上 reality 退到 tls', () => {
    expect(normalizeTlsMode('tuic', 'reality')).toBe('tls')
    expect(normalizeTlsMode('vless', 'reality')).toBe('reality')
  })
})

describe('组合校验', () => {
  it('合法组合返回 null', () => {
    expect(describeCombinationError('vless', 'ws', 'reality')).toBeNull()
    expect(describeCombinationError('vless', 'tcp', 'none')).toBeNull()
    expect(describeCombinationError('shadowsocks', 'tcp', 'none')).toBeNull()
    expect(describeCombinationError('tuic', 'tcp', 'tls')).toBeNull()
    expect(describeCombinationError('hysteria2', 'tcp', 'tls')).toBeNull()
    expect(describeCombinationError('trojan', 'grpc', 'tls')).toBeNull()
  })

  it('shadowsocks + TLS / 传输层 被拒', () => {
    expect(describeCombinationError('shadowsocks', 'tcp', 'tls')).toMatch(/不支持 TLS/)
    expect(describeCombinationError('shadowsocks', 'ws', 'none')).toMatch(/不支持传输层/)
  })

  it('QUIC 系缺 TLS / 带传输层 / 带 REALITY 被拒', () => {
    expect(describeCombinationError('hysteria2', 'tcp', 'none')).toMatch(/必须开启 TLS/)
    expect(describeCombinationError('tuic', 'ws', 'tls')).toMatch(/不支持传输层/)
    expect(describeCombinationError('tuic', 'tcp', 'reality')).toMatch(/不支持 REALITY/)
  })

  it('kcp / quic 被拒', () => {
    expect(describeCombinationError('vless', 'kcp', 'none')).toMatch(/不支持传输层 kcp/)
    expect(describeCombinationError('vless', 'quic', 'none')).toMatch(/不支持传输层 quic/)
  })

  it('未知协议 / 未知 TLS 模式被拒', () => {
    expect(describeCombinationError('ssr', 'tcp', 'none')).toMatch(/不支持的协议/)
    expect(describeCombinationError('vless', 'tcp', 'xtls')).toMatch(/不支持的 TLS 模式/)
  })
})
