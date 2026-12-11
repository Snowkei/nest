import type { FastifyInstance } from 'fastify'
import {
  bulkUpdate,
  createBookmark,
  deleteBookmark,
  getBookmark,
  listBookmarks,
  restoreBookmark,
  touchBookmark,
  updateBookmark,
  type BookmarkInput,
  type BulkAction,
} from '../services/bookmarks'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

function queryValue(value: unknown): string | undefined {
  if (Array.isArray(value)) return value[0] == null ? undefined : String(value[0])
  return value == null ? undefined : String(value)
}

export function bookmarkRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/bookmarks',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const q = req.query as Record<string, unknown>
        const page = listBookmarks(deps.db, me.id, {
          q: queryValue(q.q),
          collectionId: q.collection == null || q.collection === '' ? undefined : String(q.collection),
          includeChildren: queryValue(q.children) !== 'false',
          tag: queryValue(q.tag),
          sort: queryValue(q.sort),
          page: Number(queryValue(q.page) ?? 1),
          pageSize: Number(queryValue(q.pageSize) ?? 60),
          pinnedOnly: queryValue(q.pinned) === 'true',
          accountState: queryValue(q.account),
          domain: queryValue(q.domain),
          trash: queryValue(q.trash) === 'true',
        })
        reply.send(page)
      }),
    )

    app.get(
      '/bookmarks/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const found = getBookmark(deps.db, me.id, id, true)
        if (!found) throw new HttpError(404, '书签不存在', 'not_found')
        reply.send({ bookmark: found })
      }),
    )

    app.post(
      '/bookmarks',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as BookmarkInput & { fetchIcon?: boolean }
        const result = createBookmark(deps.db, me.id, body)
        if (body.fetchIcon !== false && !result.bookmark.iconUrl) {
          deps.icons.schedule(result.bookmark.id, result.bookmark.url)
        }
        reply.status(result.created ? 201 : 200).send(result)
      }),
    )

    app.patch(
      '/bookmarks/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const body = (req.body ?? {}) as BookmarkInput & { fetchIcon?: boolean }
        const bookmark = updateBookmark(deps.db, me.id, id, body)
        if (body.fetchIcon !== false && !bookmark.iconUrl) deps.icons.schedule(bookmark.id, bookmark.url)
        reply.send({ bookmark })
      }),
    )

    app.delete(
      '/bookmarks/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const q = req.query as Record<string, unknown>
        if (queryValue(q.hard) === 'true') {
          deps.db.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?').run(id, me.id)
          deps.db.prepare('DELETE FROM bookmark_fts WHERE bookmark_id = ?').run(id)
          reply.send({ ok: true })
          return
        }
        if (!deleteBookmark(deps.db, me.id, id)) throw new HttpError(404, '书签不存在', 'not_found')
        reply.send({ ok: true })
      }),
    )

    app.post(
      '/bookmarks/:id/restore',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        if (!restoreBookmark(deps.db, me.id, id)) throw new HttpError(404, '书签不存在', 'not_found')
        reply.send({ bookmark: getBookmark(deps.db, me.id, id, true) })
      }),
    )

    app.post(
      '/bookmarks/:id/visit',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        touchBookmark(deps.db, me.id, id)
        reply.send({ ok: true })
      }),
    )

    app.post(
      '/bookmarks/bulk',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { ids?: string[]; action?: BulkAction }
        if (!Array.isArray(body.ids) || !body.action) throw new HttpError(400, '参数不完整', 'bad_request')
        reply.send({ updated: bulkUpdate(deps.db, me.id, body.ids, body.action) })
      }),
    )
  }
}
