import { Hono } from 'hono'
import { buildNetscape, parseNetscape, evaluateRules, mergeRecords, normalizeTags, nowIso, parseSearch } from '@nest/core'
import type { AccountInfo, Bookmark, RuleBundle, SmartRules } from '@nest/core'
import type { AuthedUser, Env } from './env'
import { HttpError } from './env'
import { buildSnapshot, applySnapshot } from './snapshot'
import { loadConfig, publicConfig, saveConfig, testConfig, runSync } from './sync'
import {
  createBookmark, createCollection, createNavProfile, deleteCollection, deleteNavProfile, ensureSchema,
  getAllSettings, getBookmark, getNavProfile, getOwnCollection, hardDelete, listBookmarks, listNavProfiles,
  listTags, listVisibleCollections, normalizeAccount, restoreBookmark, setSetting, softDelete, statsFor,
  touchBookmark, updateBookmark, updateCollection, updateNavProfile, bulkUpdate, bookmarkCounts, rowToBookmark,
} from './db'
import {
  clearCookie, countUsers, createApiToken, createSession, createUser, destroySession, findUser, getAuth,
  hashPassword, randomToken, resolveSession, sessionCookie, toUser, verifyPassword,
} from './auth'

type Vars = { user: AuthedUser; userOptional: AuthedUser | null }
const app = new Hono<{ Bindings: Env; Variables: Vars }>()

const SNAPSHOT_VERSION = 2
const SECURE_COOKIES = (env: Env) => env.NEST_SECURE_COOKIES !== '0'
const SESSION_DAYS = (env: Env) => Number(env.NEST_SESSION_DAYS ?? 30) || 30

async function cookieFor(env: Env, token: string): Promise<string> {
  return sessionCookie(token, SESSION_DAYS(env), SECURE_COOKIES(env))
}

function publicOrigin(env: Env): string | null {
  return env.NEST_PUBLIC_ORIGIN ? env.NEST_PUBLIC_ORIGIN.replace(/\/$/, '') : null
}

function originAllowed(env: Env, request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return false
  const allowed = publicOrigin(env)
  if (allowed && origin === allowed) return true
  const url = new URL(request.url)
  if (origin === url.origin) return true
  return origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')
}

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin')
  if (origin && originAllowed(c.env, c.req.raw)) {
    c.header('access-control-allow-origin', origin)
    c.header('access-control-allow-credentials', 'true')
    c.header('vary', 'Origin')
    c.header('access-control-allow-headers', 'content-type,authorization')
    c.header('access-control-allow-methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    if (origin && !originAllowed(c.env, c.req.raw)) {
      return c.json({ error: '跨站请求被拒绝', code: 'origin' }, 403)
    }
  }
  await next()
})

app.use('/api/*', async (c, next) => {
  const user = await getAuth(c.env, c.req.raw)
  ;(c as any).set('userOptional', user)
  await next()
})

async function requireUser(c: any): Promise<AuthedUser> {
  const user = c.get('userOptional')
  if (!user) throw new HttpError(401, '请先登录', 'unauthorized')
  return user
}

function fail(c: any, error: unknown) {
  if (error instanceof HttpError) return c.json({ error: error.message, code: error.code }, error.status as any)
  const message = error instanceof Error ? error.message : String(error)
  console.error('worker error', message)
  return c.json({ error: '服务器开小差了', code: 'internal', detail: message }, 500)
}

app.onError((error, c) => fail(c, error))

async function body<T>(c: any): Promise<T> {
  try {
    return (await c.req.json()) as T
  } catch {
    throw new HttpError(400, '请求格式不正确', 'bad_json')
  }
}

// ---------- meta / health ----------
app.get('/api/health', (c) => c.json({ ok: true, name: 'nest', runtime: 'workers', time: new Date().toISOString() }))

app.get('/api/meta', async (c) => {
  const users = await countUsers(c.env)
  const shared = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'auth.allowRegistration' ORDER BY updated_at DESC LIMIT 1")
    .first<{ value: string }>()
  const allowed = shared ? shared.value === 'true' || shared.value === '1' : false
  return c.json({
    app: 'nest',
    version: '0.4.0',
    runtime: 'workers',
    hasUsers: users > 0,
    registrationOpen: users === 0 ? true : allowed,
    collections: 0,
    extension: null,
  })
})

// ---------- auth ----------
app.post('/api/auth/register', async (c) => {
  const input = await body<{ username?: string; password?: string; displayName?: string }>(c)
  const users = await countUsers(c.env)
  if (users > 0) {
    const shared = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'auth.allowRegistration' ORDER BY updated_at DESC LIMIT 1")
      .first<{ value: string }>()
    const allowed = shared ? shared.value === 'true' || shared.value === '1' : false
    const me = await getAuth(c.env, c.req.raw)
    if (!allowed && !me) throw new HttpError(403, '这个巢暂时不接受新成员', 'registration_closed')
  }
  const username = String(input.username ?? '').trim()
  const password = String(input.password ?? '')
  if (username.length < 2) throw new HttpError(400, '用户名至少 2 个字符', 'invalid_username')
  if (password.length < 8) throw new HttpError(400, '密码至少 8 位', 'weak_password')
  const user = await createUser(c.env, {
    username,
    password,
    displayName: String(input.displayName ?? '').trim() || null,
    role: users === 0 ? 'admin' : 'member',
  })
  const session = await createSession(c.env, user.id, c.req.header('user-agent') ?? null, c.req.header('cf-connecting-ip') ?? null)
  c.header('set-cookie', await cookieFor(c.env, session.token))
  return c.json({ user }, 201)
})

app.post('/api/auth/login', async (c) => {
  const input = await body<{ username?: string; password?: string }>(c)
  const row = await findUser(c.env, String(input.username ?? ''))
  if (!row || !(await verifyPassword(row.password_hash, String(input.password ?? '')))) {
    throw new HttpError(401, '用户名或密码不对', 'bad_credentials')
  }
  const session = await createSession(c.env, row.id, c.req.header('user-agent') ?? null, c.req.header('cf-connecting-ip') ?? null)
  c.header('set-cookie', await cookieFor(c.env, session.token))
  return c.json({ user: toUser(row) })
})

app.post('/api/auth/logout', async (c) => {
  const cookie = c.req.header('cookie') ?? ''
  const token = cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith('nest_session='))?.slice('nest_session='.length)
  await destroySession(c.env, token)
  c.header('set-cookie', clearCookie())
  return c.json({ ok: true })
})

app.get('/api/auth/me', async (c) => {
  const user = await requireUser(c)
  return c.json({ user })
})

const changePasswordHandler = async (c: any) => {
  const user = await requireUser(c)
  const input = await body<{ current?: string; next?: string; currentPassword?: string; newPassword?: string }>(c)
  const current = String(input.current ?? input.currentPassword ?? '')
  const next = String(input.next ?? input.newPassword ?? '')
  const row = await findUser(c.env, user.username)
  if (!row || !(await verifyPassword(row.password_hash, current))) {
    throw new HttpError(403, '当前密码不对', 'bad_password')
  }
  if (next.length < 8) throw new HttpError(400, '新密码至少 8 位', 'weak_password')
  await c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(await hashPassword(next), nowIso(), user.id)
    .run()
  // 其它设备上的会话全部失效
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run()
  const session = await createSession(c.env, user.id, c.req.header('user-agent') ?? null, c.req.header('cf-connecting-ip') ?? null)
  c.header('set-cookie', await cookieFor(c.env, session.token))
  return c.json({ ok: true })
}
app.post('/api/auth/password', changePasswordHandler)
app.patch('/api/auth/password', changePasswordHandler)

app.get('/api/auth/tokens', async (c) => {
  const user = await requireUser(c)
  const rows = await c.env.DB.prepare(
    'SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC',
  )
    .bind(user.id)
    .all()
  return c.json({ items: (rows.results ?? []).map((r: any) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at })) })
})

app.post('/api/auth/tokens', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ name?: string }>(c)
  const created = await createApiToken(c.env, user.id, String(input.name ?? ''))
  return c.json({ token: created.token, id: created.id, prefix: created.prefix }, 201)
})

app.delete('/api/auth/tokens/:id', async (c) => {
  const user = await requireUser(c)
  await c.env.DB.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').bind(c.req.param('id'), user.id).run()
  return c.json({ ok: true })
})

// ---------- collections ----------
app.get('/api/collections', async (c) => {
  const user = await requireUser(c)
  const items = await listVisibleCollections(c.env, user)
  const counts = await bookmarkCounts(c.env, user.id)
  return c.json({
    items: items.map((c2) => ({ ...c2, count: counts.get(c2.id) ?? 0, totalCount: counts.get(c2.id) ?? 0 })),
    totalCount: [...counts.values()].reduce((a, b) => a + b, 0),
  })
})

app.post('/api/collections', async (c) => {
  const user = await requireUser(c)
  const input = await body<any>(c)
  const created = await createCollection(c.env, user.id, input)
  return c.json({ collection: created }, 201)
})

async function ownCollectionOrThrow(c: any, user: AuthedUser) {
  const collection = await getOwnCollection(c.env, user.id, c.req.param('id'))
  if (!collection) throw new HttpError(404, '分组不存在', 'not_found')
  return collection
}

app.get('/api/collections/:id', async (c) => {
  const user = await requireUser(c)
  return c.json({ collection: await ownCollectionOrThrow(c, user) })
})

app.patch('/api/collections/:id', async (c) => {
  const user = await requireUser(c)
  await ownCollectionOrThrow(c, user)
  const input = await body<Record<string, unknown>>(c)
  const updated = await updateCollection(c.env, user.id, c.req.param('id'), input)
  return c.json({ collection: updated })
})

app.delete('/api/collections/:id', async (c) => {
  const user = await requireUser(c)
  await ownCollectionOrThrow(c, user)
  await deleteCollection(c.env, user.id, c.req.param('id'))
  return c.json({ ok: true })
})

app.post('/api/collections/:id/move', async (c) => {
  const user = await requireUser(c)
  await ownCollectionOrThrow(c, user)
  const input = await body<{ parentId?: string | null; beforeId?: string | null; afterId?: string | null }>(c)
  await updateCollection(c.env, user.id, c.req.param('id'), { parentId: input.parentId ?? null })
  return c.json({ ok: true })
})

app.get('/api/tags', async (c) => {
  const user = await requireUser(c)
  return c.json({ items: await listTags(c.env, user) })
})

app.patch('/api/tags/:tag', async (c) => {
  const user = await requireUser(c)
  const from = c.req.param('tag')
  const input = await body<{ name?: string }>(c)
  const to = normalizeTags([input.name ?? ''])[0]
  if (!to) throw new HttpError(400, '标签名不能为空', 'invalid_tag')
  await c.env.DB.prepare('UPDATE OR IGNORE bookmark_tags SET tag = ? WHERE user_id = ? AND tag = ?').bind(to, user.id, from).run()
  return c.json({ ok: true })
})

app.delete('/api/tags/:tag', async (c) => {
  const user = await requireUser(c)
  await c.env.DB.prepare('DELETE FROM bookmark_tags WHERE user_id = ? AND tag = ?').bind(user.id, c.req.param('tag')).run()
  return c.json({ ok: true })
})

app.get('/api/stats', async (c) => {
  const user = await requireUser(c)
  return c.json(await statsFor(c.env, user))
})

// ---------- bookmarks ----------
app.get('/api/bookmarks', async (c) => {
  const user = await requireUser(c)
  const q = c.req.query()
  return c.json(
    await listBookmarks(c.env, user, {
      q: q.q,
      collectionId: q.collection ?? null,
      includeChildren: q.children !== '0',
      tag: q.tag,
      sort: q.sort,
      page: Number(q.page ?? 1),
      pageSize: Number(q.pageSize ?? 60),
      pinnedOnly: q.pinned === '1' || q.pinned === 'true',
      accountState: q.account,
      domain: q.domain,
      trash: q.trash === '1' || q.trash === 'true',
    }),
  )
})

app.get('/api/bookmarks/:id', async (c) => {
  const user = await requireUser(c)
  const bookmark = await getBookmark(c.env, user.id, c.req.param('id'), Boolean(c.req.query('trash')))
  if (!bookmark) throw new HttpError(404, '书签不存在', 'not_found')
  return c.json({ bookmark })
})

app.post('/api/bookmarks', async (c) => {
  const user = await requireUser(c)
  const input = await body<any>(c)
  const result = await createBookmark(c.env, user.id, input)
  if (!result.bookmark.iconHash) {
    void refreshIcon(c.env, user.id, result.bookmark.id, result.bookmark.url, false).catch(() => {})
  }
  return c.json({ bookmark: result.bookmark, created: result.created }, result.created ? 201 : 200)
})

app.patch('/api/bookmarks/:id', async (c) => {
  const user = await requireUser(c)
  const input = await body<any>(c)
  return c.json({ bookmark: await updateBookmark(c.env, user.id, c.req.param('id'), input) })
})

app.delete('/api/bookmarks/:id', async (c) => {
  const user = await requireUser(c)
  const id = c.req.param('id')
  const ok = c.req.query('hard') === 'true' ? await hardDelete(c.env, user.id, id) : await softDelete(c.env, user.id, id)
  if (!ok) throw new HttpError(404, '书签不存在', 'not_found')
  return c.json({ ok: true })
})

app.post('/api/bookmarks/:id/restore', async (c) => {
  const user = await requireUser(c)
  if (!(await restoreBookmark(c.env, user.id, c.req.param('id')))) throw new HttpError(404, '书签不存在', 'not_found')
  return c.json({ ok: true })
})

app.post('/api/bookmarks/:id/visit', async (c) => {
  const user = await requireUser(c)
  await touchBookmark(c.env, user.id, c.req.param('id'))
  return c.json({ ok: true })
})

app.post('/api/bookmarks/bulk', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ ids?: string[]; action?: any }>(c)
  const changed = await bulkUpdate(c.env, user.id, input.ids ?? [], input.action ?? { type: 'none' })
  return c.json({ changed })
})

// ---------- icons ----------
const ICON_MAX = 1_500_000

function iconExt(mime: string): string | null {
  if (mime.includes('png')) return 'png'
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  if (mime.includes('gif')) return 'gif'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('svg')) return 'svg'
  if (mime.includes('x-icon') || mime.includes('vnd.microsoft.icon')) return 'ico'
  return null
}

function sniffMime(bytes: Uint8Array): string {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp'
  if (b[0] === 0x00 && b[1] === 0x00 && (b[2] === 0x01 || b[2] === 0x00)) return 'image/x-icon'
  return 'image/png'
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase()
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)) return true
  if (h === '[::1]' || h === '::1') return true
  return false
}

async function fetchIcon(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const origin = new URL(url)
  const candidates = [`${origin.origin}/favicon.ico`]
  try {
    const res = await fetch(origin.origin, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'NestBot/0.4' } })
    if (res.ok) {
      const html = (await res.text()).slice(0, 120_000)
      const links = [...html.matchAll(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/gi)].map((m) => m[0])
      for (const link of links.slice(0, 4)) {
        const href = link.match(/href=["']([^"']+)["']/i)?.[1]
        if (href) candidates.unshift(new URL(href, origin.origin).toString())
      }
    }
  } catch {
    /* ignore */
  }
  for (const candidate of candidates.slice(0, 5)) {
    try {
      const target = new URL(candidate)
      if (!/^https?:$/.test(target.protocol) || isPrivateHost(target.hostname)) continue
      const res = await fetch(target.toString(), { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'NestBot/0.4' } })
      if (!res.ok) continue
      const buffer = new Uint8Array(await res.arrayBuffer())
      if (!buffer.length || buffer.length > ICON_MAX) continue
      const mime = sniffMime(buffer)
      if (!iconExt(mime)) continue
      return { bytes: buffer, mime }
    } catch {
      /* try next */
    }
  }
  return null
}

async function refreshIcon(env: Env, userId: string, bookmarkId: string, url: string, force: boolean): Promise<boolean> {
  const found = await fetchIcon(url)
  if (!found) return false
  const digest = await crypto.subtle.digest('SHA-256', found.bytes)
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
  await env.BUCKET.put(`icons/${hash}`, found.bytes, { httpMetadata: { contentType: found.mime } })
  await env.DB.prepare('INSERT OR REPLACE INTO icons (hash, mime, source, fetched_at) VALUES (?, ?, ?, ?)')
    .bind(hash, found.mime, 'fetch', nowIso())
    .run()
  await env.DB.prepare('UPDATE bookmarks SET icon_hash = ?, icon_url = ? WHERE id = ? AND user_id = ?')
    .bind(hash, `${new URL(url).origin}/favicon.ico`, bookmarkId, userId)
    .run()
  return true
}

app.get('/api/icons/:hash', async (c) => {
  const hash = c.req.param('hash')
  if (!/^[a-f0-9]{8,64}$/.test(hash)) return c.text('bad icon', 400)
  const icon = await c.env.DB.prepare('SELECT mime FROM icons WHERE hash = ?').bind(hash).first<{ mime: string }>()
  if (!icon) return c.text('not found', 404)
  const object = await c.env.BUCKET.get(`icons/${hash}`)
  if (!object) return c.text('not found', 404)
  return new Response(object.body, {
    headers: { 'content-type': icon.mime, 'cache-control': 'public, max-age=31536000, immutable' },
  })
})

app.post('/api/bookmarks/:id/icon', async (c) => {
  const user = await requireUser(c)
  const bookmark = await getBookmark(c.env, user.id, c.req.param('id'))
  if (!bookmark) throw new HttpError(404, '书签不存在', 'not_found')
  const ok = await refreshIcon(c.env, user.id, bookmark.id, bookmark.url, true)
  return c.json({ ok, iconHash: ok ? (await getBookmark(c.env, user.id, bookmark.id))?.iconHash : null })
})

app.post('/api/icons/refresh-all', async (c) => {
  const user = await requireUser(c)
  const rows = await c.env.DB.prepare(
    "SELECT id, url FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL AND (icon_hash IS NULL OR icon_hash = '') LIMIT 40",
  )
    .bind(user.id)
    .all<{ id: string; url: string }>()
  let done = 0
  for (const row of rows.results ?? []) {
    if (await refreshIcon(c.env, user.id, row.id, row.url, true)) done += 1
  }
  return c.json({ refreshed: done })
})

// ---------- settings ----------
app.get('/api/settings', async (c) => {
  const user = await requireUser(c)
  return c.json({ settings: await getAllSettings(c.env, user.id) })
})

app.put('/api/settings', async (c) => {
  const user = await requireUser(c)
  const input = await body<Record<string, unknown>>(c)
  for (const [key, value] of Object.entries(input)) {
    if (key === 'auth.allowRegistration') {
      if (user.role !== 'admin') throw new HttpError(403, '只有管理员能改这个设置', 'forbidden')
      await c.env.DB.prepare("INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, 'auth.allowRegistration', ?, ?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
        .bind(user.id, JSON.stringify(value), nowIso())
        .run()
    } else {
      await setSetting(c.env, user.id, key, value)
    }
  }
  return c.json({ settings: await getAllSettings(c.env, user.id) })
})

// ---------- nav profiles ----------
const DEFAULT_NAV = {
  groups: [], smartIds: [], showFolders: true, showStats: true, showPinned: true, showRadar: true,
  showRecent: true, showSmart: true, showUngrouped: true, columns: 4,
  background: { type: 'none', color: '#f3efe6', url: '', overlay: 35, blur: 0 }, note: '',
}

function normalizeNavConfig(input: unknown) {
  const raw = (input ?? {}) as Record<string, any>
  const bg = raw.background ?? {}
  return {
    ...DEFAULT_NAV,
    groups: Array.isArray(raw.groups) ? raw.groups.filter((x: unknown) => typeof x === 'string').slice(0, 200) : [],
    smartIds: Array.isArray(raw.smartIds) ? raw.smartIds.filter((x: unknown) => typeof x === 'string').slice(0, 200) : [],
    showFolders: raw.showFolders !== false,
    showStats: raw.showStats !== false,
    showPinned: raw.showPinned !== false,
    showRadar: raw.showRadar !== false,
    showRecent: raw.showRecent !== false,
    showSmart: raw.showSmart !== false,
    showUngrouped: raw.showUngrouped !== false,
    columns: raw.columns === 2 || raw.columns === 3 ? raw.columns : 4,
    background: {
      type: bg.type === 'color' || bg.type === 'image' ? bg.type : 'none',
      color: /^#[0-9a-fA-F]{6}$/.test(String(bg.color ?? '')) ? String(bg.color) : '#f3efe6',
      url: String(bg.url ?? '').slice(0, 2000),
      overlay: Math.max(0, Math.min(100, Number(bg.overlay ?? 35))),
      blur: Math.max(0, Math.min(24, Number(bg.blur ?? 0))),
    },
    note: String(raw.note ?? '').slice(0, 200),
  }
}

app.get('/api/nav-profiles', async (c) => {
  const user = await requireUser(c)
  const items = await listNavProfiles(c.env, user.id)
  return c.json({ items: items.map((p) => ({ ...p, config: normalizeNavConfig(p.config) })) })
})

app.post('/api/nav-profiles', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ name?: string; config?: unknown }>(c)
  const created = await createNavProfile(c.env, user.id, { name: input.name ?? '导航配置', config: normalizeNavConfig(input.config) })
  return c.json({ profile: { ...created, config: normalizeNavConfig(created.config) } }, 201)
})

app.patch('/api/nav-profiles/:id', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ name?: string; config?: unknown }>(c)
  const updated = await updateNavProfile(c.env, user.id, c.req.param('id'), {
    name: input.name,
    config: input.config === undefined ? undefined : normalizeNavConfig(input.config),
  })
  return c.json({ profile: { ...updated, config: normalizeNavConfig(updated.config) } })
})

app.delete('/api/nav-profiles/:id', async (c) => {
  const user = await requireUser(c)
  if (!(await deleteNavProfile(c.env, user.id, c.req.param('id')))) throw new HttpError(404, '配置不存在', 'not_found')
  return c.json({ ok: true })
})

app.post('/api/nav-profiles/:id/duplicate', async (c) => {
  const user = await requireUser(c)
  const source = await getNavProfile(c.env, user.id, c.req.param('id'))
  if (!source) throw new HttpError(404, '配置不存在', 'not_found')
  const created = await createNavProfile(c.env, user.id, { name: `${source.name} 副本`, config: source.config })
  return c.json({ profile: { ...created, config: normalizeNavConfig(created.config) } }, 201)
})

// ---------- uploads ----------
const MAX_UPLOAD = 8 * 1024 * 1024

app.post('/api/uploads', async (c) => {
  await requireUser(c)
  const input = await body<{ data?: string }>(c)
  const raw = String(input.data ?? '')
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp|gif|avif));base64,(.+)$/)
  if (!match) throw new HttpError(400, '只支持 PNG / JPEG / WebP / GIF / AVIF 图片', 'bad_image')
  const binary = Uint8Array.from(atob(match[2]), (ch) => ch.charCodeAt(0))
  if (!binary.length || binary.length > MAX_UPLOAD) throw new HttpError(400, '图片大小需要在 8MB 以内', 'too_large')
  const ext = match[1].split('/')[1].replace('jpeg', 'jpg')
  const digest = await crypto.subtle.digest('SHA-256', binary)
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const name = `${hash.slice(0, 32)}.${ext}`
  await c.env.BUCKET.put(`uploads/${name}`, binary, { httpMetadata: { contentType: match[1] } })
  return c.json({ url: `/api/uploads/${name}`, hash: hash.slice(0, 32), bytes: binary.length })
})

app.get('/api/uploads/:name', async (c) => {
  const name = c.req.param('name')
  if (!/^[a-f0-9]{32}\.(png|jpg|webp|gif|avif)$/.test(name)) return c.text('bad upload', 400)
  const object = await c.env.BUCKET.get(`uploads/${name}`)
  if (!object) return c.text('not found', 404)
  return new Response(object.body, {
    headers: { 'content-type': object.httpMetadata?.contentType ?? 'image/png', 'cache-control': 'public, max-age=31536000, immutable' },
  })
})

// ---------- rules ----------
app.post('/api/rules/import', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ rules?: unknown; json?: unknown; apply?: boolean }>(c)
  const payload = input.rules ?? input.json ?? input
  const bundles = parseBundles(payload)
  const existing = (await listVisibleCollections(c.env, user)).filter((x) => x.kind === 'smart' && x.userId === user.id)
  const created: { name: string; id: string }[] = []
  for (const bundle of bundles) {
    const same = existing.find((x) => x.name.toLowerCase() === bundle.name.toLowerCase())
    const rules: SmartRules = { match: bundle.match, rules: bundle.rules }
    if (same) {
      await updateCollection(c.env, user.id, same.id, { rules, icon: bundle.icon, color: bundle.color, description: bundle.description, kind: 'smart' })
      created.push({ name: bundle.name, id: same.id })
    } else {
      const next = await createCollection(c.env, user.id, {
        name: bundle.name, icon: bundle.icon, color: bundle.color, description: bundle.description, kind: 'smart', rules,
      })
      created.push({ name: bundle.name, id: next.id })
    }
  }
  let moved = 0
  if (input.apply === true) {
    const all: Bookmark[] = []
    for (let page = 1; page < 100; page += 1) {
      const result = await listBookmarks(c.env, user, { page, pageSize: 200 })
      all.push(...result.items)
      if (!result.hasMore) break
    }
    for (const bundle of bundles) {
      const smart = (await listVisibleCollections(c.env, user)).find((x) => x.kind === 'smart' && x.name === bundle.name)
      const target = (await listVisibleCollections(c.env, user)).find((x) => x.kind === 'folder' && x.name === bundle.name)
        ?? (await createCollection(c.env, user.id, { name: bundle.name, icon: bundle.icon, color: bundle.color }))
      const ids = all.filter((b) => evaluateRules(b, { match: bundle.match, rules: bundle.rules } as SmartRules)).map((b) => b.id)
      if (ids.length) {
        moved += await bulkUpdate(c.env, user.id, ids, { type: 'move', collectionId: target.id })
        if (smart) await updateCollection(c.env, user.id, smart.id, { showInNav: false })
      }
    }
  }
  return c.json({ ok: true, bundles: created.map((b) => ({ ...b, matched: 0, reused: false })), errors: [], created: created.length, updated: 0, moved })
})

app.get('/api/rules/export', async (c) => {
  const user = await requireUser(c)
  const items = (await listVisibleCollections(c.env, user)).filter((x) => x.kind === 'smart' && x.userId === user.id)
  return c.json({
    version: 1,
    bundles: items.map((x) => ({ name: x.name, description: x.description, icon: x.icon ?? '📁', color: x.color, match: x.rules.match, rules: x.rules.rules })),
  })
})

function parseBundles(input: unknown): RuleBundle[] {
  const raw = Array.isArray(input) ? input : (input as any)?.bundles ?? [input]
  const FIELDS = new Set(['tag', 'domain', 'title', 'url', 'collection', 'pinned', 'createdAt', 'updatedAt', 'expiresAt', 'accountStatus'])
  const OPS = new Set(['is', 'isNot', 'contains', 'notContains', 'startsWith', 'has', 'notHas', 'withinDays', 'isTrue', 'isFalse', 'isEmpty', 'isNotEmpty'])
  const out: RuleBundle[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const name = String((item as any).name ?? '').trim().slice(0, 60)
    if (!name) continue
    const rules = (Array.isArray((item as any).rules) ? (item as any).rules : [])
      .filter((r: any) => r && FIELDS.has(r.field) && OPS.has(r.op))
      .slice(0, 40)
      .map((r: any) => ({ field: r.field, op: r.op, value: r.value === undefined ? undefined : String(r.value).slice(0, 120) }))
    out.push({
      name,
      description: String((item as any).description ?? '').slice(0, 200),
      icon: String((item as any).icon ?? '📁').slice(0, 8),
      color: /^#[0-9a-fA-F]{6}$/.test(String((item as any).color ?? '')) ? String((item as any).color) : null,
      match: (item as any).match === 'all' ? 'all' : 'any',
      rules,
    })
  }
  return out.slice(0, 40)
}

// ---------- organize ----------
app.get('/api/organize/preview', async (c) => {
  const user = await requireUser(c)
  const scope = c.req.query('scope') === 'all' ? 'all' : 'ungrouped'
  const page = await listBookmarks(c.env, user, { page: 1, pageSize: 200, collectionId: scope === 'ungrouped' ? 'unsorted' : null })
  const groups = new Map<string, Bookmark[]>()
  for (const bookmark of page.items) {
    const key = bookmark.tags[0] ? `tag:${bookmark.tags[0]}` : `domain:${bookmark.domain}`
    const list = groups.get(key) ?? []
    list.push(bookmark)
    groups.set(key, list)
  }
  const collections = await listVisibleCollections(c.env, user)
  const clusters = [...groups.entries()]
    .filter(([, list]) => list.length >= 2)
    .slice(0, 24)
    .map(([key, list]) => {
      const tag = key.startsWith('tag:')
      const label = tag ? key.slice(4) : list[0].domain
      return {
        key,
        kind: tag ? 'tag' : 'domain',
        label,
        icon: tag ? '🏷️' : '🌐',
        count: list.length,
        bookmarkIds: list.map((b) => b.id),
        sampleTitles: list.slice(0, 3).map((b) => b.title),
        existingCollectionId: collections.find((x) => x.name.toLowerCase() === label.toLowerCase())?.id ?? null,
      }
    })
  return c.json({ scanned: page.total, clusters })
})

app.post('/api/organize/apply', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ clusters?: { label: string; icon?: string; bookmarkIds: string[] }[] }>(c)
  let moved = 0
  for (const cluster of input.clusters ?? []) {
    let collection = (await listVisibleCollections(c.env, user)).find((x) => x.name.toLowerCase() === cluster.label.toLowerCase())
    if (!collection) collection = await createCollection(c.env, user.id, { name: cluster.label.slice(0, 60), icon: cluster.icon ?? '📁' })
    const changed = await bulkUpdate(c.env, user.id, cluster.bookmarkIds, { type: 'move', collectionId: collection.id })
    moved += changed
  }
  return c.json({ ok: true, moved })
})

// ---------- transfer ----------
app.post('/api/import', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ data?: string }>(c)
  const text = String(input.data ?? '')
  let count = 0
  if (text.trimStart().startsWith('{')) {
    const snapshot = JSON.parse(text)
    count = await applySnapshot(c.env, user.id, snapshot)
  } else {
    const parsed = parseNetscape(text)
    for (const item of parsed.items.slice(0, 20000)) {
      if (item.type !== 'bookmark') continue
      try {
        await createBookmark(c.env, user.id, { url: item.url, title: item.title, collectionId: null })
        count += 1
      } catch {
        /* skip invalid */
      }
    }
  }
  return c.json({ ok: true, imported: count })
})

app.get('/api/export', async (c) => {
  const user = await requireUser(c)
  const format = c.req.query('format') === 'json' ? 'json' : 'html'
  if (format === 'json') {
    return c.json(await buildSnapshot(c.env, user.id))
  }
  const collections = await listVisibleCollections(c.env, user)
  const page = await listBookmarks(c.env, user, { page: 1, pageSize: 200 })
  const items = page.items.map((b) => ({
    type: 'bookmark' as const,
    url: b.url,
    title: b.title,
    addDate: String(Math.floor(Date.parse(b.createdAt) / 1000)),
    tags: b.tags,
    folder: collections.find((x) => x.id === b.collectionId)?.name ?? null,
  }))
  const html = buildNetscape(items)
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-disposition': 'attachment; filename="nest-bookmarks.html"' } })
})

app.post('/api/backup/restore', async (c) => {
  const user = await requireUser(c)
  const input = await body<{ data?: string }>(c)
  const snapshot = JSON.parse(String(input.data ?? '{}'))
  const count = await applySnapshot(c.env, user.id, snapshot)
  return c.json({ ok: true, restored: count })
})

// ---------- sync ----------
app.get('/api/sync', async (c) => {
  const user = await requireUser(c)
  const config = await loadConfig(c.env, user.id)
  const runs = await c.env.DB.prepare(
    'SELECT id, started_at, finished_at, ok, direction, stats, error FROM sync_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 10',
  )
    .bind(user.id)
    .all()
  return c.json({
    config: publicConfig(config),
    runs: (runs.results ?? []).map((r: any) => ({
      id: r.id, startedAt: r.started_at, finishedAt: r.finished_at, ok: !!r.ok,
      direction: r.direction, message: r.error ?? null, added: 0, updated: 0, conflicts: 0,
    })),
    busy: false,
  })
})

app.put('/api/sync', async (c) => {
  const user = await requireUser(c)
  const input = await body<any>(c)
  const config = await saveConfig(c.env, user.id, input)
  return c.json({ config: publicConfig(config) })
})

app.post('/api/sync/test', async (c) => {
  const user = await requireUser(c)
  await testConfig(c.env, await loadConfig(c.env, user.id))
  return c.json({ ok: true, message: '连接成功' })
})

app.post('/api/sync/run', async (c) => {
  const user = await requireUser(c)
  const result = await runSync(c.env, user)
  return c.json({ ok: true, ...result })
})

export default app
