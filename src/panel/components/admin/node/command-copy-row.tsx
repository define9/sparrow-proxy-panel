'use client'

import { CopyButton } from '@/components/common/copy-button'

interface CommandCopyRowProps {
  /** 左侧标题，例如「一键安装并接入」 */
  title: string
  /** 副标题，一句话说明这条命令的用途 */
  description?: string
  /** 被复制的命令全文 */
  value: string
  /** 复制按钮文案 */
  copyLabel?: string
}

/**
 * 命令复制行。
 *
 * 命令里带着一次性令牌，长度动辄上百字符，直接渲染会把布局撑爆、
 * 在窄屏上还被截断。所以**不展示命令原文**，只展示说明 + 一个复制按钮；
 * 需要看命令原文的话，点复制再粘到任意地方即可。
 */
export function CommandCopyRow({
  title,
  description,
  value,
  copyLabel = '复制命令'
}: CommandCopyRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{title}</span>
        {description ? (
          <span className="text-xs text-muted-foreground">{description}</span>
        ) : null}
      </div>
      <CopyButton value={value} label={copyLabel} className="shrink-0" />
    </div>
  )
}
