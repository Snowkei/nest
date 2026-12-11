import type { FastifyInstance } from 'fastify'
import { HttpError } from '../security'
import { guard, user, type RouteDeps } from './shared'

export function uploadRoutes(deps: RouteDeps): (app: FastifyInstance) => void {
  return (app) => {
    app.post(
      '/uploads',
      guard(async (req, reply) => {
        user(deps.db, req)
        if (!deps.uploads) throw new HttpError(503, '上传服务未启用', 'unavailable')
        const body = (req.body ?? {}) as { data?: string }
        if (!body.data || typeof body.data !== 'string') throw new HttpError(400, '缺少图片数据', 'invalid_body')
        try {
          const saved = await deps.uploads.saveImage(body.data)
          reply.status(201).send(saved)
        } catch (err) {
          throw new HttpError(400, err instanceof Error ? err.message : '上传失败', 'invalid_image')
        }
      }),
    )

    app.get(
      '/uploads/:name',
      guard(async (req, reply) => {
        if (!deps.uploads) throw new HttpError(503, '上传服务未启用', 'unavailable')
        const { name } = req.params as { name: string }
        const file = await deps.uploads.read(name)
        if (!file) throw new HttpError(404, '图片不存在', 'not_found')
        reply.header('cache-control', 'public, max-age=31536000, immutable').type(file.mime).send(file.data)
      }),
    )
  }
}
