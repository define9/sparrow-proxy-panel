'use client'

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, ChevronDown, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { CommandCopyRow } from '@/components/admin/node/command-copy-row'
import {
  buildInstallCommand,
  buildRegisterCommand,
  createNode,
  fetchNodeGroups,
  type AdminNode,
  type NodeInput
} from '@/lib/api/nodes'
import { siteOrigin } from '@/lib/site-origin'

const PROTOCOLS: Array<AdminNode['protocol']> = [
  'vless',
  'vmess',
  'trojan',
  'shadowsocks',
  'hysteria2',
  'tuic'
]

const NETWORKS: Array<AdminNode['network']> = ['tcp', 'ws', 'grpc', 'http', 'kcp', 'quic']

const TLS_MODES: Array<AdminNode['tlsMode']> = ['none', 'tls', 'reality']

/** 默认接入端口；TLS 场景下 443 是唯一合理的选择 */
const DEFAULT_PORT = 443

interface NodeCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}

export function NodeCreateDialog({ open, onOpenChange, onCreated }: NodeCreateDialogProps) {
  const { data: groups } = useQuery({
    queryKey: ['node-groups'],
    queryFn: fetchNodeGroups,
    enabled: open
  })
  const groupList = groups?.data ?? []

  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [groupId, setGroupId] = useState('')
  const [protocol, setProtocol] = useState<AdminNode['protocol']>('vless')
  const [network, setNetwork] = useState<AdminNode['network']>('tcp')
  const [tlsMode, setTlsMode] = useState<AdminNode['tlsMode']>('tls')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null)

  const mutation = useMutation({
    mutationFn: (input: NodeInput) => createNode(input),
    onSuccess: (node) => {
      toast.success(`节点 ${node.name} 已创建`)
      setIssued({ name: node.name, token: node.registrationToken })
      onCreated()
    },
    onError: (error: Error) => {
      toast.error(error.message)
    }
  })

  function reset() {
    setName('')
    setHost('')
    setGroupId('')
    setProtocol('vless')
    setNetwork('tcp')
    setTlsMode('tls')
    setAdvancedOpen(false)
    setErrors({})
    setIssued(null)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next: Record<string, string> = {}

    if (!name.trim()) next.name = '请填写节点名称'
    if (!groupId) next.groupId = '请选择节点组'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    mutation.mutate({
      name: name.trim(),
      // 对外域名留空 → 面板在 Agent 注册时按来源 IP 自动回填
      ...(host.trim() ? { host: host.trim() } : {}),
      port: DEFAULT_PORT,
      groupId,
      protocol,
      network,
      tlsMode,
      trafficRate: 1,
      status: 'offline'
    })
  }

  // 一次性令牌只下发一次，命令太长也不适合在弹窗里铺开 → 只给复制按钮
  const panelOrigin = siteOrigin()
  const registerCommand = issued ? buildRegisterCommand(panelOrigin, issued.token) : ''
  const installCommand = issued ? buildInstallCommand(panelOrigin, issued.token) : ''

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) reset()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{issued ? '节点已创建' : '新建节点'}</DialogTitle>
          <DialogDescription>
            {issued
              ? '复制下面的命令到节点服务器执行，Agent 会自动拉取配置并在 30 秒内上线。'
              : '创建后生成一次性注册令牌，在节点上执行接入命令即可。'}
          </DialogDescription>
        </DialogHeader>

        {issued ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="size-4 text-success" data-icon="inline-start" />
              <span className="font-mono font-medium">{issued.name}</span>
            </div>
            <CommandCopyRow
              title="一键安装并接入"
              description="新服务器用这条：装好 Agent 并自动完成注册"
              value={installCommand}
              copyLabel="复制"
            />
            <CommandCopyRow
              title="仅注册（已装好 Agent）"
              description="节点上已有 sparrow-agent 时用这条"
              value={registerCommand}
              copyLabel="复制"
            />
            <p className="text-xs text-muted-foreground">
              令牌只在创建后 24 小时内有效；节点注册成功后密钥只下发一次，请妥善保存。
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field data-invalid={Boolean(errors.name)}>
                <FieldLabel htmlFor="node-name">节点名称</FieldLabel>
                <Input
                  id="node-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="如 hk-04"
                  aria-invalid={Boolean(errors.name)}
                />
                <FieldError errors={errors.name ? [{ message: errors.name }] : undefined} />
              </Field>

              <Field data-invalid={Boolean(errors.groupId)}>
                <FieldLabel htmlFor="node-group">节点组</FieldLabel>
                <Select value={groupId} onValueChange={setGroupId}>
                  <SelectTrigger id="node-group" className="w-full">
                    <SelectValue placeholder="选择节点组" />
                  </SelectTrigger>
                  <SelectContent>
                    {groupList.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name} · {group.region}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError
                  errors={errors.groupId ? [{ message: errors.groupId }] : undefined}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="node-protocol">协议</FieldLabel>
                <Select
                  value={protocol}
                  onValueChange={(value) => setProtocol(value as AdminNode['protocol'])}
                >
                  <SelectTrigger id="node-protocol" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROTOCOLS.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="node-host">对外域名（可选）</FieldLabel>
                <Input
                  id="node-host"
                  value={host}
                  onChange={(event) => setHost(event.target.value)}
                  placeholder="留空则由 Agent 注册时按来源 IP 自动填充"
                  aria-invalid={Boolean(errors.host)}
                />
                <FieldError errors={errors.host ? [{ message: errors.host }] : undefined} />
              </Field>

              <Collapsible
                open={advancedOpen}
                onOpenChange={setAdvancedOpen}
                className="rounded-lg border px-3 py-2"
              >
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between text-sm font-medium"
                  >
                    <span>高级设置</span>
                    <ChevronDown
                      className={`size-4 text-muted-foreground transition-transform ${
                        advancedOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="flex flex-col gap-4 pt-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="node-network">传输</FieldLabel>
                      <Select
                        value={network}
                        onValueChange={(value) => setNetwork(value as AdminNode['network'])}
                      >
                        <SelectTrigger id="node-network" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {NETWORKS.map((item) => (
                            <SelectItem key={item} value={item}>
                              {item.toUpperCase()}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="node-tls">TLS</FieldLabel>
                      <Select
                        value={tlsMode}
                        onValueChange={(value) => setTlsMode(value as AdminNode['tlsMode'])}
                      >
                        <SelectTrigger id="node-tls" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TLS_MODES.map((item) => (
                            <SelectItem key={item} value={item}>
                              {item === 'none' ? '无' : item.toUpperCase()}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    接入端口固定为 {DEFAULT_PORT}。
                  </p>
                </CollapsibleContent>
              </Collapsible>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <Plus data-icon="inline-start" />
                )}
                创建节点
              </Button>
            </DialogFooter>
          </form>
        )}

        {issued ? (
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>完成</Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
