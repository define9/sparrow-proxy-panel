import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import {
  certificateInputSchema,
  nodeGroupInputSchema,
  nodeGroupUpdateSchema
} from '@/lib/api/node-schemas'
import {
  createCertificate,
  createNodeGroup,
  deleteCertificate,
  listCertificates,
  listNodeGroups,
  updateNodeGroup
} from '@/lib/services/nodes'

export function registerNodeGroupTools(server: McpServer) {
  defineTool(server, {
    name: 'node_group_list',
    title: '查询节点组',
    description: '查询节点组及其节点数、在线数。',
    permission: 'admin:node:read',
    inputSchema: z.object({}),
    run: () => listNodeGroups()
  })

  defineTool(server, {
    name: 'node_group_create',
    title: '新增节点组',
    description: '创建节点组（名称、区域、排序）。',
    permission: 'admin:node:write',
    inputSchema: nodeGroupInputSchema,
    run: (args, ctx) => createNodeGroup(ctx.auth.userId, args),
    audit: (_args, group) => ({
      action: 'node.group.create',
      targetType: 'node_group',
      targetId: group.id,
      message: `创建节点组「${group.name}」`
    })
  })

  defineTool(server, {
    name: 'node_group_update',
    title: '修改节点组',
    description: '按 ID 修改节点组名称、区域、排序或备注。',
    permission: 'admin:node:write',
    inputSchema: nodeGroupUpdateSchema,
    run: (args, ctx) => updateNodeGroup(ctx.auth.userId, args.id, args),
    audit: (args) => ({
      action: 'node.group.update',
      targetType: 'node_group',
      targetId: args.id,
      message: `更新节点组 ${args.id}`,
      meta: { changes: args }
    })
  })

  defineTool(server, {
    name: 'certificate_list',
    title: '查询节点证书',
    description: '查询证书列表（PEM 内容）与有效期。',
    permission: 'admin:node:read',
    inputSchema: z.object({}),
    run: () => listCertificates()
  })

  defineTool(server, {
    name: 'certificate_create',
    title: '新增节点证书',
    description: '上传证书与私钥 PEM，按需填写签发者与有效期。',
    permission: 'admin:node:write',
    inputSchema: certificateInputSchema,
    run: (args, ctx) => createCertificate(ctx.auth.userId, args),
    audit: (_args, cert) => ({
      action: 'node.certificate.create',
      targetType: 'node_certificate',
      targetId: cert.id,
      message: `新增节点证书「${cert.name}」`
    })
  })

  defineTool(server, {
    name: 'certificate_delete',
    title: '删除节点证书',
    description: '删除证书（不可恢复）。调用时必须传 confirm: true。',
    permission: 'admin:node:delete',
    destructive: true,
    inputSchema: z.object({ id: z.string().uuid('证书 ID 不合法') }),
    run: async ({ id }, ctx) => {
      await deleteCertificate(ctx.auth.userId, id)
      return { id }
    },
    audit: (args) => ({
      action: 'node.certificate.delete',
      targetType: 'node_certificate',
      targetId: args.id,
      message: `删除节点证书 ${args.id}`,
      level: 'warn'
    })
  })
}
