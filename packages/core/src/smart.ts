import { daysBetween } from './id'
import type { Bookmark, SmartRule, SmartRules } from './types'

export type AccountState = 'none' | 'expired' | 'expiring' | 'active' | 'lifetime'

export const ACCOUNT_STATE_LABEL: Record<AccountState, string> = {
  none: '未登记',
  expired: '已过期',
  expiring: '即将到期',
  active: '生效中',
  lifetime: '永久',
}

export function accountDaysLeft(bookmark: Bookmark, now = new Date()): number | null {
  const exp = bookmark.account?.expiresAt
  if (!exp) return null
  return daysBetween(exp, now)
}

export function accountState(bookmark: Bookmark, now = new Date(), warnDays = 30): AccountState {
  const account = bookmark.account
  if (!account) return 'none'
  if (account.status === 'lifetime') return 'lifetime'
  const days = accountDaysLeft(bookmark, now)
  if (days == null) {
    if (account.status === 'expired') return 'expired'
    return account.status === 'none' ? 'none' : 'active'
  }
  if (days < 0) return 'expired'
  if (days <= warnDays) return 'expiring'
  return 'active'
}

function asNumber(value: string | undefined): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function textOf(value: string | null | undefined): string {
  return (value ?? '').toLowerCase()
}

export function evaluateRule(bookmark: Bookmark, rule: SmartRule, now = new Date()): boolean {
  const value = rule.value ?? ''
  switch (rule.field) {
    case 'tag': {
      const tags = (bookmark.tags ?? []).map((t) => t.toLowerCase())
      if (rule.op === 'notHas') return !tags.includes(value.toLowerCase())
      return tags.includes(value.toLowerCase())
    }
    case 'domain': {
      const domain = textOf(bookmark.domain)
      const v = value.toLowerCase().replace(/^www\./, '')
      if (rule.op === 'notContains') return !domain.includes(v)
      if (rule.op === 'contains') return domain.includes(v)
      return domain === v
    }
    case 'title': {
      const title = textOf(bookmark.title)
      const v = value.toLowerCase()
      if (rule.op === 'notContains') return !title.includes(v)
      if (rule.op === 'startsWith') return title.startsWith(v)
      if (rule.op === 'isTrue') return title.length > 0
      if (rule.op === 'isFalse') return title.length === 0
      return title.includes(v)
    }
    case 'url': {
      const url = textOf(bookmark.url)
      if (rule.op === 'notContains') return !url.includes(value.toLowerCase())
      return url.includes(value.toLowerCase())
    }
    case 'collection': {
      if (rule.op === 'isEmpty') return !bookmark.collectionId
      if (rule.op === 'isNotEmpty') return !!bookmark.collectionId
      return bookmark.collectionId === value
    }
    case 'pinned': {
      if (rule.op === 'isFalse') return !bookmark.pinned
      return bookmark.pinned
    }
    case 'createdAt':
    case 'updatedAt': {
      const days = asNumber(value)
      if (days == null) return false
      const ts = rule.field === 'createdAt' ? bookmark.createdAt : bookmark.updatedAt
      const age = (now.getTime() - new Date(ts).getTime()) / 86_400_000
      return age <= days
    }
    case 'expiresAt': {
      const days = asNumber(value)
      if (days == null) return false
      const left = accountDaysLeft(bookmark, now)
      return left != null && left <= days && left >= 0
    }
    case 'accountStatus': {
      const state = accountState(bookmark, now)
      return state === value
    }
    default:
      return false
  }
}

export function evaluateRules(bookmark: Bookmark, rules: SmartRules, now = new Date()): boolean {
  const list = rules.rules ?? []
  if (!list.length) return true
  const fn = rules.match === 'any' ? 'some' : 'every'
  return list[fn]((rule) => evaluateRule(bookmark, rule, now))
}

export interface SmartPreset {
  id: string
  name: string
  icon: string
  rules: SmartRules
}

export const SMART_PRESETS: SmartPreset[] = [
  {
    id: 'recent',
    name: '最近收藏',
    icon: 'clock',
    rules: { match: 'all', rules: [{ field: 'createdAt', op: 'withinDays', value: '7' }] },
  },
  {
    id: 'expiring',
    name: '即将到期',
    icon: 'calendar-clock',
    rules: { match: 'all', rules: [{ field: 'expiresAt', op: 'withinDays', value: '30' }] },
  },
  {
    id: 'expired',
    name: '已过期',
    icon: 'calendar-x',
    rules: { match: 'all', rules: [{ field: 'accountStatus', op: 'is', value: 'expired' }] },
  },
  {
    id: 'unsorted',
    name: '未分组',
    icon: 'inbox',
    rules: { match: 'all', rules: [{ field: 'collection', op: 'isEmpty' }] },
  },
  {
    id: 'pinned',
    name: '置顶',
    icon: 'pin',
    rules: { match: 'all', rules: [{ field: 'pinned', op: 'isTrue' }] },
  },
]
