import type { AccountInfo, Bookmark, ID, Page, Stats, TagInfo } from '@nest/core'
import {
  buildFtsMatch,
  descendantIds,
  getDomain,
  likeTerms,
  localDateString,
  newId,
  normalizeTags,
  normalizeUrl,
  nowIso,
  parseSearch,
  urlKey,
} from '@nest/core'
import type { DB } from '../db'
import { getCollection, isAdmin, listCollectionsForUser, safeJson } from './collections'

export interface BookmarkRow {
  id: string
  user_id: string
  collection_id: string | null
  url: string
  url_norm: string
  title: string
  description: string
  icon_url: string | null
  icon_hash: string | null
  account: string | null
  has_password: number
  pinned: number
  visit_count: number
  last_visited_at: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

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
  const customRaw = Array.isArray(raw.custom) ? raw.custom : []
  const custom = customRaw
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

  if (!username && !plan && !startedAt && !expiresAt && !note && !custom.length && !amount && status === 'none') {
    return null
  }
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

function tagsFor(db: DB, ids: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  if (!ids.length) return map
  const placeholders = ids.map(() => '?').join(',')
  const rows = db
    .prepare(`SELECT bookmark_id, tag FROM bookmark_tags WHERE bookmark_id IN (${placeholders}) ORDER BY tag ASC`)
    .all(...ids) as { bookmark_id: string; tag: string }[]
  for (const row of rows) {
    const list = map.get(row.bookmark_id) ?? []
    list.push(row.tag)
    map.set(row.bookmark_id, list)
  }
  return map
}

export function getTagsOf(db: DB, bookmarkId: string): string[] {
  const rows = db
    .prepare('SELECT tag FROM bookmark_tags WHERE bookmark_id = ? ORDER BY tag ASC')
    .all(bookmarkId) as { tag: string }[]
  return rows.map((r) => r.tag)
}

export function getBookmark(db: DB, userId: string, id: ID, includeDeleted = false): Bookmark | null {
  const row = db
    .prepare(
      `SELECT * FROM bookmarks WHERE id = ? AND user_id = ?${includeDeleted ? '' : ' AND deleted_at IS NULL'}`,
    )
    .get(id, userId) as unknown as BookmarkRow | undefined
  if (!row) return null
  return rowToBookmark(row, getTagsOf(db, row.id))
}

function writeFts(db: DB, bookmark: BookmarkRow, tags: string[]): void {
  db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(bookmark.id)
  db.prepare(
    'INSERT INTO bookmark_fts (bookmark_id, title, description, url, tags) VALUES (?, ?, ?, ?, ?)',
  ).run(bookmark.id, bookmark.title, bookmark.description, bookmark.url, tags.join(' '))
}

export function replaceTags(db: DB, userId: string, bookmarkId: string, tags: string[]): void {
  db.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ?').run(bookmarkId)
  const stmt = db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id, user_id, tag) VALUES (?, ?, ?)')
  for (const tag of tags) stmt.run(bookmarkId, userId, tag)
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

export interface CreateOptions {
  dedupe?: boolean
  id?: ID
  createdAt?: string
  updatedAt?: string
}

export interface CreateResult {
  bookmark: Bookmark
  created: boolean
}

function assertCollection(db: DB, userId: string, collectionId: string | null | undefined): string | null {
  if (!collectionId) return null
  const collection = getCollection(db, userId, collectionId)
  if (!collection) throw new Error('分组不存在')
  return collection.id
}

export function createBookmark(db: DB, userId: string, input: BookmarkInput, opts: CreateOptions = {}): CreateResult {
  const url = normalizeUrl(String(input.url ?? ''))
  if (!url) throw new Error('请输入合法的网址')
  const norm = urlKey(url)
  const collectionId = assertCollection(db, userId, input.collectionId)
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

  if (opts.dedupe !== false) {
    const existing = db
      .prepare('SELECT * FROM bookmarks WHERE user_id = ? AND url_norm = ? AND deleted_at IS NULL LIMIT 1')
      .get(userId, norm) as unknown as BookmarkRow | undefined
    if (existing) {
      const mergedTags = normalizeTags([...getTagsOf(db, existing.id), ...tags])
      const nextTitle = String(input.title ?? '').trim() ? title : existing.title
      const nextDescription = input.description === undefined ? existing.description : String(input.description).slice(0, 2000)
      const nextCollection = input.collectionId === undefined ? existing.collection_id : collectionId
      const nextAccount = input.account === undefined ? existing.account : account ? JSON.stringify(account) : null
      const now = nowIso()
      db.prepare(
        `UPDATE bookmarks SET title=?, description=?, collection_id=?, account=?, pinned=?, has_password=?, updated_at=? WHERE id=?`,
      ).run(
        nextTitle,
        nextDescription,
        nextCollection,
        nextAccount,
        input.pinned === undefined ? existing.pinned : input.pinned ? 1 : 0,
        input.hasPassword === undefined ? existing.has_password : input.hasPassword ? 1 : 0,
        now,
        existing.id,
      )
      replaceTags(db, userId, existing.id, mergedTags)
      const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(existing.id) as unknown as BookmarkRow
      writeFts(db, row, mergedTags)
      return { bookmark: rowToBookmark(row, mergedTags), created: false }
    }
  }

  const id = opts.id ?? newId()
  const now = opts.createdAt ?? nowIso()
  const updated = opts.updatedAt ?? now
  db.prepare(
    `INSERT INTO bookmarks
      (id, user_id, collection_id, url, url_norm, title, description, icon_url, icon_hash, account,
       has_password, pinned, visit_count, last_visited_at, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0, NULL, ?, ?, NULL)`,
  ).run(
    id,
    userId,
    collectionId,
    url,
    norm,
    title,
    String(input.description ?? '').slice(0, 2000),
    account ? JSON.stringify(account) : null,
    input.hasPassword ? 1 : 0,
    input.pinned ? 1 : 0,
    now,
    updated,
  )
  replaceTags(db, userId, id, tags)
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as unknown as BookmarkRow
  writeFts(db, row, tags)
  return { bookmark: rowToBookmark(row, tags), created: true }
}

export function updateBookmark(db: DB, userId: string, id: ID, patch: BookmarkInput): Bookmark {
  const current = getBookmark(db, userId, id)
  if (!current) throw new Error('书签不存在')
  const now = nowIso()
  let url = current.url
  let norm = current.urlNorm
  let iconHash = current.iconHash
  let iconUrl = current.iconUrl
  if (patch.url !== undefined) {
    const next = normalizeUrl(patch.url)
    if (!next) throw new Error('请输入合法的网址')
    if (urlKey(next) !== current.urlNorm) {
      url = next
      norm = urlKey(next)
      iconHash = null
      iconUrl = null
    }
  }
  const collectionId = patch.collectionId === undefined ? current.collectionId : assertCollection(db, userId, patch.collectionId)
  const tags = patch.tags === undefined ? current.tags : normalizeTags(patch.tags)
  const account =
    patch.account === undefined ? (current.account ? JSON.stringify(current.account) : null) : (() => {
      const normalized = normalizeAccount(patch.account)
      return normalized ? JSON.stringify(normalized) : null
    })()
  const title = patch.title === undefined ? current.title : String(patch.title).trim().slice(0, 300) || current.title
  db.prepare(
    `UPDATE bookmarks SET collection_id=?, url=?, url_norm=?, title=?, description=?, icon_url=?, icon_hash=?,
      account=?, has_password=?, pinned=?, updated_at=? WHERE id=? AND user_id=?`,
  ).run(
    collectionId,
    url,
    norm,
    title,
    patch.description === undefined ? current.description : String(patch.description).slice(0, 2000),
    iconUrl,
    iconHash,
    account,
    patch.hasPassword === undefined ? (current.hasPassword ? 1 : 0) : patch.hasPassword ? 1 : 0,
    patch.pinned === undefined ? (current.pinned ? 1 : 0) : patch.pinned ? 1 : 0,
    now,
    id,
    userId,
  )
  if (patch.tags !== undefined) replaceTags(db, userId, id, tags)
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as unknown as BookmarkRow
  writeFts(db, row, tags)
  return rowToBookmark(row, tags)
}

export function deleteBookmark(db: DB, userId: string, id: ID): boolean {
  const res = db
    .prepare('UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .run(nowIso(), nowIso(), id, userId)
  if (Number(res.changes) > 0) db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(id)
  return Number(res.changes) > 0
}

export function restoreBookmark(db: DB, userId: string, id: ID): boolean {
  const res = db
    .prepare('UPDATE bookmarks SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(nowIso(), id, userId)
  if (Number(res.changes) > 0) {
    const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as unknown as BookmarkRow
    writeFts(db, row, getTagsOf(db, id))
  }
  return Number(res.changes) > 0
}

export function touchBookmark(db: DB, userId: string, id: ID): void {
  db.prepare(
    'UPDATE bookmarks SET visit_count = visit_count + 1, last_visited_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).run(nowIso(), nowIso(), id, userId)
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

interface WhereParts {
  sql: string
  params: (string | number | null)[]
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (m) => `\\${m}`)

function resolveCollectionIds(db: DB, userId: string, value: string, includeChildren: boolean): string[] {
  const all = listCollectionsForUser(db, userId)
  const byName = all.filter((c) => c.name.toLowerCase() === value.toLowerCase()).map((c) => c.id)
  const byId = all.some((c) => c.id === value) ? [value] : []
  const base = byId.length ? byId : byName
  if (!includeChildren) return base
  const out = new Set<string>()
  for (const id of base) for (const child of descendantIds(all, id)) out.add(child)
  return [...out]
}

function visibleSql(db: DB, userId: string): string {
  return isAdmin(db, userId)
    ? 'b.user_id = ?'
    : '(b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1 AND deleted_at IS NULL))'
}

function buildWhere(db: DB, userId: string, query: BookmarkQuery): WhereParts {
  const params: (string | number | null)[] = [userId]
  const clauses: string[] = [visibleSql(db, userId)]
  clauses.push(query.trash ? 'b.deleted_at IS NOT NULL' : 'b.deleted_at IS NULL')

  if (query.collectionId === 'unsorted') {
    clauses.push('b.collection_id IS NULL')
  } else if (query.collectionId) {
    const ids = resolveCollectionIds(db, userId, query.collectionId, query.includeChildren !== false)
    if (!ids.length) clauses.push('1 = 0')
    else clauses.push(`b.collection_id IN (${ids.map(() => '?').join(',')})`)
    params.push(...ids)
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
        clauses.push('(b.account IS NULL OR b.account = \'\')')
        break
      default:
        break
    }
  }

  const parsed = parseSearch(query.q ?? '')
  for (const tag of [...parsed.tags, query.tag ?? ''].filter(Boolean)) {
    clauses.push(
      'EXISTS (SELECT 1 FROM bookmark_tags t WHERE t.bookmark_id = b.id AND lower(t.tag) = lower(?))',
    )
    params.push(tag)
  }
  for (const site of parsed.sites) {
    clauses.push('b.url_norm LIKE ?')
    params.push(`%${escapeLike(site)}%`)
  }
  for (const collection of parsed.collections) {
    const ids = resolveCollectionIds(db, userId, collection, true)
    if (!ids.length) clauses.push('1 = 0')
    else {
      clauses.push(`b.collection_id IN (${ids.map(() => '?').join(',')})`)
      params.push(...ids)
    }
  }
  if (parsed.pinned) clauses.push('b.pinned = 1')

  const terms = parsed.terms
  if (terms.length) {
    const fts = buildFtsMatch(terms)
    if (fts) {
      clauses.push(
        'b.id IN (SELECT bookmark_id FROM bookmark_fts WHERE bookmark_fts MATCH ?)',
      )
      params.push(fts)
    }
    for (const short of likeTerms(terms)) {
      const like = `%${escapeLike(short)}%`
      clauses.push(
        `(b.title LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM bookmark_tags t2 WHERE t2.bookmark_id = b.id AND t2.tag LIKE ? ESCAPE '\\'))`,
      )
      params.push(like, like, like, like)
    }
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

export function listBookmarks(db: DB, userId: string, query: BookmarkQuery): Page<Bookmark> {
  const page = Math.max(1, Number(query.page ?? 1))
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 60)))
  const where = buildWhere(db, userId, query)
  const order = orderBy(query.sort)

  let ftsFailed = false
  let total = 0
  let rows: BookmarkRow[] = []
  try {
    const countRow = db
      .prepare(`SELECT COUNT(*) AS n FROM bookmarks b WHERE ${where.sql}`)
      .get(...where.params) as { n: number }
    total = Number(countRow?.n ?? 0)
    rows = db
      .prepare(`SELECT b.* FROM bookmarks b WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...where.params, pageSize, (page - 1) * pageSize) as unknown as BookmarkRow[]
  } catch (err) {
    // FTS 查询语法异常（例如极端符号）时退回纯 LIKE
    if (String(err).includes('fts5') || String(err).includes('MATCH')) {
      ftsFailed = true
      const fallback = buildWhere(db, userId, { ...query, q: (query.q ?? '').replace(/["()*:^-]/g, ' ') })
      const countRow = db
        .prepare(`SELECT COUNT(*) AS n FROM bookmarks b WHERE ${fallback.sql}`)
        .get(...fallback.params) as { n: number }
      total = Number(countRow?.n ?? 0)
      rows = db
        .prepare(`SELECT b.* FROM bookmarks b WHERE ${fallback.sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
        .all(...fallback.params, pageSize, (page - 1) * pageSize) as unknown as BookmarkRow[]
    } else {
      throw err
    }
  }

  const tags = tagsFor(db, rows.map((r) => r.id))
  const items = rows.map((row) => rowToBookmark(row, tags.get(row.id) ?? []))
  return { items, total, page, pageSize, hasMore: page * pageSize < total, ftsFailed }
}

export type BulkAction =
  | { type: 'move'; collectionId: string | null }
  | { type: 'tag'; add?: string[]; remove?: string[] }
  | { type: 'delete' }
  | { type: 'pin'; pinned: boolean }

export function bulkUpdate(db: DB, userId: string, ids: string[], action: BulkAction): number {
  const clean = [...new Set(ids.filter(Boolean))].slice(0, 1000)
  if (!clean.length) return 0
  const placeholders = clean.map(() => '?').join(',')
  const now = nowIso()
  if (action.type === 'delete') {
    const res = db
      .prepare(
        `UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
      )
      .run(now, now, userId, ...clean)
    db.prepare(`DELETE FROM bookmark_fts WHERE bookmark_id IN (${placeholders})`).run(...clean)
    return Number(res.changes ?? 0)
  }
  if (action.type === 'move') {
    const collectionId = assertCollection(db, userId, action.collectionId)
    const res = db
      .prepare(
        `UPDATE bookmarks SET collection_id = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
      )
      .run(collectionId, now, userId, ...clean)
    return Number(res.changes ?? 0)
  }
  if (action.type === 'pin') {
    const res = db
      .prepare(
        `UPDATE bookmarks SET pinned = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
      )
      .run(action.pinned ? 1 : 0, now, userId, ...clean)
    return Number(res.changes ?? 0)
  }
  const add = normalizeTags(action.add)
  const remove = new Set(normalizeTags(action.remove).map((t) => t.toLowerCase()))
  for (const id of clean) {
    const current = getTagsOf(db, id)
    const next = normalizeTags([...current.filter((t) => !remove.has(t.toLowerCase())), ...add])
    replaceTags(db, userId, id, next)
    const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as unknown as BookmarkRow | undefined
    if (row) writeFts(db, row, next)
  }
  db.prepare(`UPDATE bookmarks SET updated_at = ? WHERE user_id = ? AND id IN (${placeholders})`).run(now, userId, ...clean)
  return clean.length
}

export function listTags(db: DB, userId: string): TagInfo[] {
  const rows = db
    .prepare(
      `SELECT t.tag AS tag, COUNT(*) AS n
       FROM bookmark_tags t JOIN bookmarks b ON b.id = t.bookmark_id
       WHERE b.deleted_at IS NULL AND (b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1 AND deleted_at IS NULL))
       GROUP BY lower(t.tag)
       ORDER BY n DESC, tag ASC`,
    )
    .all(userId) as { tag: string; n: number }[]
  return rows.map((r) => ({ name: r.tag, count: Number(r.n) }))
}

export function renameTag(db: DB, userId: string, from: string, to: string): number {
  const target = normalizeTags([to])[0]
  if (!target) throw new Error('标签不能为空')
  const rows = db
    .prepare('SELECT DISTINCT bookmark_id FROM bookmark_tags WHERE user_id = ? AND lower(tag) = lower(?)')
    .all(userId, from) as { bookmark_id: string }[]
  for (const row of rows) {
    db.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ? AND lower(tag) = lower(?)').run(row.bookmark_id, from)
    db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id, user_id, tag) VALUES (?, ?, ?)').run(
      row.bookmark_id,
      userId,
      target,
    )
    const b = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(row.bookmark_id) as unknown as BookmarkRow | undefined
    if (b) writeFts(db, b, getTagsOf(db, row.bookmark_id))
  }
  return rows.length
}

export function deleteTag(db: DB, userId: string, tag: string): number {
  const rows = db
    .prepare('SELECT DISTINCT bookmark_id FROM bookmark_tags WHERE user_id = ? AND lower(tag) = lower(?)')
    .all(userId, tag) as { bookmark_id: string }[]
  db.prepare('DELETE FROM bookmark_tags WHERE user_id = ? AND lower(tag) = lower(?)').run(userId, tag)
  for (const row of rows) {
    const b = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(row.bookmark_id) as unknown as BookmarkRow | undefined
    if (b) writeFts(db, b, getTagsOf(db, row.bookmark_id))
  }
  return rows.length
}

export function stats(db: DB, userId: string): Stats {
  const one = (sql: string, ...args: (string | number)[]): number => {
    const row = db.prepare(sql).get(...args) as { n: number }
    return Number(row?.n ?? 0)
  }
  const vis = visibleSql(db, userId)
  const params = [userId]
  const bookmarks = one(`SELECT COUNT(*) AS n FROM bookmarks b WHERE b.deleted_at IS NULL AND ${vis}`, ...params)
  const collections = one(
    `SELECT COUNT(*) AS n FROM collections WHERE deleted_at IS NULL AND (user_id = ? OR shared = 1)`,
    userId,
  )
  const tags = one(
    `SELECT COUNT(DISTINCT lower(t.tag)) AS n FROM bookmark_tags t JOIN bookmarks b ON b.id = t.bookmark_id
     WHERE b.deleted_at IS NULL AND ${vis}`,
    ...params,
  )
  const pinned = one(`SELECT COUNT(*) AS n FROM bookmarks b WHERE b.deleted_at IS NULL AND b.pinned = 1 AND ${vis}`, ...params)
  const expiring = one(
    `SELECT COUNT(*) AS n FROM bookmarks b WHERE b.deleted_at IS NULL AND b.account IS NOT NULL
     AND json_extract(b.account,'$.expiresAt') IS NOT NULL
     AND date(json_extract(b.account,'$.expiresAt')) >= date('now','localtime')
     AND julianday(json_extract(b.account,'$.expiresAt')) - julianday(date('now','localtime')) <= 30 AND ${vis}`,
    ...params,
  )
  const expired = one(
    `SELECT COUNT(*) AS n FROM bookmarks b WHERE b.deleted_at IS NULL AND b.account IS NOT NULL
     AND json_extract(b.account,'$.expiresAt') IS NOT NULL
     AND date(json_extract(b.account,'$.expiresAt')) < date('now','localtime') AND ${vis}`,
    ...params,
  )
  const domainRows = db
    .prepare(
      `SELECT lower(substr(b.url_norm, 1, instr(b.url_norm || '/', '/') - 1)) AS domain, COUNT(*) AS n
       FROM bookmarks b WHERE b.deleted_at IS NULL AND ${vis}
       GROUP BY domain ORDER BY n DESC LIMIT 12`,
    )
    .all(...params) as { domain: string; n: number }[]
  return {
    bookmarks,
    collections,
    tags,
    pinned,
    expiring,
    expired,
    domains: domainRows.map((d) => ({ domain: d.domain, count: Number(d.n) })),
  }
}
