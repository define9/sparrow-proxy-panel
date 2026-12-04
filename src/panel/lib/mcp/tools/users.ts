import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { balanceAdjustSchema, userUpdateSchema } from '@/lib/api/admin-ops'
import { adjustBalance, getUser, listUsers, updateUser } from '@/lib/services/admin-users'

const listSchema = z.object({
  q: z.string().optional().describe('按邮箱 / 用户名模糊搜索'),
  role: z.string().optional().describe('角色 code，all 表示不限'),
  status: z.string().optional().describe('active / disabled / pending / all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
})

const idSchema = z.object({ id: z.string().uuid('用户 ID 不合法') })
const updateSchema = userUpdateSchema.extend({ id: z.string().uuid('用户 ID 不合法') })
const balanceSchema = balanceAdjustSchema.extend({ id: z.string().uuid('用户 ID 不合法') })

export function registerUserTools(server: McpServer) {
  defineTool(server, {
    name: 'user_list',
    title: '查询用户',
    description: '分页查询用户，含角色、余额、流量与订阅数。',
    permission: 'admin:user:read',
    inputSchema: listSchema,
    run: ({ q = '', role = '', status = '', page, pageSize }) =>
      listUsers({ q, role, status, page, pageSize })
  })

  defineTool(server, {
    name: 'user_get',
    title: '用户详情',
    description: '按 ID 查询用户资料、角色、余额与状态。',
    permission: 'admin:user:read',
    inputSchema: idSchema,
    run: ({ id }) => getUser(id)
  })

  defineTool(server, {
    name: 'user_update',
    title: '修改用户',
    description:
      '按 ID 修改用户名、角色、状态或备注。禁用用户会同时踢掉其全部登录会话。（service 内部写审计）',
    permission: 'admin:user:write',
    inputSchema: updateSchema,
    run: ({ id, ...patch }, ctx) =>
      updateUser({ id: ctx.auth.userId, label: `${ctx.auth.email}（MCP）` }, id, patch)
  })

  defineTool(server, {
    name: 'user_balance',
    title: '调整用户余额',
    description:
      '给用户余额加/减指定金额（正负均可，最多两位小数），必须填写原因。属于资金操作，调用时必须传 confirm: true。（service 内部写审计）',
    permission: 'admin:user:balance',
    destructive: true,
    inputSchema: balanceSchema,
    run: ({ id, ...input }, ctx) =>
      adjustBalance({ id: ctx.auth.userId, label: `${ctx.auth.email}（MCP）` }, id, input)
  })
}
