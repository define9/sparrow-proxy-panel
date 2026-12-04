/**
 * 订阅规则模板。
 *
 * 一套声明式定义，Clash / sing-box 各自渲染（v2ray 出站列表不涉及分流）。
 *
 * 只用内联域名与 IP 段，不引用远程 rule-provider / rule-set —— 远程规则集
 * 拉不下来会让内核直接启动失败（sing-box 实测 `FATAL start router: context canceled`）。
 */

export interface ServiceGroup {
  /** 分组名：Clash 的 proxy-group 名，也是 sing-box 的 selector tag */
  name: string
  /** 默认选中直连：这类服务国内可直连，只有需要解锁时才手动切节点 */
  directByDefault?: boolean
  /** 精确匹配的域名 */
  domains?: string[]
  /** 域名后缀，包含全部子域 */
  domainSuffix: string[]
  /** 域名关键词 */
  domainKeyword?: string[]
  /** IP 段，IPv6 自动走 IP-CIDR6 */
  ipCidr?: string[]
}

/** 主分组：MATCH 的落点，也是所有子分组共享的出口 */
export const MAIN_GROUP = '节点选择'
/** 自动测速分组（url-test） */
export const AUTO_GROUP = '自动选择'
/** 国内 IP / 域名兜底直连 */
export const CN_GROUP = '国内直连'
/** 广告拦截分组，成员只有 REJECT / DIRECT */
export const AD_GROUP = '广告拦截'

/** 延迟测速用的探测地址 */
export const HEALTH_CHECK_URL = 'https://www.gstatic.com/generate_204'

/** 内网地址，Clash 不会自动放行 */
const PRIVATE_CIDR = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10',
  '169.254.0.0/16'
]

/**
 * 顺序即规则匹配顺序，靠前的优先。
 * 电报/AI/流媒体放在最前面，避免被后面的「国内直连」抢走。
 */
export const SERVICE_GROUPS: ServiceGroup[] = [
  {
    name: 'AI 服务',
    domains: [
      'gemini.google.com',
      'bard.google.com',
      'aistudio.google.com',
      'generativelanguage.googleapis.com',
      'copilot.microsoft.com',
      'claude.ai'
    ],
    domainSuffix: [
      'openai.com',
      'chatgpt.com',
      'oaistatic.com',
      'oaiusercontent.com',
      'openai.azure.com',
      'anthropic.com',
      'claudeusercontent.com',
      'perplexity.ai',
      'poe.com',
      'midjourney.com',
      'openrouter.ai',
      'replicate.com',
      'huggingface.co',
      'mistral.ai',
      'groq.com',
      'cohere.ai',
      'x.ai',
      'grok.com',
      'character.ai',
      'elevenlabs.io',
      'suno.com',
      'runwayml.com',
      'cursor.com',
      'cursor.sh',
      'windsurf.com',
      'codeium.com'
    ]
  },
  {
    name: '流媒体',
    domainSuffix: [
      'youtube.com',
      'youtu.be',
      'ytimg.com',
      'googlevideo.com',
      'youtube-nocookie.com',
      'ggpht.com',
      'netflix.com',
      'netflix.net',
      'nflxvideo.net',
      'nflximg.net',
      'nflxext.com',
      'nflxso.net',
      'disneyplus.com',
      'disney-plus.net',
      'dssott.com',
      'bamgrid.com',
      'disneystreaming.com',
      'primevideo.com',
      'amazonvideo.com',
      'aiv-cdn.net',
      'spotify.com',
      'scdn.co',
      'spotifycdn.com',
      'twitch.tv',
      'ttvnw.net',
      'jtvnw.net',
      'hulu.com',
      'hbomax.com',
      'gamer.com.tw',
      'bahamut.com.tw',
      'baha.com.tw'
    ]
  },
  {
    name: '电报',
    domainSuffix: [
      'telegram.org',
      'telegram.me',
      'telegram.dog',
      'telegram-cdn.org',
      't.me',
      'tdesktop.com',
      'telesco.pe',
      'telegra.ph',
      'graph.org',
      'tg.dev'
    ],
    ipCidr: [
      '91.105.192.0/23',
      '91.108.4.0/22',
      '91.108.8.0/22',
      '91.108.12.0/22',
      '91.108.16.0/22',
      '91.108.20.0/22',
      '91.108.56.0/22',
      '95.161.64.0/20',
      '149.154.160.0/20',
      '185.76.151.0/24',
      '2001:67c:4e8::/48',
      '2001:b28:f23c::/48',
      '2a0a:f280::/32'
    ]
  },
  {
    name: '哔哩哔哩',
    // 大陆内容本来就直连，港澳台番剧需要代理时在这个分组里手动切节点
    directByDefault: true,
    domainSuffix: ['bilibili.com', 'bilibili.tv', 'bilivideo.com', 'bilivideo.cn', 'hdslb.com', 'b23.tv']
  },
  {
    name: '苹果服务',
    directByDefault: true,
    domainSuffix: [
      'apple.com',
      'icloud.com',
      'icloud-content.com',
      'mzstatic.com',
      'cdn-apple.com',
      'apple-dns.net',
      'appstore.com',
      'itunes.com'
    ]
  },
  {
    name: '微软服务',
    directByDefault: true,
    domainSuffix: [
      'microsoft.com',
      'live.com',
      'office.com',
      'office365.com',
      'onedrive.com',
      'bing.com',
      'msn.com',
      'windowsupdate.com',
      'windows.com',
      'microsoftonline.com',
      'sharepoint.com',
      'visualstudio.com'
    ]
  }
]

/** 分组卡片的兜底候选：主分组 → 自动选择 → 直连 */
function membersOf(group: ServiceGroup): string[] {
  return group.directByDefault
    ? ['DIRECT', MAIN_GROUP, AUTO_GROUP]
    : [MAIN_GROUP, AUTO_GROUP, 'DIRECT']
}

/* ------------------------------------------------------------------ clash */

function clashCidr(cidr: string, target: string) {
  const kind = cidr.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'
  return `  - ${kind},${cidr},${target},no-resolve`
}

/** Clash（mihomo）的 rules 段，按 SERVICE_GROUPS 的声明顺序展开 */
export function clashRules(): string[] {
  const lines: string[] = [`  - GEOSITE,category-ads-all,${AD_GROUP}`]

  for (const group of SERVICE_GROUPS) {
    for (const domain of group.domains ?? []) lines.push(`  - DOMAIN,${domain},${group.name}`)
    for (const suffix of group.domainSuffix) lines.push(`  - DOMAIN-SUFFIX,${suffix},${group.name}`)
    for (const keyword of group.domainKeyword ?? []) {
      lines.push(`  - DOMAIN-KEYWORD,${keyword},${group.name}`)
    }
    for (const cidr of group.ipCidr ?? []) lines.push(clashCidr(cidr, group.name))
  }

  for (const cidr of PRIVATE_CIDR) lines.push(`  - IP-CIDR,${cidr},DIRECT,no-resolve`)
  lines.push(`  - GEOSITE,cn,${CN_GROUP}`)
  lines.push(`  - GEOIP,CN,${CN_GROUP},no-resolve`)
  return lines
}

/** Clash 的 proxy-groups 段（除主分组与自动选择外，都由模板生成） */
export function clashServiceGroups(): string[] {
  return SERVICE_GROUPS.map((group) =>
    [
      `  - name: "${group.name}"`,
      '    type: select',
      `    proxies: [${membersOf(group).map((name) => `"${name}"`).join(', ')}]`
    ].join('\n')
  )
}

/* ---------------------------------------------------------------- singbox */

/**
 * sing-box（1.12+ 已移除 geosite/geoip 内置库）只能按内联域名分流，
 * 「国内直连」这条在 sing-box 里退化为「内网直连」，其余交给 final。
 */
export function singboxRules(): Array<Record<string, unknown>> {
  const rules: Array<Record<string, unknown>> = [{ ip_is_private: true, outbound: 'direct' }]

  for (const group of SERVICE_GROUPS) {
    const rule: Record<string, unknown> = { outbound: group.name }
    if (group.domains?.length) rule.domain = group.domains
    rule.domain_suffix = group.domainSuffix
    if (group.domainKeyword?.length) rule.domain_keyword = group.domainKeyword
    if (group.ipCidr?.length) rule.ip_cidr = group.ipCidr
    rules.push(rule)
  }

  return rules
}

/** sing-box 的 selector / urltest 出站 */
export function singboxServiceOutbounds(): Array<Record<string, unknown>> {
  return SERVICE_GROUPS.map((group) => {
    const members = group.directByDefault
      ? ['direct', MAIN_GROUP, AUTO_GROUP]
      : [MAIN_GROUP, AUTO_GROUP, 'direct']
    return { type: 'selector', tag: group.name, outbounds: members, default: members[0] }
  })
}
