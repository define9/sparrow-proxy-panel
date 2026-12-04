import { clientIp, created, readJson, route } from '@/lib/api/response'
import { mcpTokenCreateSchema } from '@/lib/api/schemas'
import { requireApiSession } from '@/lib/auth/guard'
import { createMcpToken } from '@/lib/services/mcp'

/** 创建 MCP Token：明文只在这次响应里出现，库里只存 sha256。 */
export const POST = route(async (req: Request) => {
  const session = await requireApiSession('admin:settings:write')
  const input = mcpTokenCreateSchema.parse(await readJson(req))

  const token = await createMcpToken(
    { id: session.user.id, label: session.user.email, ip: clientIp(req) },
    input
  )

  return created(token)
})
