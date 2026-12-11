import type { Bookmark, Collection, NetscapeItem } from '@nest/core'
import { buildNetscape, mergeRecords, newId, nowIso, parseNetscape } from '@nest/core'
import type { DB } from '../db'
import { applySnapshot, buildSnapshot, parseSnapshot } from './sync-data'
import { createBookmark } from './bookmarks'
import { rowToCollection, type CollectionRow } from './collections'
import { IconService } from './icons'

export interface ImportResult {
  source: 'html' | 'json'
  bookmarks: number
  folders: number
  skipped: number
  invalid: number
  merged: boolean
}

const MAX_IMPORT = 20_000

export function exportNetscape(db: DB, userId: string): string {
  const collections = (
    db.prepare('SELECT * FROM collections WHERE user_id = ? AND deleted_at IS NULL ORDER BY position ASC').all(userId) as unknown as CollectionRow[]
  ).map(rowToCollection)
  const bookmarkRows = db
    .prepare('SELECT * FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
    .all(userId) as { id: string; collection_id: string | null; url: string; title: string; created_at: string; icon_url: string | null }[]
  const byCollection = new Map<string, typeof bookmarkRows>()
  const ungrouped: typeof bookmarkRows = []
  for (const row of bookmarkRows) {
    if (row.collection_id && collections.some((c) => c.id === row.collection_id)) {
      const list = byCollection.get(row.collection_id) ?? []
      list.push(row)
      byCollection.set(row.collection_id, list)
    } else {
      ungrouped.push(row)
    }
  }
  const toBookmark = (row: (typeof bookmarkRows)[number]): NetscapeItem => ({
    type: 'bookmark',
    title: row.title || row.url,
    url: row.url,
    addDate: row.created_at,
    tags: [],
    icon: row.icon_url ?? undefined,
  })
  const toFolder = (collection: Collection): NetscapeItem => ({
    type: 'folder',
    name: collection.name,
    children: [
      ...collections.filter((c) => c.parentId === collection.id).map(toFolder),
      ...(byCollection.get(collection.id) ?? []).map(toBookmark),
    ],
  })
  const roots = collections.filter((c) => !c.parentId).map(toFolder)
  if (ungrouped.length) {
    roots.push({ type: 'folder', name: '未分组', children: ungrouped.map(toBookmark) })
  }
  return buildNetscape(roots)
  return buildNetscape(roots)
}

export function exportJson(db: DB, userId: string, username: string): string {
  const snapshot = buildSnapshot(db, userId)
  return JSON.stringify(
    { ...snapshot, kind: 'backup', version: 1, user: username },
    null,
    2,
  )
}

export async function importFile(
  db: DB,
  userId: string,
  data: Buffer,
  icons: IconService,
): Promise<ImportResult> {
  const text = data.toString('utf8').replace(/^\uFEFF/, '')
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{')) return importJson(db, userId, data)
  return importNetscapeHtml(db, userId, text, icons)
}

function importJson(db: DB, userId: string, data: Buffer): ImportResult {
  const incoming = parseSnapshot(data)
  const local = buildSnapshot(db, userId)
  const collections = mergeRecords(local.collections, incoming.collections)
  const bookmarks = mergeRecords(local.bookmarks, incoming.bookmarks)
  applySnapshot(db, userId, { ...local, collections: collections.merged, bookmarks: bookmarks.merged })
  return {
    source: 'json',
    bookmarks: incoming.bookmarks.length,
    folders: incoming.collections.length,
    skipped: 0,
    invalid: 0,
    merged: true,
  }
}

function importNetscapeHtml(db: DB, userId: string, html: string, icons: IconService): ImportResult {
  const parsed = parseNetscape(html)
  if (!parsed.count) {
    throw new Error('没有在文件中找到书签')
  }
  const existing = db
    .prepare('SELECT id, parent_id, name FROM collections WHERE user_id = ? AND deleted_at IS NULL')
    .all(userId) as { id: string; parent_id: string | null; name: string }[]
  const keyOf = (parentId: string | null, name: string) => `${parentId ?? 'root'}::${name.trim().toLowerCase()}`
  const collectionIndex = new Map(existing.map((c) => [keyOf(c.parent_id, c.name), c.id]))
  let position = existing.length
  let folders = 0

  const ensureCollection = (parentId: string | null, name: string): string => {
    const key = keyOf(parentId, name)
    const found = collectionIndex.get(key)
    if (found) return found
    const id = newId()
    const ts = nowIso()
    db.prepare(
      `INSERT INTO collections (id, user_id, parent_id, name, description, icon, color, kind, sort, view, rules, position, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, '', NULL, NULL, 'folder', 'manual', 'grid', '{"match":"all","rules":[]}', ?, ?, ?, NULL)`,
    ).run(id, userId, parentId, name.slice(0, 100), position++, ts, ts)
    collectionIndex.set(key, id)
    folders++
    return id
  }

  let bookmarks = 0
  let skipped = 0
  let invalid = 0
  const createdIds: { id: string; url: string }[] = []

  const walk = (items: NetscapeItem[], parentId: string | null, depth: number): void => {
    if (depth > 12) return
    for (const item of items) {
      if (item.type === 'folder') {
        const id = ensureCollection(parentId, item.name || '未命名分组')
        walk(item.children ?? [], id, depth + 1)
        continue
      }
      if (bookmarks + skipped >= MAX_IMPORT) break
      try {
        const result = createBookmark(db, userId, {
          url: item.url,
          title: item.title || item.url,
          collectionId: parentId,
          tags: item.tags ?? [],
        })
        if (result.created) {
          bookmarks++
          if (!result.bookmark.iconUrl) createdIds.push({ id: result.bookmark.id, url: result.bookmark.url })
        } else {
          skipped++
        }
      } catch {
        invalid++
      }
    }
  }

  db.exec('BEGIN')
  try {
    walk(parsed.items, null, 0)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  for (const entry of createdIds.slice(0, 80)) {
    icons.schedule(entry.id, entry.url)
  }
  return { source: 'html', bookmarks, folders, skipped, invalid, merged: false }
}

export function restoreBackup(
  db: DB,
  userId: string,
  data: Buffer,
  settings?: { setSetting: (userId: string, key: string, value: string) => void },
): { bookmarks: number; collections: number; settings: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(data.toString('utf8'))
  } catch {
    throw new Error('备份文件不是有效 JSON')
  }
  const backup = parsed as {
    app?: string
    kind?: string
    collections?: Collection[]
    bookmarks?: Bookmark[]
    settings?: Record<string, string>
  }
  if (backup.app !== 'nest' || !Array.isArray(backup.collections) || !Array.isArray(backup.bookmarks)) {
    throw new Error('不是 Nest 的备份文件')
  }
  const snapshot = parseSnapshot(JSON.stringify(backup))
  const local = buildSnapshot(db, userId)
  const collections = mergeRecords(local.collections, snapshot.collections)
  const bookmarks = mergeRecords(local.bookmarks, snapshot.bookmarks)
  const navProfiles = mergeRecords(local.navProfiles, snapshot.navProfiles)
  const settingsMap = new Map(local.settings.map((item) => [item.key, item]))
  for (const item of snapshot.settings) {
    const current = settingsMap.get(item.key)
    if (!current || String(item.updatedAt) > String(current.updatedAt)) settingsMap.set(item.key, item)
  }
  applySnapshot(db, userId, {
    ...local,
    collections: collections.merged,
    bookmarks: bookmarks.merged,
    navProfiles: navProfiles.merged,
    settings: [...settingsMap.values()],
  })
  let count = 0
  if (backup.settings && settings) {
    for (const [key, value] of Object.entries(backup.settings)) {
      if (typeof value === 'string') {
        settings.setSetting(userId, key, value)
        count++
      }
    }
  }
  return { bookmarks: backup.bookmarks.length, collections: backup.collections.length, settings: count }
}
