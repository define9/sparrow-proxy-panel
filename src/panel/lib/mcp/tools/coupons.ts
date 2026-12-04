import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { couponInputSchema } from '@/lib/api/schemas'
import { couponPatchSchema } from '@/lib/api/admin-ops'
import { createCoupon, deleteCoupon, listCoupons, updateCoupon } from '@/lib/services/coupons'

const listSchema = z.object({
  q: z.string().optional().describe('按优惠码模糊搜索'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
})

const updateSchema = couponPatchSchema.extend({
  id: z.string().uuid('优惠券 ID 不合法')
})

const deleteSchema = z.object({ id: z.string().uuid('优惠券 ID 不合法') })

export function registerCouponTools(server: McpServer) {
  defineTool(server, {
    name: 'coupon_list',
    title: '查询优惠券',
    description: '分页查询优惠券列表，返回面值、配额、已用量与启用状态。',
    permission: 'admin:coupon:read',
    inputSchema: listSchema,
    run: (args) =>
      listCoupons({
        q: args.q ?? '',
        page: args.page,
        pageSize: args.pageSize,
        offset: (args.page - 1) * args.pageSize
      })
  })

  defineTool(server, {
    name: 'coupon_create',
    title: '新增优惠券',
    description: '创建优惠券。type=fixed 为立减金额，percent 为折扣百分比；quota=0 表示不限量。',
    permission: 'admin:coupon:write',
    inputSchema: couponInputSchema,
    run: (args) => createCoupon(args),
    audit: (args, coupon) => ({
      action: 'coupon.create',
      targetType: 'coupon',
      targetId: coupon.id,
      message: `创建优惠券 ${coupon.code}（${coupon.type === 'fixed' ? `减 ${coupon.value}` : `${coupon.value}%`}）`,
      meta: { code: coupon.code, quota: coupon.quota, minAmount: coupon.minAmount }
    })
  })

  defineTool(server, {
    name: 'coupon_update',
    title: '修改优惠券',
    description: '按 ID 修改优惠券的面值、配额、有效期或启用状态。',
    permission: 'admin:coupon:write',
    inputSchema: updateSchema,
    run: ({ id, ...patch }) => updateCoupon(id, patch),
    audit: (args, result) => ({
      action: 'coupon.update',
      targetType: 'coupon',
      targetId: args.id,
      message: `更新优惠券 ${result.coupon.code}`,
      meta: { changes: args }
    })
  })

  defineTool(server, {
    name: 'coupon_delete',
    title: '删除优惠券',
    description: '删除优惠券（不可恢复）。调用时必须传 confirm: true。',
    permission: 'admin:coupon:write',
    destructive: true,
    inputSchema: deleteSchema,
    run: ({ id }) => deleteCoupon(id),
    audit: (args, coupon) => ({
      action: 'coupon.delete',
      targetType: 'coupon',
      targetId: args.id,
      message: `删除优惠券 ${coupon.code}`,
      level: 'warn',
      meta: { code: coupon.code }
    })
  })
}
