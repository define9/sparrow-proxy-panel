import { ApiError, ok, route } from '@/lib/api/response'
import { CORE_KINDS, getCoreRelease, isCoreKind } from '@/lib/services/core-release'

/**
 * 内核发布元信息（公开，无需登录）。
 *
 * Agent 的 `core install/upgrade` 用它拿到「平台 → 下载地址 + sha256 + 压缩格式」；
 * 下载地址指向面板中转路由，避免节点直连 GitHub 超时。
 */
export const GET = route(async (req: Request) => {
  const kind = new URL(req.url).searchParams.get('kind') ?? 'sing-box'
  if (!isCoreKind(kind)) {
    throw new ApiError(400, 'CORE_KIND_INVALID', `kind 只能是 ${CORE_KINDS.join(' / ')}`)
  }

  return ok(await getCoreRelease(kind), {
    headers: { 'cache-control': 'public, max-age=60' }
  })
})
