import type { RuleField, RuleOp, SmartRule, SmartRules } from './types'

/**
 * 分组规则包（可导入导出的 JSON）
 *
 * 一个规则包描述「哪一类收藏应该归到哪个分组」：
 * - name 即是分组名
 * - rules 是匹配条件（字段 / 运算符 / 值）
 * - apply 时会在书签库里创建同名分组，并把这些收藏移进去
 */
export interface RuleBundle {
  name: string
  description: string
  icon: string
  color: string | null
  match: 'all' | 'any'
  rules: SmartRule[]
}

const FIELDS: RuleField[] = [
  'tag',
  'domain',
  'title',
  'url',
  'collection',
  'pinned',
  'createdAt',
  'updatedAt',
  'expiresAt',
  'accountStatus',
]

const OPS: RuleOp[] = [
  'is',
  'isNot',
  'contains',
  'notContains',
  'startsWith',
  'has',
  'notHas',
  'withinDays',
  'isTrue',
  'isFalse',
  'isEmpty',
  'isNotEmpty',
]

export const RULE_BUNDLE_EXAMPLE = {
  version: 1,
  bundles: [
    {
      name: '设计灵感',
      icon: '🎨',
      color: '#8b6cc9',
      description: '配色、排版与素材站',
      match: 'any',
      rules: [
        { field: 'tag', op: 'has', value: '设计' },
        { field: 'domain', op: 'contains', value: 'dribbble.com' },
        { field: 'domain', op: 'contains', value: 'behance.net' },
      ],
    },
    {
      name: '开发工具',
      icon: '🧰',
      color: '#3f7d5c',
      description: '代码、文档与效率工具',
      match: 'any',
      rules: [
        { field: 'tag', op: 'has', value: '开发' },
        { field: 'domain', op: 'contains', value: 'github.com' },
      ],
    },
  ],
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function oneRule(raw: unknown): SmartRule | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const field = item.field as RuleField
  const op = item.op as RuleOp
  if (!FIELDS.includes(field) || !OPS.includes(op)) return null
  const value = typeof item.value === 'string' ? item.value.slice(0, 200) : undefined
  if (!value && !['isTrue', 'isFalse', 'isEmpty', 'isNotEmpty'].includes(op)) return null
  return value === undefined ? { field, op } : { field, op, value }
}

/**
 * 解析并校验规则包。兼容三种输入：
 * 1. 数组：`[{ name, rules }]`
 * 2. 对象：`{ bundles: [...] }`
 * 3. 单个规则包：`{ name, rules }`
 */
export function parseRuleBundles(input: unknown): { bundles: RuleBundle[]; errors: string[] } {
  const errors: string[] = []
  let list: unknown[] = []
  if (Array.isArray(input)) list = input
  else if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>
    if (Array.isArray(obj.bundles)) list = obj.bundles
    else if (Array.isArray(obj.rules)) list = [obj]
  }
  if (!list.length) errors.push('没有找到规则：需要一个数组，或 { "bundles": [...] }')

  const bundles: RuleBundle[] = []
  list.slice(0, 60).forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`第 ${index + 1} 条不是对象`)
      return
    }
    const item = raw as Record<string, unknown>
    const name = text(item.name, 40)
    if (!name) {
      errors.push(`第 ${index + 1} 条缺少分组名 name`)
      return
    }
    const rawRules = Array.isArray(item.rules) ? item.rules : []
    const rules = rawRules
      .slice(0, 50)
      .map(oneRule)
      .filter((rule): rule is SmartRule => rule !== null)
    if (!rules.length) {
      errors.push(`「${name}」没有可用规则（检查 field / op）`)
      return
    }
    const color = text(item.color, 7)
    bundles.push({
      name,
      description: text(item.description, 120),
      icon: text(item.icon, 8) || '📁',
      color: /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : null,
      match: item.match === 'all' ? 'all' : 'any',
      rules,
    })
  })

  return { bundles, errors }
}

export function bundleToRules(bundle: RuleBundle): SmartRules {
  return { match: bundle.match, rules: bundle.rules }
}

/** 把规则包导出成可再导入的 JSON 文本 */
export function stringifyRuleBundles(bundles: RuleBundle[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      bundles: bundles.map((bundle) => ({
        name: bundle.name,
        icon: bundle.icon,
        color: bundle.color ?? undefined,
        description: bundle.description || undefined,
        match: bundle.match,
        rules: bundle.rules,
      })),
    },
    null,
    2,
  )
}
