/**
 * MCP 单机限流：进程内滑动窗口，按 Token 维度。
 *
 * 面板是单机单体（见 docs/architecture/overview.md），不引入 Redis；
 * 目的是拦住 Agent 的失控循环，不是精确计费。多实例部署时每个实例各算一份即可。
 */

const WINDOW_MS = 60_000
const MAX_CALLS = 120
const MAX_TRACKED_TOKENS = 5_000

interface Window {
  count: number
  resetAt: number
}

const buckets = new Map<string, Window>()

export interface RateLimitResult {
  ok: boolean
  limit: number
  remaining: number
  resetAt: number
}

export function checkMcpRateLimit(tokenId: string, now = Date.now()): RateLimitResult {
  let bucket = buckets.get(tokenId)

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + WINDOW_MS }
    buckets.set(tokenId, bucket)
    // 简单防膨胀：仅在超过上限时清理过期桶
    if (buckets.size > MAX_TRACKED_TOKENS) {
      for (const [key, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(key)
      }
    }
  }

  bucket.count += 1
  const remaining = Math.max(0, MAX_CALLS - bucket.count)

  return { ok: bucket.count <= MAX_CALLS, limit: MAX_CALLS, remaining, resetAt: bucket.resetAt }
}

/** 测试用：清空计数 */
export function resetMcpRateLimit() {
  buckets.clear()
}
