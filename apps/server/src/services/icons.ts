import { createHash } from 'node:crypto'
import { parse } from 'node-html-parser'
import type { DB } from '../db'
import { safeFetch } from '../safe-fetch'
import { getSetting } from './settings'

export interface IconBlob {
  mime: string
  data: Buffer
  source: string | null
}

const MAX_ICON_BYTES = 512 * 1024
const MAX_PAGE_BYTES = 512 * 1024

function sniffMime(buf: Buffer): string | null {
  if (buf.length < 4) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon'
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x02 && buf[3] === 0x00) return 'image/x-icon'
  const head = buf.subarray(0, 512).toString('utf8').trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return null
}

function normalizeMime(raw: string, sniffed: string | null): string | null {
  if (sniffed) return sniffed
  if (raw.includes('svg')) return 'image/svg+xml'
  if (raw.includes('png')) return 'image/png'
  if (raw.includes('jpeg') || raw.includes('jpg')) return 'image/jpeg'
  if (raw.includes('webp')) return 'image/webp'
  if (raw.includes('gif')) return 'image/gif'
  if (raw.includes('icon') || raw.includes('ico')) return 'image/x-icon'
  return null
}

interface Candidate {
  url: string
  score: number
}

function candidatesFromHtml(html: string, baseUrl: string): Candidate[] {
  let root
  try {
    root = parse(html)
  } catch {
    return []
  }
  const out: Candidate[] = []
  for (const link of root.querySelectorAll('link')) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase()
    if (!rel.includes('icon')) continue
    const href = link.getAttribute('href')?.trim()
    if (!href) continue
    const sizes = (link.getAttribute('sizes') ?? '').toLowerCase()
    const sizeMax = Math.max(0, ...sizes.split(/\s+/).map((s) => Number(s.split('x')[0]) || 0))
    let score = 10
    if (rel.includes('apple-touch-icon')) score = 45
    else if (rel.includes('mask-icon')) score = 8
    else if (rel.includes('shortcut')) score = 12
    else score = 20
    if (sizeMax >= 512) score += 12
    else if (sizeMax >= 128) score += 8
    else if (sizeMax >= 64) score += 4
    let resolved: string
    try {
      resolved = new URL(href, baseUrl).toString()
    } catch {
      continue
    }
    if (!/^https?:/i.test(resolved)) continue
    out.push({ url: resolved, score })
  }
  return out
}

export class IconService {
  private inflight = new Map<string, Promise<IconBlob | null>>()

  constructor(private db: DB) {}

  get(hash: string): IconBlob | null {
    const row = this.db.prepare('SELECT mime, data, source FROM icons WHERE hash = ?').get(hash) as
      | { mime: string; data: Uint8Array; source: string | null }
      | undefined
    if (!row) return null
    return { mime: row.mime, data: Buffer.from(row.data), source: row.source }
  }

  private save(blob: IconBlob): string {
    const hash = createHash('sha256').update(blob.data).digest('hex').slice(0, 32)
    this.db
      .prepare(
        `INSERT INTO icons (hash, mime, data, source, fetched_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(hash) DO UPDATE SET mime = excluded.mime, data = excluded.data, source = excluded.source, fetched_at = excluded.fetched_at`,
      )
      .run(hash, blob.mime, blob.data, blob.source, new Date().toISOString())
    return hash
  }

  private async download(url: string): Promise<IconBlob | null> {
    try {
      const res = await safeFetch(url, { timeoutMs: 8000, maxBytes: MAX_ICON_BYTES, redirects: 2 })
      if (res.status < 200 || res.status >= 300) return null
      const mime = normalizeMime(res.contentType, sniffMime(res.body))
      if (!mime) return null
      if (mime === 'image/svg+xml' && res.body.length > 256 * 1024) return null
      if (!res.body.length) return null
      return { mime, data: res.body, source: url }
    } catch {
      return null
    }
  }

  private async resolve(url: string, useRemoteFallback: boolean): Promise<IconBlob | null> {
    let pageUrl = url
    try {
      const page = await safeFetch(url, { timeoutMs: 8000, maxBytes: MAX_PAGE_BYTES, redirects: 3 })
      if (page.status >= 200 && page.status < 300 && page.contentType.includes('html')) {
        const candidates = candidatesFromHtml(page.body.toString('utf8'), page.finalUrl)
        pageUrl = page.finalUrl
        const seen = new Set<string>()
        for (const candidate of candidates.sort((a, b) => b.score - a.score).slice(0, 5)) {
          if (seen.has(candidate.url)) continue
          seen.add(candidate.url)
          const blob = await this.download(candidate.url)
          if (blob) return blob
        }
      } else if (page.status >= 300 && page.status < 400) {
        pageUrl = page.finalUrl
      }
    } catch {
      /* 页面拿不到时仍然尝试 /favicon.ico */
    }

    try {
      const origin = new URL(pageUrl).origin
      const blob = await this.download(`${origin}/favicon.ico`)
      if (blob) return blob
    } catch {
      /* ignore */
    }

    if (!useRemoteFallback) return null
    const domain = new URL(url).hostname.replace(/^www\./, '')
    const services = [
      `https://icons.duckduckgo.com/ip3/${domain}.ico`,
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    ]
    for (const service of services) {
      const blob = await this.download(service)
      if (blob) return blob
    }
    return null
  }

  /** 抓取并写回书签；同一书签并发请求会复用同一个 Promise。 */
  async refresh(bookmarkId: string, url: string, force = false): Promise<IconBlob | null> {
    const key = bookmarkId
    const existing = this.inflight.get(key)
    if (existing) return existing
    const task = (async () => {
      const row = this.db.prepare('SELECT icon_hash, icon_url FROM bookmarks WHERE id = ?').get(bookmarkId) as
        | { icon_hash: string | null; icon_url: string | null }
        | undefined
      if (!row) return null
      if (!force && row.icon_hash && this.get(row.icon_hash)) return this.get(row.icon_hash)
      const bookmarkUser = this.db.prepare('SELECT user_id FROM bookmarks WHERE id = ?').get(bookmarkId) as
        | { user_id: string }
        | undefined
      const fallback = bookmarkUser
        ? Boolean(getSetting(this.db, bookmarkUser.user_id, 'icon.remoteFallback') ?? true)
        : true
      const blob = await this.resolve(url, fallback)
      if (!blob) return null
      const hash = this.save(blob)
      this.db
        .prepare('UPDATE bookmarks SET icon_hash = ?, icon_url = ? WHERE id = ?')
        .run(hash, blob.source, bookmarkId)
      return blob
    })().finally(() => this.inflight.delete(key))
    this.inflight.set(key, task)
    return task
  }

  /** 后台补图标，不阻塞请求。 */
  schedule(bookmarkId: string, url: string): void {
    void this.refresh(bookmarkId, url).catch(() => undefined)
  }

  /** 删除没有被任何书签引用的旧图标。 */
  prune(): void {
    this.db
      .prepare(
        `DELETE FROM icons WHERE fetched_at < ? AND hash NOT IN (SELECT icon_hash FROM bookmarks WHERE icon_hash IS NOT NULL)`,
      )
      .run(new Date(Date.now() - 90 * 86_400_000).toISOString())
  }
}
