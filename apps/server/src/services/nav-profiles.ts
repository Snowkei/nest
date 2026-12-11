import type { ID, NavBackground, NavProfile, NavProfileConfig } from '@nest/core'
import { newId, nowIso } from '@nest/core'
import type { DB } from '../db'
import { safeJson } from './collections'

export interface NavProfileRow {
  id: string
  user_id: string
  name: string
  config: string
  position: number
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export const DEFAULT_NAV_CONFIG: NavProfileConfig = {
  groups: [],
  smartIds: [],
  showFolders: true,
  showStats: true,
  showPinned: true,
  showRadar: true,
  showRecent: true,
  showSmart: true,
  showUngrouped: true,
  columns: 4,
  background: { type: 'none', color: '#f3efe6', url: '', overlay: 35, blur: 0 },
  note: '',
}

export function normalizeBackground(input: unknown): NavBackground {
  const raw = (input ?? {}) as Partial<NavBackground>
  const type = raw.type === 'color' || raw.type === 'image' ? raw.type : 'none'
  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color ?? '')) ? String(raw.color).toLowerCase() : '#f3efe6'
  const url = String(raw.url ?? '').trim().slice(0, 2000)
  const overlay = Math.max(0, Math.min(100, Math.round(Number(raw.overlay ?? 35))))
  const blur = Math.max(0, Math.min(24, Math.round(Number(raw.blur ?? 0))))
  return { type, color, url, overlay, blur }
}

export function normalizeNavConfig(input: unknown): NavProfileConfig {
  const raw = (input ?? {}) as Partial<NavProfileConfig>
  const groups = Array.isArray(raw.groups) ? raw.groups.filter((id) => typeof id === 'string').slice(0, 200) : []
  const smartIds = Array.isArray(raw.smartIds)
    ? raw.smartIds.filter((id) => typeof id === 'string').slice(0, 200)
    : []
  const columns = raw.columns === 2 || raw.columns === 3 ? raw.columns : 4
  return {
    groups,
    smartIds,
    showFolders: raw.showFolders !== false,
    showStats: raw.showStats !== false,
    showPinned: raw.showPinned !== false,
    showRadar: raw.showRadar !== false,
    showRecent: raw.showRecent !== false,
    showSmart: raw.showSmart !== false,
    showUngrouped: raw.showUngrouped !== false,
    columns,
    background: normalizeBackground(raw.background),
    note: String(raw.note ?? '').slice(0, 200),
  }
}

export function rowToNavProfile(row: NavProfileRow): NavProfile {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    config: normalizeNavConfig(safeJson(row.config, DEFAULT_NAV_CONFIG)),
    position: Number(row.position ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }
}

export function listNavProfiles(db: DB, userId: string, includeDeleted = false): NavProfile[] {
  const sql = includeDeleted
    ? 'SELECT * FROM nav_profiles WHERE user_id = ? ORDER BY position ASC, created_at ASC'
    : 'SELECT * FROM nav_profiles WHERE user_id = ? AND deleted_at IS NULL ORDER BY position ASC, created_at ASC'
  const rows = db.prepare(sql).all(userId) as unknown as NavProfileRow[]
  return rows.map(rowToNavProfile)
}

export function getNavProfile(db: DB, userId: string, id: ID): NavProfile | null {
  const row = db
    .prepare('SELECT * FROM nav_profiles WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as unknown as NavProfileRow | undefined
  return row ? rowToNavProfile(row) : null
}

export interface NavProfileInput {
  name?: string
  config?: unknown
  position?: number
}

function validateName(name: unknown, fallback = '导航页'): string {
  const value = String(name ?? '').trim()
  if (!value) return fallback
  return value.slice(0, 48)
}

export function createNavProfile(db: DB, userId: string, input: NavProfileInput): NavProfile {
  const id = newId()
  const now = nowIso()
  const max = db
    .prepare('SELECT COALESCE(MAX(position), 0) AS p FROM nav_profiles WHERE user_id = ?')
    .get(userId) as { p: number }
  db.prepare(
    `INSERT INTO nav_profiles (id, user_id, name, config, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    validateName(input.name),
    JSON.stringify(normalizeNavConfig(input.config)),
    Number.isFinite(input.position) ? Number(input.position) : Number(max.p ?? 0) + 1,
    now,
    now,
  )
  return getNavProfile(db, userId, id)!
}

export function updateNavProfile(db: DB, userId: string, id: ID, patch: NavProfileInput): NavProfile {
  const current = getNavProfile(db, userId, id)
  if (!current) throw new Error('导航配置不存在')
  db.prepare('UPDATE nav_profiles SET name=?, config=?, position=?, updated_at=? WHERE id=? AND user_id=?').run(
    patch.name === undefined ? current.name : validateName(patch.name, current.name),
    JSON.stringify(patch.config === undefined ? current.config : normalizeNavConfig(patch.config)),
    patch.position === undefined ? current.position : Number(patch.position),
    nowIso(),
    id,
    userId,
  )
  return getNavProfile(db, userId, id)!
}

export function deleteNavProfile(db: DB, userId: string, id: ID): boolean {
  const current = getNavProfile(db, userId, id)
  if (!current) return false
  const now = nowIso()
  db.prepare('UPDATE nav_profiles SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(now, now, id, userId)
  return true
}

export function duplicateNavProfile(db: DB, userId: string, id: ID): NavProfile {
  const current = getNavProfile(db, userId, id)
  if (!current) throw new Error('导航配置不存在')
  return createNavProfile(db, userId, { name: `${current.name} 副本`, config: current.config })
}
