import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import {
  adminSubscriptionBatchSchema,
  adminSubscriptionPatchSchema,
  adminSubscriptionQuerySchema
} from '@/lib/api/commerce-schemas'
import {
  batchAdminSubscriptions,
  extendAdminSubscription,
  getAdminSubscription,
  listAdminSubscriptions,
  updateAdminSubscription
} from '@/lib/services/admin-commerce'

const idSchema = z.object({ id: z.string().uuid('订阅 ID 不合法') })
const updateSchema = adminSubscriptionPatchSchema.extend({
  id: z.string().uuid('订阅 ID 不合法')
})
const extendSchema = z.object({
  id: z.string().uuid('订阅 ID 不合法'),
  days: z.coerce.number().int().min(1).max(3650).describe('延长天数')
})

export function registerSubscriptionTools(server: McpServer) {
  defineTool(server, {
    name: 'subscription_list',
    title: '查询订阅',
    description: '分页查询订阅，可按状态、用户邮箱 / 商品名 / 订阅 ID 过滤。',
    permission: 'admin:subscription:read',
    inputSchema: adminSubscriptionQuerySchema,
    run: (args) => listAdminSubscriptions(args)
  })

  defineTool(server, {
    name: 'subscription_get',
    title: '订阅详情',
    description: '按 ID 查询订阅详情，含流量用量与到期时间。',
    permission: 'admin:subscription:read',
    inputSchema: idSchema,
    run: ({ id }) => getAdminSubscription(id)
  })

  defineTool(server, {
    name: 'subscription_update',
    title: '修改订阅',
    description: '按 ID 修改订阅的流量上限（字节）、设备数、限速、到期时间或状态。',
    permission: 'admin:subscription:write',
    inputSchema: updateSchema,
    run: ({ id, ...patch }) => updateAdminSubscription(id, patch),
    audit: (args) => ({
      action: 'subscription.update',
      targetType: 'subscription',
      targetId: args.id,
      message: `更新订阅 ${args.id}`,
      meta: { changes: args }
    })
  })

  defineTool(server, {
    name: 'subscription_extend',
    title: '延长订阅',
    description: '给单个订阅顺延指定天数（已过期订阅从当前时间起算）。',
    permission: 'admin:subscription:write',
    inputSchema: extendSchema,
    run: ({ id, days }) => extendAdminSubscription(id, days),
    audit: (args) => ({
      action: 'subscription.extend',
      targetType: 'subscription',
      targetId: args.id,
      message: `订阅延长 ${args.days} 天`,
      meta: { days: args.days }
    })
  })

  defineTool(server, {
    name: 'subscription_batch',
    title: '批量调整订阅',
    description:
      '批量延长天数 / 调整流量（GB）/ 限速（Mbps）。影响多条记录，调用时必须传 confirm: true。',
    permission: 'admin:subscription:write',
    destructive: true,
    inputSchema: adminSubscriptionBatchSchema,
    run: (args) => batchAdminSubscriptions(args),
    audit: (args, result) => ({
      action: 'subscription.batch',
      targetType: 'subscription',
      targetId: args.ids.join(','),
      message: `批量调整订阅：${args.action} ${args.value}（${result.updated} 条）`,
      level: 'warn',
      meta: { action: args.action, value: args.value, updated: result.updated }
    })
  })
}
