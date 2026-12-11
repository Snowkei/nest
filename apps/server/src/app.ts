import { existsSync } from 'node:fs'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import type { AppConfig } from './config'
import { loadConfig } from './config'
import { openDb, type DB } from './db'
import { cleanupSessions } from './auth'
import { assertSameOrigin } from './security'
import { IconService } from './services/icons'
import { SyncService } from './services/sync'
import { UploadService } from './services/uploads'
import { authRoutes } from './routes/auth'
import { bookmarkRoutes } from './routes/bookmarks'
import { collectionRoutes } from './routes/collections'
import { iconRoutes } from './routes/icons'
import { syncRoutes } from './routes/sync'
import { navProfileRoutes } from './routes/nav-profiles'
import { organizeRoutes } from './routes/organize'
import { uploadRoutes } from './routes/uploads'
import { ruleRoutes } from './routes/rules'
import { transferRoutes } from './routes/transfer'
import type { RouteDeps } from './routes/shared'

export interface AppBundle {
  app: FastifyInstance
  db: DB
  icons: IconService
  sync: SyncService
  uploads: UploadService
  config: AppConfig
}

export async function buildApp(overrides: Partial<AppConfig> = {}): Promise<AppBundle> {
  const config = { ...loadConfig(), ...overrides }
  const db = openDb(config.dbFile)
  const icons = new IconService(db)
  const sync = new SyncService(db, config)
  const uploads = new UploadService(config)
  const deps: RouteDeps = { db, config, icons, sync, uploads }

  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 50 * 1024 * 1024,
  })

  await app.register(cookie)
  await app.register(cors, {
    credentials: true,
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)
      try {
        const parsed = new URL(origin)
        if (parsed.protocol === 'chrome-extension:' || parsed.protocol === 'moz-extension:') {
          return callback(null, true)
        }
        if (config.extraOrigins.includes(origin)) return callback(null, true)
        if (config.publicOrigin && new URL(config.publicOrigin).origin === parsed.origin) {
          return callback(null, true)
        }
        return callback(null, false)
      } catch {
        return callback(null, false)
      }
    },
  })

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return
    assertSameOrigin(req, config.publicOrigin)
  })

  app.get('/api/health', async () => ({ ok: true, name: 'nest', time: new Date().toISOString() }))

  await app.register(authRoutes(deps), { prefix: '/api' })
  await app.register(collectionRoutes(deps), { prefix: '/api' })
  await app.register(bookmarkRoutes(deps), { prefix: '/api' })
  await app.register(iconRoutes(deps), { prefix: '/api' })
  await app.register(transferRoutes(deps), { prefix: '/api' })
  await app.register(syncRoutes(deps), { prefix: '/api' })
  await app.register(navProfileRoutes(deps), { prefix: '/api' })
  await app.register(organizeRoutes(deps), { prefix: '/api' })
  await app.register(uploadRoutes(deps), { prefix: '/api' })
  await app.register(ruleRoutes(deps), { prefix: '/api' })

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, {
      root: path.join(config.webDist, 'assets'),
      prefix: '/assets/',
      decorateReply: false,
      maxAge: '1y',
      immutable: true,
    })
    await app.register(fastifyStatic, {
      root: config.webDist,
      prefix: '/',
      decorateReply: true,
      wildcard: false,
    })
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) {
      reply.status(404).send({ error: '接口不存在', code: 'not_found' })
      return
    }
    const indexFile = path.join(config.webDist, 'index.html')
    if (existsSync(indexFile)) {
      reply.type('text/html; charset=utf-8').sendFile('index.html')
      return
    }
    reply.status(503).send({ error: '前端还没有构建，请先运行 pnpm build', code: 'no_web' })
  })

  app.setErrorHandler((error: unknown, _req, reply) => {
    app.log.error(error)
    const status = (error as { statusCode?: number }).statusCode ?? 500
    const message = error instanceof Error ? error.message : '服务器错误'
    reply.status(status).send({ error: message, code: 'error' })
  })

  const timers: NodeJS.Timeout[] = []
  timers.push(setInterval(() => cleanupSessions(db), 6 * 60 * 60 * 1000).unref())
  timers.push(setInterval(() => icons.prune(), 24 * 60 * 60 * 1000).unref())
  timers.push(
    setInterval(
      async () => {
        const rows = db
          .prepare("SELECT user_id FROM sync_settings WHERE json_extract(config, '$.enabled') = 1")
          .all() as { user_id: string }[]
        for (const row of rows) {
          await sync.run(row.user_id, false).catch(() => undefined)
        }
      },
      5 * 60 * 1000,
    ).unref(),
  )

  app.addHook('onClose', async () => {
    for (const timer of timers) clearInterval(timer)
  })

  return { app, db, icons, sync, uploads, config }
}
