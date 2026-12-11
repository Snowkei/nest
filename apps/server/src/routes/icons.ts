import type { FastifyInstance } from 'fastify'
import { getAllSettings, setSetting } from '../services/settings'
import { listCollections } from '../services/collections'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

const SVG_FALLBACK = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#e7e5e4"/>
  <circle cx="64" cy="64" r="26" fill="none" stroke="#a8a29e" stroke-width="6"/>
  <path d="M64 44v40M44 64h40" stroke="#a8a29e" stroke-width="6" stroke-linecap="round"/>
</svg>`

export function iconRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/icons/:hash',
      guard(async (req, reply) => {
        const { hash } = req.params as { hash: string }
        const blob = /^[a-f0-9]{8,64}$/i.test(hash) ? deps.icons.get(hash) : null
        reply.header('cache-control', 'public, max-age=31536000, immutable')
        if (!blob) {
          reply.type('image/svg+xml').send(SVG_FALLBACK)
          return
        }
        reply.type(blob.mime).send(blob.data)
      }),
    )

    app.post(
      '/bookmarks/:id/icon',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const row = deps.db
          .prepare('SELECT url FROM bookmarks WHERE id = ? AND user_id = ?')
          .get(id, me.id) as { url: string } | undefined
        if (!row) throw new HttpError(404, '书签不存在', 'not_found')
        const blob = await deps.icons.refresh(id, row.url, true)
        if (!blob) throw new HttpError(502, '没能取到这个网站的图标', 'icon_failed')
        reply.send({ ok: true })
      }),
    )

    app.post(
      '/icons/refresh-all',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const rows = deps.db
          .prepare(
            "SELECT id, url FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL AND icon_hash IS NULL ORDER BY created_at ASC LIMIT 120",
          )
          .all(me.id) as { id: string; url: string }[]
        for (const row of rows) deps.icons.schedule(row.id, row.url)
        reply.send({ queued: rows.length })
      }),
    )

    app.get(
      '/settings',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send({ settings: getAllSettings(deps.db, me.id) })
      }),
    )

    app.put(
      '/settings',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { key?: string; value?: unknown }
        if (!body.key) throw new HttpError(400, '缺少设置项', 'bad_request')
        setSetting(deps.db, me.id, body.key, body.value as never)
        reply.send({ ok: true })
      }),
    )

    app.get(
      '/meta',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const collections = listCollections(deps.db, me.id).length
        reply.send({
          version: '1.0.0',
          collections,
          extension: deps.config.publicOrigin ?? null,
        })
      }),
    )
  }
}
