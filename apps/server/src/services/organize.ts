import type { Bookmark, Collection, ID } from '@nest/core'
import { getDomain, newId, nowIso } from '@nest/core'
import type { DB } from '../db'
import { listCollections } from './collections'
import { listBookmarks } from './bookmarks'

export interface OrganizeCluster {
  key: string
  kind: 'tag' | 'domain'
  label: string
  icon: string
  count: number
  bookmarkIds: ID[]
  sampleTitles: string[]
  /** 已有同名分组时给出它的 id */
  existingCollectionId: ID | null
}

export interface OrganizePreview {
  clusters: OrganizeCluster[]
  scanned: number
  ungrouped: number
}

const STOP_TAGS = new Set(['收藏', '待读', '稍后阅读', 'imported'])

/**
 * 启发式整理：优先按标签聚，其次按域名聚。
 * 只提出建议，不直接改数据；由前端挑选后再 apply。
 */
export function previewOrganize(
  db: DB,
  userId: string,
  options: { scope?: 'ungrouped' | 'all'; minSize?: number } = {},
): OrganizePreview {
  const scope = options.scope === 'all' ? 'all' : 'ungrouped'
  const minSize = Math.max(2, Math.min(10, Number(options.minSize ?? 2)))
  const all: Bookmark[] = []
  for (let page = 1; page <= 25; page++) {
    const chunk = listBookmarks(db, userId, { pageSize: 200, page, sort: 'recent' })
    all.push(...chunk.items)
    if (!chunk.hasMore) break
  }
  const pool: Bookmark[] = scope === 'ungrouped' ? all.filter((item) => !item.collectionId) : all
  const collections = listCollections(db, userId)
  const byName = new Map(collections.map((c) => [c.name.trim().toLowerCase(), c.id]))

  const tagGroups = new Map<string, Bookmark[]>()
  const domainGroups = new Map<string, Bookmark[]>()
  for (const bookmark of pool) {
    for (const tag of bookmark.tags) {
      if (STOP_TAGS.has(tag)) continue
      const list = tagGroups.get(tag) ?? []
      list.push(bookmark)
      tagGroups.set(tag, list)
    }
    const domain = bookmark.domain || getDomain(bookmark.url)
    const list = domainGroups.get(domain) ?? []
    list.push(bookmark)
    domainGroups.set(domain, list)
  }

  const clusters: OrganizeCluster[] = []
  const claimed = new Set<string>()
  for (const [tag, items] of [...tagGroups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    if (items.length < minSize) continue
    const ids = items.map((i) => i.id)
    if (ids.every((id) => claimed.has(id))) continue
    clusters.push({
      key: `tag:${tag}`,
      kind: 'tag',
      label: tag,
      icon: '🏷️',
      count: items.length,
      bookmarkIds: ids,
      sampleTitles: items.slice(0, 3).map((i) => i.title || i.domain),
      existingCollectionId: byName.get(tag.trim().toLowerCase()) ?? null,
    })
    ids.forEach((id) => claimed.add(id))
  }
  for (const [domain, items] of [...domainGroups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const fresh = items.filter((item) => !claimed.has(item.id))
    if (fresh.length < minSize) continue
    clusters.push({
      key: `domain:${domain}`,
      kind: 'domain',
      label: domain.replace(/^www\./, ''),
      icon: '🌐',
      count: fresh.length,
      bookmarkIds: fresh.map((i) => i.id),
      sampleTitles: fresh.slice(0, 3).map((i) => i.title || i.domain),
      existingCollectionId: byName.get(domain.replace(/^www\./, '').trim().toLowerCase()) ?? null,
    })
    fresh.forEach((item) => claimed.add(item.id))
  }

  return { clusters: clusters.slice(0, 24), scanned: pool.length, ungrouped: all.filter((i) => !i.collectionId).length }
}

export interface OrganizeApplyInput {
  name: string
  icon?: string
  color?: string
  bookmarkIds: ID[]
  parentId?: ID | null
  existingCollectionId?: ID | null
}

export interface OrganizeApplyResult {
  created: number
  reused: number
  moved: number
  collections: Collection[]
}

export function applyOrganize(db: DB, userId: string, clusters: OrganizeApplyInput[]): OrganizeApplyResult {
  const now = nowIso()
  let created = 0
  let reused = 0
  let moved = 0
  const touched: Collection[] = []
  const existing = listCollections(db, userId)
  const byName = new Map(existing.map((c) => [c.name.trim().toLowerCase(), c]))

  db.exec('BEGIN')
  try {
    for (const cluster of clusters.slice(0, 24)) {
      const ids = [...new Set((cluster.bookmarkIds ?? []).filter((id) => typeof id === 'string'))].slice(0, 5000)
      if (!ids.length) continue
      const name = String(cluster.name ?? '').trim().slice(0, 48)
      if (!name) continue
      let target = existing.find((c) => c.id === cluster.existingCollectionId && !c.deletedAt) ?? byName.get(name.toLowerCase())
      if (!target) {
        const id = newId()
        const parentId = cluster.parentId ?? null
        const max = db
          .prepare('SELECT COALESCE(MAX(position), 0) AS p FROM collections WHERE user_id = ? AND parent_id IS ?')
          .get(userId, parentId) as { p: number }
        db.prepare(
          `INSERT INTO collections
            (id, user_id, parent_id, name, description, icon, color, cover_url, accent, show_in_nav, shared, kind, sort, view, rules, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', ?, ?, NULL, NULL, 1, 0, 'folder', 'manual', 'grid', '{"match":"all","rules":[]}', ?, ?, ?)`,
        ).run(id, userId, parentId, name, cluster.icon ?? '📁', cluster.color ?? null, Number(max.p ?? 0) + 1, now, now)
        target = {
          id,
          userId,
          parentId,
          name,
          description: '',
          icon: cluster.icon ?? '📁',
          color: cluster.color ?? null,
          coverUrl: null,
          accent: null,
          showInNav: true,
          shared: false,
          kind: 'folder',
          sort: 'manual',
          view: 'grid',
          rules: { match: 'all', rules: [] },
          position: Number(max.p ?? 0) + 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        created++
        byName.set(name.toLowerCase(), target)
      } else {
        reused++
      }
      const placeholders = ids.map(() => '?').join(',')
      const res = db
        .prepare(
          `UPDATE bookmarks SET collection_id = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
        )
        .run(target.id, now, userId, ...ids)
      moved += Number(res.changes ?? 0)
      touched.push(target)
    }
    db.exec('COMMIT')
    return { created, reused, moved, collections: touched }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
