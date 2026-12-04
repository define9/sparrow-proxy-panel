import { describe, expect, it } from 'vitest'
import {
  generateRealityKeypair,
  generateRealityShortId,
  normalizeRealityServerName,
  normalizeRealityShortId
} from './reality'

describe('REALITY 密钥', () => {
  it('生成的密钥对是 base64url 的 32 字节（sing-box 要求）', () => {
    const pair = generateRealityKeypair()
    for (const value of [pair.privateKey, pair.publicKey]) {
      expect(Buffer.from(value, 'base64url')).toHaveLength(32)
    }
    // base64url 不应出现 + / = 这些字符
    expect(pair.privateKey).not.toMatch(/[+/=]/)
    expect(pair.publicKey).not.toMatch(/[+/=]/)
  })

  it('每次生成的密钥对都不同', () => {
    expect(generateRealityKeypair().privateKey).not.toBe(generateRealityKeypair().privateKey)
  })

  it('short id 是 16 位 hex（8 字节，sing-box 上限）', () => {
    const shortId = generateRealityShortId()
    expect(shortId).toMatch(/^[0-9a-f]{16}$/)
    expect(Buffer.from(shortId, 'hex')).toHaveLength(8)
  })
})

describe('REALITY 参数规范化', () => {
  it('short id 只接受偶数长度 hex 且不超过 8 字节', () => {
    expect(normalizeRealityShortId('465303cd0ce82f53')).toBe('465303cd0ce82f53')
    expect(normalizeRealityShortId('465303CD0CE82F53')).toBe('465303cd0ce82f53')
    expect(normalizeRealityShortId('465303cd')).toBe('465303cd')
    // 奇数长度
    expect(normalizeRealityShortId('abc')).toBeUndefined()
    // 非 hex
    expect(normalizeRealityShortId('zzzz')).toBeUndefined()
    // 超过 8 字节
    expect(normalizeRealityShortId('465303cd0ce82f5300')).toBeUndefined()
    // 空值表示不指定
    expect(normalizeRealityShortId('')).toBeUndefined()
    expect(normalizeRealityShortId(null)).toBeUndefined()
  })

  it('server name 去空白，空值返回 undefined', () => {
    expect(normalizeRealityServerName('  www.example.com ')).toBe('www.example.com')
    expect(normalizeRealityServerName('')).toBeUndefined()
    expect(normalizeRealityServerName(null)).toBeUndefined()
  })
})
