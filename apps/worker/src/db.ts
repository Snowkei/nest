import {
  descendantIds,
  getDomain,
  localDateString,
  newId,
  normalizeTags,
  normalizeUrl,
  nowIso,
  parseSearch,
  urlKey,
} from '@nest/core'
import type { AccountInfo, Bookmark, Collection, ID, Page, Stats, TagInfo, SmartRules } from '@nest/core'
import type { AuthedUser, BookmarkRow, CollectionRow, Env, NavProfileRow } from './env'
import { HttpError } from './env'

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, display_name TEXT, role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT, color TEXT, cover_url TEXT, accent TEXT, show_in_nav INTEGER NOT NULL DEFAULT 1, shared INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'folder', sort TEXT NOT NULL DEFAULT 'manual', view TEXT NOT NULL DEFAULT 'grid', rules TEXT NOT NULL DEFAULT '{"match":"all","rules":[]}', position REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS collections_user ON collections(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS collections_parent ON collections(parent_id);
CREATE TABLE IF NOT EXISTS nav_profiles (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', position REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS nav_profiles_user ON nav_profiles(user_id, deleted_at);
CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, collection_id TEXT, url TEXT NOT NULL, url_norm TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon_url TEXT, icon_hash TEXT, account TEXT, has_password INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, visit_count INTEGER NOT NULL DEFAULT 0, last_visited_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS bookmarks_user ON bookmarks(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS bookmarks_collection ON bookmarks(user_id, collection_id);
CREATE INDEX IF NOT EXISTS bookmarks_norm ON bookmarks(user_id, url_norm);
CREATE TABLE IF NOT EXISTS bookmark_tags (bookmark_id TEXT NOT NULL, user_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (bookmark_id, tag));
CREATE INDEX IF NOT EXISTS bookmark_tags_tag ON bookmark_tags(user_id, tag);
CREATE TABLE IF NOT EXISTS icons (hash TEXT PRIMARY KEY, mime TEXT NOT NULL, source TEXT, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key));
CREATE TABLE IF NOT EXISTS sync_settings (user_id TEXT PRIMARY KEY, config TEXT NOT NULL, state TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, ok INTEGER NOT NULL DEFAULT 0, direction TEXT, stats TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS sync_runs_user ON sync_runs(user_id, started_at);
`

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function ensureSchema(env: Env): Promise<void> {
  const statements = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)
  for (const sql of statements) await env.DB.prepare(sql).run()
  const columns = (await env.DB.prepare('PRAGMA table_info(collections)').all<{ name: string }>()).results ?? []
  const names = new Set(columns.map((c) => c.name))
  for (const [name, ddl] of [
    ['cover_url', 'TEXT'],
    ['accent', 'TEXT'],
    ['show_in_nav', 'INTEGER NOT NULL DEFAULT 1'],
    ['shared', 'INTEGER NOT NULL DEFAULT 0'],
  ] as const) {
    if (!names.has(name)) await env.DB.prepare(`ALTER TABLE collections ADD COLUMN ${name} ${ddl}`).run()
  }
  const promoted = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<{ n: number }>()
  if (Number(promoted?.n ?? 0) === 0) {
    const first = await env.DB.prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1').first<{ id: string }>()
    if (first) await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(first.id).run()
  }
}

export function isAdmin(user: AuthedUser): boolean {
  return user.role === 'admin'
}

export function rowToCollection(row: CollectionRow): Collection {
  return {
    id: row.id,
    userId: row.user_id,
    parentId: row.parent_id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    color: row.color,
    coverUrl: row.cover_url ?? null,
    accent: row.accent ?? null,
    showInNav: !!row.show_in_nav,
    shared: !!row.shared,
    kind: (row.kind as Collection['kind']) ?? 'folder',
    sort: (row.sort as Collection['sort']) ?? 'manual',
    view: (row.view as Collection['view']) ?? 'grid',
    rules: safeJson<SmartRules>(row.rules, { match: 'all', rules: [] }),
    position: Number(row.position ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }
}

/** 管理员看自己的；成员看自己的 + 管理员分享的 */
export async function listVisibleCollections(env: Env, user: AuthedUser): Promise<Collection[]> {
  const sql = isAdmin(user)
    ? 'SELECT * FROM collections WHERE user_id = ? AND deleted_at IS NULL ORDER BY position ASC'
    : 'SELECT * FROM collections WHERE deleted_at IS NULL AND (user_id = ? OR shared = 1) ORDER BY position ASC'
  const rows = await env.DB.prepare(sql).bind(user.id).all<CollectionRow>()
  return (rows.results ?? []).map(rowToCollection)
}

export async function getOwnCollection(env: Env, userId: string, id: string): Promise<Collection | null> {
  const row = await env.DB.prepare('SELECT * FROM collections WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(id, userId)
    .first<CollectionRow>()
  return row ? rowToCollection(row) : null
}

export async function createCollection(
  env: Env,
  userId: string,
  input: {
    name: string
    parentId?: string | null
    description?: string
    icon?: string | null
    color?: string | null
    coverUrl?: string | null
    accent?: string | null
    showInNav?: boolean
    shared?: boolean
    kind?: 'folder' | 'smart'
    rules?: SmartRules
  },
): Promise<Collection> {
  const name = String(input.name ?? '').trim().slice(0, 60)
  if (!name) throw new HttpError(400, '分组名称不能为空', 'invalid_name')
  if (input.parentId) {
    const parent = await getOwnCollection(env, userId, input.parentId)
    if (!parent) throw new HttpError(404, '上级分组不存在', 'no_parent')
  }
  const max = await env.DB.prepare('SELECT MAX(position) AS p FROM collections WHERE user_id = ? AND parent_id IS ?')
    .bind(userId, input.parentId ?? null)
    .first<{ p: number | null }>()
  const now = nowIso()
  const row: CollectionRow = {
    id: newId(),
    user_id: userId,
    parent_id: input.parentId ?? null,
    name,
    description: String(input.description ?? '').slice(0, 500),
    icon: input.icon ?? null,
    color: input.color ?? null,
    cover_url: input.coverUrl ?? null,
    accent: input.accent ?? null,
    show_in_nav: input.showInNav === false ? 0 : 1,
    shared: input.shared ? 1 : 0,
    kind: input.kind ?? 'folder',
    sort: 'manual',
    view: 'grid',
    rules: JSON.stringify(input.rules ?? { match: 'all', rules: [] }),
    position: Number(max?.p ?? 0) + 1,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  }
  await env.DB.prepare(
    `INSERT INTO collections (id,user_id,parent_id,name,description,icon,color,cover_url,accent,show_in_nav,shared,kind,sort,view,rules,position,created_at,updated_at,deleted_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      row.id, row.user_id, row.parent_id, row.name, row.description, row.icon, row.color, row.cover_url,
      row.accent, row.show_in_nav, row.shared, row.kind, row.sort, row.view, row.rules, row.position,
      row.created_at, row.updated_at, row.deleted_at,
    )
    .run()
  return rowToCollection(row)
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/

export async function updateCollection(
  env: Env,
  userId: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<Collection> {
  const current = await getOwnCollection(env, userId, id)
  if (!current) throw new HttpError(404, '分组不存在', 'not_found')
  if (patch.parentId) {
    const parent = await getOwnCollection(env, userId, String(patch.parentId))
    if (!parent) throw new HttpError(404, '上级分组不存在', 'no_parent')
    const all = (await listVisibleCollections(env, { id: userId, role: 'admin' } as AuthedUser))
    if (String(patch.parentId) === id || descendantIds(all, id).has(String(patch.parentId))) {
      throw new HttpError(400, '不能把分组移到它自己或子分组里', 'cycle')
    }
  }
  const next = {
    name: patch.name === undefined ? current.name : String(patch.name).trim().slice(0, 60) || current.name,
    parentId: patch.parentId === undefined ? current.parentId : (patch.parentId as string | null),
    description: patch.description === undefined ? current.description : String(patch.description).slice(0, 500),
    icon: patch.icon === undefined ? current.icon : (patch.icon as string | null),
    color: patch.color === undefined ? current.color : (patch.color && COLOR_RE.test(String(patch.color)) ? String(patch.color) : null),
    coverUrl: patch.coverUrl === undefined ? current.coverUrl : (patch.coverUrl as string | null),
    accent: patch.accent === undefined ? current.accent : (patch.accent && COLOR_RE.test(String(patch.accent)) ? String(patch.accent) : null),
    showInNav: patch.showInNav === undefined ? current.showInNav : patch.showInNav !== false,
    shared: patch.shared === undefined ? current.shared : patch.shared === true,
    kind: patch.kind === 'smart' ? 'smart' : current.kind,
    rules: patch.rules === undefined ? current.rules : (patch.rules as SmartRules),
  }
  await env.DB.prepare(
    `UPDATE collections SET name=?,parent_id=?,description=?,icon=?,color=?,cover_url=?,accent=?,show_in_nav=?,shared=?,kind=?,rules=?,updated_at=? WHERE id=? AND user_id=?`,
  )
    .bind(
      next.name, next.parentId ?? null, next.description, next.icon, next.color, next.coverUrl, next.accent,
      next.showInNav ? 1 : 0, next.shared ? 1 : 0, next.kind, JSON.stringify(next.rules), nowIso(), id, userId,
    )
    .run()
  return (await getOwnCollection(env, userId, id))!
}

export async function deleteCollection(env: Env, userId: string, id: string): Promise<boolean> {
  const current = await getOwnCollection(env, userId, id)
  if (!current) return false
  const all = (await listVisibleCollections(env, { id: userId, role: 'admin' } as AuthedUser))
  const ids = [...descendantIds(all, id)]
  const now = nowIso()
  const placeholders = ids.map(() => '?').join(',')
  if (current.parentId) {
    await env.DB.prepare('UPDATE bookmarks SET collection_id = ? WHERE user_id = ? AND collection_id IN (' + placeholders + ')')
      .bind(current.parentId, userId, ...ids)
      .run()
  }
  await env.DB.prepare(`UPDATE collections SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND id IN (${placeholders})`)
    .bind(now, now, userId, ...ids)
    .run()
  return true
}

export async function bookmarkCounts(env: Env, userId: string): Promise<Map<string, number>> {
  const rows = await env.DB.prepare(
    'SELECT collection_id, COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL AND collection_id IS NOT NULL GROUP BY collection_id',
  )
    .bind(userId)
    .all<{ collection_id: string; n: number }>()
  return new Map((rows.results ?? []).map((r) => [r.collection_id, Number(r.n)]))
}

// ---------- bookmarks ----------

const ACCOUNT_STATUS = new Set(['active', 'trial', 'lifetime', 'expired', 'none'])
const CYCLES = new Set(['monthly', 'quarterly', 'yearly', 'once', 'custom'])

const trim = (value: unknown, max: number): string | undefined => {
  const s = String(value ?? '').trim()
  return s ? s.slice(0, max) : undefined
}

const toDate = (value: unknown): string | undefined => {
  const raw = String(value ?? '').trim()
  if (!raw) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return undefined
  return localDateString(d)
}

export function normalizeAccount(input: unknown): AccountInfo | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const custom = (Array.isArray(raw.custom) ? raw.custom : [])
    .slice(0, 12)
    .map((item) => {
      const entry = item as Record<string, unknown>
      return { key: trim(entry.key, 40) ?? '', value: trim(entry.value, 200) ?? '' }
    })
    .filter((c) => c.key || c.value)
  const username = trim(raw.username, 120)
  const plan = trim(raw.plan, 80)
  const note = trim(raw.note, 500)
  const startedAt = toDate(raw.startedAt)
  const expiresAt = toDate(raw.expiresAt)
  const statusRaw = String(raw.status ?? '').trim()
  const status = (ACCOUNT_STATUS.has(statusRaw) ? statusRaw : expiresAt ? 'active' : 'none') as AccountInfo['status']
  const amount = raw.amount === '' || raw.amount == null ? undefined : Number(raw.amount)
  const currency = trim(raw.currency, 8)
  const cycleRaw = String(raw.cycle ?? '').trim()
  const cycle = (CYCLES.has(cycleRaw) ? cycleRaw : undefined) as AccountInfo['cycle']
  if (!username && !plan && !startedAt && !expiresAt && !note && !custom.length && !amount && status === 'none') return null
  const account: AccountInfo = { status }
  if (username) account.username = username
  if (plan) account.plan = plan
  if (startedAt) account.startedAt = startedAt
  if (expiresAt) account.expiresAt = expiresAt
  if (amount != null && Number.isFinite(amount)) account.amount = amount
  if (currency) account.currency = currency
  if (cycle) account.cycle = cycle
  if (raw.autoRenew === true) account.autoRenew = true
  if (note) account.note = note
  if (custom.length) account.custom = custom
  return account
}

export function rowToBookmark(row: BookmarkRow, tags: string[] = []): Bookmark {
  return {
    id: row.id,
    userId: row.user_id,
    collectionId: row.collection_id,
    url: row.url,
    urlNorm: row.url_norm,
    title: row.title,
    description: row.description,
    iconUrl: row.icon_url,
    iconHash: row.icon_hash,
    account: safeJson<AccountInfo | null>(row.account, null),
    hasPassword: !!row.has_password,
    pinned: !!row.pinned,
    visitCount: Number(row.visit_count ?? 0),
    lastVisitedAt: row.last_visited_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    domain: getDomain(row.url),
    tags,
  }
}

export async function tagsFor(env: Env, ids: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  if (!ids.length) return map
  // D1 单条语句最多 100 个绑定参数，按 90 分块。
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90)
    const placeholders = chunk.map(() => '?').join(',')
    const rows = await env.DB.prepare(
      `SELECT bookmark_id, tag FROM bookmark_tags WHERE bookmark_id IN (${placeholders}) ORDER BY tag ASC`,
    )
      .bind(...chunk)
      .all<{ bookmark_id: string; tag: string }>()
    for (const row of rows.results ?? []) {
      const list = map.get(row.bookmark_id) ?? []
      list.push(row.tag)
      map.set(row.bookmark_id, list)
    }
  }
  return map
}

export async function getTagsOf(env: Env, bookmarkId: string): Promise<string[]> {
  const rows = await env.DB.prepare('SELECT tag FROM bookmark_tags WHERE bookmark_id = ? ORDER BY tag ASC')
    .bind(bookmarkId)
    .all<{ tag: string }>()
  return (rows.results ?? []).map((r) => r.tag)
}

export async function getBookmark(env: Env, userId: string, id: string, includeDeleted = false): Promise<Bookmark | null> {
  const row = await env.DB.prepare(
    `SELECT * FROM bookmarks WHERE id = ? AND user_id = ?${includeDeleted ? '' : ' AND deleted_at IS NULL'}`,
  )
    .bind(id, userId)
    .first<BookmarkRow>()
  if (!row) return null
  return rowToBookmark(row, await getTagsOf(env, row.id))
}

export async function replaceTags(env: Env, userId: string, bookmarkId: string, tags: string[]): Promise<void> {
  await env.DB.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ?').bind(bookmarkId).run()
  for (const tag of tags) {
    await env.DB.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id, user_id, tag) VALUES (?, ?, ?)')
      .bind(bookmarkId, userId, tag)
      .run()
  }
}

export interface BookmarkInput {
  url?: string
  title?: string
  description?: string
  collectionId?: ID | null
  tags?: string[]
  pinned?: boolean
  account?: unknown
  hasPassword?: boolean
}

async function assertCollection(env: Env, userId: string, collectionId: string | null | undefined): Promise<string | null> {
  if (!collectionId) return null
  const collection = await getOwnCollection(env, userId, collectionId)
  if (!collection) throw new HttpError(404, '分组不存在', 'no_collection')
  return collection.id
}

export async function createBookmark(
  env: Env,
  userId: string,
  input: BookmarkInput,
): Promise<{ bookmark: Bookmark; created: boolean }> {
  const url = normalizeUrl(String(input.url ?? ''))
  if (!url) throw new HttpError(400, '请输入合法的网址', 'invalid_url')
  const norm = urlKey(url)
  const collectionId = await assertCollection(env, userId, input.collectionId)
  const tags = normalizeTags(input.tags)
  const account = normalizeAccount(input.account)
  let title = String(input.title ?? '').trim().slice(0, 300)
  if (!title) {
    try {
      title = new URL(url).hostname.replace(/^www\./, '')
    } catch {
      title = url
    }
  }
  const existing = await env.DB.prepare(
    'SELECT * FROM bookmarks WHERE user_id = ? AND url_norm = ? AND deleted_at IS NULL LIMIT 1',
  )
    .bind(userId, norm)
    .first<BookmarkRow>()
  if (existing) {
    const mergedTags = normalizeTags([...(await getTagsOf(env, existing.id)), ...tags])
    const nextTitle = String(input.title ?? '').trim() ? title : existing.title
    const now = nowIso()
    await env.DB.prepare(
      'UPDATE bookmarks SET title=?, description=?, collection_id=?, account=?, pinned=?, has_password=?, updated_at=? WHERE id=?',
    )
      .bind(
        nextTitle,
        input.description === undefined ? existing.description : String(input.description).slice(0, 2000),
        input.collectionId === undefined ? existing.collection_id : collectionId,
        input.account === undefined ? existing.account : account ? JSON.stringify(account) : null,
        input.pinned === undefined ? existing.pinned : input.pinned ? 1 : 0,
        input.hasPassword === undefined ? existing.has_password : input.hasPassword ? 1 : 0,
        now,
        existing.id,
      )
      .run()
    await replaceTags(env, userId, existing.id, mergedTags)
    const row = await env.DB.prepare('SELECT * FROM bookmarks WHERE id = ?').bind(existing.id).first<BookmarkRow>()
    return { bookmark: rowToBookmark(row!, mergedTags), created: false }
  }
  const id = newId()
  const now = nowIso()
  await env.DB.prepare(
    `INSERT INTO bookmarks (id,user_id,collection_id,url,url_norm,title,description,icon_url,icon_hash,account,has_password,pinned,visit_count,last_visited_at,created_at,updated_at,deleted_at)
     VALUES (?,?,?,?,?,?,?,NULL,NULL,?,?,?,0,NULL,?,?,NULL)`,
  )
    .bind(
      id, userId, collectionId, url, norm, title, String(input.description ?? '').slice(0, 2000),
      account ? JSON.stringify(account) : null, input.hasPassword ? 1 : 0, input.pinned ? 1 : 0, now, now,
    )
    .run()
  await replaceTags(env, userId, id, tags)
  const row = await env.DB.prepare('SELECT * FROM bookmarks WHERE id = ?').bind(id).first<BookmarkRow>()
  return { bookmark: rowToBookmark(row!, tags), created: true }
}

export async function updateBookmark(env: Env, userId: string, id: string, patch: BookmarkInput): Promise<Bookmark> {
  const current = await getBookmark(env, userId, id)
  if (!current) throw new HttpError(404, '书签不存在', 'not_found')
  let url = current.url
  let norm = current.urlNorm
  let iconHash = current.iconHash
  let iconUrl = current.iconUrl
  if (patch.url !== undefined) {
    const next = normalizeUrl(patch.url)
    if (!next) throw new HttpError(400, '请输入合法的网址', 'invalid_url')
    if (urlKey(next) !== current.urlNorm) {
      url = next
      norm = urlKey(next)
      iconHash = null
      iconUrl = null
    }
  }
  const collectionId = patch.collectionId === undefined ? current.collectionId : await assertCollection(env, userId, patch.collectionId)
  const tags = patch.tags === undefined ? current.tags : normalizeTags(patch.tags)
  const account =
    patch.account === undefined
      ? current.account
        ? JSON.stringify(current.account)
        : null
      : (() => {
          const normalized = normalizeAccount(patch.account)
          return normalized ? JSON.stringify(normalized) : null
        })()
  const title = patch.title === undefined ? current.title : String(patch.title).trim().slice(0, 300) || current.title
  await env.DB.prepare(
    `UPDATE bookmarks SET collection_id=?,url=?,url_norm=?,title=?,description=?,icon_url=?,icon_hash=?,account=?,has_password=?,pinned=?,updated_at=? WHERE id=? AND user_id=?`,
  )
    .bind(
      collectionId, url, norm, title,
      patch.description === undefined ? current.description : String(patch.description).slice(0, 2000),
      iconUrl, iconHash, account,
      patch.hasPassword === undefined ? (current.hasPassword ? 1 : 0) : patch.hasPassword ? 1 : 0,
      patch.pinned === undefined ? (current.pinned ? 1 : 0) : patch.pinned ? 1 : 0,
      nowIso(), id, userId,
    )
    .run()
  if (patch.tags !== undefined) await replaceTags(env, userId, id, tags)
  const row = await env.DB.prepare('SELECT * FROM bookmarks WHERE id = ?').bind(id).first<BookmarkRow>()
  return rowToBookmark(row!, tags)
}

export async function softDelete(env: Env, userId: string, id: string): Promise<boolean> {
  const now = nowIso()
  const res = await env.DB.prepare(
    'UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  )
    .bind(now, now, id, userId)
    .run()
  return Number(res.meta.changes ?? 0) > 0
}

export async function restoreBookmark(env: Env, userId: string, id: string): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE bookmarks SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(nowIso(), id, userId)
    .run()
  return Number(res.meta.changes ?? 0) > 0
}

export async function hardDelete(env: Env, userId: string, id: string): Promise<boolean> {
  await env.DB.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ?').bind(id).run()
  const res = await env.DB.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?').bind(id, userId).run()
  return Number(res.meta.changes ?? 0) > 0
}

export async function touchBookmark(env: Env, userId: string, id: string): Promise<void> {
  await env.DB.prepare(
    'UPDATE bookmarks SET visit_count = visit_count + 1, last_visited_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  )
    .bind(nowIso(), nowIso(), id, userId)
    .run()
}

export interface BookmarkQuery {
  q?: string
  collectionId?: string | null
  includeChildren?: boolean
  tag?: string
  sort?: string
  page?: number
  pageSize?: number
  pinnedOnly?: boolean
  accountState?: string
  domain?: string
  ids?: string[]
  trash?: boolean
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (m) => `\\${m}`)

async function resolveCollectionIds(env: Env, user: AuthedUser, value: string, includeChildren: boolean): Promise<string[]> {
  const all = await listVisibleCollections(env, user)
  const byName = all.filter((c) => c.name.toLowerCase() === value.toLowerCase()).map((c) => c.id)
  const base = all.some((c) => c.id === value) ? [value] : byName
  if (!includeChildren) return base
  const out = new Set<string>()
  for (const id of base) for (const child of descendantIds(all, id)) out.add(child)
  return [...out]
}

function visibleSql(user: AuthedUser): string {
  return isAdmin(user)
    ? 'b.user_id = ?'
    : '(b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1 AND deleted_at IS NULL))'
}

async function buildWhere(env: Env, user: AuthedUser, query: BookmarkQuery): Promise<{ sql: string; params: (string | number | null)[] }> {
  const params: (string | number | null)[] = [user.id]
  const clauses: string[] = [visibleSql(user)]
  clauses.push(query.trash ? 'b.deleted_at IS NOT NULL' : 'b.deleted_at IS NULL')

  if (query.collectionId === 'unsorted') clauses.push('b.collection_id IS NULL')
  else if (query.collectionId) {
    const ids = await resolveCollectionIds(env, user, query.collectionId, query.includeChildren !== false)
    if (!ids.length) clauses.push('1 = 0')
    else {
      clauses.push(`b.collection_id IN (${ids.map(() => '?').join(',')})`)
      params.push(...ids)
    }
  }
  if (query.pinnedOnly) clauses.push('b.pinned = 1')
  if (query.domain) {
    clauses.push('b.url_norm LIKE ?')
    params.push(`%${escapeLike(query.domain.toLowerCase())}%`)
  }
  if (query.accountState) {
    const today = `date('now','localtime')`
    switch (query.accountState) {
      case 'expired':
        clauses.push(`b.account IS NOT NULL AND json_extract(b.account,'$.expiresAt') IS NOT NULL AND date(json_extract(b.account,'$.expiresAt')) < ${today}`)
        break
      case 'expiring':
        clauses.push(
          `b.account IS NOT NULL AND json_extract(b.account,'$.expiresAt') IS NOT NULL AND date(json_extract(b.account,'$.expiresAt')) >= ${today} AND julianday(json_extract(b.account,'$.expiresAt')) - julianday(${today}) <= 30`,
        )
        break
      case 'lifetime':
        clauses.push(`b.account IS NOT NULL AND json_extract(b.account,'$.status') = 'lifetime'`)
        break
      case 'active':
        clauses.push(
          `b.account IS NOT NULL AND json_extract(b.account,'$.status') != 'lifetime' AND (json_extract(b.account,'$.expiresAt') IS NULL OR date(json_extract(b.account,'$.expiresAt')) >= ${today})`,
        )
        break
      case 'none':
        clauses.push("(b.account IS NULL OR b.account = '')")
        break
      default:
        break
    }
  }
  const parsed = parseSearch(query.q ?? '')
  for (const tag of [...parsed.tags, query.tag ?? ''].filter(Boolean)) {
    clauses.push('EXISTS (SELECT 1 FROM bookmark_tags t WHERE t.bookmark_id = b.id AND lower(t.tag) = lower(?))')
    params.push(tag)
  }
  for (const site of parsed.sites) {
    clauses.push('b.url_norm LIKE ?')
    params.push(`%${escapeLike(site)}%`)
  }
  for (const collection of parsed.collections) {
    const ids = await resolveCollectionIds(env, user, collection, true)
    if (!ids.length) clauses.push('1 = 0')
    else {
      clauses.push(`b.collection_id IN (${ids.map(() => '?').join(',')})`)
      params.push(...ids)
    }
  }
  if (parsed.pinned) clauses.push('b.pinned = 1')
  for (const term of parsed.terms) {
    const like = `%${escapeLike(term)}%`
    clauses.push(
      `(b.title LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM bookmark_tags t2 WHERE t2.bookmark_id = b.id AND t2.tag LIKE ? ESCAPE '\\'))`,
    )
    params.push(like, like, like, like)
  }
  if (query.ids?.length) {
    clauses.push(`b.id IN (${query.ids.map(() => '?').join(',')})`)
    params.push(...query.ids)
  }
  return { sql: clauses.join(' AND '), params }
}

function orderBy(sort: string | undefined): string {
  switch (sort) {
    case 'updated':
      return 'b.updated_at DESC'
    case 'title':
      return 'b.title COLLATE NOCASE ASC'
    case 'visits':
      return 'b.visit_count DESC, b.last_visited_at DESC'
    case 'domain':
      return 'b.url_norm ASC'
    case 'oldest':
      return 'b.created_at ASC'
    case 'recent':
    default:
      return 'b.pinned DESC, b.created_at DESC'
  }
}

export async function listBookmarks(env: Env, user: AuthedUser, query: BookmarkQuery): Promise<Page<Bookmark>> {
  const page = Math.max(1, Number(query.page ?? 1))
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 60)))
  const where = await buildWhere(env, user, query)
  const order = orderBy(query.sort)
  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM bookmarks b WHERE ${where.sql}`)
    .bind(...where.params)
    .first<{ n: number }>()
  const total = Number(countRow?.n ?? 0)
  const rows = await env.DB.prepare(
    `SELECT b.* FROM bookmarks b WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
  )
    .bind(...where.params, pageSize, (page - 1) * pageSize)
    .all<BookmarkRow>()
  const list = rows.results ?? []
  const tags = await tagsFor(env, list.map((r) => r.id))
  return {
    items: list.map((row) => rowToBookmark(row, tags.get(row.id) ?? [])),
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total,
  }
}

export async function bulkUpdate(
  env: Env,
  userId: string,
  ids: string[],
  action: { type: string; collectionId?: string | null; add?: string[]; remove?: string[]; pinned?: boolean },
): Promise<number> {
  const clean = [...new Set(ids.filter(Boolean))].slice(0, 1000)
  if (!clean.length) return 0
  const placeholders = clean.map(() => '?').join(',')
  const now = nowIso()
  if (action.type === 'delete') {
    const res = await env.DB.prepare(
      `UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
    )
      .bind(now, now, userId, ...clean)
      .run()
    return Number(res.meta.changes ?? 0)
  }
  if (action.type === 'move') {
    const collectionId = await assertCollection(env, userId, action.collectionId)
    const res = await env.DB.prepare(
      `UPDATE bookmarks SET collection_id = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
    )
      .bind(collectionId, now, userId, ...clean)
      .run()
    return Number(res.meta.changes ?? 0)
  }
  if (action.type === 'pin') {
    const res = await env.DB.prepare(
      `UPDATE bookmarks SET pinned = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
    )
      .bind(action.pinned ? 1 : 0, now, userId, ...clean)
      .run()
    return Number(res.meta.changes ?? 0)
  }
  if (action.type === 'tag') {
    let changed = 0
    for (const id of clean) {
      const current = await getTagsOf(env, id)
      const next = normalizeTags([...current, ...(action.add ?? [])].filter((t) => !(action.remove ?? []).includes(t)))
      await replaceTags(env, userId, id, next)
      await env.DB.prepare('UPDATE bookmarks SET updated_at = ? WHERE id = ?').bind(now, id).run()
      changed += 1
    }
    return changed
  }
  return 0
}

export async function listTags(env: Env, user: AuthedUser): Promise<TagInfo[]> {
  const rows = await env.DB.prepare(
    `SELECT t.tag AS tag, COUNT(*) AS n FROM bookmark_tags t JOIN bookmarks b ON b.id = t.bookmark_id
     WHERE b.deleted_at IS NULL AND ${isAdmin(user) ? 'b.user_id = ?' : '(b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1))'}
     GROUP BY t.tag ORDER BY n DESC, t.tag ASC`,
  )
    .bind(user.id)
    .all<{ tag: string; n: number }>()
  return (rows.results ?? []).map((r) => ({ name: r.tag, count: Number(r.n) }))
}

export async function statsFor(env: Env, user: AuthedUser): Promise<Stats> {
  const base = isAdmin(user) ? 'b.user_id = ?' : '(b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1))'
  const counts = await env.DB.prepare(
    `SELECT COUNT(*) AS bookmarks,
      (SELECT COUNT(*) FROM collections WHERE user_id = ? AND deleted_at IS NULL) AS collections,
      SUM(CASE WHEN b.pinned = 1 THEN 1 ELSE 0 END) AS pinned,
      SUM(CASE WHEN b.account IS NOT NULL AND json_extract(b.account,'$.status')='lifetime' THEN 1 ELSE 0 END) AS lifetime,
      SUM(CASE WHEN b.account IS NOT NULL AND date(json_extract(b.account,'$.expiresAt')) < date('now','localtime') THEN 1 ELSE 0 END) AS expired,
      SUM(CASE WHEN b.account IS NOT NULL AND date(json_extract(b.account,'$.expiresAt')) >= date('now','localtime') AND julianday(json_extract(b.account,'$.expiresAt')) - julianday(date('now','localtime')) <= 30 THEN 1 ELSE 0 END) AS expiring
     FROM bookmarks b WHERE b.deleted_at IS NULL AND ${base}`,
  )
    .bind(isAdmin(user) ? user.id : user.id, user.id)
    .first<Record<string, number>>()
  const tags = await env.DB.prepare(
    `SELECT COUNT(DISTINCT t.tag) AS n FROM bookmark_tags t JOIN bookmarks b ON b.id = t.bookmark_id WHERE b.deleted_at IS NULL AND ${base}`,
  )
    .bind(user.id)
    .first<{ n: number }>()
  const domains = await env.DB.prepare(
    `SELECT url_norm, COUNT(*) AS n FROM bookmarks b WHERE b.deleted_at IS NULL AND ${base} GROUP BY url_norm ORDER BY n DESC LIMIT 12`,
  )
    .bind(user.id)
    .all<{ url_norm: string; n: number }>()
  return {
    bookmarks: Number(counts?.bookmarks ?? 0),
    collections: Number(counts?.collections ?? 0),
    tags: Number(tags?.n ?? 0),
    pinned: Number(counts?.pinned ?? 0),
    expiring: Number(counts?.expiring ?? 0),
    expired: Number(counts?.expired ?? 0),
    domains: (domains.results ?? []).map((d) => ({ domain: getDomain(`https://${d.url_norm}`), count: Number(d.n) })),
  }
}

// ---------- settings ----------

export async function getAllSettings(env: Env, userId: string): Promise<Record<string, unknown>> {
  const rows = await env.DB.prepare('SELECT key, value FROM settings WHERE user_id = ?').bind(userId).all<{ key: string; value: string }>()
  const out: Record<string, unknown> = {}
  for (const row of rows.results ?? []) out[row.key] = safeJson(row.value, row.value)
  return out
}

export async function setSetting(env: Env, userId: string, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(userId, key, JSON.stringify(value), nowIso())
    .run()
}

// ---------- nav profiles ----------

export function rowToNavProfile(row: NavProfileRow): { id: string; name: string; config: unknown; position: number; createdAt: string; updatedAt: string } {
  return {
    id: row.id,
    name: row.name,
    config: safeJson(row.config, {}),
    position: Number(row.position ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listNavProfiles(env: Env, userId: string) {
  const rows = await env.DB.prepare('SELECT * FROM nav_profiles WHERE user_id = ? AND deleted_at IS NULL ORDER BY position ASC')
    .bind(userId)
    .all<NavProfileRow>()
  return (rows.results ?? []).map(rowToNavProfile)
}

export async function getNavProfile(env: Env, userId: string, id: string) {
  const row = await env.DB.prepare('SELECT * FROM nav_profiles WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(id, userId)
    .first<NavProfileRow>()
  return row ? rowToNavProfile(row) : null
}

export async function createNavProfile(env: Env, userId: string, input: { name: string; config: unknown }) {
  const max = await env.DB.prepare('SELECT MAX(position) AS p FROM nav_profiles WHERE user_id = ? AND deleted_at IS NULL')
    .bind(userId)
    .first<{ p: number | null }>()
  const now = nowIso()
  const id = newId()
  await env.DB.prepare(
    'INSERT INTO nav_profiles (id, user_id, name, config, position, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,NULL)',
  )
    .bind(id, userId, String(input.name ?? '导航配置').slice(0, 60), JSON.stringify(input.config ?? {}), Number(max?.p ?? 0) + 1, now, now)
    .run()
  return (await getNavProfile(env, userId, id))!
}

export async function updateNavProfile(env: Env, userId: string, id: string, patch: { name?: string; config?: unknown }) {
  const current = await getNavProfile(env, userId, id)
  if (!current) throw new HttpError(404, '配置不存在', 'not_found')
  await env.DB.prepare('UPDATE nav_profiles SET name = ?, config = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(
      patch.name === undefined ? current.name : String(patch.name).slice(0, 60),
      patch.config === undefined ? JSON.stringify(current.config) : JSON.stringify(patch.config),
      nowIso(),
      id,
      userId,
    )
    .run()
  return (await getNavProfile(env, userId, id))!
}

export async function deleteNavProfile(env: Env, userId: string, id: string): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE nav_profiles SET deleted_at = ? WHERE id = ? AND user_id = ?')
    .bind(nowIso(), id, userId)
    .run()
  return Number(res.meta.changes ?? 0) > 0
}
