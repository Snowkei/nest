import type {
  AccountInfo,
  Bookmark,
  Collection,
  CollectionWithCount,
  NavProfile,
  NavProfileConfig,
  Page,
  Stats,
  SyncConfig,
  SyncRun,
  SyncState,
  TagInfo,
  User,
} from '@nest/core'

export interface ClientOptions {
  baseUrl: string
  /** API Token；不填则依赖同源 Cookie */
  token?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export interface BookmarkInput {
  url: string
  title?: string
  description?: string
  collectionId?: string | null
  tags?: string[]
  account?: AccountInfo | null
  hasPassword?: boolean
  pinned?: boolean
  fetchIcon?: boolean
}

export interface BookmarkQuery {
  q?: string
  collection?: string | null
  children?: boolean
  tag?: string
  sort?: string
  page?: number
  pageSize?: number
  pinned?: boolean
  account?: string
  domain?: string
  trash?: boolean
}

export interface CollectionInput {
  name?: string
  description?: string
  icon?: string | null
  color?: string | null
  kind?: 'folder' | 'smart'
  sort?: string
  view?: 'grid' | 'list'
  rules?: unknown
  parentId?: string | null
  coverUrl?: string | null
  accent?: string | null
  showInNav?: boolean
  shared?: boolean
}

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}

function buildQuery(params: Record<string, unknown> | undefined): string {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

export class NestClient {
  readonly baseUrl: string
  private token?: string
  private fetchImpl: typeof fetch
  private timeoutMs: number

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.token = options.token
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis)
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  setToken(token: string | undefined): void {
    this.token = token
  }

  private async request<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
    if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json'
    if (this.token) headers.authorization = `Bearer ${this.token}`
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api${path}`, {
        ...init,
        method,
        headers,
        credentials: 'include',
        signal: controller.signal,
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      })
      const type = response.headers.get('content-type') ?? ''
      const payload = type.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text()
      if (!response.ok) {
        const message =
          payload && typeof payload === 'object' && 'error' in payload
            ? String((payload as { error: unknown }).error)
            : `请求失败（${response.status}）`
        const code =
          payload && typeof payload === 'object' && 'code' in payload ? String((payload as { code: unknown }).code) : 'error'
        throw new ApiError(response.status, message, code)
      }
      return payload as T
    } catch (err) {
      if (err instanceof ApiError) throw err
      if ((err as Error).name === 'AbortError') throw new ApiError(0, '请求超时，请检查网络', 'timeout')
      throw new ApiError(0, (err as Error).message || '无法连接到服务器', 'network')
    } finally {
      clearTimeout(timer)
    }
  }

  me() {
    return this.request<{ user: User; via: 'cookie' | 'bearer' }>('GET', '/auth/me')
  }

  login(username: string, password: string) {
    return this.request<{ user: User }>('POST', '/auth/login', { username, password })
  }

  register(username: string, password: string, displayName?: string) {
    return this.request<{ user: User }>('POST', '/auth/register', { username, password, displayName })
  }

  logout() {
    return this.request<{ ok: boolean }>('POST', '/auth/logout')
  }

  changePassword(current: string, next: string) {
    return this.request<{ ok: boolean }>('POST', '/auth/password', { current, next })
  }

  listTokens() {
    return this.request<{ items: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[] }>(
      'GET',
      '/auth/tokens',
    )
  }

  createToken(name: string) {
    return this.request<{ id: string; token: string; prefix: string }>('POST', '/auth/tokens', { name })
  }

  deleteToken(id: string) {
    return this.request<{ ok: boolean }>('DELETE', `/auth/tokens/${id}`)
  }

  listCollections() {
    return this.request<{ items: CollectionWithCount[]; tree: unknown[] }>('GET', '/collections')
  }

  createCollection(input: CollectionInput) {
    return this.request<{ collection: Collection }>('POST', '/collections', input)
  }

  updateCollection(id: string, input: CollectionInput) {
    return this.request<{ collection: Collection }>('PATCH', `/collections/${id}`, input)
  }

  deleteCollection(id: string) {
    return this.request<{ movedBookmarks: number; deletedGroups: number }>('DELETE', `/collections/${id}`)
  }

  moveCollection(id: string, body: { parentId: string | null; beforeId?: string | null; afterId?: string | null }) {
    return this.request<{ collection: Collection }>('POST', `/collections/${id}/move`, body)
  }

  listBookmarks(query: BookmarkQuery = {}) {
    return this.request<Page<Bookmark>>('GET', `/bookmarks${buildQuery(query as Record<string, unknown>)}`)
  }

  getBookmark(id: string) {
    return this.request<{ bookmark: Bookmark }>('GET', `/bookmarks/${id}`)
  }

  createBookmark(input: BookmarkInput) {
    return this.request<{ bookmark: Bookmark; created: boolean }>('POST', '/bookmarks', input)
  }

  updateBookmark(id: string, input: BookmarkInput) {
    return this.request<{ bookmark: Bookmark }>('PATCH', `/bookmarks/${id}`, input)
  }

  deleteBookmark(id: string, hard = false) {
    return this.request<{ ok: boolean }>('DELETE', `/bookmarks/${id}${hard ? '?hard=true' : ''}`)
  }

  restoreBookmark(id: string) {
    return this.request<{ bookmark: Bookmark }>('POST', `/bookmarks/${id}/restore`)
  }

  visit(id: string) {
    return this.request<{ ok: boolean }>('POST', `/bookmarks/${id}/visit`)
  }

  bulk(ids: string[], action: Record<string, unknown>) {
    return this.request<{ updated: number }>('POST', '/bookmarks/bulk', { ids, action })
  }

  tags() {
    return this.request<{ items: TagInfo[] }>('GET', '/tags')
  }

  stats() {
    return this.request<Stats>('GET', '/stats')
  }

  refreshIcon(id: string) {
    return this.request<{ ok: boolean }>('POST', `/bookmarks/${id}/icon`)
  }

  refreshAllIcons() {
    return this.request<{ queued: number }>('POST', '/icons/refresh-all')
  }

  importData(data: string, filename?: string) {
    return this.request<{
      source: 'html' | 'json'
      bookmarks: number
      folders: number
      skipped: number
      invalid: number
      merged: boolean
    }>('POST', '/import', { data, filename })
  }

  async exportHtml(): Promise<string> {
    return this.request<string>('GET', '/export?format=html')
  }

  async exportJson(): Promise<string> {
    return this.request<string>('GET', '/export?format=json')
  }

  restoreBackup(data: string) {
    return this.request<{ bookmarks: number; collections: number; settings: number }>('POST', '/backup/restore', {
      data,
    })
  }

  settings() {
    return this.request<{ settings: Record<string, unknown> }>('GET', '/settings')
  }

  saveSetting(key: string, value: unknown) {
    return this.request<{ ok: boolean }>('PUT', '/settings', { key, value })
  }

  syncState() {
    return this.request<SyncState>('GET', '/sync')
  }

  saveSync(patch: Record<string, unknown>) {
    return this.request<{ config: SyncConfig }>('PUT', '/sync', patch)
  }

  testSync(patch: Record<string, unknown> = {}) {
    return this.request<{ ok: boolean; message: string }>('POST', '/sync/test', patch)
  }

  runSync() {
    return this.request<{ run: SyncRun; state: SyncState }>('POST', '/sync/run')
  }

  syncRuns() {
    return this.request<{ runs: SyncRun[] }>('GET', '/sync/runs')
  }

  navProfiles() {
    return this.request<{ items: NavProfile[] }>('GET', '/nav-profiles')
  }

  createNavProfile(input: { name?: string; config?: Partial<NavProfileConfig> }) {
    return this.request<{ profile: NavProfile }>('POST', '/nav-profiles', input)
  }

  updateNavProfile(id: string, input: { name?: string; config?: Partial<NavProfileConfig>; position?: number }) {
    return this.request<{ profile: NavProfile }>('PATCH', `/nav-profiles/${id}`, input)
  }

  deleteNavProfile(id: string) {
    return this.request<{ ok: boolean }>('DELETE', `/nav-profiles/${id}`)
  }

  duplicateNavProfile(id: string) {
    return this.request<{ profile: NavProfile }>('POST', `/nav-profiles/${id}/duplicate`)
  }

  uploadBackground(data: string) {
    return this.request<{ url: string; hash: string; bytes: number }>('POST', '/uploads', { data })
  }

  organizePreview(params: { scope?: 'ungrouped' | 'all'; minSize?: number } = {}) {
    return this.request<{
      clusters: {
        key: string
        kind: 'tag' | 'domain'
        label: string
        icon: string
        count: number
        bookmarkIds: string[]
        sampleTitles: string[]
        existingCollectionId: string | null
      }[]
      scanned: number
      ungrouped: number
    }>('GET', `/organize/preview${buildQuery(params as Record<string, unknown>)}`)
  }

  importRules(payload: { rules?: unknown; json?: unknown; apply?: boolean }) {
    return this.request<{
      ok: boolean
      bundles: { name: string; id: string; matched: number; reused: boolean }[]
      errors: string[]
      created: number
      updated: number
      moved: number
    }>('POST', '/rules/import', payload)
  }

  exportRules() {
    return this.request<{ version: number; exportedAt: string; bundles: unknown[] }>('GET', '/rules/export')
  }

  organizeApply(clusters: Record<string, unknown>[]) {
    return this.request<{ created: number; reused: number; moved: number; collections: Collection[] }>(
      'POST',
      '/organize/apply',
      { clusters },
    )
  }

  meta() {
    return this.request<{
      app: string
      version: string
      collections: number
      extension: string | null
      hasUsers: boolean
      registrationOpen: boolean
    }>('GET', '/meta')
  }

  health() {
    return this.request<{ ok: boolean; name: string; time: string }>('GET', '/health')
  }
}

export type { Bookmark, Collection, CollectionWithCount, Page, Stats, SyncConfig, SyncRun, TagInfo, User }
