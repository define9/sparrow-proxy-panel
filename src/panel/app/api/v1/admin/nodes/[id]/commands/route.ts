import { ok, route } from '@/lib/api/response'
import { requireApiSession } from '@/lib/auth/guard'
import { nodeCommandSchema } from '@/lib/api/node-schemas'
import { issueNodeCommand } from '@/lib/services/nodes'

/**
 * 下发 Agent 运维命令：重启内核 / 升级内核 / 升级 Agent。
 *
 * 命令只是入队，Agent 通过命令长轮询取到后执行并回执；
 * 面板这边不等待结果，操作是否成功要看节点详情里的命令历史。
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireApiSession('admin:node:write')
  const { id } = await ctx.params
  const { command } = nodeCommandSchema.parse(await req.json())

  return ok(await issueNodeCommand(session.user.id, id, command))
})
