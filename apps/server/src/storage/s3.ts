import { createHash, createHmac } from 'node:crypto'
import type { RemoteEntry, RemoteFile, RemoteStore, WriteOptions } from './types'
import { RemoteError } from './types'

export interface S3Options {
  endpoint?: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** 强制 path-style（MinIO 等）；不填时自定义 endpoint 默认 path-style */
  pathStyle?: boolean
}

const sha256hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest()

function encodeKey(key: string): string {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/')
}

export class S3Store implements RemoteStore {
  readonly kind = 's3' as const
  private endpoint: URL | null
  private pathStyle: boolean
  private host: string
  private basePath: string

  constructor(private options: S3Options) {
    if (!options.bucket) throw new RemoteError('缺少 Bucket', 'config')
    if (!options.accessKeyId || !options.secretAccessKey) throw new RemoteError('缺少 Access Key', 'config')
    this.pathStyle = options.pathStyle ?? Boolean(options.endpoint)
    if (options.endpoint) {
      try {
        this.endpoint = new URL(options.endpoint)
      } catch {
        throw new RemoteError('Endpoint 不合法', 'config')
      }
      this.host = this.endpoint.host
      this.basePath = this.endpoint.pathname.replace(/\/+$/, '')
      this.pathStyle = options.pathStyle ?? true
    } else {
      this.endpoint = null
      this.host = `${options.bucket}.s3.${options.region}.amazonaws.com`
      this.basePath = ''
      this.pathStyle = false
    }
  }

  private build(key: string, query: Record<string, string> = {}): {
    url: string
    canonicalUri: string
    canonicalQuery: string
  } {
    const encodedKey = encodeKey(key)
    let canonicalUri: string
    if (this.pathStyle) {
      canonicalUri = `${this.basePath}/${encodeURIComponent(this.options.bucket)}${encodedKey ? `/${encodedKey}` : ''}`
    } else {
      canonicalUri = `/${encodedKey}`
    }
    if (!canonicalUri.startsWith('/')) canonicalUri = `/${canonicalUri}`
    const params = Object.entries(query).sort(([a], [b]) => a.localeCompare(b))
    const canonicalQuery = params
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&')
    const origin = this.endpoint ? this.endpoint.origin : `https://${this.host}`
    const url = `${origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`
    return { url, canonicalUri, canonicalQuery }
  }

  private async request(
    method: string,
    key: string,
    body?: Buffer,
    opts: { query?: Record<string, string>; headers?: Record<string, string>; allow404?: boolean } = {},
  ): Promise<Response> {
    const { url, canonicalUri, canonicalQuery } = this.build(key, opts.query)
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const payloadHash = sha256hex(body ?? '')
    const headers: Record<string, string> = {
      host: this.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...opts.headers,
    }
    if (this.options.sessionToken) headers['x-amz-security-token'] = this.options.sessionToken

    const signedList = Object.keys(headers)
      .map((h) => h.toLowerCase())
      .filter((h) => h.startsWith('x-amz-') || h === 'host')
      .sort()
    const canonicalHeaders = signedList
      .map((h) => `${h}:${(headers[h] ?? headers[h.toLowerCase()] ?? '').toString().trim()}`)
      .join('\n')
    const signedHeaders = signedList.join(';')
    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
      `${canonicalHeaders}\n`,
      signedHeaders,
      payloadHash,
    ].join('\n')

    const scope = `${dateStamp}/${this.options.region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n')
    const kDate = hmac(`AWS4${this.options.secretAccessKey}`, dateStamp)
    const kRegion = hmac(kDate, this.options.region)
    const kService = hmac(kRegion, 's3')
    const kSigning = hmac(kService, 'aws4_request')
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.options.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const res = await fetch(url, {
      method,
      headers,
      body: body ? new Uint8Array(body) : undefined,
    }).catch((err) => {
      throw new RemoteError(`S3 请求失败：${err instanceof Error ? err.message : err}`, 'network')
    })
    if (opts.allow404 && res.status === 404) return res
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      if (res.status === 401 || res.status === 403) throw new RemoteError(`S3 认证失败（${res.status}）`, 'auth')
      if (res.status === 404) throw new RemoteError('S3 路径不存在', 'not_found')
      if (res.status === 412) throw new RemoteError('远端文件已被其他设备修改', 'conflict')
      throw new RemoteError(`S3 请求失败：HTTP ${res.status} ${text.slice(0, 200)}`, res.status >= 500 ? 'network' : 'unknown')
    }
    return res
  }

  async test(): Promise<void> {
    await this.request('GET', '', undefined, { query: { 'list-type': '2', 'max-keys': '1' } })
  }

  async read(key: string): Promise<RemoteFile | null> {
    const res = await this.request('GET', key, undefined, { allow404: true })
    if (res.status === 404) return null
    const data = Buffer.from(await res.arrayBuffer())
    return {
      data,
      etag: res.headers.get('etag')?.replace(/"/g, '') ?? undefined,
      modifiedAt: res.headers.get('last-modified') ?? undefined,
    }
  }

  async write(key: string, data: Buffer, opts: WriteOptions = {}): Promise<{ etag?: string }> {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (opts.ifMatch) headers['if-match'] = opts.ifMatch
    if (opts.ifNoneMatch) headers['if-none-match'] = '*'
    const res = await this.request('PUT', key, data, { headers })
    return { etag: res.headers.get('etag')?.replace(/"/g, '') ?? undefined }
  }

  async remove(key: string): Promise<void> {
    await this.request('DELETE', key, undefined, { allow404: true })
  }

  async list(prefix: string): Promise<RemoteEntry[]> {
    const res = await this.request('GET', '', undefined, {
      query: { 'list-type': '2', prefix, 'max-keys': '1000' },
    })
    const xml = await res.text()
    const entries: RemoteEntry[] = []
    const keys = [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => decodeXml(m[1]))
    const dates = [...xml.matchAll(/<LastModified>([\s\S]*?)<\/LastModified>/g)].map((m) => m[1])
    keys.forEach((key, i) => entries.push({ key, modifiedAt: dates[i] }))
    return entries
  }
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}
