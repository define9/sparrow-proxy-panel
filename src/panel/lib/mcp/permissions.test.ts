import { describe, expect, it } from 'vitest'
import { intersectPermissions } from './permissions'

describe('intersectPermissions', () => {
  it('取 scopes 与角色权限点的交集', () => {
    expect(
      intersectPermissions(
        ['admin:coupon:read', 'admin:coupon:write', 'admin:node:delete'],
        ['admin:coupon:read', 'admin:node:read']
      )
    ).toEqual(['admin:coupon:read'])
  })

  it('角色为 * 时 scopes 全量生效', () => {
    expect(intersectPermissions(['admin:coupon:write', 'admin:user:balance'], ['*'])).toEqual([
      'admin:coupon:write',
      'admin:user:balance'
    ])
  })

  it('角色被降权后，旧 Token 立即失去对应权限', () => {
    expect(intersectPermissions(['admin:plan:delete'], ['admin:plan:read'])).toEqual([])
  })
})
