import type { FastifyInstance } from 'fastify'
import { buildTree, descendantIds, positionBetween } from '@nest/core'
import {
  bookmarkCounts,
  createCollection,
  deleteCollection,
  getCollection,
  listCollectionsForUser,
  moveCollection,
  updateCollection,
  type CollectionInput,
} from '../services/collections'
import { deleteTag, listTags, renameTag, stats } from '../services/bookmarks'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

export function collectionRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/collections',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const items = listCollectionsForUser(deps.db, me.id)
        const counts = bookmarkCounts(deps.db, me.id)
        const withCounts = items.map((c) => {
          const ids = [...descendantIds(items, c.id)]
          const total = ids.reduce((sum: number, id: string) => sum + (counts.get(id) ?? 0), 0)
          return { ...c, count: counts.get(c.id) ?? 0, totalCount: total }
        })
        reply.send({ items: withCounts, tree: buildTree(withCounts) })
      }),
    )

    app.post(
      '/collections',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as CollectionInput
        const created = createCollection(deps.db, me.id, body)
        reply.status(201).send({ collection: created })
      }),
    )

    app.get(
      '/collections/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const found = getCollection(deps.db, me.id, id)
        if (!found) throw new HttpError(404, '分组不存在', 'not_found')
        reply.send({ collection: found })
      }),
    )

    app.patch(
      '/collections/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const body = (req.body ?? {}) as CollectionInput
        reply.send({ collection: updateCollection(deps.db, me.id, id, body) })
      }),
    )

    app.delete(
      '/collections/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        reply.send(deleteCollection(deps.db, me.id, id))
      }),
    )

    app.post(
      '/collections/:id/move',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const body = (req.body ?? {}) as { parentId?: string | null; beforeId?: string | null; afterId?: string | null }
        const all = listCollectionsForUser(deps.db, me.id)
        const siblings = all
          .filter((c) => (c.parentId ?? null) === (body.parentId ?? null) && c.id !== id)
          .sort((a, b) => a.position - b.position)
        let position = siblings.length
        if (body.beforeId) {
          const index = siblings.findIndex((c) => c.id === body.beforeId)
          if (index >= 0) position = positionBetween(siblings[index - 1]?.position, siblings[index].position)
        } else if (body.afterId) {
          const index = siblings.findIndex((c) => c.id === body.afterId)
          if (index >= 0) position = positionBetween(siblings[index].position, siblings[index + 1]?.position)
        }
        reply.send({ collection: moveCollection(deps.db, me.id, id, body.parentId ?? null, position) })
      }),
    )

    app.get(
      '/tags',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send({ items: listTags(deps.db, me.id) })
      }),
    )

    app.patch(
      '/tags/:tag',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { tag } = req.params as { tag: string }
        const body = (req.body ?? {}) as { name?: string }
        if (!body.name) throw new HttpError(400, '请填写新标签名', 'bad_request')
        reply.send({ updated: renameTag(deps.db, me.id, tag, body.name) })
      }),
    )

    app.delete(
      '/tags/:tag',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { tag } = req.params as { tag: string }
        reply.send({ removed: deleteTag(deps.db, me.id, tag) })
      }),
    )

    app.get(
      '/stats',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send(stats(deps.db, me.id))
      }),
    )
  }
}
