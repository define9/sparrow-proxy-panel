import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { getSettings } from '@/lib/services/settings'
import { getMcpSettings } from '@/lib/services/mcp'
import { listLogs, type LogKind } from '@/lib/services/logs'
import {
  getNodeTraffic,
  getOverviewStats,
  getRevenueSeries,
  getTrafficSeries
} from '@/lib/services/stats'

const logSchema = z.object({
  kind: z
    .enum(['audit', 'login', 'tasks', 'agent'])
    .default('audit')
    .describe('audit=审计 login=登录 tasks=定时任务 agent=节点事件'),
  q: z.string().optional(),
  level: z.enum(['info', 'warn', 'error']).optional(),
  range: z.coerce.number().int().min(0).default(0).describe('最近 N 小时，0 表示不限'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
})

const daysSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30)
})

export function registerInsightTools(server: McpServer) {
  defineTool(server, {
    name: 'settings_get',
    title: '读取站点设置',
    description: '读取站点名称/公告/备案与注册策略；不返回邮件密钥、支付渠道配置。',
    permission: 'admin:settings:read',
    inputSchema: z.object({}),
    run: async () => {
      const [settings, mcp] = await Promise.all([getSettings(), getMcpSettings()])
      return { site: settings.site, register: settings.register, mcp }
    }
  })

  defineTool(server, {
    name: 'log_list',
    title: '查询日志',
    description: '查询审计 / 登录 / 定时任务 / 节点事件日志，可按关键字、级别、时间范围过滤。',
    permission: 'admin:log:read',
    inputSchema: logSchema,
    run: ({ kind, page, pageSize, ...filters }) =>
      listLogs(kind as LogKind, { ...filters, page, pageSize, offset: (page - 1) * pageSize })
  })

  defineTool(server, {
    name: 'stats_overview',
    title: '运营概览',
    description: '用户、收入、订单、订阅、节点、流量的核心指标概览。',
    permission: 'admin:dashboard:read',
    inputSchema: z.object({}),
    run: () => getOverviewStats()
  })

  defineTool(server, {
    name: 'stats_traffic',
    title: '流量趋势',
    description: '按天返回上传/下载/总流量趋势。',
    permission: 'admin:dashboard:read',
    inputSchema: daysSchema,
    run: ({ days }) => getTrafficSeries(days)
  })

  defineTool(server, {
    name: 'stats_revenue',
    title: '收入趋势',
    description: '按天返回实收金额（已支付订单）。',
    permission: 'admin:dashboard:read',
    inputSchema: daysSchema,
    run: ({ days }) => getRevenueSeries(days)
  })

  defineTool(server, {
    name: 'stats_nodes',
    title: '节点流量排行',
    description: '按节点汇总最近 N 天流量与活跃用户数。',
    permission: 'admin:dashboard:read',
    inputSchema: daysSchema,
    run: ({ days }) => getNodeTraffic(days)
  })
}
