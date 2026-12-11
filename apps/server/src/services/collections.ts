import type { Collection, CollectionKind, ID, SmartRule, SmartRules, SortMode, ViewMode } from '@nest/core'
import { newId, nowIso, canMove } from '@nest/core'
import type { DB } from '../db'

export interface CollectionRow {
  id: string
  user_id: string
  parent_id: string | null
  name: string
  description: string
  icon: string | null
  color: string | null
  cover_url: string | null
  accent: string | null
  show_in_nav: number
  shared: number
  kind: string
  sort: string
  view: string
  rules: string
  position: number
  created_at: string
  updated_at: string
  deleted_at: string | null
}

const KINDS: CollectionKind[] = ['folder', 'smart']
const SORTS: SortMode[] = ['manual', 'recent', 'title', 'visits']
const VIEWS: ViewMode[] = ['grid', 'list']
const RULE_FIELDS = new Set([
  'tag',
  'domain',
  'title',
  'url',
  'collection',
  'pinned',
  'createdAt',
  'updatedAt',
  'expiresAt',
  'accountStatus',
])
const RULE_OPS = new Set(['is', 'isNot', 'has', 'notHas', 'contains', 'notContains', 'startsWith', 'isTrue', 'isFalse', 'withinDays', 'isEmpty', 'isNotEmpty'])

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function normalizeRules(input: unknown): SmartRules {
  const raw = (input ?? {}) as Partial<SmartRules>
  const match = raw.match === 'any' ? 'any' : 'all'
  const list = Array.isArray(raw.rules) ? raw.rules.slice(0, 24) : []
  const rules: SmartRule[] = []
  for (const item of list) {
    const rule = item as Partial<SmartRule>
    if (!rule || !RULE_FIELDS.has(String(rule.field)) || !RULE_OPS.has(String(rule.op))) continue
    rules.push({
      field: rule.field as SmartRule['field'],
      op: rule.op as SmartRule['op'],
      value: String(rule.value ?? '').slice(0, 200),
    })
  }
  return { match, rules }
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
    showInNav: row.show_in_nav === 0 ? false : true,
    shared: (row as unknown as { shared?: number }).shared === 1,
    kind: (KINDS.includes(row.kind as CollectionKind) ? row.kind : 'folder') as CollectionKind,
    sort: (SORTS.includes(row.sort as SortMode) ? row.sort : 'manual') as SortMode,
    view: (VIEWS.includes(row.view as ViewMode) ? row.view : 'grid') as ViewMode,
    rules: normalizeRules(safeJson(row.rules, { match: 'all', rules: [] })),
    position: Number(row.position ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }
}

export function isAdmin(db: DB, userId: string): boolean {
  const row = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role?: string } | undefined
  return row?.role === 'admin'
}

/** 自己能看到的分组：管理员看自己的；成员看自己的 + 管理员分享出来的 */
export function listCollectionsForUser(db: DB, userId: string): Collection[] {
  if (isAdmin(db, userId)) return listCollections(db, userId)
  const rows = db
    .prepare(
      `SELECT * FROM collections
       WHERE deleted_at IS NULL AND (user_id = ? OR shared = 1)
       ORDER BY position ASC, name ASC`,
    )
    .all(userId) as unknown as CollectionRow[]
  return rows.map(rowToCollection)
}

export function listCollections(db: DB, userId: string): Collection[] {
  const rows = db
    .prepare('SELECT * FROM collections WHERE user_id = ? AND deleted_at IS NULL ORDER BY position ASC, name ASC')
    .all(userId) as unknown as CollectionRow[]
  return rows.map(rowToCollection)
}

export function getCollection(db: DB, userId: string, id: ID): Collection | null {
  const row = db
    .prepare('SELECT * FROM collections WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as unknown as CollectionRow | undefined
  return row ? rowToCollection(row) : null
}

export interface CollectionInput {
  name?: string
  description?: string
  icon?: string | null
  color?: string | null
  coverUrl?: string | null
  accent?: string | null
  showInNav?: boolean
  shared?: boolean
  kind?: CollectionKind
  sort?: SortMode
  view?: ViewMode
  rules?: unknown
  parentId?: ID | null
}

function cleanUrl(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (raw.length > 2000) return raw.slice(0, 2000)
  return raw
}

function cleanColor(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : null
}

function validateName(name: unknown): string {
  const value = String(name ?? '').trim()
  if (!value) throw new Error('分组名称不能为空')
  if (value.length > 48) throw new Error('分组名称最多 48 个字符')
  return value
}

export function createCollection(db: DB, userId: string, input: CollectionInput): Collection {
  const id = newId()
  const now = nowIso()
  const name = validateName(input.name)
  const parentId = input.parentId ?? null
  if (parentId && !getCollection(db, userId, parentId)) throw new Error('父分组不存在')
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(position), 0) AS p FROM collections WHERE user_id = ? AND parent_id IS ?')
    .get(userId, parentId) as { p: number }
  db.prepare(
    `INSERT INTO collections
      (id, user_id, parent_id, name, description, icon, color, cover_url, accent, show_in_nav, shared, kind, sort, view, rules, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    parentId,
    name,
    String(input.description ?? '').slice(0, 500),
    input.icon ?? null,
    cleanColor(input.color),
    cleanUrl(input.coverUrl),
    cleanColor(input.accent),
    input.showInNav === false ? 0 : 1,
    input.shared === true ? 1 : 0,
    input.kind === 'smart' ? 'smart' : 'folder',
    SORTS.includes(input.sort as SortMode) ? (input.sort as string) : 'manual',
    VIEWS.includes(input.view as ViewMode) ? (input.view as string) : 'grid',
    JSON.stringify(normalizeRules(input.rules)),
    Number(maxRow.p ?? 0) + 1,
    now,
    now,
  )
  return getCollection(db, userId, id)!
}

export function updateCollection(db: DB, userId: string, id: ID, patch: CollectionInput): Collection {
  const current = getCollection(db, userId, id)
  if (!current) throw new Error('分组不存在')
  const next = {
    name: patch.name === undefined ? current.name : validateName(patch.name),
    description: patch.description === undefined ? current.description : String(patch.description).slice(0, 500),
    icon: patch.icon === undefined ? current.icon : patch.icon,
    color: patch.color === undefined ? current.color : patch.color,
    coverUrl: patch.coverUrl === undefined ? current.coverUrl : cleanUrl(patch.coverUrl),
    accent: patch.accent === undefined ? current.accent : cleanColor(patch.accent),
    showInNav: patch.showInNav === undefined ? current.showInNav : Boolean(patch.showInNav),
    shared: patch.shared === undefined ? current.shared : Boolean(patch.shared),
    kind: patch.kind ?? current.kind,
    sort: patch.sort ?? current.sort,
    view: patch.view ?? current.view,
    rules: patch.rules === undefined ? current.rules : normalizeRules(patch.rules),
  }
  db.prepare(
    `UPDATE collections SET name=?, description=?, icon=?, color=?, cover_url=?, accent=?, show_in_nav=?, shared=?, kind=?, sort=?, view=?, rules=?, updated_at=? WHERE id=? AND user_id=?`,
  ).run(
    next.name,
    next.description,
    next.icon,
    next.color,
    next.coverUrl,
    next.accent,
    next.showInNav ? 1 : 0,
    next.shared ? 1 : 0,
    next.kind === 'smart' ? 'smart' : 'folder',
    SORTS.includes(next.sort) ? next.sort : 'manual',
    VIEWS.includes(next.view) ? next.view : 'grid',
    JSON.stringify(next.rules),
    nowIso(),
    id,
    userId,
  )
  return getCollection(db, userId, id)!
}

/**
 * 删除分组：分组内书签移到上一级（父分组或未分组），子分组一并软删除，
 * 子分组里的书签也上移，避免误删数据。
 */
export function deleteCollection(db: DB, userId: string, id: ID): { movedBookmarks: number; deletedGroups: number } {
  const all = listCollections(db, userId)
  const target = all.find((c) => c.id === id)
  if (!target) throw new Error('分组不存在')
  const parentId = target.parentId
  const now = nowIso()

  const collect = (parent: ID): ID[] => {
    const out: ID[] = []
    for (const c of all) {
      if (c.parentId === parent) {
        out.push(c.id)
        out.push(...collect(c.id))
      }
    }
    return out
  }
  const ids = [id, ...collect(id)]
  const placeholders = ids.map(() => '?').join(',')
  const moved = db
    .prepare(
      `UPDATE bookmarks SET collection_id = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND collection_id IN (${placeholders})`,
    )
    .run(parentId, now, userId, ...ids)
  db.prepare(
    `UPDATE collections SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND id IN (${placeholders}) AND deleted_at IS NULL`,
  ).run(now, now, userId, ...ids)
  return { movedBookmarks: Number(moved.changes ?? 0), deletedGroups: ids.length }
}

export function moveCollection(
  db: DB,
  userId: string,
  id: ID,
  parentId: ID | null,
  position: number,
): Collection {
  const all = listCollections(db, userId)
  if (!all.some((c) => c.id === id)) throw new Error('分组不存在')
  if (!canMove(all, id, parentId)) throw new Error('不能移动到自己的子分组里')
  if (parentId && !all.some((c) => c.id === parentId)) throw new Error('目标分组不存在')
  db.prepare('UPDATE collections SET parent_id = ?, position = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    parentId,
    Number.isFinite(position) ? position : 0,
    nowIso(),
    id,
    userId,
  )
  return getCollection(db, userId, id)!
}

/** 每个分组（含直接子分组汇总）的书签数。 */
export function bookmarkCounts(db: DB, userId: string): Map<string | null, number> {
  const admin = isAdmin(db, userId)
  const rows = db
    .prepare(
      admin
        ? 'SELECT collection_id, COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL GROUP BY collection_id'
        : `SELECT b.collection_id AS collection_id, COUNT(*) AS n FROM bookmarks b LEFT JOIN collections c ON c.id = b.collection_id
           WHERE b.deleted_at IS NULL AND (b.user_id = ? OR c.shared = 1) GROUP BY b.collection_id`,
    )
    .all(userId) as { collection_id: string | null; n: number }[]
  const map = new Map<string | null, number>()
  for (const row of rows) map.set(row.collection_id, Number(row.n))
  return map
}
