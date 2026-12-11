import { mergeRecords, nowIso } from '@nest/core'
import type { Bookmark, Collection } from '@nest/core'
import type { AuthedUser, Env } from './env'
import { HttpError } from './env'
import { buildSnapshot, applySnapshot } from './snapshot'
import { listNavProfiles, getAllSettings } from './db'

export interface RemoteStore {
  test(): Promise<void>
  read(): Promise<{ text: string | null; etag: string | null }>
  write(text: string, opts: { ifMatch?: string | null; ifNoneMatch?: boolean }): Promise<{ etag: string | null }>
}

const DEFAULT_PATH = 'nest/sync.json'
const enc = new TextEncoder()

function b64encode(text: string): string {
  const bytes = enc.encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

function b64decode(text: string): string {
  const binary = atob(text.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

async function authKey(env: Env): Promise<CryptoKey> {
  const secret = env.NEST_SECRET || 'nest-worker-dev-secret'
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`nest:sync:${secret}`))
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function seal(env: Env, value: string): Promise<string> {
  if (!value) return ''
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await authKey(env)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(value))
  return `v1:${btoa(String.fromCharCode(...iv))}:${btoa(String.fromCharCode(...new Uint8Array(data)))}`
}

export async function open(env: Env, sealed: string): Promise<string> {
  if (!sealed) return ''
  if (!sealed.startsWith('v1:')) return sealed
  const [, ivB64, dataB64] = sealed.split(':')
  const iv = Uint8Array.from(atob(ivB64), (c) => c.charCodeAt(0))
  const data = Uint8Array.from(atob(dataB64), (c) => c.charCodeAt(0))
  const key = await authKey(env)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data)
  return new TextDecoder().decode(plain)
}

class GitHubStore implements RemoteStore {
  path: string
  constructor(private options: { owner: string; repo: string; path?: string; branch?: string; token: string }) {
    this.path = (options.path || DEFAULT_PATH).replace(/^\/+/, '')
  }
  private api(): string {
    return `https://api.github.com/repos/${encodeURIComponent(this.options.owner)}/${encodeURIComponent(this.options.repo)}/contents/${this.path
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
  }
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      authorization: `Bearer ${this.options.token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'NestSync/0.4',
      'x-github-api-version': '2022-11-28',
      ...extra,
    }
  }
  async test(): Promise<void> {
    const res = await fetch(`https://api.github.com/repos/${this.options.owner}/${this.options.repo}`, { headers: this.headers() })
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'GitHub Token 没有这个仓库的权限', 'auth')
    if (res.status === 404) throw new HttpError(404, '找不到这个 GitHub 仓库', 'not_found')
    if (!res.ok) throw new HttpError(502, `GitHub 返回 ${res.status}`, 'network')
  }
  async read() {
    const res = await fetch(`${this.api()}?ref=${encodeURIComponent(this.options.branch || 'main')}`, { headers: this.headers() })
    if (res.status === 404) return { text: null, etag: null }
    if (!res.ok) throw new HttpError(502, `GitHub 读取失败：${res.status}`, 'network')
    const meta = (await res.json()) as { sha: string }
    const raw = await fetch(this.api(), { headers: this.headers({ accept: 'application/vnd.github.raw' }) })
    if (!raw.ok) throw new HttpError(502, `GitHub 读取内容失败：${raw.status}`, 'network')
    return { text: await raw.text(), etag: meta.sha }
  }
  async write(text: string, opts: { ifMatch?: string | null; ifNoneMatch?: boolean }) {
    const body: Record<string, unknown> = {
      message: `nest: sync ${new Date().toISOString()}`,
      content: b64encode(text),
      branch: this.options.branch || 'main',
    }
    if (opts.ifMatch) body.sha = opts.ifMatch
    if (opts.ifNoneMatch) {
      const exists = await this.read()
      if (exists.text !== null) throw new HttpError(409, '远端已经有了更新的快照', 'conflict')
    }
    const res = await fetch(this.api(), { method: 'PUT', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) })
    if (res.status === 409 || res.status === 422) throw new HttpError(409, '远端文件被你或另一台设备改过，重试一次', 'conflict')
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'GitHub Token 没有写权限', 'auth')
    if (!res.ok) throw new HttpError(502, `GitHub 写入失败：${res.status}`, 'network')
    const data = (await res.json()) as { content?: { sha?: string } }
    return { etag: data.content?.sha ?? null }
  }
}

class WebDavStore implements RemoteStore {
  private base: string
  constructor(private options: { url: string; username?: string; password?: string; path?: string }) {
    const url = new URL(options.url)
    this.base = `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  }
  private target(): string {
    return `${this.base}/${(this.options.path || DEFAULT_PATH).replace(/^\/+/, '')}`
  }
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra }
    if (this.options.username) h.authorization = `Basic ${btoa(`${this.options.username}:${this.options.password ?? ''}`)}`
    return h
  }
  async test(): Promise<void> {
    const res = await fetch(this.base, { method: 'PROPFIND', headers: this.headers({ depth: '0' }) })
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'WebDAV 认证失败', 'auth')
    if (!res.ok && res.status !== 207) throw new HttpError(502, `WebDAV 返回 ${res.status}`, 'network')
  }
  async read() {
    const res = await fetch(this.target(), { headers: this.headers() })
    if (res.status === 404) return { text: null, etag: null }
    if (!res.ok) throw new HttpError(502, `WebDAV 读取失败：${res.status}`, 'network')
    return { text: await res.text(), etag: res.headers.get('etag') }
  }
  async write(text: string, opts: { ifMatch?: string | null; ifNoneMatch?: boolean }) {
    const headers = this.headers({ 'content-type': 'application/json' })
    if (opts.ifMatch) headers['if-match'] = opts.ifMatch
    if (opts.ifNoneMatch) headers['if-none-match'] = '*'
    const res = await fetch(this.target(), { method: 'PUT', headers, body: text })
    if (res.status === 412) throw new HttpError(409, '远端文件已被其他设备修改', 'conflict')
    if (!res.ok) throw new HttpError(502, `WebDAV 写入失败：${res.status}`, 'network')
    return { etag: res.headers.get('etag') }
  }
}

const sha256hex = async (data: Uint8Array | string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)))
}

function encodeKey(key: string): string {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/')
}

class S3Store implements RemoteStore {
  path: string
  private endpoint: URL | null
  private pathStyle: boolean
  private host: string
  private basePath: string
  constructor(private options: { endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; path?: string; pathStyle?: boolean }) {
    this.path = (options.path || DEFAULT_PATH).replace(/^\/+/, '')
    this.pathStyle = options.pathStyle ?? Boolean(options.endpoint)
    if (options.endpoint) {
      this.endpoint = new URL(options.endpoint)
      this.host = this.endpoint.host
      this.basePath = this.endpoint.pathname.replace(/\/+$/, '')
    } else {
      this.endpoint = null
      this.host = `${options.bucket}.s3.${options.region}.amazonaws.com`
      this.basePath = ''
      this.pathStyle = false
    }
  }
  private build(key: string): { url: string; canonicalUri: string } {
    const encodedKey = encodeKey(key)
    let canonicalUri = this.pathStyle
      ? `${this.basePath}/${encodeURIComponent(this.options.bucket)}${encodedKey ? `/${encodedKey}` : ''}`
      : `/${encodedKey}`
    if (!canonicalUri.startsWith('/')) canonicalUri = `/${canonicalUri}`
    const origin = this.endpoint ? this.endpoint.origin : `https://${this.host}`
    return { url: `${origin}${canonicalUri}`, canonicalUri }
  }
  private async request(method: string, key: string, body?: string): Promise<Response> {
    const { url, canonicalUri } = this.build(key)
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const payload = body ?? ''
    const payloadHash = await sha256hex(payload)
    const headers: Record<string, string> = { host: this.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate }
    const signedList = Object.keys(headers).filter((h) => h.startsWith('x-amz-') || h === 'host').sort()
    const canonicalHeaders = signedList.map((h) => `${h}:${headers[h].trim()}`).join('\n')
    const signedHeaders = signedList.join(';')
    const canonicalRequest = [method, canonicalUri, '', `${canonicalHeaders}\n`, signedHeaders, payloadHash].join('\n')
    const scope = `${dateStamp}/${this.options.region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256hex(canonicalRequest)].join('\n')
    const kDate = await hmac(enc.encode(`AWS4${this.options.secretAccessKey}`), dateStamp)
    const kRegion = await hmac(kDate, this.options.region)
    const kService = await hmac(kRegion, 's3')
    const kSigning = await hmac(kService, 'aws4_request')
    const signature = [...(await hmac(kSigning, stringToSign))].map((b) => b.toString(16).padStart(2, '0')).join('')
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.options.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    return fetch(url, { method, headers, body: body ?? undefined })
  }
  async test(): Promise<void> {
    const res = await this.request('GET', '')
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'S3 认证失败', 'auth')
    if (!res.ok && res.status !== 404 && res.status !== 403) throw new HttpError(502, `S3 返回 ${res.status}`, 'network')
  }
  async read() {
    const res = await this.request('GET', this.path)
    if (res.status === 404) return { text: null, etag: null }
    if (!res.ok) throw new HttpError(502, `S3 读取失败：${res.status}`, 'network')
    return { text: await res.text(), etag: res.headers.get('etag') }
  }
  async write(text: string, opts: { ifMatch?: string | null; ifNoneMatch?: boolean }) {
    if (opts.ifNoneMatch) {
      const exists = await this.read()
      if (exists.text !== null) throw new HttpError(409, '远端已有快照', 'conflict')
    }
    const res = await this.request('PUT', this.path, text)
    if (res.status === 412) throw new HttpError(409, '远端文件已被其他设备修改', 'conflict')
    if (!res.ok) throw new HttpError(502, `S3 写入失败：${res.status}`, 'network')
    return { etag: res.headers.get('etag') }
  }
}

export interface WorkerSyncConfig {
  kind: 'github' | 'webdav' | 's3' | 'folder'
  enabled: boolean
  intervalMinutes: number
  github?: { owner: string; repo: string; path: string; branch: string; token?: string; hasToken?: boolean }
  webdav?: { url: string; username: string; path: string; password?: string; hasPassword?: boolean }
  s3?: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey?: string; path: string; pathStyle: boolean; hasSecret?: boolean }
  folder?: { path: string }
  lastSyncAt?: string | null
  lastError?: string | null
}

export const EMPTY_CONFIG: WorkerSyncConfig = {
  kind: 'github',
  enabled: false,
  intervalMinutes: 30,
  github: { owner: '', repo: '', path: DEFAULT_PATH, branch: 'main', hasToken: false },
  webdav: { url: '', username: '', path: DEFAULT_PATH, hasPassword: false },
  s3: { endpoint: '', region: 'auto', bucket: '', accessKeyId: '', path: DEFAULT_PATH, pathStyle: true, hasSecret: false },
  folder: { path: '' },
}

export async function normalizeConfig(env: Env, input: any): Promise<WorkerSyncConfig> {
  const base = {
    ...EMPTY_CONFIG,
    ...input,
    github: { ...EMPTY_CONFIG.github, ...(input?.github ?? {}) },
    webdav: { ...EMPTY_CONFIG.webdav, ...(input?.webdav ?? {}) },
    s3: { ...EMPTY_CONFIG.s3, ...(input?.s3 ?? {}) },
    folder: { ...EMPTY_CONFIG.folder, ...(input?.folder ?? {}) },
  } as WorkerSyncConfig
  if (input?.github?.token) base.github!.token = await seal(env, String(input.github.token))
  if (input?.webdav?.password) base.webdav!.password = await seal(env, String(input.webdav.password))
  if (input?.s3?.secretAccessKey) base.s3!.secretAccessKey = await seal(env, String(input.s3.secretAccessKey))
  base.github!.hasToken = Boolean(base.github!.token)
  base.webdav!.hasPassword = Boolean(base.webdav!.password)
  base.s3!.hasSecret = Boolean(base.s3!.secretAccessKey)
  return base
}

export function publicConfig(config: WorkerSyncConfig): WorkerSyncConfig {
  return {
    ...config,
    github: { ...config.github!, token: undefined },
    webdav: { ...config.webdav!, password: undefined },
    s3: { ...config.s3!, secretAccessKey: undefined },
  }
}

async function storeFor(env: Env, config: WorkerSyncConfig): Promise<RemoteStore> {
  if (config.kind === 'github') {
    const github = config.github!
    if (!github.owner || !github.repo) throw new HttpError(400, '请填写 GitHub Owner 和仓库', 'config')
    const token = await open(env, github.token ?? '')
    if (!token) throw new HttpError(400, '请填写 GitHub Token', 'config')
    return new GitHubStore({ owner: github.owner, repo: github.repo, path: github.path, branch: github.branch, token })
  }
  if (config.kind === 'webdav') {
    const dav = config.webdav!
    if (!dav.url) throw new HttpError(400, '请填写 WebDAV 地址', 'config')
    return new WebDavStore({ url: dav.url, username: dav.username, password: await open(env, dav.password ?? ''), path: dav.path })
  }
  if (config.kind === 's3') {
    const s3 = config.s3!
    if (!s3.bucket || !s3.accessKeyId) throw new HttpError(400, '请填写 S3 配置', 'config')
    return new S3Store({
      endpoint: s3.endpoint || undefined,
      region: s3.region || 'auto',
      bucket: s3.bucket,
      accessKeyId: s3.accessKeyId,
      secretAccessKey: await open(env, s3.secretAccessKey ?? ''),
      path: s3.path,
      pathStyle: s3.pathStyle,
    })
  }
  throw new HttpError(400, 'Workers 版不支持本地文件夹同步，请选 GitHub / WebDAV / S3', 'config')
}

export async function loadConfig(env: Env, userId: string): Promise<WorkerSyncConfig> {
  const row = await env.DB.prepare('SELECT config FROM sync_settings WHERE user_id = ?').bind(userId).first<{ config: string }>()
  if (!row) return EMPTY_CONFIG
  try {
    return { ...EMPTY_CONFIG, ...JSON.parse(row.config) }
  } catch {
    return EMPTY_CONFIG
  }
}

export async function saveConfig(env: Env, userId: string, input: unknown): Promise<WorkerSyncConfig> {
  const config = await normalizeConfig(env, input)
  await env.DB.prepare(
    'INSERT INTO sync_settings (user_id, config, state, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET config=excluded.config, updated_at=excluded.updated_at',
  )
    .bind(userId, JSON.stringify(config), JSON.stringify({}), nowIso())
    .run()
  return config
}

export async function testConfig(env: Env, config: WorkerSyncConfig): Promise<void> {
  await (await storeFor(env, config)).test()
}

export async function runSync(env: Env, user: AuthedUser): Promise<{ added: number; updated: number; conflicts: number; direction: string }> {
  const config = await loadConfig(env, user.id)
  if (!config.enabled) throw new HttpError(400, '先打开同步开关', 'disabled')
  const store = await storeFor(env, config)
  const runId = crypto.randomUUID()
  const started = nowIso()
  await env.DB.prepare('INSERT INTO sync_runs (id, user_id, started_at, ok) VALUES (?, ?, ?, 0)').bind(runId, user.id, started).run()
  try {
    const remote = await store.read()
    let remoteSnapshot: any = null
    if (remote.text) {
      try {
        remoteSnapshot = JSON.parse(remote.text)
      } catch {
        throw new HttpError(400, '远端快照不是合法 JSON', 'bad_remote')
      }
    }
    const local = await buildSnapshot(env, user.id)
    let merged = local
    let conflicts = 0
    if (remoteSnapshot?.app === 'nest') {
      const collections = mergeRecords<Collection>(local.collections, remoteSnapshot.collections ?? [])
      const bookmarks = mergeRecords<Bookmark>(local.bookmarks, remoteSnapshot.bookmarks ?? [])
      conflicts = collections.conflicts.length + bookmarks.conflicts.length
      const navProfiles = mergeByUpdatedAt(local.navProfiles, remoteSnapshot.navProfiles ?? [])
      const settings = mergeByUpdatedAt(
        local.settings.map((s: any) => ({ ...s, id: s.key })),
        (remoteSnapshot.settings ?? []).map((s: any) => ({ ...s, id: s.key })),
      ).map(({ id, ...rest }: any) => rest)
      merged = { ...local, collections: collections.merged, bookmarks: bookmarks.merged, navProfiles, settings }
    }
    await applySnapshot(env, user.id, merged)
    await store.write(JSON.stringify(merged), { ifMatch: remote.etag, ifNoneMatch: !remote.text })
    await env.DB.prepare('UPDATE sync_runs SET finished_at = ?, ok = 1, direction = ? WHERE id = ?')
      .bind(nowIso(), remote.text ? 'both' : 'push', runId)
      .run()
    const added = merged.collections.length + merged.bookmarks.length
    return { added, updated: 0, conflicts, direction: remote.text ? 'both' : 'push' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await env.DB.prepare('UPDATE sync_runs SET finished_at = ?, ok = 0, error = ? WHERE id = ?').bind(nowIso(), message, runId).run()
    throw error
  }
}

function mergeByUpdatedAt<T extends { id: string; updatedAt?: string }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>()
  for (const item of local) map.set(item.id, item)
  for (const item of remote) {
    const existing = map.get(item.id)
    if (!existing || Date.parse(item.updatedAt ?? '') > Date.parse(existing.updatedAt ?? '')) map.set(item.id, item)
  }
  return [...map.values()]
}
