import { describe, expect, it } from 'vitest'
import { normalizePublicIp } from './source-ip'

describe('normalizePublicIp', () => {
  it('接受公网 IPv4', () => {
    expect(normalizePublicIp('1.2.3.4')).toBe('1.2.3.4')
    expect(normalizePublicIp('8.8.8.8')).toBe('8.8.8.8')
  })

  it('取 x-forwarded-for 的第一段', () => {
    expect(normalizePublicIp('1.2.3.4, 5.6.7.8, 9.10.11.12')).toBe('1.2.3.4')
  })

  it('去掉 IPv4 端口', () => {
    expect(normalizePublicIp('1.2.3.4:443')).toBe('1.2.3.4')
  })

  it('接受公网 IPv6', () => {
    expect(normalizePublicIp('2001:db8::1')).toBe('2001:db8::1')
    expect(normalizePublicIp('2400:cb00::1')).toBe('2400:cb00::1')
  })

  it('去掉 IPv6 方括号与端口', () => {
    expect(normalizePublicIp('[2400:cb00::1]:443')).toBe('2400:cb00::1')
  })

  it('拒绝私网与保留地址', () => {
    expect(normalizePublicIp('10.0.0.5')).toBeUndefined()
    expect(normalizePublicIp('172.16.0.1')).toBeUndefined()
    expect(normalizePublicIp('192.168.1.1')).toBeUndefined()
    expect(normalizePublicIp('127.0.0.1')).toBeUndefined()
    expect(normalizePublicIp('169.254.1.1')).toBeUndefined()
    expect(normalizePublicIp('100.64.0.1')).toBeUndefined()
    expect(normalizePublicIp('0.0.0.0')).toBeUndefined()
    expect(normalizePublicIp('224.0.0.1')).toBeUndefined()
  })

  it('拒绝 IPv6 本地地址', () => {
    expect(normalizePublicIp('::1')).toBeUndefined()
    expect(normalizePublicIp('fe80::1')).toBeUndefined()
    expect(normalizePublicIp('fc00::1')).toBeUndefined()
    expect(normalizePublicIp('ff02::1')).toBeUndefined()
  })

  it('拒绝 IPv4 映射的私网 IPv6', () => {
    expect(normalizePublicIp('::ffff:10.0.0.1')).toBeUndefined()
    expect(normalizePublicIp('::ffff:1.2.3.4')).toBe('::ffff:1.2.3.4')
  })

  it('拒绝空值与非法值', () => {
    expect(normalizePublicIp(undefined)).toBeUndefined()
    expect(normalizePublicIp(null)).toBeUndefined()
    expect(normalizePublicIp('')).toBeUndefined()
    expect(normalizePublicIp('   ')).toBeUndefined()
    expect(normalizePublicIp('not-an-ip')).toBeUndefined()
    expect(normalizePublicIp('999.1.1.1')).toBeUndefined()
    expect(normalizePublicIp('1.2.3')).toBeUndefined()
  })
})
