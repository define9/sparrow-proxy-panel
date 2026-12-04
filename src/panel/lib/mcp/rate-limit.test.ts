import { beforeEach, describe, expect, it } from 'vitest'
import { checkMcpRateLimit, resetMcpRateLimit } from './rate-limit'

describe('checkMcpRateLimit', () => {
  beforeEach(() => {
    resetMcpRateLimit()
  })

  it('同一 Token 一分钟内前 120 次放行，第 121 次拒绝', () => {
    const now = 1_700_000_000_000
    for (let i = 1; i <= 120; i += 1) {
      const result = checkMcpRateLimit('tok_a', now)
      expect(result.ok).toBe(true)
      expect(result.remaining).toBe(120 - i)
    }

    const blocked = checkMcpRateLimit('tok_a', now)
    expect(blocked.ok).toBe(false)
    expect(blocked.remaining).toBe(0)
  })

  it('换 Token 不受影响', () => {
    const now = 1_700_000_000_000
    checkMcpRateLimit('tok_a', now)
    checkMcpRateLimit('tok_a', now)

    expect(checkMcpRateLimit('tok_b', now)).toMatchObject({ ok: true, remaining: 119 })
  })

  it('窗口过期后重新计数', () => {
    const now = 1_700_000_000_000
    for (let i = 0; i < 120; i += 1) checkMcpRateLimit('tok_a', now)
    expect(checkMcpRateLimit('tok_a', now).ok).toBe(false)

    expect(checkMcpRateLimit('tok_a', now + 60_001)).toMatchObject({ ok: true, remaining: 119 })
  })
})
