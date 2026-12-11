import type { AccountInfo } from '@nest/core'

export const DAY = 86_400_000

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function daysLeft(expiresAt: string | null | undefined): number | null {
  if (!expiresAt) return null
  const end = new Date(`${expiresAt}T23:59:59`).getTime()
  if (Number.isNaN(end)) return null
  return Math.ceil((end - Date.now()) / DAY)
}

export type AccountState = 'none' | 'lifetime' | 'expired' | 'expiring' | 'active'

export function accountState(info: AccountInfo | null | undefined): AccountState {
  if (!info) return 'none'
  if (info.status === 'lifetime') return 'lifetime'
  if (info.status === 'expired') return 'expired'
  const left = daysLeft(info.expiresAt)
  if (left === null) return info.status === 'none' ? 'none' : 'active'
  if (left < 0) return 'expired'
  if (left <= 30) return 'expiring'
  return 'active'
}

export function accountLabel(info: AccountInfo | null | undefined): string | null {
  if (!info) return null
  if (info.status === 'lifetime') return '永久'
  const left = daysLeft(info.expiresAt)
  if (left === null) return info.plan || null
  if (left < 0) return `已过期 ${Math.abs(left)} 天`
  return `剩 ${left} 天`
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value.length <= 10 ? `${value}T00:00:00` : value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

export function formatMoney(amount: number | null | undefined, currency = 'CNY'): string | null {
  if (amount == null || Number.isNaN(amount)) return null
  try {
    return new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount)
  } catch {
    return `${amount} ${currency}`
  }
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return ''
  const diff = Date.now() - new Date(value).getTime()
  if (Number.isNaN(diff)) return ''
  const abs = Math.abs(diff)
  const suffix = diff >= 0 ? '前' : '后'
  if (abs < 60_000) return '刚刚'
  if (abs < 3_600_000) return `${Math.round(abs / 60_000)} 分钟${suffix}`
  if (abs < DAY) return `${Math.round(abs / 3_600_000)} 小时${suffix}`
  if (abs < 30 * DAY) return `${Math.round(abs / DAY)} 天${suffix}`
  return formatDate(value)
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function greeting(date = new Date()): string {
  const hour = date.getHours()
  if (hour < 5) return '夜深了'
  if (hour < 9) return '早上好'
  if (hour < 12) return '上午好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function longDate(date = new Date()): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(date)
}

export const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  active: '生效中',
  trial: '试用中',
  lifetime: '永久',
  expired: '已过期',
  none: '未开通',
}

export const CYCLE_LABEL: Record<string, string> = {
  monthly: '月付',
  quarterly: '季付',
  yearly: '年付',
  once: '买断',
  custom: '自定义',
}

export const CURRENCIES = ['CNY', 'USD', 'HKD', 'EUR', 'JPY', 'TWD']
