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
