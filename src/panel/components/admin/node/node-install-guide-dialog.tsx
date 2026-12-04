'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { CommandCopyRow } from '@/components/admin/node/command-copy-row'
import {
  buildInstallCommand,
  buildRegisterCommand,
  fetchNode,
  fetchNodes
} from '@/lib/api/nodes'
import { siteOrigin } from '@/lib/site-origin'

/**
 * 「安装 Agent」入口。安装与注册是两条独立命令：
 *
 * 1. 安装：只装 Agent 和内核（install.sh --no-register），不需要令牌，
 *    也不用先建节点——所以这条命令任何时候都能给。
 * 2. 注册：拿节点的一次性令牌换长期凭据，令牌跟着节点走，必须先选节点。
 */
export function NodeInstallGuideDialog() {
  const [open, setOpen] = useState(false)
  const [nodeId, setNodeId] = useState('')

  // 只有还没接入 Agent 的节点才有一次性令牌可用
  const nodesQuery = useQuery({
    queryKey: ['nodes', 'install-guide'],
    queryFn: () => fetchNodes({ pageSize: 100 }),
    enabled: open
  })

  const detailQuery = useQuery({
    queryKey: ['node', 'install-guide', nodeId],
    queryFn: () => fetchNode(nodeId),
    enabled: open && nodeId !== ''
  })

  const pendingNodes = (nodesQuery.data?.data ?? []).filter((node) => !node.agentRegistered)
  const selected = pendingNodes.find((node) => node.id === nodeId)

  // 节点一旦注册成功就不再展示令牌（列表刷新后它会从 pendingNodes 里消失）
  const token = selected ? (detailQuery.data?.registrationToken ?? null) : null
  const installCommand = buildInstallCommand(siteOrigin())
  const registerCommand = token ? buildRegisterCommand(siteOrigin(), token) : null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setNodeId('')
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Terminal data-icon="inline-start" />
          安装 Agent
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>安装 Agent</DialogTitle>
          <DialogDescription>
            先在节点服务器上装 Agent 和内核，再回这里选节点拿注册命令。两步都做完，节点 30 秒内上线。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">第 1 步 · 安装 Agent 与内核</h3>
            <CommandCopyRow
              title="安装 Agent"
              description="装二进制与内核；暂时不注册也不启动，等第 2 步注册后自动拉起"
              value={installCommand}
              copyLabel="复制安装命令"
            />
          </section>

          <Separator />

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">第 2 步 · 注册节点</h3>

            {pendingNodes.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                {nodesQuery.isPending
                  ? '正在读取节点列表…'
                  : '当前没有待接入的节点。先「新建节点」，创建后回到这里复制注册命令。'}
              </p>
            ) : (
              <>
                <Select value={nodeId} onValueChange={setNodeId}>
                  <SelectTrigger className="w-full" aria-label="选择待注册的节点">
                    <SelectValue placeholder="选择要注册的节点" />
                  </SelectTrigger>
                  <SelectContent>
                    {pendingNodes.map((node) => (
                      <SelectItem key={node.id} value={node.id}>
                        {node.name}（{node.groupName} ·{' '}
                        {node.host ? `${node.host}:${node.port}` : '待接入'}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {nodeId && !token ? (
                  <p className="text-xs text-muted-foreground">
                    {detailQuery.isPending ? '正在获取一次性令牌…' : '该节点已注册，令牌已失效。'}
                  </p>
                ) : null}

                {registerCommand ? (
                  <>
                    <CommandCopyRow
                      title="注册到面板"
                      description="拿一次性令牌换长期凭据，并重启服务让它生效"
                      value={registerCommand}
                      copyLabel="复制注册命令"
                    />
                    <p className="text-xs text-muted-foreground">
                      令牌 24 小时内有效，注册成功后立即失效。
                    </p>
                  </>
                ) : null}
              </>
            )}
          </section>
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">关闭</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
