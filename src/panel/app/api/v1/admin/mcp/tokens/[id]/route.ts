import { clientIp, noContent, route } from '@/lib/api/response'
import { requireApiSession } from '@/lib/auth/guard'
import { revokeMcpToken } from '@/lib/services/mcp'

type Ctx = { params: Promise<{ id: string }> }

export const DELETE = route<Ctx>(async (req, ctx) => {
  const session = await requireApiSession('admin:settings:write')
  const { id } = await ctx.params

  await revokeMcpToken({ id: session.user.id, label: session.user.email, ip: clientIp(req) }, id)
  return noContent()
})
