import type { FastifyInstance } from 'fastify'
import type { DB } from '../db'
import { sendError } from '../security'
import { requireAuth } from '../security'
import { exportRules, importRules } from '../services/rules'

export function ruleRoutes(deps: { db: DB }) {
  return async (app: FastifyInstance) => {
    app.get('/rules/export', async (request, reply) => {
      try {
        const me = requireAuth(deps.db, request)
        return exportRules(deps.db, me.id)
      } catch (err) {
        return sendError(reply, err)
      }
    })

    app.post('/rules/import', async (request, reply) => {
      try {
        const me = requireAuth(deps.db, request)
        const body = (request.body ?? {}) as { rules?: unknown; json?: unknown; apply?: boolean }
        const input = body.rules ?? body.json ?? body
        const result = importRules(deps.db, me.id, input, body.apply === true)
        return { ok: true, ...result }
      } catch (err) {
        return sendError(reply, err)
      }
    })
  }
}
