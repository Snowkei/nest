import type { Bookmark, Collection } from '@nest/core'
import type { DB } from '../db'
import { getDomain } from '@nest/core'
import { getTagsOf, replaceTags, rowToBookmark, type BookmarkRow } from './bookmarks'
import { rowToCollection, type CollectionRow } from './collections'

export const SNAPSHOT_VERSION = 1

export interface Snapshot {
  app: 'nest'
  schemaVersion: number
  exportedAt: string
  collections: Collection[]
  bookmarks: Bookmark[]
}

export function buildSnapshot(db: DB, userId: string): Snapshot {
  const collectionRows = db
    .prepare('SELECT * FROM collections WHERE user_id = ? ORDER BY position ASC')
    .all(userId) as unknown as CollectionRow[]
  const bookmarkRows = db
    .prepare('SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId) as unknown as BookmarkRow[]
  const tagRows = db
    .prepare(
      `SELECT t.bookmark_id, t.tag FROM bookmark_tags t
       JOIN bookmarks b ON b.id = t.bookmark_id WHERE b.user_id = ? ORDER BY t.tag ASC`,
    )
    .all(userId) as { bookmark_id: string; tag: string }[]
  const tagMap = new Map<string, string[]>()
  for (const row of tagRows) {
    const list = tagMap.get(row.bookmark_id) ?? []
    list.push(row.tag)
    tagMap.set(row.bookmark_id, list)
  }
  return {
    app: 'nest',
    schemaVersion: SNAPSHOT_VERSION,
    exportedAt: new Date().toISOString(),
    collections: collectionRows.map(rowToCollection),
    bookmarks: bookmarkRows.map((row) => rowToBookmark(row, tagMap.get(row.id) ?? [])),
  }
}

export function parseSnapshot(raw: Buffer | string): Snapshot {
  const text = typeof raw === 'string' ? raw : raw.toString('utf8')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('快照不是有效的 JSON')
  }
  const snapshot = data as Partial<Snapshot>
  if (snapshot.app !== 'nest' || !Array.isArray(snapshot.collections) || !Array.isArray(snapshot.bookmarks)) {
    throw new Error('不是 Nest 的快照文件')
  }
  if (Number(snapshot.schemaVersion ?? 0) > SNAPSHOT_VERSION) {
    throw new Error('快照来自更新版本的 Nest，请先升级')
  }
  return {
    app: 'nest',
    schemaVersion: Number(snapshot.schemaVersion ?? 1),
    exportedAt: snapshot.exportedAt ?? new Date().toISOString(),
    collections: snapshot.collections.slice(0, 100_000),
    bookmarks: snapshot.bookmarks.slice(0, 500_000),
  }
}

function upsertCollection(db: DB, userId: string, item: Collection): void {
  const parentId = item.parentId ?? null
  db.prepare(
    `INSERT INTO collections
      (id, user_id, parent_id, name, description, icon, color, kind, sort, view, rules, position,
       created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       parent_id=excluded.parent_id, name=excluded.name, description=excluded.description,
       icon=excluded.icon, color=excluded.color, kind=excluded.kind, sort=excluded.sort, view=excluded.view,
       rules=excluded.rules, position=excluded.position, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
     WHERE collections.user_id = excluded.user_id`,
  ).run(
    item.id,
    userId,
    parentId,
    String(item.name ?? '未命名').slice(0, 100),
    String(item.description ?? '').slice(0, 500),
    item.icon ?? null,
    item.color ?? null,
    item.kind === 'smart' ? 'smart' : 'folder',
    item.sort ?? 'manual',
    item.view ?? 'grid',
    JSON.stringify(item.rules ?? { match: 'all', rules: [] }),
    Number(item.position ?? 0),
    item.createdAt ?? new Date().toISOString(),
    item.updatedAt ?? new Date().toISOString(),
    item.deletedAt ?? null,
  )
}

function upsertBookmark(db: DB, userId: string, item: Bookmark): void {
  const tags = (item.tags ?? []).slice(0, 32)
  db.prepare(
    `INSERT INTO bookmarks
      (id, user_id, collection_id, url, url_norm, title, description, icon_url, icon_hash, account,
       has_password, pinned, visit_count, last_visited_at, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       collection_id=excluded.collection_id, url=excluded.url, url_norm=excluded.url_norm, title=excluded.title,
       description=excluded.description, icon_url=excluded.icon_url, icon_hash=excluded.icon_hash,
       account=excluded.account, has_password=excluded.has_password, pinned=excluded.pinned,
       visit_count=excluded.visit_count, last_visited_at=excluded.last_visited_at,
       updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
     WHERE bookmarks.user_id = excluded.user_id`,
  ).run(
    item.id,
    userId,
    item.collectionId ?? null,
    item.url,
    item.urlNorm,
    String(item.title ?? '').slice(0, 300),
    String(item.description ?? '').slice(0, 2000),
    item.iconUrl ?? null,
    item.iconHash ?? null,
    item.account ? JSON.stringify(item.account) : null,
    item.hasPassword ? 1 : 0,
    item.pinned ? 1 : 0,
    Number(item.visitCount ?? 0),
    item.lastVisitedAt ?? null,
    item.createdAt ?? new Date().toISOString(),
    item.updatedAt ?? new Date().toISOString(),
    item.deletedAt ?? null,
  )
  replaceTags(db, userId, item.id, tags)
  if (item.deletedAt) {
    db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(item.id)
  } else {
    const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(item.id) as unknown as BookmarkRow
    db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(item.id)
    db.prepare('INSERT INTO bookmark_fts (bookmark_id, title, description, url, tags) VALUES (?, ?, ?, ?, ?)').run(
      item.id,
      row.title,
      row.description,
      row.url,
      tags.join(' '),
    )
  }
}

export function applySnapshot(db: DB, userId: string, snapshot: Snapshot): { added: number; updated: number } {
  db.exec('BEGIN')
  try {
    let added = 0
    let updated = 0
    for (const collection of snapshot.collections) {
      const exists = db.prepare('SELECT id FROM collections WHERE id = ? AND user_id = ?').get(collection.id, userId)
      upsertCollection(db, userId, collection)
      if (exists) updated++
      else added++
    }
    for (const bookmark of snapshot.bookmarks) {
      const exists = db.prepare('SELECT id FROM bookmarks WHERE id = ? AND user_id = ?').get(bookmark.id, userId)
      upsertBookmark(db, userId, { ...bookmark, domain: bookmark.domain || getDomain(bookmark.url) })
      if (exists) updated++
      else added++
    }
    db.exec('COMMIT')
    return { added, updated }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function countSnapshot(snapshot: Snapshot): { collections: number; bookmarks: number } {
  return { collections: snapshot.collections.length, bookmarks: snapshot.bookmarks.length }
}
