import 'server-only'

import { ApiError } from '@/lib/api/response'

/**
 * 内核（sing-box / Xray-core）发布元信息。
 *
 * 与 `agent-release.ts` 同一思路：面板**不存储**版本数据，只带 TTL 缓存地代理
 * GitHub Release。区别在于内核二进制有 20–30MB，国内节点直连 GitHub 经常超时，
 * 所以对外的 `url` 指向面板自己的中转路由，`upstream` 留给 Agent 做兜底直连。
 *
 * 环境变量：
 *   CORE_RELEASE_TTL   缓存秒数，默认 600
 *   GITHUB_TOKEN       可选，提升 GitHub API 限额
 */

export const CORE_KINDS = ['sing-box', 'xray'] as const
export type CoreKind = (typeof CORE_KINDS)[number]

export type CoreArchive = 'tar.gz' | 'zip'

export interface CoreReleaseAsset {
  /** 面板中转下载地址（相对站点根） */
  url: string
  /** 上游 GitHub 直链，面板中转失败时 Agent 可兜底 */
  upstream: string
  sha256: string
  size?: number
  archive: CoreArchive
  /** 压缩包内的可执行文件名 */
  binary: string
}

export interface CoreReleaseView {
  kind: CoreKind
  version: string
  tag: string
  source: 'github' | 'none'
  repo: string
  assets: Record<string, CoreReleaseAsset>
  fetchedAt: string | null
}

/** 与 Agent 侧 update.PlatformKey() 保持一致的平台键 */
const PLATFORMS = [
  'linux-amd64',
  'linux-arm64',
  'linux-armv7',
  'darwin-amd64',
  'darwin-arm64',
  'windows-amd64'
] as const

const PLATFORM_SET = new Set<string>(PLATFORMS)

/** Xray 的资产名与平台键没有规律，只能显式映射 */
const XRAY_ASSET_PLATFORMS: Record<string, string> = {
  'xray-linux-64.zip': 'linux-amd64',
  'xray-linux-arm64-v8a.zip': 'linux-arm64',
  'xray-linux-arm32-v7a.zip': 'linux-armv7',
  'xray-macos-64.zip': 'darwin-amd64',
  'xray-macos-arm64-v8a.zip': 'darwin-arm64',
  'xray-windows-64.zip': 'windows-amd64'
}

interface CoreSpec {
  repo: string
  binary: string
  /** 资产名 → 平台键；null 表示不是我们认识的产物 */
  platform(name: string): string | null
}

const SING_BOX_ASSET_RE = /^sing-box-[\d.]+-([a-z0-9]+)-([a-z0-9]+)\.(tar\.gz|zip)$/i

const SPECS: Record<CoreKind, CoreSpec> = {
  'sing-box': {
    repo: 'SagerNet/sing-box',
    binary: 'sing-box',
    platform(name) {
      // 形如 sing-box-1.14.7-linux-amd64.tar.gz。
      // -glibc / -musl / -legacy-macos-10.13 这些变体多一段，正则匹配不上，自然被过滤。
      const match = SING_BOX_ASSET_RE.exec(name.trim())
      if (!match) return null
      const platform = `${match[1].toLowerCase()}-${match[2].toLowerCase()}`
      return PLATFORM_SET.has(platform) ? platform : null
    }
  },
  xray: {
    repo: 'XTLS/Xray-core',
    binary: 'xray',
    platform(name) {
      const platform = XRAY_ASSET_PLATFORMS[name.trim().toLowerCase()]
      return platform && PLATFORM_SET.has(platform) ? platform : null
    }
  }
}

const SHA256_RE = /^[0-9a-f]{64}$/i
const TAG_VERSION_RE = /(?:^|\/)v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/
const DEFAULT_TTL_SECONDS = 600

export function isCoreKind(value: string): value is CoreKind {
  return (CORE_KINDS as readonly string[]).includes(value)
}

function ttlMs(): number {
  const raw = Number(process.env.CORE_RELEASE_TTL)
  const seconds = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_TTL_SECONDS
  return seconds * 1000
}

/** v1.14.7 → 1.14.7；识别不出来返回空串 */
export function versionFromTag(tag: string): string {
  const match = TAG_VERSION_RE.exec(tag.trim())
  return match?.[1] ?? ''
}

function sha256FromDigest(digest: unknown): string {
  if (typeof digest !== 'string') return ''
  const value = digest.trim().toLowerCase()
  const hex = value.startsWith('sha256:') ? value.slice('sha256:'.length) : value
  return SHA256_RE.test(hex) ? hex : ''
}

function archiveFromName(name: string): CoreArchive | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.tar.gz')) return 'tar.gz'
  if (lower.endsWith('.zip')) return 'zip'
  return null
}

interface GithubAsset {
  name?: unknown
  browser_download_url?: unknown
  digest?: unknown
  size?: unknown
}

interface GithubRelease {
  tag_name?: unknown
  draft?: unknown
  prerelease?: unknown
  published_at?: unknown
  assets?: unknown
}

interface NormalizeOptions {
  kind: CoreKind
  repo?: string
  /** 测试用：伪造中转地址前缀 */
  downloadBase?: string
}

/**
 * 把 GitHub Release 响应标准化成对外视图。纯函数，便于单测。
 *
 * url 一律指向面板中转路由，Agent 拿到的是"经过面板"的地址；
 * upstream 保留 GitHub 直链，作为面板不可达时的兜底。
 */
export function normalizeCoreRelease(releases: unknown, options: NormalizeOptions): CoreReleaseView {
  const spec = SPECS[options.kind]
  const repo = options.repo ?? spec.repo
  const downloadBase = options.downloadBase ?? '/api/v1/public/core/download'

  const empty: CoreReleaseView = {
    kind: options.kind,
    version: '',
    tag: '',
    source: 'none',
    repo,
    assets: {},
    fetchedAt: null
  }

  if (!Array.isArray(releases)) return empty

  const candidates = (releases as GithubRelease[])
    .filter((release) => {
      const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
      if (!tag) return false
      if (release.draft === true) return false
      // 只推正式版：内核的 prerelease 往往是测试构建
      if (release.prerelease === true) return false
      return versionFromTag(tag) !== ''
    })
    .sort((a, b) => {
      const ta = typeof a.published_at === 'string' ? Date.parse(a.published_at) : 0
      const tb = typeof b.published_at === 'string' ? Date.parse(b.published_at) : 0
      return tb - ta
    })

  const release = candidates[0]
  if (!release) return empty

  const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
  const version = versionFromTag(tag)
  if (!version) return { ...empty, tag }

  const assets: Record<string, CoreReleaseAsset> = {}
  const rawAssets = Array.isArray(release.assets) ? (release.assets as GithubAsset[]) : []

  for (const asset of rawAssets) {
    const name = typeof asset.name === 'string' ? asset.name : ''
    const platform = spec.platform(name)
    if (!platform) continue

    const archive = archiveFromName(name)
    if (!archive) continue

    const upstream = typeof asset.browser_download_url === 'string' ? asset.browser_download_url : ''
    const sha256 = sha256FromDigest(asset.digest)
    if (!upstream || !sha256) continue

    assets[platform] = {
      url: `${downloadBase}/${options.kind}/${version}/${platform}`,
      upstream,
      sha256,
      size: typeof asset.size === 'number' ? asset.size : undefined,
      archive,
      binary: spec.binary
    }
  }

  if (Object.keys(assets).length === 0) return { ...empty, tag }

  return {
    kind: options.kind,
    version,
    tag,
    source: 'github',
    repo,
    assets,
    fetchedAt: new Date().toISOString()
  }
}

/* ---------------- 缓存 ---------------- */

interface CacheEntry {
  at: number
  data: CoreReleaseView
}

/** 挂在 globalThis：Next 的 proxy 与 route handler 是独立模块图，模块级变量互不可见 */
const globalForCore = globalThis as unknown as { __sparrowCoreRelease?: Map<CoreKind, CacheEntry> }
if (globalForCore.__sparrowCoreRelease === undefined) {
  globalForCore.__sparrowCoreRelease = new Map()
}

/** 测试/发布后手动失效 */
export function invalidateCoreReleaseCache(): void {
  globalForCore.__sparrowCoreRelease?.clear()
}

async function fetchFromGithub(kind: CoreKind): Promise<CoreReleaseView> {
  const repo = SPECS[kind].repo
  const url = `https://api.github.com/repos/${repo}/releases?per_page=20`
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28'
  }
  const token = process.env.GITHUB_TOKEN
  if (token) headers.authorization = `Bearer ${token}`

  let response: Response
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(8000), cache: 'no-store' })
  } catch (error) {
    throw new ApiError(
      503,
      'CORE_RELEASE_UNAVAILABLE',
      `面板无法访问 GitHub API（${repo}）：${error instanceof Error ? error.message : String(error)}。` +
        '可在节点上用 `sparrow-agent core install --from-url ... --sha256 ...` 手动指定产物。'
    )
  }

  if (response.status === 403 || response.status === 429) {
    throw new ApiError(
      503,
      'CORE_RELEASE_RATE_LIMITED',
      'GitHub API 触发限流（未认证 60 次/小时/IP）。可配置 GITHUB_TOKEN。'
    )
  }

  if (!response.ok) {
    throw new ApiError(
      503,
      'CORE_RELEASE_UNAVAILABLE',
      `GitHub API 返回 ${response.status}（${repo}）。`
    )
  }

  const payload: unknown = await response.json().catch(() => null)
  return normalizeCoreRelease(payload, { kind })
}

/** 公开视图：给 Agent 的 core 子命令与面板 UI 用。 */
export async function getCoreRelease(kind: CoreKind): Promise<CoreReleaseView> {
  const cache = globalForCore.__sparrowCoreRelease!
  const cached = cache.get(kind)
  if (cached && Date.now() - cached.at < ttlMs()) return cached.data

  const data = await fetchFromGithub(kind)
  cache.set(kind, { at: Date.now(), data })
  return data
}

/**
 * 解析下载路由：只有出现在当前清单里的 (kind, version, platform) 才允许回源，
 * 避免面板变成任意 URL 的开放代理。
 */
export async function resolveCoreDownload(
  kind: CoreKind,
  version: string,
  platform: string
): Promise<CoreReleaseAsset> {
  const release = await getCoreRelease(kind)
  if (release.version !== version) {
    throw new ApiError(404, 'CORE_VERSION_NOT_FOUND', `面板当前提供的 ${kind} 版本是 ${release.version || '（无）'}，不是 ${version}`)
  }
  const asset = release.assets[platform]
  if (!asset) {
    throw new ApiError(404, 'CORE_PLATFORM_NOT_FOUND', `${kind} ${version} 没有 ${platform} 的产物`)
  }
  return asset
}
