import { describe, expect, it } from 'vitest'
import { accountLabel, accountState, cn, formatMoney, hostOf, relativeTime } from './format'

describe('format', () => {
  it('会员状态', () => {
    expect(accountState(null)).toBe('none')
    expect(accountState({ status: 'lifetime' })).toBe('lifetime')
    expect(accountState({ status: 'active', expiresAt: '2020-01-01' })).toBe('expired')
    const soon = new Date()
    soon.setDate(soon.getDate() + 10)
    const ymd = soon.toISOString().slice(0, 10)
    expect(accountState({ status: 'active', expiresAt: ymd })).toBe('expiring')
  })

  it('会员标签与金额', () => {
    expect(accountLabel(null)).toBeNull()
    expect(accountLabel({ status: 'lifetime' })).toContain('永久')
    expect(formatMoney(96, 'CNY')).toContain('96')
    expect(formatMoney(null, 'CNY')).toBeNull()
  })

  it('域名与相对时间', () => {
    expect(hostOf('https://www.github.com/a')).toBe('github.com')
    expect(hostOf('not a url')).toBe('not a url')
    expect(relativeTime(new Date().toISOString())).toContain('刚刚')
    expect(cn('a', false, 'b')).toBe('a b')
  })
})
