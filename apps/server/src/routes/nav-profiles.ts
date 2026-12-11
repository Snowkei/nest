import type { FastifyInstance } from 'fastify'
import {
  createNavProfile,
  deleteNavProfile,
  duplicateNavProfile,
  getNavProfile,
  listNavProfiles,
  updateNavProfile,
  type NavProfileInput,
} from '../services/nav-profiles'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

export function navProfileRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.get(
      '/nav-profiles',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        reply.send({ items: listNavProfiles(deps.db, me.id) })
      }),
    )

    app.post(
      '/nav-profiles',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const profile = createNavProfile(deps.db, me.id, (req.body ?? {}) as NavProfileInput)
        reply.status(201).send({ profile })
      }),
    )

    app.get(
      '/nav-profiles/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        const profile = getNavProfile(deps.db, me.id, id)
        if (!profile) throw new HttpError(404, '导航配置不存在', 'not_found')
        reply.send({ profile })
      }),
    )

    app.patch(
      '/nav-profiles/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        reply.send({ profile: updateNavProfile(deps.db, me.id, id, (req.body ?? {}) as NavProfileInput) })
      }),
    )

    app.delete(
      '/nav-profiles/:id',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        if (!deleteNavProfile(deps.db, me.id, id)) throw new HttpError(404, '导航配置不存在', 'not_found')
        reply.send({ ok: true })
      }),
    )

    app.post(
      '/nav-profiles/:id/duplicate',
      guard(async (req, reply) => {
        const me = user(deps.db, req)
        const { id } = req.params as { id: string }
        reply.status(201).send({ profile: duplicateNavProfile(deps.db, me.id, id) })
      }),
    )
  }
}
