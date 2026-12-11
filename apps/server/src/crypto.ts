import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { AppConfig } from './config'

function loadKey(config: AppConfig): Buffer {
  if (existsSync(config.keyFile)) {
    const raw = readFileSync(config.keyFile, 'utf8').trim()
    const key = Buffer.from(raw, 'base64')
    if (key.length === 32) return key
  }
  const key = randomBytes(32)
  writeFileSync(config.keyFile, key.toString('base64'), { mode: 0o600 })
  try {
    chmodSync(config.keyFile, 0o600)
  } catch {
    /* ignore */
  }
  return key
}

let cached: { file: string; key: Buffer } | null = null

export function serverKey(config: AppConfig): Buffer {
  if (cached?.file === config.keyFile) return cached.key
  const key = loadKey(config)
  cached = { file: config.keyFile, key }
  return key
}

export interface SealedBox {
  v: 1
  iv: string
  tag: string
  data: string
}

/** 用服务端密钥封装一段敏感配置（同步口令等）。 */
export function sealSecret(config: AppConfig, plain: string): SealedBox {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', serverKey(config), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }
}

export function openSecret(config: AppConfig, box: SealedBox | undefined | null): string | null {
  if (!box || box.v !== 1) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', serverKey(config), Buffer.from(box.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(box.tag, 'base64'))
    const plain = Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()])
    return plain.toString('utf8')
  } catch {
    return null
  }
}

export interface EncryptedEnvelope {
  nest: 'encrypted'
  v: 1
  salt: string
  iv: string
  tag: string
  data: string
}

/** 端到端加密同步快照（口令只在本机内存中派生密钥）。 */
export function encryptSnapshot(passphrase: string, plain: Buffer): Buffer {
  const salt = randomBytes(16)
  const key = scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain), cipher.final()])
  const envelope: EncryptedEnvelope = {
    nest: 'encrypted',
    v: 1,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }
  return Buffer.from(JSON.stringify(envelope))
}

export function decryptSnapshot(passphrase: string, raw: Buffer): Buffer {
  const parsed = JSON.parse(raw.toString('utf8')) as EncryptedEnvelope
  if (parsed.nest !== 'encrypted' || parsed.v !== 1) throw new Error('不是有效的加密快照')
  const salt = Buffer.from(parsed.salt, 'base64')
  const key = scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()])
}
