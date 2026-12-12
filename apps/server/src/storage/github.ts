import { RemoteError, type RemoteEntry, type RemoteFile, type RemoteStore, type WriteOptions } from './types'

export interface GitHubStoreOptions {
  owner: string
  repo: string
  /** 仓库里的子目录，例如 nest */
  path?: string
  branch?: string
  token: string
  apiBase?: string
  fetchImpl?: typeof fetch
  /** commit message 前缀，方便在 GitHub 上识别 */
  message?: string
}

interface ContentMeta {
  sha: string
  size: number
}

/**
 * 用 GitHub 仓库当同步盘：文件内容是 base64 提交，冲突用 blob sha 判断。
 * 适合不想额外开 WebDAV/S3 的人；公开仓库也能用，但快照建议加密后再放。
 */
export class GitHubStore implements RemoteStore {
  readonly kind = 'github' as const
  private api: string
  private fetchImpl: typeof fetch
  private basePath: string
  private branch: string

  constructor(private opts: GitHubStoreOptions) {
    if (!opts.owner || !opts.repo) throw new RemoteError('请填写 GitHub 仓库 owner 和 repo', 'config')
    if (!opts.token) throw new RemoteError('请填写 GitHub Token', 'config')
    this.api = (opts.apiBase ?? 'https://api.github.com').replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.basePath = (opts.path ?? '').replace(/^\/+|\/+$/g, '')
    this.branch = opts.branch?.trim() || 'main'
  }

  /** 配置里给的可以是目录（nest），也可以直接是文件（nest/sync.json）。 */
  private filePath(): string | null {
    return /\.(json|enc)$/i.test(this.basePath) ? this.basePath : null
  }

  private repoPath(key: string): string {
    const clean = key.replace(/^\/+/, '')
    const file = this.filePath()
    if (file) return key.endsWith('.lock') ? `${file}.lock` : file
    return this.basePath ? `${this.basePath}/${clean}` : clean
  }

  private url(key: string): string {
    return `${this.api}/repos/${encodeURIComponent(this.opts.owner)}/${encodeURIComponent(this.opts.repo)}/contents/${this.repoPath(key)
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      authorization: `Bearer ${this.opts.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'nest-sync',
      ...extra,
    }
  }

  private fail(status: number, body: string): never {
    if (status === 401 || status === 403) throw new RemoteError('GitHub 拒绝访问，检查 Token 权限', 'auth')
    if (status === 404) throw new RemoteError('GitHub 仓库或分支不存在', 'not_found')
    if (status === 409) throw new RemoteError('GitHub 上文件有冲突', 'conflict')
    throw new RemoteError(`GitHub 接口返回 ${status}：${body.slice(0, 160)}`, 'network')
  }

  async test(): Promise<void> {
    const res = await this.fetchImpl(`${this.api}/repos/${this.opts.owner}/${this.opts.repo}`, {
      headers: this.headers(),
    })
    if (!res.ok) this.fail(res.status, await res.text())
  }

  private async meta(key: string): Promise<ContentMeta | null> {
    const res = await this.fetchImpl(`${this.url(key)}?ref=${encodeURIComponent(this.branch)}`, { headers: this.headers() })
    if (res.status === 404) return null
    if (!res.ok) this.fail(res.status, await res.text())
    const data = (await res.json()) as { sha?: string; size?: number }
    if (!data.sha) return null
    return { sha: data.sha, size: Number(data.size ?? 0) }
  }

  async read(key: string): Promise<RemoteFile | null> {
    const meta = await this.meta(key)
    if (!meta) return null
    const res = await this.fetchImpl(`${this.url(key)}?ref=${encodeURIComponent(this.branch)}`, {
      headers: this.headers({ accept: 'application/vnd.github.raw' }),
    })
    if (res.status === 404) return null
    if (!res.ok) this.fail(res.status, await res.text())
    const data = Buffer.from(await res.arrayBuffer())
    return { data, etag: meta.sha, modifiedAt: undefined }
  }

  async write(key: string, data: Buffer, opts: WriteOptions = {}): Promise<{ etag?: string }> {
    const current = await this.meta(key)
    if (opts.ifNoneMatch && current) throw new RemoteError('远端文件已存在', 'conflict')
    if (opts.ifMatch && current && current.sha !== opts.ifMatch) {
      throw new RemoteError('远端文件已被其他设备修改', 'conflict')
    }
    const res = await this.fetchImpl(this.url(key), {
      method: 'PUT',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        message: this.opts.message ?? '[nest] sync snapshot',
        content: data.toString('base64'),
        branch: this.branch,
        ...(current ? { sha: current.sha } : {}),
      }),
    })
    if (!res.ok) this.fail(res.status, await res.text())
    const json = (await res.json()) as { content?: { sha?: string } }
    return { etag: json.content?.sha }
  }

  async remove(key: string): Promise<void> {
    const current = await this.meta(key)
    if (!current) return
    const res = await this.fetchImpl(this.url(key), {
      method: 'DELETE',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        message: this.opts.message ?? '[nest] remove sync file',
        sha: current.sha,
        branch: this.branch,
      }),
    })
    if (res.status === 404) return
    if (!res.ok) this.fail(res.status, await res.text())
  }

  async list(prefix: string): Promise<RemoteEntry[]> {
    const res = await this.fetchImpl(`${this.url(prefix)}?ref=${encodeURIComponent(this.branch)}`, { headers: this.headers() })
    if (res.status === 404) return []
    if (!res.ok) this.fail(res.status, await res.text())
    const data = (await res.json()) as { name?: string; type?: string; sha?: string }[]
    if (!Array.isArray(data)) return []
    return data
      .filter((item) => item.type === 'file' && item.name)
      .map((item) => ({ key: item.name as string, modifiedAt: undefined }))
  }
}
