import type { FastifyInstance } from 'fastify'
import { getAllSettings, setSetting } from '../services/settings'
import { buildSnapshot } from '../services/sync-data'
import { exportNetscape, importFile, restoreBackup } from '../services/transfer'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

export function transferRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.post(
      '/import',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { data?: string; filename?: string }
        if (!body.data || typeof body.data !== 'string') throw new HttpError(400, '没有收到文件内容', 'bad_request')
        if (body.data.length > 40_000_000) throw new HttpError(413, '文件太大（上限约 40MB）', 'too_large')
        const result = await importFile(deps.db, me.id, Buffer.from(body.data, 'utf8'), deps.icons)
        reply.send(result)
      }),
    )

    app.get(
      '/export',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const q = req.query as { format?: string }
        const stamp = new Date().toISOString().slice(0, 10)
        if (q.format === 'json') {
          const snapshot = buildSnapshot(deps.db, me.id)
          const payload = JSON.stringify(
            {
              ...snapshot,
              kind: 'backup',
              version: 1,
              user: me.username,
              settings: getAllSettings(deps.db, me.id),
            },
            null,
            2,
          )
          reply
            .header('content-disposition', `attachment; filename="nest-backup-${stamp}.json"`)
            .type('application/json')
            .send(payload)
          return
        }
        const html = exportNetscape(deps.db, me.id)
        reply
          .header('content-disposition', `attachment; filename="nest-bookmarks-${stamp}.html"`)
          .type('text/html; charset=utf-8')
          .send(html)
      }),
    )

    app.post(
      '/backup/restore',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { data?: string }
        if (!body.data) throw new HttpError(400, '没有收到备份内容', 'bad_request')
        const result = restoreBackup(deps.db, me.id, Buffer.from(body.data, 'utf8'), {
          setSetting: (userId, key, value) => setSetting(deps.db, userId, key, value),
        })
        reply.send(result)
      }),
    )
  }
}
