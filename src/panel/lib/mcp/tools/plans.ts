import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { planInputSchema } from '@/lib/api/schemas'
import { adminPlanPatchSchema } from '@/lib/api/commerce-schemas'
import {
  createAdminPlan,
  deleteAdminPlan,
  duplicateAdminPlan,
  listAdminPlans,
  updateAdminPlan
} from '@/lib/services/admin-commerce'

const listSchema = z.object({
  q: z.string().optional().describe('按名称 / slug 模糊搜索'),
  status: z.enum(['draft', 'active', 'inactive']).optional()
})

const updateSchema = adminPlanPatchSchema.extend({ id: z.string().uuid('商品 ID 不合法') })
const idSchema = z.object({ id: z.string().uuid('商品 ID 不合法') })

export function registerPlanTools(server: McpServer) {
  defineTool(server, {
    name: 'plan_list',
    title: '查询商品',
    description: '查询全部套餐商品（流量包 / 时长 / 带宽），含价格、库存、上架状态。',
    permission: 'admin:plan:read',
    inputSchema: listSchema,
    run: (args) => listAdminPlans(args)
  })

  defineTool(server, {
    name: 'plan_create',
    title: '新增商品',
    description: '创建套餐商品。slug 必须是小写字母/数字/连字符，且全局唯一。',
    permission: 'admin:plan:write',
    inputSchema: planInputSchema,
    run: (args) => createAdminPlan(args),
    audit: (_args, plan) => ({
      action: 'plan.create',
      targetType: 'plan',
      targetId: plan.id,
      message: `创建商品「${plan.name}」`,
      meta: { price: plan.price, status: plan.status, stock: plan.stock }
    })
  })

  defineTool(server, {
    name: 'plan_update',
    title: '修改商品',
    description: '按 ID 修改商品价格、流量、时长、库存、上下架状态等字段。',
    permission: 'admin:plan:write',
    inputSchema: updateSchema,
    run: ({ id, ...patch }) => updateAdminPlan(id, patch),
    audit: (args) => ({
      action: 'plan.update',
      targetType: 'plan',
      targetId: args.id,
      message: `更新商品 ${args.id}`,
      meta: { changes: args }
    })
  })

  defineTool(server, {
    name: 'plan_duplicate',
    title: '复制商品',
    description: '复制一个商品为新草稿，slug 自动追加 -copy。',
    permission: 'admin:plan:write',
    inputSchema: idSchema,
    run: ({ id }) => duplicateAdminPlan(id),
    audit: (_args, plan) => ({
      action: 'plan.create',
      targetType: 'plan',
      targetId: plan.id,
      message: `复制商品「${plan.name}」`
    })
  })

  defineTool(server, {
    name: 'plan_delete',
    title: '删除商品',
    description:
      '删除商品（不可恢复）。已有订单/订阅引用时会失败，建议改为下架。调用时必须传 confirm: true。',
    permission: 'admin:plan:delete',
    destructive: true,
    inputSchema: idSchema,
    run: async ({ id }) => {
      await deleteAdminPlan(id)
      return { id }
    },
    audit: (args) => ({
      action: 'plan.delete',
      targetType: 'plan',
      targetId: args.id,
      message: `删除商品 ${args.id}`,
      level: 'warn'
    })
  })
}
