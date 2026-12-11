/**
 * Netscape Bookmark File 解析/生成。
 * Chrome、Edge、Firefox、Safari、Raindrop 等导出的书签 HTML 都走这套格式。
 * 采用容错的正则解析，不依赖 DOM，服务端与扩展共用。
 */

export interface NetscapeBookmark {
  type: 'bookmark'
  title: string
  url: string
  addDate?: string
  tags: string[]
  icon?: string
}

export interface NetscapeFolder {
  type: 'folder'
  name: string
  addDate?: string
  children: NetscapeItem[]
}

export type NetscapeItem = NetscapeBookmark | NetscapeFolder

export interface ParsedNetscape {
  items: NetscapeItem[]
  count: number
  /** 浏览器根目录常见的三个文件夹名，便于识别结构 */
  roots: string[]
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
}

export function decodeEntities(input: string): string {
  return String(input ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, code: string) => {
    const key = code.toLowerCase()
    if (key.startsWith('#x')) {
      const n = Number.parseInt(key.slice(2), 16)
      return Number.isFinite(n) ? String.fromCodePoint(n) : full
    }
    if (key.startsWith('#')) {
      const n = Number.parseInt(key.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : full
    }
    return ENTITIES[key] ?? full
  })
}

function attr(tag: string, name: string): string | undefined {
  const re = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const m = re.exec(tag)
  if (!m) return undefined
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
}

function toIso(seconds: string | undefined): string | undefined {
  if (!seconds) return undefined
  const n = Number(seconds)
  if (!Number.isFinite(n) || n <= 0) return undefined
  return new Date(n * 1000).toISOString()
}

const TAG_RE = /<H3\b[^>]*>([\s\S]*?)<\/H3>|<A\b[^>]*>([\s\S]*?)<\/A>|<DL\b[^>]*>|<\/DL>/gi

export function parseNetscape(html: string): ParsedNetscape {
  const root: NetscapeItem[] = []
  const stack: NetscapeItem[][] = [root]
  let pending: NetscapeFolder | null = null
  let count = 0

  const flushPending = () => {
    if (pending) {
      stack[stack.length - 1].push(pending)
      pending = null
    }
  }

  for (const match of String(html ?? '').matchAll(TAG_RE)) {
    const whole = match[0]
    if (/^<DL/i.test(whole)) {
      if (pending) {
        stack[stack.length - 1].push(pending)
        stack.push(pending.children)
        pending = null
      } else {
        stack.push(stack[stack.length - 1])
      }
      continue
    }
    if (/^<\/DL/i.test(whole)) {
      if (stack.length > 1) stack.pop()
      continue
    }
    if (/^<H3/i.test(whole)) {
      flushPending()
      const name = decodeEntities(match[1] ?? '').trim() || '未命名分组'
      pending = { type: 'folder', name, addDate: toIso(attr(whole, 'ADD_DATE')), children: [] }
      continue
    }
    if (/^<A/i.test(whole)) {
      const href = attr(whole, 'HREF')?.trim()
      if (!href) continue
      const title = decodeEntities(match[2] ?? '').trim() || href
      const tagsRaw = attr(whole, 'TAGS') ?? ''
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
      stack[stack.length - 1].push({
        type: 'bookmark',
        title,
        url: href,
        addDate: toIso(attr(whole, 'ADD_DATE')),
        tags,
        icon: attr(whole, 'ICON'),
      })
      count++
    }
  }
  flushPending()

  const roots = root.filter((i): i is NetscapeFolder => i.type === 'folder').slice(0, 6).map((f) => f.name)
  return { items: root, count, roots }
}

/** 生成 Netscape 书签 HTML（可被主流浏览器直接导入）。 */
export function buildNetscape(items: readonly NetscapeItem[], now = new Date()): string {
  const esc = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  const secs = (iso?: string) => (iso ? Math.floor(new Date(iso).getTime() / 1000) : Math.floor(now.getTime() / 1000))

  const render = (list: readonly NetscapeItem[], indent: string): string => {
    let out = `${indent}<DL><p>\n`
    for (const item of list) {
      if (item.type === 'folder') {
        out += `${indent}    <DT><H3 ADD_DATE="${secs(item.addDate)}">${esc(item.name)}</H3>\n`
        out += render(item.children, `${indent}    `)
      } else {
        const tags = item.tags.length ? ` TAGS="${esc(item.tags.join(','))}"` : ''
        out += `${indent}    <DT><A HREF="${esc(item.url)}" ADD_DATE="${secs(item.addDate)}"${tags}>${esc(item.title)}</A>\n`
      }
    }
    out += `${indent}</DL><p>\n`
    return out
  }

  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
${render(items, '')}`
}
