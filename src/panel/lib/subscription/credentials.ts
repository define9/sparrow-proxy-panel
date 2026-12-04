/**
 * 订阅凭据派生。
 *
 * 同一订阅 + 同一节点永远得到同一个 uuid / password，规则是纯函数、无 IO。
 *
 * 为什么单独抽一个模块：面板下发内核配置（入站 users）和渲染订阅配置
 * （客户端 outbound）必须用**同一套**算法，否则客户端拿到的凭据在节点上
 * 会被内核拒绝。两个方向都在这里取，避免以后改一边忘了另一边。
 */

/** 与内核无关的确定性 uuid：同一订阅 + 同一节点永远得到同一个 id */
export function nodeUuid(subscriptionToken: string, nodeId: string) {
  const source = `${subscriptionToken}:${nodeId}`
  const bytes = new Uint8Array(16)
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i)
    h1 = (h1 ^ code) * 0x01000193
    h2 = (h2 + code * (i + 7)) * 0x85ebca6b
  }
  for (let i = 0; i < 16; i += 1) {
    h1 = (h1 ^ (h1 >>> 13)) * 0x5bd1e995
    h2 = (h2 ^ (h2 >>> 15)) * 0x27d4eb2f
    bytes[i] = (h1 ^ h2 ^ (i * 31)) & 0xff
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join(
    '-'
  )
}

/** 密码型协议的凭据：取 uuid 的前 24 位十六进制 */
export function nodePassword(subscriptionToken: string, nodeId: string) {
  return nodeUuid(subscriptionToken, nodeId).replace(/-/g, '').slice(0, 24)
}
