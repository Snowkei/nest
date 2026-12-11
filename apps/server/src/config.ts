import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const APP_VERSION = '0.1.0'

export interface AppConfig {
  host: string
  port: number
  dataDir: string
  dbFile: string
  keyFile: string
  backupDir: string
  webDist: string
  publicOrigin: string | null
  secureCookies: boolean
  sessionDays: number
  trustProxy: boolean
  logLevel: string
  /** 允许通过环境变量额外放行的跨域来源（插件调试用） */
  extraOrigins: string[]
}

function bool(value: string | undefined, fallback = false): boolean {
  if (value == null || value === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

function defaultDataDir(): string {
  // src/ 与 dist/ 到仓库根的层级相同
  return path.resolve(fileURLToPath(new URL('../../../data', import.meta.url)))
}

function defaultWebDist(): string {
  return path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)))
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.NEST_DATA_DIR || defaultDataDir())
  mkdirSync(dataDir, { recursive: true })
  const webDist = path.resolve(process.env.NEST_WEB_DIST || defaultWebDist())
  const origins = (process.env.NEST_EXTRA_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
  return {
    host: process.env.NEST_HOST || '0.0.0.0',
    port: Number(process.env.NEST_PORT || process.env.PORT || 8787),
    dataDir,
    dbFile: path.join(dataDir, 'nest.db'),
    keyFile: path.join(dataDir, 'secret.key'),
    backupDir: path.join(dataDir, 'backups'),
    webDist,
    publicOrigin: process.env.NEST_PUBLIC_ORIGIN?.replace(/\/$/, '') || null,
    secureCookies: bool(process.env.NEST_SECURE_COOKIES),
    sessionDays: Number(process.env.NEST_SESSION_DAYS || 30),
    trustProxy: bool(process.env.NEST_TRUST_PROXY, true),
    logLevel: process.env.NEST_LOG_LEVEL || 'info',
    extraOrigins: origins,
  }
}
