import 'server-only'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import { defineTool } from '@/lib/mcp/define-tool'
import { nodeInputSchema } from '@/lib/api/schemas'
import { nodeCommandSchema, nodeQuerySchema, nodeUpdateSchema } from '@/lib/api/node-schemas'
import {
  createNode,
  deleteNode,
  getNode,
  issueNodeCommand,
  listNodes,
  syncNode,
  updateNode
} from '@/lib/services/nodes'

const idSchema = z.object({ id: z.string().uuid('节点 ID 不合法') })
const updateSchema = nodeUpdateSchema.extend({ id: z.string().uuid('节点 ID 不合法') })
const commandSchema = nodeCommandSchema.extend({ id: z.string().uuid('节点 ID 不合法') })

export function registerNodeTools(server: McpServer) {
  defineTool(server, {
    name: 'node_list',
    title: '查询节点',
    description: '分页查询节点，含节点组、协议、TLS 模式、在线状态与心跳。',
    permission: 'admin:node:read',
    inputSchema: nodeQuerySchema,
    run: (args) => listNodes(args)
  })

  defineTool(server, {
    name: 'node_get',
    title: '节点详情',
    description: '按 ID 查询节点详情与最近事件、命令（不返回注册令牌）。',
    permission: 'admin:node:read',
    inputSchema: idSchema,
    run: async ({ id }) => {
      const detail = await getNode(id)
      const { registrationToken, ...rest } = detail
      void registrationToken
      return rest
    }
  })

  defineTool(server, {
    name: 'node_create',
    title: '新增节点',
    description:
      '创建节点，返回一次性的注册令牌（用于在节点机器上安装 Agent）。REALITY 节点会自动生成密钥对。',
    permission: 'admin:node:write',
    inputSchema: nodeInputSchema,
    run: (args) => createNode(args),
    audit: (_args, node) => ({
      action: 'node.create',
      targetType: 'node',
      targetId: node.id,
      message: `创建节点「${node.name}」`,
      meta: { host: node.host, port: node.port, protocol: node.protocol }
    })
  })

  defineTool(server, {
    name: 'node_update',
    title: '修改节点',
    description: '按 ID 修改节点地址、协议、传输层、TLS/REALITY、限速、状态等字段。',
    permission: 'admin:node:write',
    inputSchema: updateSchema,
    run: ({ id, ...patch }, ctx) => updateNode(ctx.auth.userId, id, patch),
    audit: (args) => ({
      action: 'node.update',
      targetType: 'node',
      targetId: args.id,
      message: `更新节点 ${args.id}`,
      meta: { changes: args }
    })
  })

  defineTool(server, {
    name: 'node_delete',
    title: '删除节点',
    description: '删除节点（不可恢复）。调用时必须传 confirm: true。',
    permission: 'admin:node:delete',
    destructive: true,
    inputSchema: idSchema,
    run: async ({ id }, ctx) => {
      await deleteNode(ctx.auth.userId, id)
      return { id }
    },
    audit: (args) => ({
      action: 'node.delete',
      targetType: 'node',
      targetId: args.id,
      message: `删除节点 ${args.id}`,
      level: 'warn'
    })
  })

  defineTool(server, {
    name: 'node_sync',
    title: '同步节点配置',
    description: '下发 reload_config 命令让 Agent 重新拉取配置（节点需在线）。',
    permission: 'admin:node:write',
    inputSchema: idSchema,
    run: ({ id }, ctx) => syncNode(ctx.auth.userId, id),
    audit: (args, result) => ({
      action: 'node.sync',
      targetType: 'node',
      targetId: args.id,
      message: `同步节点配置至 v${result.configVersion}`,
      meta: { commandId: result.commandId }
    })
  })

  defineTool(server, {
    name: 'node_command',
    title: '下发节点运维命令',
    description: '向 Agent 下发运维命令：重载配置 / 重启内核 / 升级内核 / 升级 Agent。',
    permission: 'admin:node:write',
    inputSchema: commandSchema,
    run: ({ id, command }, ctx) => issueNodeCommand(ctx.auth.userId, id, command),
    audit: (args, result) => ({
      action: 'node.command',
      targetType: 'node',
      targetId: args.id,
      message: `下发节点命令 ${args.command}`,
      meta: { commandId: result.commandId, status: result.status }
    })
  })
}
