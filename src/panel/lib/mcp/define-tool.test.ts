import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

vi.mock('@/lib/api/audit', () => ({
  writeAudit: vi.fn(async () => undefined)
}))

import { writeAudit } from '@/lib/api/audit'
import { ApiError } from '@/lib/api/response'
import { defineTool, type McpAuthExtra } from './define-tool'

/**
 * defineTool 是 MCP 写操作的唯一入口：鉴权、权限点、confirm、审计、错误映射都在这里。
 * 这些用例不需要数据库——service 调用由 stub 的 run 替代。
 */

type Handler = (args: unknown, ctx: unknown) => Promise<{
  isError?: boolean
  content: { type: string; text: string }[]
}>

function fakeServer() {
  const handlers = new Map<string, { config: Record<string, unknown>; handler: Handler }>()
  const server = {
    registerTool: (name: string, config: Record<string, unknown>, handler: Handler) => {
      handlers.set(name, { config, handler })
      return {}
    }
  }
  return { server, handlers }
}

function context(extra: Partial<McpAuthExtra> | null) {
  const req = new Request('http://localhost/api/v1/mcp')
  if (extra) {
    Object.assign(req, {
      auth: {
        token: 'spm_test',
        clientId: 'test',
        scopes: [],
        extra: { tokenId: 'tok_1', tokenName: 'laptop', userId: 'usr_1', email: 'a@b.c', permissions: [], ...extra }
      }
    })
  }
  return { http: { req } }
}

function payload(result: { content: { text: string }[] }) {
  return JSON.parse(result.content[0].text)
}

const base = {
  name: 'coupon_delete',
  title: '删除优惠券',
  description: '删除',
  inputSchema: z.object({ id: z.string() })
}

describe('defineTool', () => {
  beforeEach(() => {
    vi.mocked(writeAudit).mockClear()
  })

  it('没有 auth 时返回 401 MCP_AUTH_REQUIRED', async () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, { ...base, run: async () => ({ id: 'x' }) })

    const result = await handlers.get(base.name)!.handler({ id: 'x' }, context(null))

    expect(result.isError).toBe(true)
    expect(payload(result).error.code).toBe('MCP_AUTH_REQUIRED')
  })

  it('缺少权限点时返回 403 并指出缺哪一项', async () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, {
      ...base,
      permission: 'admin:coupon:write',
      run: async () => ({ id: 'x' })
    })

    const result = await handlers
      .get(base.name)!
      .handler({ id: 'x' }, context({ permissions: ['admin:coupon:read'] }))

    expect(result.isError).toBe(true)
    expect(payload(result).error).toMatchObject({
      code: 'PERM_DENIED',
      data: { permission: 'admin:coupon:write' }
    })
  })

  it('破坏性操作不带 confirm 时返回 422，且不执行 run', async () => {
    const { server, handlers } = fakeServer()
    const run = vi.fn(async () => ({ id: 'x' }))
    defineTool(server as never, { ...base, destructive: true, run })

    const result = await handlers
      .get(base.name)!
      .handler({ id: 'x' }, context({ permissions: ['admin:coupon:write'] }))

    expect(result.isError).toBe(true)
    expect(payload(result).error.code).toBe('MCP_CONFIRM_REQUIRED')
    expect(run).not.toHaveBeenCalled()
  })

  it('confirm: true 时执行，并把 via/tokenId/tool 写进审计 meta', async () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, {
      ...base,
      destructive: true,
      run: async ({ id }) => ({ id }),
      audit: (_args, result) => ({
        action: 'coupon.delete',
        targetType: 'coupon',
        targetId: result.id,
        level: 'warn'
      })
    })

    const result = await handlers
      .get(base.name)!
      .handler({ id: 'c_1', confirm: true }, context({ permissions: ['admin:coupon:write'] }))

    expect(result.isError).toBe(false)
    expect(payload(result)).toEqual({ ok: true, data: { id: 'c_1' } })

    expect(writeAudit).toHaveBeenCalledTimes(1)
    const entry = vi.mocked(writeAudit).mock.calls[0][1]
    expect(entry).toMatchObject({
      action: 'coupon.delete',
      targetId: 'c_1',
      level: 'warn',
      meta: { via: 'mcp', tokenId: 'tok_1', tokenName: 'laptop', tool: 'coupon_delete' }
    })
  })

  it('service 抛 ApiError 时保留业务错误码', async () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, {
      ...base,
      run: async () => {
        throw new ApiError(409, 'COUPON_CODE_TAKEN', '该优惠券码已存在')
      }
    })

    const result = await handlers.get(base.name)!.handler({ id: 'x' }, context({}))

    expect(result.isError).toBe(true)
    expect(payload(result).error).toMatchObject({ code: 'COUPON_CODE_TAKEN', message: '该优惠券码已存在' })
  })

  it('只读工具不写审计', async () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, { ...base, run: async () => ({ id: 'x' }) })

    await handlers.get(base.name)!.handler({ id: 'x' }, context({}))

    expect(writeAudit).not.toHaveBeenCalled()
  })

  it('注册时把 confirm 兜底写进 inputSchema 并标记 annotations', () => {
    const { server, handlers } = fakeServer()
    defineTool(server as never, { ...base, destructive: true, run: async () => ({ id: 'x' }) })

    const { config } = handlers.get(base.name)!
    const schema = config.inputSchema as z.ZodObject<z.ZodRawShape>
    expect(schema.safeParse({ id: 'x' }).success).toBe(true)
    expect(config.annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false })
  })
})
