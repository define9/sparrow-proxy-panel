import 'server-only'
import { z } from 'zod'
import type { McpServer, ServerContext } from '@modelcontextprotocol/server'
import { ApiError } from '@/lib/api/response'
import { writeAudit, type AuditEntry } from '@/lib/api/audit'

/**
 * MCP 工具统一包装：鉴权 → 权限点 → 业务 service → 审计 → 结果映射。
 *
 * 工具不直接碰数据库，只调 lib/services；权限点来自 token scopes ∩ 角色权限，
 * 由 lib/services/mcp.ts#resolveMcpToken 算好塞进 AuthInfo.extra。
 */

/** withMcpAuth 写进 req.auth 的附加信息 */
export interface McpAuthExtra {
  tokenId: string
  tokenName: string
  userId: string
  email: string
  permissions: string[]
}

export interface McpToolContext {
  tokenId: string
  tokenName: string
  userId: string
  email: string
}

export interface McpToolResultContext {
  auth: McpToolContext
  permissions: string[]
}

type AnyObjectSchema = z.ZodObject<z.ZodRawShape>

export interface McpToolDefinition<S extends AnyObjectSchema, R> {
  name: string
  title: string
  description: string
  /** 需要的权限点；不传表示只要 token 有效即可 */
  permission?: string
  inputSchema: S
  /** 破坏性操作：必须显式 confirm: true，审计记 warn */
  destructive?: boolean
  /** 写操作审计；不传表示不写（读操作），或由 service 自己写（如 user.update） */
  audit?: (args: z.output<S>, result: R, ctx: McpToolResultContext) => AuditEntry | null
  run: (args: z.output<S>, ctx: McpToolResultContext) => Promise<R>
}

function readAuthExtra(ctx: ServerContext): McpAuthExtra | null {
  // withMcpAuth 把 AuthInfo 挂在原始 Request 上，mcp-handler 再透传到工具上下文
  const req = ctx.http?.req as (Request & { auth?: { extra?: unknown } }) | undefined
  const extra = req?.auth?.extra as Partial<McpAuthExtra> | undefined
  if (!extra?.tokenId || !extra.userId) return null
  return {
    tokenId: extra.tokenId,
    tokenName: extra.tokenName ?? '',
    userId: extra.userId,
    email: extra.email ?? '',
    permissions: Array.isArray(extra.permissions) ? extra.permissions : []
  }
}

function textResult(payload: unknown, isError = false) {
  return {
    isError,
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }]
  }
}

function errorPayload(error: unknown) {
  if (error instanceof ApiError) {
    return { code: error.code, message: error.message, data: error.data ?? {} }
  }
  if (error instanceof z.ZodError) {
    const first = error.issues[0]
    return {
      code: 'VALIDATION_FAILED',
      message: first?.message ?? '参数不合法',
      data: { path: first?.path?.join('.') ?? '' }
    }
  }
  console.error('[mcp] tool failed', error)
  return { code: 'INTERNAL_ERROR', message: '工具执行失败', data: {} }
}

/**
 * 注册一个工具。返回值是 CallToolResult，业务异常统一转成 isError + {code,message}，
 * 让 Agent 能读到可判定的错误码而不是 500 文本。
 */
export function defineTool<S extends AnyObjectSchema, R>(
  server: McpServer,
  def: McpToolDefinition<S, R>
) {
  const inputSchema = def.inputSchema.extend({
    confirm: z
      .boolean()
      .optional()
      .describe('破坏性操作必须显式传 true；非破坏性工具忽略此字段')
  })

  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema,
      annotations: {
        readOnlyHint: !def.audit && !def.destructive,
        destructiveHint: Boolean(def.destructive)
      }
    },
    async (raw, ctx) => {
      try {
        const auth = readAuthExtra(ctx)
        if (!auth) throw new ApiError(401, 'MCP_AUTH_REQUIRED', 'MCP 凭据无效，请重新配置 Token')

        if (def.permission && !auth.permissions.includes(def.permission)) {
          throw new ApiError(403, 'PERM_DENIED', `当前 Token 缺少权限点 ${def.permission}`, {
            permission: def.permission
          })
        }

        const { confirm, ...args } = raw as z.output<S> & { confirm?: boolean }
        if (def.destructive && confirm !== true) {
          throw new ApiError(
            422,
            'MCP_CONFIRM_REQUIRED',
            `「${def.title}」是破坏性操作，请显式传 confirm: true 后再调用`
          )
        }

        const toolCtx: McpToolResultContext = {
          auth: {
            tokenId: auth.tokenId,
            tokenName: auth.tokenName,
            userId: auth.userId,
            email: auth.email
          },
          permissions: auth.permissions
        }

        const result = await def.run(args as z.output<S>, toolCtx)

        if (def.audit) {
          const entry = def.audit(args as z.output<S>, result, toolCtx)
          if (entry) {
            await writeAudit(
              { id: auth.userId, label: auth.email },
              {
                ...entry,
                meta: {
                  ...(entry.meta ?? {}),
                  via: 'mcp',
                  tokenId: auth.tokenId,
                  tokenName: auth.tokenName,
                  tool: def.name
                }
              }
            )
          }
        }

        return textResult({ ok: true, data: result })
      } catch (error) {
        return textResult({ ok: false, error: errorPayload(error) }, true)
      }
    }
  )
}
