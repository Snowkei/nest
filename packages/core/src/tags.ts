/** 标签规范化与展示辅助。 */

const MAX_TAG_LENGTH = 32
const MAX_TAGS = 32

export function normalizeTag(input: string): string {
  return String(input ?? '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_TAG_LENGTH)
    .trim()
}

/** 去重（忽略大小写），保留首次出现的写法，最多 32 个。 */
export function normalizeTags(input: readonly string[] | null | undefined): string[] {
  if (!input?.length) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of input) {
    const tag = normalizeTag(item)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

/** 从逗号/空格分隔的输入解析标签。 */
export function parseTagInput(input: string): string[] {
  return normalizeTags(
    String(input ?? '')
      .split(/[,，]/)
      .flatMap((part) => part.split(/\s+/))
      .filter(Boolean),
  )
}

export function tagColor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  return `hsl(${h} 42% 42%)`
}
