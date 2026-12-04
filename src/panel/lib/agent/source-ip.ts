/**
 * 来源 IP 规范化：把反向代理写进来的 x-forwarded-for / x-real-ip
 * 变成一个可作为「对外接入地址」使用的 IP。
 *
 * 场景：节点创建时「对外域名」留空，Agent 注册时用它的来源 IP 自动回填 host。
 * 只有公网可路由地址才有意义 —— 内网地址写进 host 会让订阅里的节点连不上，
 * 所以私网/回环/链路本地一律返回 undefined（节点保持「待接入」状态）。
 */

/** IPv4 保留网段（不含公网可路由地址） */
const IPV4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8], // 本网络
  ['10.0.0.0', 8], // 私有
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // 回环
  ['169.254.0.0', 16], // 链路本地
  ['172.16.0.0', 12], // 私有
  ['192.0.0.0', 24], // IETF 协议分配
  ['192.0.2.0', 24], // 文档
  ['192.168.0.0', 16], // 私有
  ['198.18.0.0', 15], // 基准测试
  ['198.51.100.0', 24], // 文档
  ['203.0.113.0', 24], // 文档
  ['224.0.0.0', 4], // 组播
  ['240.0.0.0', 4] // 保留
]

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    value = value * 256 + n
  }
  return value
}

function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip)
  if (value === null) return true
  return IPV4_BLOCKED.some(([base, bits]) => {
    const baseValue = ipv4ToInt(base)
    if (baseValue === null) return false
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    return (value & mask) === (baseValue & mask)
  })
}

function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  // fe80::/10 链路本地
  if (/^fe[89ab]/.test(lower)) return true
  // fc00::/7 唯一本地地址
  if (/^f[cd]/.test(lower)) return true
  // ff00::/8 组播
  if (lower.startsWith('ff')) return true
  // ::ffff:a.b.c.d（IPv4 映射）按 IPv4 规则判断
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower)
  if (mapped) return isBlockedIpv4(mapped[1])
  return false
}

/**
 * 规范化来源 IP；不是可用的公网地址时返回 undefined。
 * 例：'1.2.3.4, 5.6.7.8' → '1.2.3.4'；'[::1]' → undefined；'10.0.0.5' → undefined
 */
export function normalizePublicIp(raw?: string | null): string | undefined {
  if (!raw) return undefined

  let value = raw.trim()
  if (!value) return undefined

  // x-forwarded-for 可能是逗号分隔的列表，取第一段
  value = value.split(',')[0].trim()
  if (!value) return undefined

  // IPv4 带端口（1.2.3.4:443）
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) {
    value = value.slice(0, value.lastIndexOf(':'))
  }

  // IPv6 带方括号（[2001:db8::1]:443）
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    if (end === -1) return undefined
    value = value.slice(1, end)
  } else if (value.includes(':')) {
    // 裸 IPv6 后面跟端口的情况很难区分，这里只接受纯 IPv6（不含 %zone）
    if (value.includes('%')) return undefined
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    return isBlockedIpv4(value) ? undefined : value
  }

  // IPv4 映射的 IPv6（::ffff:a.b.c.d）：按 IPv4 规则判断，但保留原样返回
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value.toLowerCase())
  if (mapped) {
    return isBlockedIpv4(mapped[1]) ? undefined : value.toLowerCase()
  }

  if (/^[0-9a-f:]+$/i.test(value) && value.includes(':')) {
    // 基本形态校验：至少两段十六进制，且只出现一次 '::'
    if ((value.match(/::/g) ?? []).length > 1) return undefined
    return isBlockedIpv6(value) ? undefined : value
  }

  return undefined
}
