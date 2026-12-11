import type { DB } from '../db'
import { nowIso } from '@nest/core'

export type SettingValue = string | number | boolean | null | Record<string, unknown> | unknown[]

export const DEFAULT_SETTINGS: Record<string, SettingValue> = {
  'icon.remoteFallback': true,
  'ui.view': 'grid',
  'ui.density': 'comfortable',
  'ui.accent': 'sage',
  'search.defaultScope': 'all',
  'ext.captureMode': 'save',
  'ext.openPanel': true,
}

/** Settings that describe the whole instance (e.g. registration) are read from the newest copy. */
export function getSharedSetting<T extends SettingValue = SettingValue>(db: DB, key: string): T | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ? ORDER BY updated_at DESC LIMIT 1').get(key) as
    | { value: string }
    | undefined
  if (!row) return undefined
  try {
    return JSON.parse(row.value) as T
  } catch {
    return undefined
  }
}

export function getSetting<T extends SettingValue = SettingValue>(db: DB, userId: string, key: string): T | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(userId, key) as
    | { value: string }
    | undefined
  if (!row) return undefined
  try {
    return JSON.parse(row.value) as T
  } catch {
    return undefined
  }
}

export function setSetting(db: DB, userId: string, key: string, value: SettingValue): void {
  db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(userId, key, JSON.stringify(value), nowIso())
}

export function getAllSettings(db: DB, userId: string): Record<string, SettingValue> {
  const rows = db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId) as {
    key: string
    value: string
  }[]
  const out: Record<string, SettingValue> = { ...DEFAULT_SETTINGS }
  for (const row of rows) {
    try {
      out[row.key] = JSON.parse(row.value)
    } catch {
      /* skip */
    }
  }
  return out
}

export function deleteSetting(db: DB, userId: string, key: string): void {
  db.prepare('DELETE FROM settings WHERE user_id = ? AND key = ?').run(userId, key)
}
