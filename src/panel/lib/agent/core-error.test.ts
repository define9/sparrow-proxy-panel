import { describe, expect, it } from 'vitest'
import { cleanCoreError } from './core-error'

describe('cleanCoreError', () => {
  it('剥掉 ANSI 颜色码', () => {
    const raw = '\u001b[31mFATAL\u001b[0m[0000] start service: TLS required'
    expect(cleanCoreError(raw)).toBe('FATAL[0000] start service: TLS required')
  })

  it('去掉行尾空白并压缩连续空行', () => {
    const raw = 'line one   \n\n\n\nline two\t\n'
    expect(cleanCoreError(raw)).toBe('line one\n\nline two')
  })

  it('保留真正的空行（单行间隔）', () => {
    expect(cleanCoreError('a\n\nb')).toBe('a\n\nb')
  })

  it('按上限截断', () => {
    expect(cleanCoreError('x'.repeat(100), 10)).toHaveLength(10)
  })

  it('空输入返回空串', () => {
    expect(cleanCoreError('  \n \n ')).toBe('')
  })
})
