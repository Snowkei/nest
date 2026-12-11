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
  let count = 0
  for (const collection of snapshot.collections ?? []) {
    try {
      const existing = await getOwnCollection(env, userId, collection.id)
      if (existing) {
        await updateCollection(env, userId, collection.id, {
          name: collection.name, parentId: collection.parentId ?? null, description: collection.description,
          icon: collection.icon, color: collection.color, coverUrl: collection.coverUrl, accent: collection.accent,
          showInNav: collection.showInNav, shared: collection.shared, kind: collection.kind, rules: collection.rules,
        })
      } else {
        await createCollection(env, userId, {
          name: collection.name, parentId: null, description: collection.description, icon: collection.icon,
          color: collection.color, coverUrl: collection.coverUrl, accent: collection.accent,
          showInNav: collection.showInNav, shared: collection.shared, kind: collection.kind, rules: collection.rules,
        })
      }
    } catch {
      /* skip */
    }
  }
  for (const bookmark of snapshot.bookmarks ?? []) {
    try {
      const existing = await getBookmark(env, userId, bookmark.id, true)
      if (existing) {
        await updateBookmark(env, userId, bookmark.id, {
          url: bookmark.url, title: bookmark.title, description: bookmark.description,
          collectionId: bookmark.collectionId, tags: bookmark.tags, pinned: bookmark.pinned,
          account: bookmark.account, hasPassword: bookmark.hasPassword,
        })
      } else {
        const result = await createBookmark(env, userId, {
          url: bookmark.url, title: bookmark.title, description: bookmark.description,
          collectionId: bookmark.collectionId, tags: bookmark.tags, pinned: bookmark.pinned,
          account: bookmark.account, hasPassword: bookmark.hasPassword,
        })
        if (bookmark.deletedAt) await softDelete(env, userId, result.bookmark.id)
      }
      count += 1
    } catch {
      /* skip */
    }
  }
  for (const profile of snapshot.navProfiles ?? []) {
    const existing = await getNavProfile(env, userId, profile.id)
    if (existing) await updateNavProfile(env, userId, profile.id, { name: profile.name, config: profile.config })
    else {
      const created = await createNavProfile(env, userId, { name: profile.name, config: profile.config })
      void created
    }
  }
  for (const entry of snapshot.settings ?? []) {
    if (entry?.key) await setSetting(env, userId, entry.key, entry.value)
  }
  return count
}

