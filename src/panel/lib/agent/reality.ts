import 'server-only'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { openSecret, sealSecret } from './secret'

/**
 * REALITY 默认伪装目标。
 *
 * 只在节点既没填 sni、host 又还没回填时兜底。真实使用应该由管理员指定
 * 一个自己控制的域名，否则握手目标不可控。
 */
export const DEFAULT_REALITY_SERVER = 'www.cloudflare.com'

/**
 * REALITY 密钥对。
 *
 * sing-box 的 REALITY 服务端要一对 X25519 密钥：
 *   - `private_key`：base64url（无 padding）的 32 字节原始私钥
 *   - `public_key`：base64url（无 padding）的 32 字节原始公钥（写进订阅给客户端）
 *
 * sing-box v1.14.x 没有 `generate reality-keypair` 子命令，所以这里自己生成。
 * Node 的 x25519 密钥对导出后是 DER 包装：
 *   - PKCS#8 私钥 DER 末尾 32 字节 = 原始私钥
 *   - SPKI 公钥 DER 末尾 32 字节 = 原始公钥
 * 取出这 32 字节再做 base64url，正好是 sing-box 要的格式。
 */
export interface RealityKeypair {
  privateKey: string
  publicKey: string
}

/** 生成 REALITY 密钥对 */
export function generateRealityKeypair(): RealityKeypair {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' })
  const publicDer = publicKey.export({ type: 'spki', format: 'der' })
  return {
    privateKey: privateDer.subarray(privateDer.length - 32).toString('base64url'),
    publicKey: publicDer.subarray(publicDer.length - 32).toString('base64url')
  }
}

/**
 * 生成 REALITY short id。
 *
 * sing-box 两端都按 hex 解码 short_id，解码后最长 8 字节，
 * 所以这里生成 8 字节 → 16 位 hex。
 */
export function generateRealityShortId(): string {
  return randomBytes(8).toString('hex')
}

/**
 * 私钥落库 / 读取。
 *
 * 私钥等同于节点身份凭据，不能明文存数据库；沿用节点密钥那套
 * MASTER_KEY + AES-256-GCM 的封装（v1$<sha256>$<iv>$<tag>$<cipher>）。
 */
export function sealRealityPrivateKey(privateKey: string): string {
  return sealSecret(privateKey)
}

/** 读取私钥；未配置或解不开时返回空串（内核会拒绝空私钥，面板侧给出明确报错） */
export function openRealityPrivateKey(stored?: string | null): string {
  if (!stored) return ''
  return openSecret(stored) ?? ''
}

/**
 * 校验 short id 格式：偶数长度 hex，且解码后不超过 8 字节。
 * 空值返回 undefined 表示「不指定」，sing-box 会用默认的 8 字节 0。
 */
export function normalizeRealityShortId(raw?: string | null): string | undefined {
  const value = (raw ?? '').trim().toLowerCase()
  if (!value) return undefined
  if (!/^[0-9a-f]+$/.test(value) || value.length % 2 !== 0) return undefined
  if (value.length > 16) return undefined
  return value
}

/**
 * 校验 REALITY 的 server_name。
 *
 * sing-box 服务端会把 `tls.server_name` 放进证书允许名单，空值会让内核拒绝启动；
 * REALITY 场景下它同时是握手伪装目标（一般填一个真实存在的域名）。
 */
export function normalizeRealityServerName(raw?: string | null): string | undefined {
  const value = (raw ?? '').trim()
  if (!value) return undefined
  return value
}
