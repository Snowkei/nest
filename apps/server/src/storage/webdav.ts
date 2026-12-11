import type { RemoteEntry, RemoteFile, RemoteStore, WriteOptions } from './types'
import { RemoteError } from './types'

export interface WebDavOptions {
  url: string
  username?: string
  password?: string
  /** 远端子目录，例如 nest */
  path?: string
}

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, '')

export class WebDavStore implements RemoteStore {
  readonly kind = 'webdav' as const
  private base: URL
  private auth?: string
  private dir: string

  constructor(private options: WebDavOptions) {
    let url: URL
    try {
      url = new URL(options.url)
    } catch {
      throw new RemoteError('WebDAV 地址不合法', 'config')
    }
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    this.base = url
    this.dir = trimSlashes(options.path ?? '')
    if (options.username) {
      this.auth = `Basic ${Buffer.from(`${options.username}:${options.password ?? ''}`).toString('base64')}`
    }
  }

  private keyPath(key: string): string {
    const parts = [this.dir, trimSlashes(key)].filter(Boolean)
    return parts.map((p) => p.split('/').map(encodeURIComponent).join('/')).join('/')
  }

  private urlFor(key: string): string {
    return new URL(this.keyPath(key), this.base).toString()
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra }
    if (this.auth) h.authorization = this.auth
    return h
  }

  private mapError(status: number, action: string): never {
    if (status === 401 || status === 403) throw new RemoteError(`${action}失败：认证被拒绝（${status}）`, 'auth')
    if (status === 404) throw new RemoteError(`${action}失败：路径不存在`, 'not_found')
    if (status === 412) throw new RemoteError(`${action}失败：文件已被其他设备修改`, 'conflict')
    throw new RemoteError(`${action}失败：HTTP ${status}`, status >= 500 ? 'network' : 'unknown')
  }

  async test(): Promise<void> {
    const res = await fetch(this.urlFor(''), {
      method: 'PROPFIND',
      headers: this.headers({ depth: '0' }),
    }).catch((err) => {
      throw new RemoteError(`连接失败：${err instanceof Error ? err.message : err}`, 'network')
    })
    if (res.status === 401 || res.status === 403) this.mapError(res.status, '连接')
    if (res.status === 404) {
      await this.ensureDir('')
      return
    }
    if (![200, 207, 301, 302].includes(res.status)) this.mapError(res.status, '连接')
  }

  private async ensureDir(key: string): Promise<void> {
    const parts = [this.dir, trimSlashes(key)].filter(Boolean)
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      const url = new URL(acc.split('/').map(encodeURIComponent).join('/') + '/', this.base).toString()
      const res = await fetch(url, { method: 'MKCOL', headers: this.headers() }).catch(() => null)
      if (!res) throw new RemoteError('创建目录失败：网络错误', 'network')
      if (![201, 405, 301, 302, 200].includes(res.status)) this.mapError(res.status, '创建目录')
    }
  }

  async read(key: string): Promise<RemoteFile | null> {
    const res = await fetch(this.urlFor(key), { headers: this.headers() }).catch((err) => {
      throw new RemoteError(`读取失败：${err instanceof Error ? err.message : err}`, 'network')
    })
    if (res.status === 404) return null
    if (!res.ok) this.mapError(res.status, '读取')
    const data = Buffer.from(await res.arrayBuffer())
    return {
      data,
      etag: res.headers.get('etag') ?? undefined,
      modifiedAt: res.headers.get('last-modified') ?? undefined,
    }
  }

  async write(key: string, data: Buffer, opts: WriteOptions = {}): Promise<{ etag?: string }> {
    await this.ensureDir(this.dir)
    const extra: Record<string, string> = { 'content-type': 'application/json' }
    if (opts.ifMatch) extra['if-match'] = opts.ifMatch
    if (opts.ifNoneMatch) extra['if-none-match'] = '*'
    const res = await fetch(this.urlFor(key), {
      method: 'PUT',
      headers: this.headers(extra),
      body: new Uint8Array(data),
    }).catch((err) => {
      throw new RemoteError(`写入失败：${err instanceof Error ? err.message : err}`, 'network')
    })
    if (!res.ok) this.mapError(res.status, '写入')
    return { etag: res.headers.get('etag') ?? undefined }
  }

  async remove(key: string): Promise<void> {
    const res = await fetch(this.urlFor(key), { method: 'DELETE', headers: this.headers() }).catch(() => null)
    if (res && ![200, 204, 404].includes(res.status)) this.mapError(res.status, '删除')
  }

  async list(prefix: string): Promise<RemoteEntry[]> {
    const dir = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/')) : ''
    const base = prefix.slice(prefix.lastIndexOf('/') + 1)
    const res = await fetch(this.urlFor(dir), {
      method: 'PROPFIND',
      headers: this.headers({ depth: '1', 'content-type': 'application/xml' }),
      body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><getlastmodified/></prop></propfind>',
    }).catch(() => null)
    if (!res || !res.ok) return []
    const xml = await res.text()
    const entries: RemoteEntry[] = []
    for (const match of xml.matchAll(/<[^>]*href[^>]*>([^<]+)<\/[^>]*href>/gi)) {
      let href = match[1]
      try {
        href = decodeURIComponent(new URL(href, this.base).pathname)
      } catch {
        continue
      }
      const name = href.split('/').filter(Boolean).pop() ?? ''
      if (!name || name === base) continue
      if (base && !name.startsWith(base)) continue
      entries.push({ key: [dir, name].filter(Boolean).join('/') })
    }
    return entries
  }
}
