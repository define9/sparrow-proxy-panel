import { ApiError, route } from '@/lib/api/response'
import { readBearerToken } from '@/lib/auth/token'
import { getMcpSettings, resolveMcpToken } from '@/lib/services/mcp'
import { mcpHandler } from '@/lib/mcp/server'
import { checkMcpRateLimit } from '@/lib/mcp/rate-limit'

/**
 * MCP 端点：`POST /api/v1/mcp`（无状态 Streamable HTTP）。
 *
 * 凭据是独立的 `spm_…` token（不是面板会话、也不是用户 PAT）：
 * 1. 系统设置里未开启 → 403 MCP_DISABLED；
 * 2. 缺 token / token 失效 → 401；
 * 3. 通过后把权限点塞进 req.auth.extra，工具层按权限点校验。
 */

export const dynamic = 'force-dynamic'

async function handleMcp(req: Request) {
  const settings = await getMcpSettings()
  if (!settings.enabled) {
    throw new ApiError(403, 'MCP_DISABLED', 'MCP 服务未启用，请先在「系统设置 → MCP」中开启')
  }

  const token = readBearerToken(req)
  if (!token) {
    throw new ApiError(401, 'MCP_AUTH_REQUIRED', '缺少 Authorization: Bearer spm_…')
  }

  const access = await resolveMcpToken(token)
  if (!access) {
    throw new ApiError(401, 'MCP_TOKEN_INVALID', 'MCP Token 无效、已吊销或已过期')
  }

  const limit = checkMcpRateLimit(access.tokenId)
  if (!limit.ok) {
    const retryAfter = Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))
    throw new ApiError(429, 'MCP_RATE_LIMITED', 'MCP 调用过于频繁，请稍后再试', {
      limit: limit.limit,
      retryAfter
    })
  }

  // mcp-handler 会把 req.auth 作为 AuthInfo 透传给工具
  ;(req as Request & { auth?: unknown }).auth = {
    token,
    clientId: access.tokenId,
    scopes: access.permissions,
    extra: {
      tokenId: access.tokenId,
      tokenName: access.tokenName,
      userId: access.session.user.id,
      email: access.session.user.email,
      permissions: access.permissions
    }
  }

  return mcpHandler(req)
}

export const POST = route(async (req: Request) => handleMcp(req))

/** 无状态模式不支持 SSE 会话；GET 交给 mcp-handler 统一回 405。 */
export const GET = route(async (req: Request) => handleMcp(req))
