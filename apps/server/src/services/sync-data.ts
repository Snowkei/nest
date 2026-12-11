import type { Bookmark, Collection, NavProfile, SettingRecord } from '@nest/core'
import type { DB } from '../db'
import { getDomain, nowIso } from '@nest/core'
import { getTagsOf, replaceTags, rowToBookmark, type BookmarkRow } from './bookmarks'
import { rowToCollection, type CollectionRow } from './collections'
import { rowToNavProfile, type NavProfileRow } from './nav-profiles'

export const SNAPSHOT_VERSION = 2

export interface Snapshot {
  app: 'nest'
  schemaVersion: number
  exportedAt: string
  collections: Collection[]
  bookmarks: Bookmark[]
  navProfiles: NavProfile[]
  settings: SettingRecord[]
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
  const navRows = db
    .prepare('SELECT * FROM nav_profiles WHERE user_id = ? ORDER BY position ASC')
    .all(userId) as unknown as NavProfileRow[]
  const settingRows = db
    .prepare('SELECT key, value, updated_at FROM settings WHERE user_id = ? ORDER BY key ASC')
    .all(userId) as { key: string; value: string; updated_at: string }[]
  return {
    app: 'nest',
    schemaVersion: SNAPSHOT_VERSION,
    exportedAt: nowIso(),
    collections: collectionRows.map(rowToCollection),
    bookmarks: bookmarkRows.map((row) => rowToBookmark(row, tagMap.get(row.id) ?? [])),
    navProfiles: navRows.map(rowToNavProfile),
    settings: settingRows.map((row) => {
      let value: unknown = row.value
      try {
        value = JSON.parse(row.value)
      } catch {
        /* keep raw */
      }
      return { key: row.key, value, updatedAt: row.updated_at }
    }),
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
    exportedAt: snapshot.exportedAt ?? nowIso(),
    collections: snapshot.collections.slice(0, 100_000),
    bookmarks: snapshot.bookmarks.slice(0, 500_000),
    navProfiles: Array.isArray(snapshot.navProfiles) ? snapshot.navProfiles.slice(0, 500) : [],
    settings: Array.isArray(snapshot.settings) ? snapshot.settings.slice(0, 500) : [],
  }
}

function upsertCollection(db: DB, userId: string, item: Collection): void {
  const parentId = item.parentId ?? null
  db.prepare(
    `INSERT INTO collections
      (id, user_id, parent_id, name, description, icon, color, cover_url, accent, show_in_nav, shared,
       kind, sort, view, rules, position, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       parent_id=excluded.parent_id, name=excluded.name, description=excluded.description,
       icon=excluded.icon, color=excluded.color, cover_url=excluded.cover_url, accent=excluded.accent,
       show_in_nav=excluded.show_in_nav, shared=excluded.shared, kind=excluded.kind, sort=excluded.sort, view=excluded.view,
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
    item.coverUrl ?? null,
    item.accent ?? null,
    item.showInNav === false ? 0 : 1,
    item.shared ? 1 : 0,
    item.kind === 'smart' ? 'smart' : 'folder',
    item.sort ?? 'manual',
    item.view ?? 'grid',
    JSON.stringify(item.rules ?? { match: 'all', rules: [] }),
    Number(item.position ?? 0),
    item.createdAt ?? nowIso(),
    item.updatedAt ?? nowIso(),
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
    item.createdAt ?? nowIso(),
    item.updatedAt ?? nowIso(),
    item.deletedAt ?? null,
  )
  replaceTags(db, userId, item.id, tags)
  db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(item.id)
  if (!item.deletedAt) {
    const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(item.id) as unknown as BookmarkRow
    db.prepare('INSERT INTO bookmark_fts (bookmark_id, title, description, url, tags) VALUES (?, ?, ?, ?, ?)').run(
      item.id,
      row.title,
      row.description,
      row.url,
      tags.join(' '),
    )
  }
}

function upsertNavProfile(db: DB, userId: string, item: NavProfile): void {
  db.prepare(
    `INSERT INTO nav_profiles (id, user_id, name, config, position, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name=excluded.name, config=excluded.config, position=excluded.position,
       updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
     WHERE nav_profiles.user_id = excluded.user_id`,
  ).run(
    item.id,
    userId,
    String(item.name ?? '导航页').slice(0, 48),
    JSON.stringify(item.config ?? {}),
    Number(item.position ?? 0),
    item.createdAt ?? nowIso(),
    item.updatedAt ?? nowIso(),
    item.deletedAt ?? null,
  )
}

function upsertSetting(db: DB, userId: string, item: SettingRecord): void {
  const now = nowIso()
  db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
  ).run(userId, item.key, JSON.stringify(item.value ?? null), item.updatedAt ?? now)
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
    for (const profile of snapshot.navProfiles ?? []) {
      const exists = db.prepare('SELECT id FROM nav_profiles WHERE id = ? AND user_id = ?').get(profile.id, userId)
      upsertNavProfile(db, userId, profile)
      if (exists) updated++
      else added++
    }
    for (const setting of snapshot.settings ?? []) {
      upsertSetting(db, userId, setting)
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
