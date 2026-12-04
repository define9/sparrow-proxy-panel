'use client'

import { useMemo, useState } from 'react'
import { KeyRound, Plug, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { CopyButton } from '@/components/common/copy-button'
import {
  useCreateMcpToken,
  useMcpOverview,
  useRevokeMcpToken,
  useSaveMcpSettings
} from '@/lib/api/admin'
import type { McpTokenCreatedDto } from '@/lib/api/types'

const SCOPE_LABELS: Record<string, string> = {
  'admin:dashboard:read': '查看运营概览 / 流量 / 收入',
  'admin:log:read': '查看审计、登录、任务、节点日志',
  'admin:settings:read': '读取站点名称 / 公告 / 注册策略',
  'admin:coupon:read': '查询优惠券',
  'admin:coupon:write': '新增 / 修改 / 删除优惠券',
  'admin:plan:read': '查询商品',
  'admin:plan:write': '新增 / 修改 / 复制商品',
  'admin:plan:delete': '删除商品',
  'admin:order:read': '查询订单',
  'admin:order:write': '手动完成订单',
  'admin:order:refund': '订单退款',
  'admin:subscription:read': '查询订阅',
  'admin:subscription:write': '修改 / 延长 / 批量调整订阅',
  'admin:node:read': '查询节点与证书',
  'admin:node:write': '新增 / 修改节点、下发命令',
  'admin:node:delete': '删除节点与证书',
  'admin:user:read': '查询用户',
  'admin:user:write': '修改用户资料 / 状态',
  'admin:user:balance': '调整用户余额'
}

const SCOPE_GROUPS: { label: string; scopes: string[] }[] = [
  { label: '概览与日志', scopes: ['admin:dashboard:read', 'admin:log:read', 'admin:settings:read'] },
  { label: '优惠券', scopes: ['admin:coupon:read', 'admin:coupon:write'] },
  { label: '商品', scopes: ['admin:plan:read', 'admin:plan:write', 'admin:plan:delete'] },
  { label: '订单', scopes: ['admin:order:read', 'admin:order:write', 'admin:order:refund'] },
  {
    label: '订阅',
    scopes: ['admin:subscription:read', 'admin:subscription:write']
  },
  { label: '节点', scopes: ['admin:node:read', 'admin:node:write', 'admin:node:delete'] },
  { label: '用户', scopes: ['admin:user:read', 'admin:user:write', 'admin:user:balance'] }
]

const DEFAULT_SCOPES = SCOPE_GROUPS.flatMap((group) => group.scopes.filter((s) => s.endsWith(':read')))

const EXPIRES_OPTIONS = [
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天' },
  { value: '365', label: '1 年' },
  { value: 'never', label: '永不过期' }
]

function buildEnvConfig(origin: string) {
  return JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          'sparrow-panel': {
            type: 'remote',
            url: `${origin}/api/v1/mcp`,
            oauth: false,
            headers: { Authorization: 'Bearer {env:SPARROW_MCP_TOKEN}' }
          }
        }
      }
    },
    null,
    2
  )
}

function buildInlineConfig(origin: string, token: string) {
  return JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          'sparrow-panel': {
            type: 'remote',
            url: `${origin}/api/v1/mcp`,
            oauth: false,
            headers: { Authorization: `Bearer ${token}` }
          }
        }
      }
    },
    null,
    2
  )
}

export function McpSettingsPanel() {
  const { data, isLoading } = useMcpOverview()
  const save = useSaveMcpSettings()
  const create = useCreateMcpToken()
  const revoke = useRevokeMcpToken()

  const [origin] = useState(() => (typeof window === 'undefined' ? '' : window.location.origin))
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<string[]>(DEFAULT_SCOPES)
  const [expires, setExpires] = useState('90')
  const [created, setCreated] = useState<McpTokenCreatedDto | null>(null)

  const enabled = data?.enabled ?? false
  const tokens = data?.tokens ?? []
  const envConfig = useMemo(() => buildEnvConfig(origin || 'https://your-panel.example.com'), [origin])
  const cliCommand = `opencode mcp add sparrow-panel --global --url ${origin || 'https://your-panel.example.com'}/api/v1/mcp --header 'Authorization: Bearer {env:SPARROW_MCP_TOKEN}'`

  function toggleScope(scope: string, checked: boolean) {
    setScopes((current) => (checked ? [...new Set([...current, scope])] : current.filter((s) => s !== scope)))
  }

  function submit() {
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error('请填写 Token 名称')
      return
    }
    if (scopes.length === 0) {
      toast.error('至少选择一个权限点')
      return
    }
    create.mutate(
      {
        name: trimmed,
        scopes,
        expiresInDays: expires === 'never' ? null : Number(expires)
      },
      {
        onSuccess: (token) => {
          setCreated(token)
          setName('')
          toast.success('Token 已创建，请立即复制保存')
        },
        onError: (error) => toast.error(error.message)
      }
    )
  }

  if (isLoading) {
    return <Skeleton className="h-64 w-full" />
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Plug className="size-4" />
                MCP 服务
              </CardTitle>
              <CardDescription>
                开启后本地 Agent（如 OpenCode / Claude Desktop）即可通过
                <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">{origin}/api/v1/mcp</code>
                运营本后台。凭据为下方的 MCP Token，与登录会话、用户 API Token 完全隔离。
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={enabled ? 'success' : 'secondary'}>{enabled ? '已启用' : '未启用'}</Badge>
              <Switch
                checked={enabled}
                disabled={save.isPending}
                onCheckedChange={(checked) =>
                  save.mutate(
                    { enabled: checked },
                    {
                      onSuccess: () => toast.success(checked ? 'MCP 服务已启用' : 'MCP 服务已停用'),
                      onError: (error) => toast.error(error.message)
                    }
                  )
                }
              />
            </div>
          </div>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="size-4" />
            新增 Token
          </CardTitle>
          <CardDescription>Token 只显示一次；权限为勾选权限点与账号角色的交集。</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
            <Field>
              <FieldLabel htmlFor="mcp-token-name">名称</FieldLabel>
              <Input
                id="mcp-token-name"
                placeholder="例如：claude-desktop / opencode-laptop"
                value={name}
                maxLength={64}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>有效期</FieldLabel>
              <Select value={expires} onValueChange={setExpires}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRES_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {SCOPE_GROUPS.map((group) => (
              <div key={group.label} className="rounded-lg border p-3">
                <p className="mb-2 text-sm font-medium">{group.label}</p>
                <div className="flex flex-col gap-2">
                  {group.scopes.map((scope) => (
                    <label key={scope} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={scopes.includes(scope)}
                        onCheckedChange={(checked) => toggleScope(scope, checked === true)}
                      />
                      <span className="leading-5">
                        {SCOPE_LABELS[scope] ?? scope}
                        <span className="ml-1 font-mono text-[11px] text-muted-foreground">{scope}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </FieldGroup>

          <div className="flex items-center gap-2">
            <Button onClick={submit} disabled={create.isPending}>
              <Plus data-icon="inline-start" />
              创建 Token
            </Button>
            <FieldDescription>额度不足时后端会返回 403，并提示缺少的权限点。</FieldDescription>
          </div>

          {created ? (
            <Alert>
              <AlertTitle>Token「{created.name}」创建成功</AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                    {created.token}
                  </code>
                  <CopyButton value={created.token} label="复制 Token" />
                </div>
                <p className="text-xs">关闭后将无法再次查看，请立即保存。</p>
              </AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">接入 OpenCode</CardTitle>
          <CardDescription>
            推荐用环境变量保存 Token，避免把明文写进配置文件。Windows 下用 <code>setx SPARROW_MCP_TOKEN &quot;…&quot;</code>。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">1. 设置环境变量</p>
              <CopyButton value={created?.token ?? 'spm_...'} label="复制 Token" />
            </div>
            <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
              {`export SPARROW_MCP_TOKEN="${created?.token ?? 'spm_...'}"`}
            </pre>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">2. 写入 opencode.json</p>
              <CopyButton value={envConfig} label="复制配置" />
            </div>
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">{envConfig}</pre>
            <p className="mt-2 text-xs text-muted-foreground">
              也可以直接执行：
              <code className="ml-1 rounded bg-muted px-1 py-0.5">{cliCommand}</code>
              <CopyButton value={cliCommand} label="复制命令" />
            </p>
          </div>
          {created ? (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-medium">或直接把 Token 内联（仅本次展示）</p>
                <CopyButton value={buildInlineConfig(origin, created.token)} label="复制内联配置" />
              </div>
              <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
                {buildInlineConfig(origin, created.token)}
              </pre>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">已创建的 Token</CardTitle>
          <CardDescription>吊销后立即失效，正在连接的 Agent 下次调用会收到 401。</CardDescription>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">还没有 MCP Token。</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>前缀</TableHead>
                  <TableHead>权限点</TableHead>
                  <TableHead>最近使用</TableHead>
                  <TableHead>到期</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.map((token) => (
                  <TableRow key={token.id}>
                    <TableCell className="font-medium">
                      {token.name}
                      {token.revokedAt ? (
                        <Badge variant="secondary" className="ml-2">
                          已吊销
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{token.prefix}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{token.scopes.length} 项</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString('zh-CN') : '未使用'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {token.expiresAt ? new Date(token.expiresAt).toLocaleDateString('zh-CN') : '永不过期'}
                    </TableCell>
                    <TableCell className="text-right">
                      {token.revokedAt ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={revoke.isPending}
                          onClick={() =>
                            revoke.mutate(token.id, {
                              onSuccess: () => toast.success('已吊销'),
                              onError: (error) => toast.error(error.message)
                            })
                          }
                        >
                          <Trash2 data-icon="inline-start" />
                          吊销
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
