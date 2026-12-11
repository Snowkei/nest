import api from './api'
import { ensureSchema } from './db'
import type { Env } from './env'

let ready: Promise<void> | null = null

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      if (!ready) ready = ensureSchema(env)
      try {
        await ready
      } catch (error) {
        ready = null
        return Response.json({ error: '数据库还没准备好', detail: String(error) }, { status: 500 })
      }
      return api.fetch(request, env, ctx)
    }

    const asset = await env.ASSETS.fetch(request)
    if (asset.status !== 404) return asset
    const index = await env.ASSETS.fetch(new Request(new URL('/', url).toString(), request))
    return new Response(index.body, { status: 200, headers: index.headers })
  },
}
