import type { FastifyInstance } from 'fastify'
import { guard, user, type RouteDeps } from './shared'

interface SyncBody {
  kind?: 'folder' | 'webdav' | 's3'
  enabled?: boolean
  intervalMinutes?: number
  folder?: { path?: string }
  webdav?: { url?: string; username?: string; password?: string }
  s3?: {
    endpoint?: string
    region?: string
    bucket?: string
    accessKeyId?: string
    secretAccessKey?: string
    pathStyle?: boolean
  }
  passphrase?: string
}

export function syncRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/sync',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send(deps.sync.state(me.id))
      }),
    )

    app.put(
      '/sync',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as SyncBody
        reply.send({ config: deps.sync.save(me.id, body) })
      }),
    )

    app.post(
      '/sync/test',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as SyncBody
        reply.send(await deps.sync.test(me.id, body))
      }),
    )

    app.post(
      '/sync/run',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const run = await deps.sync.run(me.id, true)
        reply.status(run.ok ? 200 : 502).send({ run, state: deps.sync.state(me.id) })
      }),
    )

    app.get(
      '/sync/runs',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send({ runs: deps.sync.runs(me.id) })
      }),
    )
  }
}
