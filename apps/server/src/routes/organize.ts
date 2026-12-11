import type { FastifyInstance } from 'fastify'
import { applyOrganize, previewOrganize, type OrganizeApplyInput } from '../services/organize'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

export function organizeRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/organize/preview',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const query = req.query as { scope?: string; minSize?: string }
        reply.send(
          previewOrganize(deps.db, me.id, {
            scope: query.scope === 'all' ? 'all' : 'ungrouped',
            minSize: Number(query.minSize ?? 2),
          }),
        )
      }),
    )

    app.post(
      '/organize/apply',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const body = (req.body ?? {}) as { clusters?: OrganizeApplyInput[] }
        if (!Array.isArray(body.clusters) || !body.clusters.length) {
          throw new HttpError(400, '没有要整理的分组', 'invalid_body')
        }
        reply.send(applyOrganize(deps.db, me.id, body.clusters))
      }),
    )
  }
}
