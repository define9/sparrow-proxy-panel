import { ApiError, route } from '@/lib/api/response'
import { isCoreKind, resolveCoreDownload } from '@/lib/services/core-release'

/**
 * 内核产物中转下载（公开，无需登录）。
 *
 * 为什么需要它：sing-box / Xray 的二进制有 20–30MB，国内节点直连 GitHub 大概率
 * 超时或断流。面板把请求转发到 GitHub，节点只跟面板打交道。
 *
 * 只允许下载「当前清单里存在」的产物（kind/version/platform 三者必须匹配），
 * 否则面板就成了任意 URL 的开放代理。完整性由 Agent 侧用清单里的 sha256 校验。
 */
export const GET = route(
  async (
    _req: Request,
    ctx: { params: Promise<{ kind: string; version: string; platform: string }> }
  ) => {
    const { kind, version, platform } = await ctx.params
    if (!isCoreKind(kind)) {
      throw new ApiError(400, 'CORE_KIND_INVALID', '不支持的内核类型')
    }

    const asset = await resolveCoreDownload(kind, version, platform)

    const upstream = await fetch(asset.upstream, {
      redirect: 'follow',
      cache: 'no-store',
      headers: { accept: 'application/octet-stream', 'user-agent': 'sparrow-panel/core-proxy' }
    }).catch((error: unknown) => {
      throw new ApiError(
        502,
        'CORE_DOWNLOAD_FAILED',
        `回源下载失败：${error instanceof Error ? error.message : String(error)}`
      )
    })

    if (!upstream.ok || !upstream.body) {
      throw new ApiError(502, 'CORE_DOWNLOAD_FAILED', `回源下载失败：GitHub 返回 ${upstream.status}`)
    }

    const headers = new Headers({
      'content-type': 'application/octet-stream',
      // 同一个 version+platform 的内容不会变，可以长缓存
      'cache-control': 'public, max-age=86400, immutable',
      'x-sparrow-sha256': asset.sha256
    })
    const length = upstream.headers.get('content-length')
    if (length) headers.set('content-length', length)

    return new Response(upstream.body, { status: 200, headers })
  }
)
