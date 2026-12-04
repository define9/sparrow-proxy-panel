import { route } from '@/lib/api/response'
import { getSiteName } from '@/lib/services/site'
import {
  findSubscriptionByToken,
  listVisibleNodes,
  subscriptionAvailability,
  subscriptionUserinfo
} from '@/lib/services/subscription'
import { contentTypeFor, render, type SubscriptionFormat } from '@/lib/subscription/render'

export const dynamic = 'force-dynamic'

interface RouteContext {
  params: Promise<{ token: string }>
}

const FORMAT_ALIASES: Record<string, SubscriptionFormat> = {
  clash: 'clash',
  'clash-meta': 'clash',
  yaml: 'clash',
  meta: 'clash',
  v2ray: 'v2ray',
  v2rayng: 'v2ray',
  vmess: 'v2ray',
  xray: 'v2ray',
  singbox: 'singbox',
  'sing-box': 'singbox',
  sing_box: 'singbox',
  json: 'singbox'
}

/**
 * ?format= 优先，旧链接里的 ?target= 作为兼容别名，其次 Accept，最后默认 clash。
 * 客户端不管用哪个参数拿到的都是同一种格式。
 */
function resolveFormat(
  raw: string | null,
  legacy: string | null,
  accept: string | null
): SubscriptionFormat {
  const fromQuery = FORMAT_ALIASES[(raw ?? legacy ?? '').trim().toLowerCase()]
  if (fromQuery) return fromQuery

  const header = (accept ?? '').toLowerCase()
  if (header.includes('sing-box') || header.includes('singbox')) return 'singbox'
  if (header.includes('clash') || header.includes('yaml')) return 'clash'
  if (header.includes('v2ray') || header.includes('vmess')) return 'v2ray'
  return 'clash'
}

const EXTENSIONS: Record<SubscriptionFormat, string> = {
  clash: 'yaml',
  singbox: 'json',
  v2ray: 'txt'
}

/**
 * 客户端（FlClash / Clash Verge / sing-box）会把下载文件名当成配置名显示。
 * 用站点名，别让所有订阅都叫 clash.txt。
 *
 * 中文文件名走 RFC 5987 的 filename*，同时给一个 ASCII 的 filename 兜底，
 * 否则老客户端会把文件名显示成乱码或直接忽略。
 */
function contentDisposition(siteName: string, format: SubscriptionFormat) {
  const ext = EXTENSIONS[format]
  const safe = siteName.replace(/[\\/\r\n"']/g, '').trim()
  const ascii = safe.replace(/[^\x20-\x7e]/g, '').trim()
  // 站点名是纯 ASCII 时用它兜底；混了中文就不要半截英文，直接给通用名。
  const fallback = ascii === safe && ascii ? ascii : 'subscription'
  const full = `${safe || 'subscription'}.${ext}`
  return `attachment; filename="${fallback}.${ext}"; filename*=UTF-8''${encodeURIComponent(full)}`
}

function plainText(body: string, status: number, headers: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'private, max-age=60',
      ...headers
    }
  })
}

export const GET = route(async (req: Request, ctx: RouteContext) => {
  const { token } = await ctx.params
  const params = new URL(req.url).searchParams
  const format = resolveFormat(
    params.get('format'),
    params.get('target'),
    req.headers.get('accept')
  )

  if (!token || token.length > 128) {
    return plainText('订阅不存在或已被删除。\n', 404, { 'cache-control': 'no-store' })
  }

  const subscription = await findSubscriptionByToken(token)
  if (!subscription) {
    return plainText('订阅不存在或已被删除，请回到面板确认订阅链接。\n', 404, {
      'cache-control': 'no-store'
    })
  }

  const userinfo = subscriptionUserinfo(subscription)
  const availability = subscriptionAvailability(subscription)

  if (!availability.usable) {
    return plainText(
      [
        '# Sparrow 订阅暂不可用',
        `# 原因：${availability.reason}`,
        `# 到期时间：${subscription.expireAt.toISOString()}`,
        `# 已用流量：${subscription.trafficUsed} / ${subscription.trafficLimit || '不限'}`,
        '# 如有疑问请联系站点管理员。',
        ''
      ].join('\n'),
      200,
      { 'subscription-userinfo': userinfo, 'profile-update-interval': '24' }
    )
  }

  const nodes = await listVisibleNodes(subscription)
  const etag = `W/"${[
    subscription.id,
    format,
    subscription.trafficUsed,
    subscription.status,
    subscription.expireAt.getTime(),
    nodes.length
  ].join('-')}"`

  if (req.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { etag, 'cache-control': 'private, max-age=60' }
    })
  }

  const body = render(subscription, nodes, format)
  const siteName = await getSiteName()

  return plainText(body, 200, {
    'content-type': contentTypeFor(),
    'subscription-userinfo': userinfo,
    'profile-update-interval': '24',
    'content-disposition': contentDisposition(siteName, format),
    etag
  })
})
