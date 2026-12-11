/**
 * URL 工具。浏览器与 Node 共用，不依赖任何 DOM/Node API。
 */

const TRACKING_PARAMS = new Set([
  'gclid',
  'dclid',
  'fbclid',
  'msclkid',
  'yclid',
  'twclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  '_hsenc',
  '_hsmi',
  'vero_id',
  'oly_anon_id',
  'oly_enc_id',
  'rb_clickid',
  's_cid',
])

const TRACKING_PREFIXES = ['utm_', 'pk_', 'mtm_', 'hsa_']

/** 把用户输入尽量修成一个合法 URL；无法修复时返回 null。 */
export function normalizeUrl(input: string): string | null {
  let raw = (input || '').trim().replace(/[\u200b-\u200d\ufeff]/g, '')
  if (!raw) return null
  if (raw.startsWith('//')) raw = `https:${raw}`
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // 只输入了域名/路径时补 https
    if (!raw.includes(' ')) raw = `https://${raw}`
    else return null
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!url.hostname || !url.hostname.includes('.')) {
    // localhost / 内网主机允许无点，但需要显式 http(s)
    if (!/^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3})$/i.test(url.hostname)) return null
  }

  url.hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  if (url.hostname.startsWith('www.')) url.hostname = url.hostname.slice(4)
  url.hash = ''

  // 去掉常见跟踪参数，其余参数保留原始顺序
  const kept: [string, string][] = []
  for (const [k, v] of url.searchParams) {
    const lk = k.toLowerCase()
    if (TRACKING_PARAMS.has(lk) || TRACKING_PREFIXES.some((p) => lk.startsWith(p))) continue
    kept.push([k, v])
  }
  const search = new URLSearchParams()
  for (const [k, v] of kept) search.append(k, v)
  url.search = search.toString()

  if (url.pathname === '') url.pathname = '/'
  return url.toString()
}

/** 用于查重的规范化串：去掉协议差异、末尾斜杠、大小写 host。 */
export function urlKey(input: string): string {
  const normalized = normalizeUrl(input)
  if (!normalized) return (input || '').trim().toLowerCase()
  try {
    const u = new URL(normalized)
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.hostname}${path}${u.search}`
  } catch {
    return normalized.toLowerCase()
  }
}

export function getDomain(input: string): string {
  try {
    const u = new URL(normalizeUrl(input) || input)
    return u.hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function getOrigin(input: string): string {
  try {
    const u = new URL(normalizeUrl(input) || input)
    return u.origin
  } catch {
    return ''
  }
}

export function isHttpUrl(input: string): boolean {
  return normalizeUrl(input) !== null
}

/** 展示用：去掉协议与末尾斜杠 */
export function prettyUrl(input: string): string {
  try {
    const u = new URL(input)
    return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return input
  }
}

/** 由字符串得到稳定的 32 位无符号哈希（FNV-1a）。 */
export function hashString(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export interface FallbackPalette {
  bg: string
  fg: string
  accent: string
}

/** 站点没有可用图标时，根据域名生成稳定的柔和配色。 */
export function fallbackPalette(seed: string): FallbackPalette {
  const h = hashString(seed || 'nest') % 360
  const s = 34 + (hashString(seed + 's') % 18)
  return {
    bg: `hsl(${h} ${s}% 92%)`,
    fg: `hsl(${h} 42% 32%)`,
    accent: `hsl(${h} 46% 46%)`,
  }
}

/** 拼 favicon 服务地址（仅作为可选兜底）。 */
export function faviconServiceUrls(url: string): string[] {
  const domain = getDomain(url)
  if (!domain) return []
  return [
    `https://icons.duckduckgo.com/ip3/${domain}.ico`,
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
  ]
}
