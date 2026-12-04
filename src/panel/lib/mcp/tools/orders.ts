import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { adminOrderQuerySchema } from '@/lib/api/commerce-schemas'
import {
  completeAdminOrder,
  getAdminOrder,
  listAdminOrders,
  refundAdminOrder
} from '@/lib/services/admin-commerce'

const idSchema = z.object({ id: z.string().uuid('订单 ID 不合法') })
const completeSchema = z.object({
  id: z.string().uuid('订单 ID 不合法'),
  note: z.string().max(200).optional(),
  tradeNo: z.string().max(64).optional()
})
const refundSchema = z.object({
  id: z.string().uuid('订单 ID 不合法'),
  reason: z.string().max(200).optional()
})

export function registerOrderTools(server: McpServer) {
  defineTool(server, {
    name: 'order_list',
    title: '查询订单',
    description: '分页查询订单，可按状态、订单号 / 用户邮箱 / 商品名过滤。',
    permission: 'admin:order:read',
    inputSchema: adminOrderQuerySchema,
    run: (args) => listAdminOrders(args)
  })

  defineTool(server, {
    name: 'order_get',
    title: '订单详情',
    description: '按 ID 查询订单详情，含支付记录与时间线。',
    permission: 'admin:order:read',
    inputSchema: idSchema,
    run: ({ id }) => getAdminOrder(id)
  })

  defineTool(server, {
    name: 'order_complete',
    title: '手动完成订单',
    description:
      '把待支付订单置为已支付并开通订阅（幂等）。属于资金操作，调用时必须传 confirm: true。',
    permission: 'admin:order:write',
    destructive: true,
    inputSchema: completeSchema,
    run: ({ id, ...options }) => completeAdminOrder(id, options),
    audit: (args, result) => ({
      action: 'order.complete',
      targetType: 'order',
      targetId: args.id,
      message: `手动完成订单 ${result.order.order.orderNo}`,
      level: 'warn',
      meta: { idempotent: result.idempotent, note: args.note ?? null }
    })
  })

  defineTool(server, {
    name: 'order_refund',
    title: '订单退款',
    description: '把已支付订单退款并取消关联订阅。属于资金操作，调用时必须传 confirm: true。',
    permission: 'admin:order:refund',
    destructive: true,
    inputSchema: refundSchema,
    run: ({ id, ...options }) => refundAdminOrder(id, options),
    audit: (args, result) => ({
      action: 'order.refund',
      targetType: 'order',
      targetId: args.id,
      message: `订单退款 ${result.order.order.orderNo}`,
      level: 'warn',
      meta: { reason: args.reason ?? null, cancelledSubscriptions: result.cancelledSubscriptions }
    })
  })
}
