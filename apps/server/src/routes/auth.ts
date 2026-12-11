import type { FastifyInstance } from 'fastify'
import {
  changePassword,
  createApiToken,
  createSession,
  createUser,
  deleteApiToken,
  destroySession,
  listApiTokens,
  userCount,
  validateUsername,
  verifyUserPassword,
} from '../auth'
import { getAuth, HttpError, RateLimiter, clientIp } from '../security'
import { getSharedSetting } from '../services/settings'
import { guard, user, type RouteDeps } from './shared'

const MIN_PASSWORD = 8
const loginLimiter = new RateLimiter(20, 5 * 60_000)

export function authRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    const cookieOpts = () => ({
      path: '/',
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: deps.config.secureCookies,
      maxAge: deps.config.sessionDays * 86_400,
    })

    app.get(
      '/auth/me',
      guard(async (req, reply) => {
        const auth = getAuth(deps.db, req)
        if (!auth) {
          reply.status(401).send({ error: '未登录', code: 'unauthorized' })
          return
        }
        reply.send({ user: auth.user, via: auth.via })
      }),
    )

    app.post(
      '/auth/register',
      guard(async (req, reply) => {
        const body = (req.body ?? {}) as { username?: string; password?: string; displayName?: string }
        const open = userCount(deps.db) === 0 || getSharedSetting<boolean>(deps.db, 'auth.allowRegistration') === true
        if (!open) throw new HttpError(403, '这个巢暂时不接受新成员，请让管理员在设置里打开注册', 'registration_closed')
        const usernameError = validateUsername(String(body.username ?? '').trim())
        if (usernameError) throw new HttpError(400, usernameError, 'invalid_username')
        if (!body.password || body.password.length < MIN_PASSWORD) {
          throw new HttpError(400, `密码至少 ${MIN_PASSWORD} 位`, 'weak_password')
        }
        const username = String(body.username).trim()
        const created = createUser(deps.db, username, body.password, body.displayName ?? null)
        const { token } = createSession(
          deps.db,
          created.id,
          deps.config.sessionDays,
          req.headers['user-agent'],
          clientIp(req),
        )
        reply.setCookie('nest_session', token, cookieOpts())
        reply.status(201).send({ user: created })
      }),
    )

    app.post(
      '/auth/login',
      guard(async (req, reply) => {
        const ip = clientIp(req)
        if (!loginLimiter.take(ip)) throw new HttpError(429, '登录过于频繁，请 5 分钟后再试', 'rate_limited')
        const body = (req.body ?? {}) as { username?: string; password?: string }
        const username = String(body.username ?? '').trim()
        const found = verifyUserPassword(deps.db, username, String(body.password ?? ''))
        if (!found) throw new HttpError(401, '用户名或密码错误', 'bad_credentials')
        loginLimiter.reset(ip)
        const { token } = createSession(
          deps.db,
          found.id,
          deps.config.sessionDays,
          req.headers['user-agent'],
          clientIp(req),
        )
        reply.setCookie('nest_session', token, cookieOpts())
        reply.send({ user: found })
      }),
    )

    app.post(
      '/auth/logout',
      guard(async (req, reply) => {
        destroySession(deps.db, req.cookies?.nest_session)
        reply.clearCookie('nest_session', { path: '/' })
        reply.send({ ok: true })
      }),
    )

    app.post(
      '/auth/password',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { current?: string; next?: string }
        if (!body.current || !body.next) throw new HttpError(400, '请填写当前密码和新密码', 'bad_request')
        if (body.next.length < MIN_PASSWORD) throw new HttpError(400, `密码至少 ${MIN_PASSWORD} 位`, 'weak_password')
        const verified = verifyUserPassword(deps.db, me.username, body.current)
        if (!verified) throw new HttpError(400, '当前密码不正确', 'bad_password')
        changePassword(deps.db, me.id, body.next)
        reply.send({ ok: true })
      }),
    )

    app.get(
      '/auth/tokens',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send({ items: listApiTokens(deps.db, me.id) })
      }),
    )

    app.post(
      '/auth/tokens',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { name?: string }
        const created = createApiToken(deps.db, me.id, String(body.name ?? '浏览器扩展').slice(0, 60))
        reply.status(201).send(created)
      }),
    )

    app.delete(
      '/auth/tokens/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        if (!deleteApiToken(deps.db, me.id, id)) throw new HttpError(404, '令牌不存在', 'not_found')
        reply.send({ ok: true })
      }),
    )
  }
}
