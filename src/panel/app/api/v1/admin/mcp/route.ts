import { clientIp, ok, readJson, route } from '@/lib/api/response'
import { mcpSettingsSchema } from '@/lib/api/schemas'
import { requireApiSession } from '@/lib/auth/guard'
import { getMcpSettings, listMcpTokens, updateMcpSettings } from '@/lib/services/mcp'

export const dynamic = 'force-dynamic'

/**
 * MCP 管理：设置页一个来回拿到「是否启用 + Token 列表」。
 * 权限收敛到系统设置（admin:settings:read/write），不新增权限点。
 */
export const GET = route(async () => {
  await requireApiSession('admin:settings:read')

  const [settings, tokens] = await Promise.all([getMcpSettings(), listMcpTokens()])
  return ok({ ...settings, tokens })
})

export const PUT = route(async (req: Request) => {
  const session = await requireApiSession('admin:settings:write')
  const patch = mcpSettingsSchema.partial().parse(await readJson(req))

  const settings = await updateMcpSettings(
    { id: session.user.id, label: session.user.email, ip: clientIp(req) },
    patch
  )

  return ok(settings)
})
