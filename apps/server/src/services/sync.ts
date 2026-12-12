import { randomUUID } from 'node:crypto'
import type { SettingRecord, SyncAdapterKind, SyncConfig, SyncRun, SyncState } from '@nest/core'
import { mergeRecords } from '@nest/core'
import type { DB } from '../db'
import type { AppConfig } from '../config'
import {
  decryptSnapshot,
  encryptSnapshot,
  openSecret,
  sealSecret,
  type SealedBox,
} from '../crypto'
import { FolderStore } from '../storage/folder'
import { WebDavStore } from '../storage/webdav'
import { S3Store } from '../storage/s3'
import { GitHubStore } from '../storage/github'
import { RemoteError, type RemoteStore } from '../storage/types'
import { applySnapshot, buildSnapshot, parseSnapshot, SNAPSHOT_VERSION, type Snapshot } from './sync-data'

const SYNC_FILE = 'nest/sync.json'
const LOCK_FILE = 'nest/sync.lock'
const LOCK_TTL_MS = 10 * 60 * 1000
const MIN_INTERVAL_MS = 15_000

function mergeSettings(local: SettingRecord[], remote: SettingRecord[]): SettingRecord[] {
  const map = new Map<string, SettingRecord>()
  for (const item of local) map.set(item.key, item)
  for (const item of remote) {
    const current = map.get(item.key)
    if (!current || String(item.updatedAt) > String(current.updatedAt)) map.set(item.key, item)
  }
  return [...map.values()]
}

interface Merged {
  snapshot: Snapshot
  pushed: number
  pulled: number
}

function mergeSnapshot(local: Snapshot, remote: Snapshot): Merged {
  const collections = mergeRecords(local.collections, remote.collections)
  const bookmarks = mergeRecords(local.bookmarks, remote.bookmarks)
  const navProfiles = mergeRecords(local.navProfiles ?? [], remote.navProfiles ?? [])
  const settings = mergeSettings(local.settings ?? [], remote.settings ?? [])
  const pushed =
    bookmarks.stats.keptLocal + collections.stats.keptLocal + navProfiles.stats.keptLocal
  const pulled =
    bookmarks.stats.addedFromRemote +
    bookmarks.stats.updatedFromRemote +
    collections.stats.addedFromRemote +
    collections.stats.updatedFromRemote +
    navProfiles.stats.addedFromRemote +
    navProfiles.stats.updatedFromRemote
  return {
    pushed,
    pulled,
    snapshot: {
      ...local,
      collections: collections.merged,
      bookmarks: bookmarks.merged,
      navProfiles: navProfiles.merged,
      settings,
    },
  }
}


interface StoredConfig {
  kind: SyncAdapterKind
  enabled: boolean
  intervalMinutes: number
  folder: { path: string }
  webdav: { url: string; username: string; password?: SealedBox }
  s3: {
    endpoint: string
    region: string
    bucket: string
    accessKeyId: string
    secretAccessKey?: SealedBox
    pathStyle: boolean
  }
  github: {
    owner: string
    repo: string
    path: string
    branch: string
    token?: SealedBox
  }
  passphrase?: SealedBox
}

interface StoredState {
  lastSyncAt: string | null
  lastError: string | null
}

interface SyncPatch {
  kind?: SyncAdapterKind
  enabled?: boolean
  intervalMinutes?: number
  folder?: { path?: string }
  webdav?: { url?: string; username?: string; password?: string }
  s3?: {
    endpoint?: string
    region?: string
    bucket?: string
    accessKeyId?: string
    secretAccessKey?: string
    pathStyle?: boolean
  }
  github?: {
    owner?: string
    repo?: string
    path?: string
    branch?: string
    token?: string
  }
  /** 传空字符串表示清除同步口令 */
  passphrase?: string
}

const DEFAULT_CONFIG: StoredConfig = {
  kind: 'folder',
  enabled: false,
  intervalMinutes: 30,
  folder: { path: '' },
  webdav: { url: '', username: '' },
  s3: { endpoint: '', region: 'us-east-1', bucket: '', accessKeyId: '', pathStyle: true },
  github: { owner: '', repo: '', path: 'nest/sync.json', branch: 'main' },
}

export class SyncService {
  constructor(
    private db: DB,
    private config: AppConfig,
  ) {}

  private row(userId: string): { config: StoredConfig; state: StoredState } {
    const row = this.db.prepare('SELECT config, state FROM sync_settings WHERE user_id = ?').get(userId) as
      | { config: string; state: string }
      | undefined
    if (!row) return { config: { ...DEFAULT_CONFIG }, state: { lastSyncAt: null, lastError: null } }
    let cfg: StoredConfig = { ...DEFAULT_CONFIG }
    let state: StoredState = { lastSyncAt: null, lastError: null }
    try {
      const parsed = JSON.parse(row.config) as Partial<StoredConfig>
      cfg = {
        ...DEFAULT_CONFIG,
        ...parsed,
        folder: { ...DEFAULT_CONFIG.folder, ...parsed.folder },
        webdav: { ...DEFAULT_CONFIG.webdav, ...parsed.webdav },
        s3: { ...DEFAULT_CONFIG.s3, ...parsed.s3 },
        github: { ...DEFAULT_CONFIG.github, ...parsed.github },
      }
    } catch {
      /* corrupt config falls back to defaults */
    }
    try {
      state = { ...state, ...(JSON.parse(row.state) as Partial<StoredState>) }
    } catch {
      /* ignore */
    }
    return { config: cfg, state }
  }

  private write(userId: string, cfg: StoredConfig, state: StoredState): void {
    this.db
      .prepare(
        `INSERT INTO sync_settings (user_id, config, state, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET config=excluded.config, state=excluded.state, updated_at=excluded.updated_at`,
      )
      .run(userId, JSON.stringify(cfg), JSON.stringify(state), new Date().toISOString())
  }

  getPublic(userId: string): SyncConfig {
    const { config, state } = this.row(userId)
    return {
      kind: config.kind,
      enabled: config.enabled,
      intervalMinutes: config.intervalMinutes,
      folder: { path: config.folder.path },
      webdav: {
        url: config.webdav.url,
        username: config.webdav.username,
        hasPassword: Boolean(config.webdav.password),
      },
      s3: {
        endpoint: config.s3.endpoint,
        region: config.s3.region,
        bucket: config.s3.bucket,
        accessKeyId: config.s3.accessKeyId,
        pathStyle: config.s3.pathStyle,
        hasSecret: Boolean(config.s3.secretAccessKey),
      },
      github: {
        owner: config.github.owner,
        repo: config.github.repo,
        path: config.github.path,
        branch: config.github.branch,
        hasToken: Boolean(config.github.token),
      },
      hasPassphrase: Boolean(config.passphrase),
      lastSyncAt: state.lastSyncAt,
      lastError: state.lastError,
    }
  }

  save(userId: string, patch: SyncPatch): SyncConfig {
    const { config, state } = this.row(userId)
    const next: StoredConfig = structuredClone(config)
    if (patch.kind) next.kind = patch.kind
    if (patch.enabled !== undefined) next.enabled = patch.enabled
    if (patch.intervalMinutes !== undefined) {
      next.intervalMinutes = Math.max(5, Math.min(1440, Math.round(patch.intervalMinutes)))
    }
    if (patch.folder) next.folder = { ...next.folder, path: patch.folder.path ?? next.folder.path }
    if (patch.webdav) {
      next.webdav = {
        ...next.webdav,
        url: patch.webdav.url ?? next.webdav.url,
        username: patch.webdav.username ?? next.webdav.username,
      }
      if (patch.webdav.password) next.webdav.password = sealSecret(this.config, patch.webdav.password)
    }
    if (patch.s3) {
      next.s3 = {
        ...next.s3,
        endpoint: patch.s3.endpoint ?? next.s3.endpoint,
        region: patch.s3.region ?? next.s3.region,
        bucket: patch.s3.bucket ?? next.s3.bucket,
        accessKeyId: patch.s3.accessKeyId ?? next.s3.accessKeyId,
        pathStyle: patch.s3.pathStyle ?? next.s3.pathStyle,
      }
      if (patch.s3.secretAccessKey) {
        next.s3.secretAccessKey = sealSecret(this.config, patch.s3.secretAccessKey)
      }
    }
    if (patch.github) {
      next.github = {
        ...next.github,
        owner: (patch.github.owner ?? next.github.owner).trim(),
        repo: (patch.github.repo ?? next.github.repo).trim(),
        path: (patch.github.path ?? next.github.path).trim() || 'nest/sync.json',
        branch: (patch.github.branch ?? next.github.branch).trim() || 'main',
      }
      if (patch.github.token) next.github.token = sealSecret(this.config, patch.github.token)
    }
    if (patch.passphrase !== undefined) {
      next.passphrase = patch.passphrase ? sealSecret(this.config, patch.passphrase) : undefined
    }
    this.write(userId, next, state)
    return this.getPublic(userId)
  }

  private secret(box: SealedBox | undefined): string {
    return openSecret(this.config, box) ?? ''
  }

  private storeFor(cfg: StoredConfig, patch?: SyncPatch): RemoteStore {
    const kind = patch?.kind ?? cfg.kind
    if (kind === 'folder') {
      const dir = (patch?.folder?.path ?? cfg.folder.path).trim() || `${this.config.dataDir}/sync`
      return new FolderStore(dir)
    }
    if (kind === 'webdav') {
      const url = (patch?.webdav?.url ?? cfg.webdav.url).trim()
      if (!url) throw new RemoteError('请填写 WebDAV 地址', 'config')
      return new WebDavStore({
        url,
        username: patch?.webdav?.username ?? cfg.webdav.username,
        password: patch?.webdav?.password ?? this.secret(cfg.webdav.password),
      })
    }
    if (kind === 'github') {
      const owner = (patch?.github?.owner ?? cfg.github.owner).trim()
      const repo = (patch?.github?.repo ?? cfg.github.repo).trim()
      if (!owner || !repo) throw new RemoteError('请填写 GitHub 仓库的 owner 和 repo', 'config')
      return new GitHubStore({
        owner,
        repo,
        path: patch?.github?.path ?? cfg.github.path,
        branch: patch?.github?.branch ?? cfg.github.branch,
        token: patch?.github?.token ?? this.secret(cfg.github.token),
      })
    }
    const merged = { ...cfg.s3, ...patch?.s3 }
    if (patch?.s3?.secretAccessKey) merged.secretAccessKey = undefined
    return new S3Store({
      endpoint: merged.endpoint?.trim() || undefined,
      region: merged.region?.trim() || 'us-east-1',
      bucket: merged.bucket?.trim() ?? '',
      accessKeyId: merged.accessKeyId ?? '',
      secretAccessKey: patch?.s3?.secretAccessKey ?? this.secret(cfg.s3.secretAccessKey),
      pathStyle: merged.pathStyle ?? true,
    })
  }

  async test(userId: string, patch?: SyncPatch): Promise<{ ok: boolean; message: string }> {
    const { config } = this.row(userId)
    try {
      const store = this.storeFor(config, patch)
      await store.test()
      return { ok: true, message: '连接成功' }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '连接失败' }
    }
  }

  async run(userId: string, manual = false): Promise<SyncRun> {
    const { config, state } = this.row(userId)
    if (!config.enabled && !manual) {
      return this.record(userId, 'skipped', '同步未启用', 0, 0)
    }
    const startedAt = new Date().toISOString()
    if (!manual && state.lastSyncAt && Date.now() - Date.parse(state.lastSyncAt) < MIN_INTERVAL_MS) {
      return this.record(userId, 'skipped', '距上次同步太近，跳过', 0, 0)
    }
    let store: RemoteStore
    try {
      store = this.storeFor(config)
    } catch (err) {
      return this.fail(userId, startedAt, err instanceof Error ? err.message : '同步配置不完整')
    }

    let pushed = 0
    let pulled = 0
    try {
      await this.acquireLock(store)
      let remote = await this.readRemote(store, config)
      const local = buildSnapshot(this.db, userId)
      let merged: Snapshot = local
      if (remote) {
        const result = mergeSnapshot(local, remote.snapshot)
        merged = result.snapshot
        pushed = result.pushed
        pulled = result.pulled
        applySnapshot(this.db, userId, merged)
      } else {
        pushed = local.collections.length + local.bookmarks.length
      }
      let data: Buffer = Buffer.alloc(0)
      for (let attempt = 0; ; attempt++) {
        const payload = Buffer.from(
          JSON.stringify({ ...merged, app: 'nest', schemaVersion: SNAPSHOT_VERSION, exportedAt: new Date().toISOString() }),
        )
        const passphrase = this.secret(config.passphrase)
        data = passphrase ? encryptSnapshot(passphrase, payload) : payload
        try {
          await store.write(SYNC_FILE, data, {
            ifMatch: remote?.etag,
            ifNoneMatch: remote ? false : true,
          })
          break
        } catch (err) {
          if (err instanceof RemoteError && err.code === 'conflict' && attempt < 2) {
            const retry = await this.readRemote(store, config)
            if (retry) {
              const result = mergeSnapshot(local, retry.snapshot)
              merged = result.snapshot
              pushed = result.pushed
              pulled = result.pulled
            }
            remote = retry
            continue
          }
          throw err
        }
      }
      void data
      await store.remove(LOCK_FILE).catch(() => undefined)
      const run: SyncRun = {
        id: randomUUID(),
        startedAt,
        finishedAt: new Date().toISOString(),
        ok: true,
        direction: pushed > 0 ? (pulled > 0 ? 'both' : 'push') : pulled > 0 ? 'pull' : null,
        message: pushed + pulled > 0 ? `上行 ${pushed}，下行 ${pulled}` : '已是最新',
        added: 0,
        updated: 0,
        conflicts: 0,
      }
      this.db
        .prepare(
          `INSERT INTO sync_runs (id, user_id, started_at, finished_at, ok, direction, stats, error)
           VALUES (?, ?, ?, ?, 1, ?, ?, NULL)`,
        )
        .run(run.id, userId, run.startedAt, run.finishedAt, run.direction, JSON.stringify({ pushed, pulled }))
      this.write(userId, config, { lastSyncAt: run.finishedAt, lastError: null })
      return run
    } catch (err) {
      await store.remove(LOCK_FILE).catch(() => undefined)
      return this.fail(userId, startedAt, err instanceof Error ? err.message : '同步失败')
    }
  }

  private fail(userId: string, startedAt: string, message: string): SyncRun {
    const run: SyncRun = {
      id: randomUUID(),
      startedAt,
      finishedAt: new Date().toISOString(),
      ok: false,
      direction: null,
      message,
      added: 0,
      updated: 0,
      conflicts: 0,
    }
    this.db
      .prepare(
        `INSERT INTO sync_runs (id, user_id, started_at, finished_at, ok, direction, stats, error)
         VALUES (?, ?, ?, ?, 0, NULL, NULL, ?)`,
      )
      .run(run.id, userId, run.startedAt, run.finishedAt, message)
    const { config, state } = this.row(userId)
    this.write(userId, config, { ...state, lastError: message })
    return run
  }

  private record(userId: string, status: string, message: string, pushed: number, pulled: number): SyncRun {
    void userId
    return {
      id: randomUUID(),
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      ok: status !== 'error',
      direction: null,
      message,
      added: 0,
      updated: 0,
      conflicts: 0,
    }
  }

  private async readRemote(
    store: RemoteStore,
    config: StoredConfig,
  ): Promise<{ snapshot: Snapshot; etag?: string } | null> {
    const file = await store.read(SYNC_FILE)
    if (!file) return null
    let raw: Buffer = file.data
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as { nest?: string }
      if (parsed.nest === 'encrypted') {
        const passphrase = this.secret(config.passphrase)
        if (!passphrase) throw new RemoteError('远端快照已加密，请填写同步口令', 'config')
        raw = decryptSnapshot(passphrase, raw)
      }
    } catch (err) {
      if (err instanceof RemoteError) throw err
    }
    return { snapshot: parseSnapshot(raw), etag: file.etag }
  }

  private async acquireLock(store: RemoteStore): Promise<void> {
    const existing = await store.read(LOCK_FILE)
    if (existing) {
      let at = 0
      try {
        at = Number((JSON.parse(existing.data.toString('utf8')) as { at?: number }).at ?? 0)
      } catch {
        at = 0
      }
      if (Date.now() - at < LOCK_TTL_MS) {
        throw new RemoteError('另一台设备正在同步，请稍后再试', 'conflict')
      }
      await store.write(LOCK_FILE, Buffer.from(JSON.stringify({ at: Date.now(), takeover: true })), {
        ifMatch: existing.etag,
      })
      return
    }
    await store.write(LOCK_FILE, Buffer.from(JSON.stringify({ at: Date.now() })), { ifNoneMatch: true })
  }

  runs(userId: string, limit = 20): SyncRun[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM sync_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?',
      )
      .all(userId, limit) as {
      id: string
      started_at: string
      finished_at: string | null
      ok: number
      direction: string | null
      stats: string | null
      error: string | null
    }[]
    return rows.map((r) => {
      let stats: { pushed?: number; pulled?: number } = {}
      try {
        stats = JSON.parse(r.stats ?? '{}') as { pushed?: number; pulled?: number }
      } catch {
        /* ignore */
      }
      return {
        id: r.id,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        ok: Boolean(r.ok),
        direction: (r.direction as SyncRun['direction']) ?? null,
        message: r.error ?? `上行 ${stats.pushed ?? 0}，下行 ${stats.pulled ?? 0}`,
        added: 0,
        updated: 0,
        conflicts: 0,
      }
    })
  }

  state(userId: string): SyncState {
    return { config: this.getPublic(userId), runs: this.runs(userId), busy: false }
  }
}
