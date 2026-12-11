import type { FastifyReply, FastifyRequest } from 'fastify'
import type { DB } from '../db'
import type { AppConfig } from '../config'
import type { IconService } from '../services/icons'
import type { SyncService } from '../services/sync'
import type { UploadService } from '../services/uploads'
import { requireAuth, sendError } from '../security'

export interface RouteDeps {
  db: DB
  config: AppConfig
  icons: IconService
  sync: SyncService
  uploads?: UploadService
}

export function guard(
  handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> | unknown,
): (req: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async (req, reply) => {
    try {
      await handler(req, reply)
    } catch (err) {
      sendError(reply, err)
    }
  }
}

export function user(db: DB, req: FastifyRequest) {
  return requireAuth(db, req)
}
