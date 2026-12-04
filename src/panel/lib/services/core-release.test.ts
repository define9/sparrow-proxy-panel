import { describe, expect, it } from 'vitest'
import { normalizeCoreRelease } from '@/lib/services/core-release'

const digest = 'sha256:' + 'a'.repeat(64)

function release(tag: string, assetNames: string[], published = '2026-01-01T00:00:00Z') {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: published,
    assets: assetNames.map((name) => ({
      name,
      browser_download_url: `https://example.com/${name}`,
      digest,
      size: 1024
    }))
  }
}

describe('normalizeCoreRelease', () => {
  it('把 sing-box 的资产名映射到平台键，并过滤 glibc/musl 变体与安装包', () => {
    const view = normalizeCoreRelease(
      [
        release('v1.14.7', [
          'sing-box-1.14.7-linux-amd64.tar.gz',
          'sing-box-1.14.7-linux-amd64-glibc.tar.gz',
          'sing-box-1.14.7-linux-arm64.tar.gz',
          'sing-box-1.14.7-darwin-arm64.tar.gz',
          'sing-box-1.14.7-windows-amd64.zip',
          'sing-box_1.14.7_linux_amd64.deb'
        ])
      ],
      { kind: 'sing-box' }
    )

    expect(view.version).toBe('1.14.7')
    expect(view.source).toBe('github')
    expect(Object.keys(view.assets).sort()).toEqual([
      'darwin-arm64',
      'linux-amd64',
      'linux-arm64',
      'windows-amd64'
    ])
    // glibc 变体不该覆盖主流资产
    expect(view.assets['linux-amd64']?.upstream).toBe(
      'https://example.com/sing-box-1.14.7-linux-amd64.tar.gz'
    )
    expect(view.assets['linux-amd64']?.binary).toBe('sing-box')
    expect(view.assets['linux-amd64']?.archive).toBe('tar.gz')
    expect(view.assets['windows-amd64']?.archive).toBe('zip')
    expect(view.assets['linux-amd64']?.url).toBe(
      '/api/v1/public/core/download/sing-box/1.14.7/linux-amd64'
    )
  })

  it('按 Xray 的显式映射解析平台，忽略 .dgst 伴随文件', () => {
    const view = normalizeCoreRelease(
      [
        release('v26.11.9', [
          'Xray-linux-64.zip',
          'Xray-linux-arm64-v8a.zip',
          'Xray-macos-arm64-v8a.zip',
          'Xray-windows-64.zip',
          'Xray-linux-64.zip.dgst'
        ])
      ],
      { kind: 'xray' }
    )

    expect(Object.keys(view.assets).sort()).toEqual([
      'darwin-arm64',
      'linux-amd64',
      'linux-arm64',
      'windows-amd64'
    ])
    expect(view.assets['linux-amd64']?.binary).toBe('xray')
  })

  it('跳过 draft、prerelease 和取不出版本号的 tag，取最新正式版', () => {
    const view = normalizeCoreRelease(
      [
        { ...release('v2.0.0', ['sing-box-2.0.0-linux-amd64.tar.gz']), prerelease: true },
        { ...release('v3.0.0', ['sing-box-3.0.0-linux-amd64.tar.gz']), draft: true },
        release('nightly', ['sing-box-nightly-linux-amd64.tar.gz']),
        release('v1.0.0', ['sing-box-1.0.0-linux-amd64.tar.gz'], '2025-01-01T00:00:00Z')
      ],
      { kind: 'sing-box' }
    )

    expect(view.version).toBe('1.0.0')
  })

  it('缺少 sha256 digest 的资产直接丢掉', () => {
    const raw = release('v1.0.0', ['sing-box-1.0.0-linux-amd64.tar.gz'])
    raw.assets[0]!.digest = '' as never

    const view = normalizeCoreRelease([raw], { kind: 'sing-box' })
    expect(view.source).toBe('none')
    expect(view.assets).toEqual({})
  })

  it('没有可用资产时返回 source=none，不抛错', () => {
    expect(normalizeCoreRelease([], { kind: 'xray' }).source).toBe('none')
    expect(normalizeCoreRelease(null, { kind: 'xray' }).source).toBe('none')
  })
})
