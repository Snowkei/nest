import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import type { DB } from './db'
import { newId, nowIso } from '@nest/core'

export const MIN_PASSWORD_LENGTH = 8

export interface AuthUser {
  id: string
  username: string
  displayName: string | null
  role: 'admin' | 'member'
  createdAt: string
}

interface UserRow {
  id: string
  username: string
  password_hash: string
  display_name: string | null
  role: string | null
  created_at: string
  updated_at: string
}

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEYLEN = 32

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const key = scryptSync(password, salt, KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 128 * 1024 * 1024,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = stored.split('$')
    if (scheme !== 'scrypt') return false
    const salt = Buffer.from(saltB64, 'base64url')
    const expected = Buffer.from(hashB64, 'base64url')
    const key = scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 128 * 1024 * 1024,
    })
    return key.length === expected.length && timingSafeEqual(key, expected)
  } catch {
    return false
  }
}

export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex')
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function validateUsername(username: string): string | null {
  const value = String(username ?? '').trim()
  if (value.length < 3 || value.length > 32) return '用户名长度需在 3–32 个字符之间'
  if (!/^[a-zA-Z0-9_.-]+$/.test(value)) return '用户名只能包含字母、数字、下划线、点和短横线'
  return null
}

export function userCount(db: DB): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }
  return Number(row?.n ?? 0)
}

const toUser = (row: UserRow): AuthUser => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  role: row.role === 'admin' ? 'admin' : 'member',
  createdAt: row.created_at,
})

export function createUser(db: DB, username: string, password: string, displayName?: string | null): AuthUser {
  const id = newId()
  const now = nowIso()
  const role = userCount(db) === 0 ? 'admin' : 'member'
  db.prepare(
    'INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, username.trim(), hashPassword(password), displayName?.trim() || null, role, now, now)
  return { id, username: username.trim(), displayName: displayName?.trim() || null, role, createdAt: now }
}

export function findUserRow(db: DB, username: string): UserRow | null {
  return (db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username) as UserRow | undefined) ?? null
}

export function verifyUserPassword(db: DB, username: string, password: string): AuthUser | null {
  const row = findUserRow(db, username)
  if (!row) return null
  if (!verifyPassword(password, row.password_hash)) return null
  return toUser(row)
}

export function changePassword(db: DB, userId: string, password: string): void {
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(password),
    nowIso(),
    userId,
  )
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
}

export function createSession(
  db: DB,
  userId: string,
  days: number,
  userAgent?: string | null,
  ip?: string | null,
): { token: string; expiresAt: string } {
  const token = randomToken(32)
  const id = sha256(token)
  const created = new Date()
  const expires = new Date(created.getTime() + days * 86_400_000)
  db.prepare(
    'INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, userId, created.toISOString(), expires.toISOString(), userAgent ?? null, ip ?? null)
  return { token, expiresAt: expires.toISOString() }
}

export function resolveSession(db: DB, token: string | undefined): AuthUser | null {
  if (!token) return null
  const id = sha256(token)
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
    )
    .get(id) as (UserRow & { expires_at: string }) | undefined
  if (!row) return null
  if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    return null
  }
  return toUser(row)
}

export function destroySession(db: DB, token: string | undefined): void {
  if (!token) return
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token))
}

export function destroyAllSessions(db: DB, userId: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
}

export function cleanupSessions(db: DB): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso())
}

export function createApiToken(db: DB, userId: string, name: string): { id: string; token: string; prefix: string } {
  const raw = `nest_${randomToken(24)}`
  const id = newId()
  const prefix = raw.slice(0, 12)
  db.prepare(
    'INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name.trim().slice(0, 64) || '未命名令牌', sha256(raw), prefix, nowIso())
  return { id, token: raw, prefix }
}

export function resolveApiToken(db: DB, raw: string | undefined): AuthUser | null {
  if (!raw || !raw.startsWith('nest_')) return null
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.created_at, t.id AS token_id
       FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`,
    )
    .get(sha256(raw)) as (UserRow & { token_id: string }) | undefined
  if (!row) return null
  db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), row.token_id)
  return toUser(row)
}

export function listApiTokens(db: DB, userId: string) {
  return db
    .prepare('SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null }[]
}

export function deleteApiToken(db: DB, userId: string, id: string): boolean {
  const res = db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, userId)
  return Number(res.changes) > 0
}
