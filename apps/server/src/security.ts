import type { FastifyReply, FastifyRequest } from 'fastify'
import type { DB } from './db'
import { resolveApiToken, resolveSession, type AuthUser } from './auth'

export class HttpError extends Error {
  statusCode: number
  code: string
  constructor(statusCode: number, message: string, code = 'error') {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>()
  constructor(
    private limit: number,
    private windowMs: number,
  ) {}

  /** 返回 true 表示放行 */
  take(key: string): boolean {
    const now = Date.now()
    const cur = this.hits.get(key)
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs })
      return true
    }
    cur.count++
    return cur.count <= this.limit
  }

  reset(key: string): void {
    this.hits.delete(key)
  }

  cleanup(now = Date.now()): void {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key)
  }
}

export interface RequestAuth {
  user: AuthUser
  via: 'cookie' | 'bearer'
}

export function readToken(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization
  if (header?.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  const cookie = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies?.nest_session
  return cookie
}

export function getAuth(db: DB, req: FastifyRequest): RequestAuth | null {
  const header = req.headers.authorization
  if (header?.toLowerCase().startsWith('bearer ')) {
    const user = resolveApiToken(db, header.slice(7).trim())
    if (user) return { user, via: 'bearer' }
    return null
  }
  const cookie = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies?.nest_session
  const user = resolveSession(db, cookie)
  if (user) return { user, via: 'cookie' }
  return null
}

export function requireAuth(db: DB, req: FastifyRequest): AuthUser {
  const auth = getAuth(db, req)
  if (!auth) throw new HttpError(401, '请先登录', 'unauthorized')
  return auth.user
}

/** 跨站请求防护：Cookie 鉴权的写操作必须同源。 */
export function assertSameOrigin(req: FastifyRequest, publicOrigin: string | null): void {
  const method = req.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return
  const header = req.headers.authorization
  if (header?.toLowerCase().startsWith('bearer ')) return
  const origin = req.headers.origin
  if (!origin) return // 非浏览器客户端（curl/脚本）允许
  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    throw new HttpError(403, '来源不合法', 'bad_origin')
  }
  const host = req.headers.host ?? ''
  if (originHost === host) return
  if (publicOrigin) {
    try {
      if (new URL(publicOrigin).host === originHost) return
    } catch {
      /* ignore */
    }
  }
  throw new HttpError(403, '跨站请求被拒绝', 'bad_origin')
}

export function clientIp(req: FastifyRequest): string {
  return (req.ip || 'unknown').replace(/^::ffff:/, '')
}

export function sendError(reply: FastifyReply, err: unknown): void {
  if (err instanceof HttpError) {
    reply.status(err.statusCode).send({ error: err.message, code: err.code })
    return
  }
  const message = err instanceof Error ? err.message : String(err)
  reply.status(500).send({ error: message || '服务器错误', code: 'internal' })
}
