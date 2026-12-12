import { nowIso } from '@nest/core'
import type { Bookmark } from '@nest/core'
import type { AuthedUser, Env } from './env'
import { HttpError } from './env'
import {
  createBookmark, createCollection, createNavProfile, getBookmark, getNavProfile, getAllSettings, listVisibleCollections,
  getOwnCollection, listBookmarks, listNavProfiles, setSetting, softDelete, updateBookmark, updateCollection,
  updateNavProfile,
} from './db'

export const SNAPSHOT_VERSION = 2

export async function buildSnapshot(env: Env, userId: string) {
  const collections = (await listVisibleCollections(env, { id: userId, role: 'admin' } as AuthedUser)).filter((x) => x.userId === userId)
  const bookmarks: Bookmark[] = []
  for (let page = 1; page < 100; page += 1) {
    const result = await listBookmarks(env, { id: userId, role: 'admin' } as AuthedUser, { page, pageSize: 200 })
    bookmarks.push(...result.items)
    if (!result.hasMore) break
  }
  const profiles = await listNavProfiles(env, userId)
  const settings = await getAllSettings(env, userId)
  return {
    app: 'nest',
    schemaVersion: SNAPSHOT_VERSION,
    exportedAt: nowIso(),
    collections,
    bookmarks,
    navProfiles: profiles,
    settings: Object.entries(settings).map(([key, value]) => ({ key, value, updatedAt: nowIso() })),
  }
}

export async function applySnapshot(env: Env, userId: string, snapshot: any): Promise<number> {
  if (!snapshot || snapshot.app !== 'nest') throw new HttpError(400, '不是 Nest 的备份文件', 'bad_snapshot')
  const statements: D1PreparedStatement[] = []
  const now = nowIso()

  for (const c of snapshot.collections ?? []) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO collections (id,user_id,parent_id,name,description,icon,color,cover_url,accent,show_in_nav,shared,kind,sort,view,rules,position,created_at,updated_at,deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,name=excluded.name,description=excluded.description,icon=excluded.icon,color=excluded.color,
           cover_url=excluded.cover_url,accent=excluded.accent,show_in_nav=excluded.show_in_nav,shared=excluded.shared,kind=excluded.kind,
           sort=excluded.sort,view=excluded.view,rules=excluded.rules,position=excluded.position,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at`,
      ).bind(
        c.id, userId, c.parentId ?? null, c.name, c.description ?? '', c.icon ?? null, c.color ?? null, c.coverUrl ?? null, c.accent ?? null,
        c.showInNav === false ? 0 : 1, c.shared ? 1 : 0, c.kind ?? 'folder', c.sort ?? 'manual', c.view ?? 'grid',
        JSON.stringify(c.rules ?? { match: 'all', rules: [] }), c.position ?? 0, c.createdAt ?? now, c.updatedAt ?? now, c.deletedAt ?? null,
      ),
    )
  }

  for (const b of snapshot.bookmarks ?? []) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO bookmarks (id,user_id,collection_id,url,url_norm,title,description,icon_url,icon_hash,account,has_password,pinned,visit_count,last_visited_at,created_at,updated_at,deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET collection_id=excluded.collection_id,url=excluded.url,url_norm=excluded.url_norm,title=excluded.title,
           description=excluded.description,icon_url=excluded.icon_url,icon_hash=excluded.icon_hash,account=excluded.account,
           has_password=excluded.has_password,pinned=excluded.pinned,visit_count=excluded.visit_count,last_visited_at=excluded.last_visited_at,
           updated_at=excluded.updated_at,deleted_at=excluded.deleted_at`,
      ).bind(
        b.id, userId, b.collectionId ?? null, b.url, b.urlNorm ?? b.url, b.title ?? '', b.description ?? '',
        b.iconUrl ?? null, b.iconHash ?? null, b.account ? JSON.stringify(b.account) : null, b.hasPassword ? 1 : 0,
        b.pinned ? 1 : 0, b.visitCount ?? 0, b.lastVisitedAt ?? null, b.createdAt ?? now, b.updatedAt ?? now, b.deletedAt ?? null,
      ),
    )
    statements.push(env.DB.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ?').bind(b.id))
    for (const tag of b.tags ?? []) {
      statements.push(env.DB.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id,user_id,tag) VALUES (?,?,?)').bind(b.id, userId, tag))
    }
  }

  for (const p of snapshot.navProfiles ?? []) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO nav_profiles (id,user_id,name,config,position,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,config=excluded.config,position=excluded.position,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at`,
      ).bind(p.id, userId, p.name, JSON.stringify(p.config ?? {}), p.position ?? 0, p.createdAt ?? now, p.updatedAt ?? now, p.deletedAt ?? null),
    )
  }
  for (const entry of snapshot.settings ?? []) {
    if (!entry?.key) continue
    statements.push(
      env.DB.prepare('INSERT INTO settings (user_id,key,value,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at')
        .bind(userId, entry.key, JSON.stringify(entry.value ?? null), entry.updatedAt ?? now),
    )
  }

  for (let i = 0; i < statements.length; i += 50) {
    await env.DB.batch(statements.slice(i, i + 50))
  }
  return statements.length
}

