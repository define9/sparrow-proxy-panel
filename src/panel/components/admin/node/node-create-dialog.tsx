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
  availableNetworks,
  availableTlsModes,
  normalizeNetwork,
  normalizeTlsMode
} from '@/lib/agent/protocol-capabilities'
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

/** 默认接入端口 */
const DEFAULT_PORT = 443

/** 协议说明：提示哪些组合内核不支持，避免建完节点起不来 */
const PROTOCOL_HINTS: Record<AdminNode['protocol'], string> = {
  vless: '支持 TCP / WS / gRPC / HTTP，可选无、TLS 或 REALITY。',
  vmess: '支持 TCP / WS / gRPC / HTTP，可选无、TLS 或 REALITY。',
  trojan: '支持 TCP / WS / gRPC / HTTP，可选无、TLS 或 REALITY。',
  shadowsocks: '内核不支持 TLS 与传输层，只能用 TCP + 无 TLS。',
  hysteria2: '走 QUIC，必须开启 TLS，且不支持传输层。',
  tuic: '走 QUIC，必须开启 TLS，且不支持 REALITY 与传输层。'
}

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
  const [port, setPort] = useState(String(DEFAULT_PORT))
  const [realityServer, setRealityServer] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null)

  // 协议决定能选哪些传输层/TLS（shadowsocks 无 TLS、QUIC 系强制 TLS 且无传输层…）
  const networks = availableNetworks(protocol)
  const tlsModes = availableTlsModes(protocol)

  /** 切协议时把已经选中的非法组合收敛掉 */
  function handleProtocolChange(value: AdminNode['protocol']) {
    setProtocol(value)
    setNetwork((current) => normalizeNetwork(value, current))
    setTlsMode((current) => normalizeTlsMode(value, current))
  }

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
    setPort(String(DEFAULT_PORT))
    setRealityServer('')
    setAdvancedOpen(false)
    setErrors({})
    setIssued(null)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next: Record<string, string> = {}

    if (!name.trim()) next.name = '请填写节点名称'
    if (!groupId) next.groupId = '请选择节点组'
    const portNumber = Number(port)
    if (
      port.trim() === '' ||
      !Number.isInteger(portNumber) ||
      portNumber < 1 ||
      portNumber > 65535
    ) {
      next.port = '端口需为 1-65535 的整数'
    }
    setErrors(next)
    if (Object.keys(next).length > 0) return

    mutation.mutate({
      name: name.trim(),
      // 对外域名留空 → 面板在 Agent 注册时按来源 IP 自动回填
      ...(host.trim() ? { host: host.trim() } : {}),
      port: portNumber,
      groupId,
      protocol,
      network,
      tlsMode,
      // REALITY 的伪装目标：填了就用它，不填由面板填默认域名
      ...(tlsMode === 'reality' && realityServer.trim()
        ? { realityServer: realityServer.trim() }
        : {}),
      trafficRate: 1,
      status: 'offline'
    })
  }

  // 一次性令牌只下发一次，命令太长也不适合在弹窗里铺开 → 只给复制按钮
  const panelOrigin = siteOrigin()
  const registerCommand = issued ? buildRegisterCommand(panelOrigin, issued.token) : ''
  const installCommand = buildInstallCommand(panelOrigin)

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
              title="第 1 步 · 安装 Agent 与内核"
              description="装二进制与内核，暂不注册也不启动"
              value={installCommand}
              copyLabel="复制"
            />
            <CommandCopyRow
              title="第 2 步 · 注册到面板"
              description="装好 Agent 后执行，用这个节点的一次性令牌换长期凭据"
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
                  onValueChange={(value) => handleProtocolChange(value as AdminNode['protocol'])}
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
                <p className="text-xs text-muted-foreground">{PROTOCOL_HINTS[protocol]}</p>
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

              <Field>
                <FieldLabel htmlFor="node-port">接入端口</FieldLabel>
                <Input
                  id="node-port"
                  className="font-mono"
                  inputMode="numeric"
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                  placeholder={String(DEFAULT_PORT)}
                  aria-invalid={Boolean(errors.port)}
                />
                <p className="text-xs text-muted-foreground">
                  默认 443。面板与节点同机时 443 会被面板的 Caddy 占用，需要换一个端口（如
                  8443），并记得在云厂商安全组放行。
                </p>
                <FieldError errors={errors.port ? [{ message: errors.port }] : undefined} />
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
                        disabled={networks.length <= 1}
                      >
                        <SelectTrigger id="node-network" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {networks.map((item) => (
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
                        disabled={tlsModes.length <= 1}
                      >
                        <SelectTrigger id="node-tls" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {tlsModes.map((item) => (
                            <SelectItem key={item} value={item}>
                              {item === 'none' ? '无' : item.toUpperCase()}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  {tlsMode === 'reality' ? (
                    <Field>
                      <FieldLabel htmlFor="node-reality-server">REALITY 伪装目标</FieldLabel>
                      <Input
                        id="node-reality-server"
                        value={realityServer}
                        onChange={(event) => setRealityServer(event.target.value)}
                        placeholder="如 www.microsoft.com"
                        aria-invalid={Boolean(errors.realityServer)}
                      />
                      <p className="text-xs text-muted-foreground">
                        握手时伪装成这个域名。留空则用面板默认域名。密钥对由面板自动生成，私钥加密保存。
                      </p>
                    </Field>
                  ) : null}
                  {tlsMode === 'tls' ? (
                    <p className="text-xs text-muted-foreground">
                      未绑定证书时内核会自动生成自签证书，客户端订阅里会带上跳过证书校验。
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    传输层与 TLS 由协议决定，非法组合会被自动收敛。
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
