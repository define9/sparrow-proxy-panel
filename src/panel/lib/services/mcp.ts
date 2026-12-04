import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm'
import { db } from '@/lib/db'
import { mcpTokens, roles, settings, users } from '@/lib/db/schema'
import { ApiError } from '@/lib/api/response'
import { writeAudit, type AuditContext } from '@/lib/api/audit'
import { parseJson } from '@/lib/api/admin-ops'
import type { McpSettingsDto, McpTokenCreatedDto, McpTokenDto } from '@/lib/api/types'
import { MCP_SCOPES, type McpScope } from '@/lib/api/types'
import { intersectPermissions } from '@/lib/mcp/permissions'

/**
 * MCP 运营凭据服务层。
 *
 * 与 PAT（spx_）刻意分开：
 * - 前缀 spm_，独立表 mcp_tokens；
 * - scopes 是「权限点」而不是只读 scope，实际权限 = scopes ∩ 角色 permissions；
 * - 只允许 MCP_SCOPES 白名单，插件安装 / 角色 / 设置写一律不给。
 */

const MCP_SETTINGS_KEY = 'mcp'
const LAST_USED_THROTTLE_MS = 60_000

type TokenRow = typeof mcpTokens.$inferSelect

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function toToken(row: TokenRow): McpTokenDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.tokenPrefix,
    scopes: row.scopes,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null
  }
}

/* --------------------------------- 设置开关 -------------------------------- */

export async function getMcpSettings(): Promise<McpSettingsDto> {
  const [row] = await db.select().from(settings).where(eq(settings.key, MCP_SETTINGS_KEY)).limit(1)
  const stored = parseJson<Partial<McpSettingsDto>>(row?.value)
  return { enabled: stored?.enabled === true }
}

export async function updateMcpSettings(
  actor: AuditContext,
  patch: Partial<McpSettingsDto>
): Promise<McpSettingsDto> {
  const current = await getMcpSettings()
  const next: McpSettingsDto = { enabled: patch.enabled ?? current.enabled }

  await db
    .insert(settings)
    .values({ key: MCP_SETTINGS_KEY, value: JSON.stringify(next), updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: JSON.stringify(next), updatedAt: new Date() }
    })

  await writeAudit(actor, {
    action: 'setting.update',
    targetType: 'settings',
    targetId: MCP_SETTINGS_KEY,
    message: `更新 MCP 设置：${next.enabled ? '启用' : '停用'}`
  })

  return next
}

/* --------------------------------- Token --------------------------------- */

export async function listMcpTokens(): Promise<McpTokenDto[]> {
  const rows = await db.select().from(mcpTokens).orderBy(desc(mcpTokens.createdAt))
  return rows.map(toToken)
}

export interface CreateMcpTokenInput {
  name: string
  scopes?: string[]
  expiresInDays?: number | null
}

function assertScopes(scopes: string[]): McpScope[] {
  const invalid = scopes.filter((scope) => !(MCP_SCOPES as readonly string[]).includes(scope))
  if (invalid.length > 0) {
    throw new ApiError(422, 'VALIDATION_FAILED', `不支持的权限点：${invalid.join(', ')}`, {
      field: 'scopes'
    })
  }
  return scopes as McpScope[]
}

export async function createMcpToken(
  actor: AuditContext,
  input: CreateMcpTokenInput
): Promise<McpTokenCreatedDto> {
  if (!actor.id) throw new ApiError(401, 'AUTH_REQUIRED', '请先登录')
  const scopes = assertScopes(input.scopes ?? [])

  const token = `spm_${randomBytes(24).toString('hex')}`
  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 86_400_000)
      : null

  const [row] = await db
    .insert(mcpTokens)
    .values({
      userId: actor.id,
      name: input.name,
      tokenPrefix: `${token.slice(0, 16)}…`,
      tokenHash: sha256(token),
      scopes,
      expiresAt
    })
    .returning()

  await writeAudit(actor, {
    action: 'mcp.token.create',
    targetType: 'mcp_token',
    targetId: row.id,
    message: `创建 MCP Token「${row.name}」（${scopes.length} 个权限点）`,
    meta: { scopes }
  })

  return { ...toToken(row), token }
}

export async function revokeMcpToken(actor: AuditContext, id: string): Promise<void> {
  const [row] = await db
    .update(mcpTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpTokens.id, id), isNull(mcpTokens.revokedAt)))
    .returning()

  if (!row) return

  await writeAudit(actor, {
    action: 'mcp.token.revoke',
    targetType: 'mcp_token',
    targetId: id,
    message: `吊销 MCP Token「${row.name}」`,
    level: 'warn'
  })
}

/* --------------------------------- 鉴权 ---------------------------------- */

export interface McpAccessContext {
  tokenId: string
  tokenName: string
  /** token 声明的权限点 */
  scopes: string[]
  /** token scopes ∩ 角色权限（'*' 视为全量），工具只认这个 */
  permissions: string[]
  session: {
    sessionId: string
    user: { id: string; email: string; username: string; role: string; status: string; balance: string }
    permissions: string[]
  }
}

/**
 * 校验 MCP Bearer token → 返回与 getSession() 同形状的上下文。
 * token 不存在 / 已吊销 / 已过期 / 用户非 active 一律返回 null（调用方统一 401）。
 */
export async function resolveMcpToken(rawToken: string): Promise<McpAccessContext | null> {
  const now = new Date()
  const rows = await db
    .select({
      tokenId: mcpTokens.id,
      tokenName: mcpTokens.name,
      scopes: mcpTokens.scopes,
      lastUsedAt: mcpTokens.lastUsedAt,
      userId: users.id,
      email: users.email,
      username: users.username,
      roleCode: users.roleCode,
      status: users.status,
      balance: users.balance,
      rolePermissions: roles.permissions
    })
    .from(mcpTokens)
    .innerJoin(users, eq(users.id, mcpTokens.userId))
    .leftJoin(roles, eq(roles.code, users.roleCode))
    .where(
      and(
        eq(mcpTokens.tokenHash, sha256(rawToken)),
        isNull(mcpTokens.revokedAt),
        or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now))
      )
    )
    .limit(1)

  const row = rows[0]
  if (!row || row.status !== 'active') return null

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS) {
    try {
      await db.update(mcpTokens).set({ lastUsedAt: now }).where(eq(mcpTokens.id, row.tokenId))
    } catch (error) {
      console.error('[mcp] failed to update token last_used_at', error)
    }
  }

  const granted = row.rolePermissions ?? []
  const scopes = row.scopes ?? []
  const permissions = intersectPermissions(scopes, granted)

  return {
    tokenId: row.tokenId,
    tokenName: row.tokenName,
    scopes,
    permissions,
    session: {
      sessionId: row.tokenId,
      user: {
        id: row.userId,
        email: row.email,
        username: row.username,
        role: row.roleCode,
        status: row.status,
        balance: row.balance
      },
      permissions
    }
  }
}
