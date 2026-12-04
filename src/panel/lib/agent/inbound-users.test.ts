import { describe, expect, it } from 'vitest'
import { nodePassword, nodeUuid } from '@/lib/subscription/credentials'
import { inboundUsers, type InboundNode } from './inbound-users'

const node: InboundNode = { id: 'node-1', protocol: 'vless' }
const subscribers = [{ email: 'user@example.com', token: 'tok-1' }]

describe('入站用户', () => {
  it('vless 只带 name / uuid（ sing-box 不认 email、uid）', () => {
    const [user] = inboundUsers(node, subscribers)
    expect(Object.keys(user).sort()).toEqual(['name', 'uuid'])
    expect(user.name).toBe('user@example.com')
    expect(user.uuid).toBe(nodeUuid('tok-1', 'node-1'))
  })

  it('flow 只有在节点配了 flow 时才出现', () => {
    const [withFlow] = inboundUsers({ ...node, flow: 'xtls-rprx-vision' }, subscribers)
    expect((withFlow as { flow?: string }).flow).toBe('xtls-rprx-vision')
    const [withoutFlow] = inboundUsers(node, subscribers)
    expect('flow' in withoutFlow).toBe(false)
  })

  it('vmess 只带 name / uuid', () => {
    const [user] = inboundUsers({ ...node, protocol: 'vmess' }, subscribers)
    expect(Object.keys(user).sort()).toEqual(['name', 'uuid'])
  })

  it('trojan / hysteria2 / shadowsocks 只带 name / password', () => {
    for (const protocol of ['trojan', 'hysteria2', 'shadowsocks']) {
      const [user] = inboundUsers({ ...node, protocol }, subscribers)
      expect(Object.keys(user).sort()).toEqual(['name', 'password'])
      expect(user.password).toBe(nodePassword('tok-1', 'node-1'))
    }
  })

  it('tuic 带 name / uuid / password', () => {
    const [user] = inboundUsers({ ...node, protocol: 'tuic' }, subscribers)
    expect(Object.keys(user).sort()).toEqual(['name', 'password', 'uuid'])
    expect(user.uuid).toBe(nodeUuid('tok-1', 'node-1'))
    expect(user.password).toBe(nodePassword('tok-1', 'node-1'))
  })

  it('不会带 email / uid 这类内核不认识的字段', () => {
    for (const protocol of ['vless', 'vmess', 'trojan', 'hysteria2', 'shadowsocks', 'tuic']) {
      for (const user of inboundUsers({ ...node, protocol }, subscribers)) {
        expect('email' in user).toBe(false)
        expect('uid' in user).toBe(false)
      }
    }
  })

  it('不同订阅拿到不同凭据', () => {
    const users = inboundUsers(node, [
      { email: 'a@example.com', token: 'tok-a' },
      { email: 'b@example.com', token: 'tok-b' }
    ])
    expect(users[0].uuid).not.toBe(users[1].uuid)
  })
})
