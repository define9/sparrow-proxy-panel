import { nodePassword, nodeUuid } from '@/lib/subscription/credentials'

/**
 * 入站用户。
 *
 * 内核配置里用的凭据必须和订阅下发给客户端的完全一致，
 * 所以两边都走 credentials.ts 的同一套派生。
 */
export interface InboundSubscriber {
  /** 内核用来标记用户的名字（一般是邮箱，同邮箱多订阅时带 #uid 后缀） */
  email: string
  /** 订阅 token，凭据靠它派生 */
  token: string
}

/** 节点上跟协议相关的参数 */
export interface InboundNode {
  id: string
  protocol: string
  flow?: string | null
}

/**
 * 生成 sing-box 的 inbound users。
 *
 * sing-box 的 users 结构按协议不同，能识别的字段也不同，多余的字段会被内核
 * 直接拒绝（报 "unknown field"），配置应用失败、Agent 会一直保留旧配置。
 * 所以这里只拼内核认识的字段：
 *
 *   vless        → name / uuid / flow
 *   vmess        → name / uuid
 *   trojan       → name / password
 *   shadowsocks  → name / password（加密方法在 inbound 顶层的 method）
 *   hysteria2    → name / password
 *   tuic         → name / uuid / password
 */
export function inboundUsers(node: InboundNode, subscribers: InboundSubscriber[]) {
  return subscribers.map((sub) => {
    const name = sub.email
    switch (node.protocol) {
      case 'vless':
        return {
          name,
          uuid: nodeUuid(sub.token, node.id),
          ...(node.flow ? { flow: node.flow } : {})
        }
      case 'vmess':
        return { name, uuid: nodeUuid(sub.token, node.id) }
      case 'trojan':
      case 'hysteria2':
      case 'shadowsocks':
        return { name, password: nodePassword(sub.token, node.id) }
      case 'tuic':
        return {
          name,
          uuid: nodeUuid(sub.token, node.id),
          password: nodePassword(sub.token, node.id)
        }
      default:
        return { name }
    }
  })
}
