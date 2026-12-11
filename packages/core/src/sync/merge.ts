/**
 * 同步合并：以记录为单位的 Last-Write-Wins，墓碑（deletedAt）参与比较，
 * 因此「在一端删除」也能传播到另一端；时间戳相同则本地优先（避免抖动）。
 */

export interface SyncRecord {
  id: string
  updatedAt: string
  deletedAt?: string | null
}

export interface MergeConflict<T extends SyncRecord = SyncRecord> {
  id: string
  local: T
  remote: T
  winner: 'local' | 'remote'
}

export interface MergeResult<T extends SyncRecord = SyncRecord> {
  merged: T[]
  conflicts: MergeConflict<T>[]
  stats: {
    addedFromRemote: number
    updatedFromRemote: number
    keptLocal: number
    tombstoned: number
  }
}

const time = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

function sameContent(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

export function mergeRecords<T extends SyncRecord>(
  local: readonly T[],
  remote: readonly T[],
): MergeResult<T> {
  const localMap = new Map(local.map((r) => [r.id, r]))
  const remoteMap = new Map(remote.map((r) => [r.id, r]))
  const ids = new Set<string>([...localMap.keys(), ...remoteMap.keys()])
  const merged: T[] = []
  const conflicts: MergeConflict<T>[] = []
  const stats = { addedFromRemote: 0, updatedFromRemote: 0, keptLocal: 0, tombstoned: 0 }

  for (const id of ids) {
    const l = localMap.get(id)
    const r = remoteMap.get(id)
    if (l && !r) {
      merged.push(l)
      if (l.deletedAt) stats.tombstoned++
      continue
    }
    if (!l && r) {
      merged.push(r)
      if (r.deletedAt) stats.tombstoned++
      else stats.addedFromRemote++
      continue
    }
    if (!l || !r) continue

    const lt = time(l.updatedAt)
    const rt = time(r.updatedAt)
    const remoteWins = rt > lt
    const winner = remoteWins ? r : l
    merged.push(winner)
    if (winner.deletedAt) stats.tombstoned++
    if (remoteWins) stats.updatedFromRemote++
    else stats.keptLocal++
    if (!sameContent(l, r)) {
      conflicts.push({ id, local: l, remote: r, winner: remoteWins ? 'remote' : 'local' })
    }
  }

  merged.sort((a, b) => a.id.localeCompare(b.id))
  return { merged, conflicts, stats }
}

/** 清理超过保留期的墓碑，避免同步文件无限膨胀。 */
export function pruneTombstones<T extends SyncRecord>(
  records: readonly T[],
  retentionDays = 60,
  now = new Date(),
): T[] {
  const cutoff = now.getTime() - retentionDays * 86_400_000
  return records.filter((r) => !r.deletedAt || time(r.updatedAt) >= cutoff)
}

/** 同步配置这类单例也走 LWW。 */
export function mergeByUpdatedAt<T extends { updatedAt?: string }>(local: T, remote: T | null): T {
  if (!remote) return local
  const lt = time(local.updatedAt)
  const rt = time(remote.updatedAt)
  return rt > lt ? remote : local
}
