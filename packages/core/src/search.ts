/**
 * 搜索语法：
 *   #标签 / tag:标签     按标签过滤
 *   site:github.com      按域名过滤
 *   in:<分组ID或名称>     限定分组
 *   is:pinned            只看置顶
 *   其余词               全文匹配（标题/URL/描述/标签）
 */

export interface ParsedSearch {
  raw: string
  terms: string[]
  tags: string[]
  sites: string[]
  collections: string[]
  pinned: boolean | null
}

const TOKEN_RE = /(?:[^\s"]+|"[^"]*")+/g

export function parseSearch(input: string): ParsedSearch {
  const raw = String(input ?? '').trim()
  const result: ParsedSearch = {
    raw,
    terms: [],
    tags: [],
    sites: [],
    collections: [],
    pinned: null,
  }
  if (!raw) return result

  for (const match of raw.matchAll(TOKEN_RE)) {
    let token = match[0]
    const quoted = token.startsWith('"') && token.endsWith('"') && token.length >= 2
    if (quoted) {
      result.terms.push(token.slice(1, -1))
      continue
    }
    if (token.startsWith('#')) {
      const tag = token.slice(1).trim()
      if (tag) result.tags.push(tag)
      continue
    }
    const idx = token.indexOf(':')
    if (idx > 0) {
      const key = token.slice(0, idx).toLowerCase()
      const value = token.slice(idx + 1).trim()
      if (value) {
        if (key === 'tag') {
          result.tags.push(value)
          continue
        }
        if (key === 'site' || key === 'domain') {
          result.sites.push(value.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').toLowerCase())
          continue
        }
        if (key === 'in' || key === 'collection') {
          result.collections.push(value)
          continue
        }
        if (key === 'is' && (value === 'pinned' || value === 'starred')) {
          result.pinned = true
          continue
        }
      }
    }
    result.terms.push(token)
  }
  return result
}

/** FTS5 trigram 至少需要 3 个码点；更短的词交给 LIKE。 */
export function ftsEligible(term: string): boolean {
  return [...term].length >= 3
}

export function buildFtsMatch(terms: readonly string[]): string | null {
  const usable = terms.filter(ftsEligible)
  if (!usable.length) return null
  return usable.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ')
}

export function likeTerms(terms: readonly string[]): string[] {
  return terms.filter((t) => t && !ftsEligible(t))
}

/** 搜索词里用于高亮的片段（去重、忽略大小写）。 */
export function searchHighlights(parsed: ParsedSearch): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of [...parsed.terms, ...parsed.tags]) {
    const key = t.toLowerCase()
    if (!t || seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}
