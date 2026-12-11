import type { AuthedUser, Env, UserRow } from './env'
import { HttpError } from './env'

const te = new TextEncoder()
const PBKDF2_ITER = 120_000

function b64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function unb64(text: string): Uint8Array {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

export function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', te.encode(text)))
}

export async function randomToken(bytes = 32): Promise<string> {
  const raw = crypto.getRandomValues(new Uint8Array(bytes))
  return b64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, key, 256)
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(new Uint8Array(bits))}`
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
  const iter = Number(parts[1]) || PBKDF2_ITER
  const salt = unb64(parts[2])
  const expected = unb64(parts[3])
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, expected.length * 8),
  )
  if (bits.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < bits.length; i += 1) diff |= bits[i] ^ expected[i]
  return diff === 0
}

export function toUser(row: UserRow): AuthedUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role === 'admin' ? 'admin' : 'member',
    createdAt: row.created_at,
  }
}

export async function countUsers(env: Env): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  return Number(row?.n ?? 0)
}

export async function createUser(
  env: Env,
  input: { username: string; password: string; displayName?: string | null; role?: 'admin' | 'member' },
): Promise<AuthedUser> {
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  const username = input.username.trim()
  const passwordHash = await hashPassword(input.password)
  try {
    await env.DB.prepare(
      'INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(id, username, passwordHash, input.displayName ?? null, input.role ?? 'member', now, now)
      .run()
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw new HttpError(409, '这个用户名已经被用了', 'username_taken')
    throw error
  }
  return { id, username, displayName: input.displayName ?? null, role: input.role ?? 'member', createdAt: now }
}

export async function findUser(env: Env, username: string): Promise<UserRow | null> {
  return env.DB.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').bind(username.trim()).first<UserRow>()
}

export async function createSession(
  env: Env,
  userId: string,
  userAgent: string | null,
  ip: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const days = Number(env.NEST_SESSION_DAYS ?? 30) || 30
  const token = await randomToken(32)
  const id = await sha256Hex(token)
  const created = new Date()
  const expires = new Date(created.getTime() + days * 86_400_000)
  await env.DB.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, userId, created.toISOString(), expires.toISOString(), userAgent, ip)
    .run()
  return { token, expiresAt: expires.toISOString() }
}

export async function resolveSession(env: Env, token: string | undefined): Promise<AuthedUser | null> {
  if (!token) return null
  const id = await sha256Hex(token)
  const row = await env.DB.prepare(
    `SELECT u.*, s.expires_at AS session_expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
  )
    .bind(id)
    .first<UserRow & { session_expires: string }>()
  if (!row) return null
  if (Date.parse(row.session_expires) < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run()
    return null
  }
  return toUser(row)
}

export async function destroySession(env: Env, token: string | undefined): Promise<void> {
  if (!token) return
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(token)).run()
}

export async function createApiToken(
  env: Env,
  userId: string,
  name: string,
): Promise<{ token: string; id: string; prefix: string }> {
  const raw = await randomToken(30)
  const token = `nest_${raw}`
  const id = crypto.randomUUID()
  const prefix = token.slice(0, 12)
  await env.DB.prepare(
    'INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, userId, name.trim().slice(0, 60) || 'token', await sha256Hex(token), prefix, new Date().toISOString())
    .run()
  return { token, id, prefix }
}

export async function resolveApiToken(env: Env, token: string): Promise<AuthedUser | null> {
  const hash = await sha256Hex(token)
  const row = await env.DB.prepare(
    'SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?',
  )
    .bind(hash)
    .first<UserRow>()
  if (!row) return null
  await env.DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?').bind(new Date().toISOString(), hash).run()
  return toUser(row)
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return out
}

export async function getAuth(env: Env, request: Request): Promise<AuthedUser | null> {
  const auth = request.headers.get('authorization')
  if (auth?.startsWith('Bearer nest_')) return resolveApiToken(env, auth.slice(7).trim())
  const token = parseCookies(request.headers.get('cookie')).nest_session
  return resolveSession(env, token)
}

export function sessionCookie(token: string, maxAgeDays: number, secure: boolean): string {
  const parts = [
    `nest_session=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeDays * 86400}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearCookie(): string {
  return 'nest_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
}

export function clientIp(request: Request): string | null {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
}
