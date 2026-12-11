import { bundleToRules, evaluateRules, nowIso, parseRuleBundles, stringifyRuleBundles } from '@nest/core'
import type { Bookmark, Collection, RuleBundle } from '@nest/core'
import type { DB } from '../db'
import { createCollection, listCollections, updateCollection } from './collections'
import { listBookmarks } from './bookmarks'

export interface RuleImportResult {
  bundles: { name: string; id: string; matched: number; reused: boolean }[]
  errors: string[]
  created: number
  updated: number
  moved: number
}

function smartCollections(db: DB, userId: string): Collection[] {
  return listCollections(db, userId).filter((c) => c.kind === 'smart')
}

function allBookmarks(db: DB, userId: string): Bookmark[] {
  const out: Bookmark[] = []
  let page = 1
  for (;;) {
    const result = listBookmarks(db, userId, { page, pageSize: 200, sort: 'recent' })
    out.push(...result.items)
    if (!result.hasMore || page >= 50) break
    page += 1
  }
  return out
}

/** 导入规则包：每个规则包变成一个「智能分组」；apply=true 时再建实体分组并归拢收藏 */
export function importRules(db: DB, userId: string, input: unknown, apply: boolean): RuleImportResult {
  const { bundles, errors } = parseRuleBundles(input)
  const result: RuleImportResult = { bundles: [], errors, created: 0, updated: 0, moved: 0 }
  if (!bundles.length) return result

  const existingSmart = smartCollections(db, userId)
  const owned = listCollections(db, userId)
  const now = nowIso()
  const pool = apply ? allBookmarks(db, userId) : []

  for (const bundle of bundles) {
    const rules = bundleToRules(bundle)
    const same = existingSmart.find((c) => c.name.toLowerCase() === bundle.name.toLowerCase())
    let smart: Collection
    if (same) {
      smart = updateCollection(db, userId, same.id, {
        rules,
        icon: bundle.icon,
        color: bundle.color,
        description: bundle.description,
        kind: 'smart',
      })
      result.updated += 1
    } else {
      smart = createCollection(db, userId, {
        name: bundle.name,
        icon: bundle.icon,
        color: bundle.color,
        description: bundle.description,
        kind: 'smart',
        rules,
      })
      existingSmart.push(smart)
      result.created += 1
    }

    let matched = 0
    if (apply) {
      const target =
        owned.find((c) => c.kind === 'folder' && c.name.toLowerCase() === bundle.name.toLowerCase()) ??
        createCollection(db, userId, {
          name: bundle.name,
          icon: bundle.icon,
          color: bundle.color,
          description: bundle.description,
          kind: 'folder',
        })
      const stmt = db.prepare('UPDATE bookmarks SET collection_id = ?, updated_at = ? WHERE id = ? AND user_id = ? AND (collection_id IS NULL OR collection_id != ?)')
      for (const item of pool) {
        if (item.collectionId === target.id) continue
        if (!evaluateRules(item, rules, new Date(now))) continue
        const changed = stmt.run(target.id, now, item.id, userId, target.id)
        matched += Number(changed.changes ?? 0)
      }
      result.moved += matched
      if (matched > 0) smart = updateCollection(db, userId, smart.id, { showInNav: false })
    }

    result.bundles.push({ name: bundle.name, id: smart.id, matched, reused: Boolean(same) })
  }

  return result
}

export function exportRules(db: DB, userId: string): { version: number; exportedAt: string; bundles: RuleBundle[] } {
  const bundles: RuleBundle[] = smartCollections(db, userId).map((c) => ({
    name: c.name,
    icon: c.icon ?? '📁',
    color: c.color,
    description: c.description,
    match: c.rules.match,
    rules: c.rules.rules,
  }))
  return JSON.parse(stringifyRuleBundles(bundles)) as {
    version: number
    exportedAt: string
    bundles: RuleBundle[]
  }
}
