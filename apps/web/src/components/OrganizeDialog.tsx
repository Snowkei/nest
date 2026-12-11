import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FolderPlus, Sparkles, WandSparkles } from 'lucide-react'
import type { Collection } from '@nest/core'
import { api } from '../lib/api'
import { invalidateAll } from '../lib/queries'
import { Badge, Button, CheckRow, Modal, Spinner, useToast } from './ui'

interface Cluster {
  key: string
  kind: 'tag' | 'domain'
  label: string
  icon: string
  count: number
  bookmarkIds: string[]
  sampleTitles: string[]
  existingCollectionId: string | null
}

export function OrganizeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [scope, setScope] = useState<'ungrouped' | 'all'>('ungrouped')
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  const [scanned, setScanned] = useState(0)

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setClusters([])
    setPicked({})
    setNames({})
    api
      .organizePreview({ scope })
      .then((result) => {
        if (!alive) return
        setClusters(result.clusters)
        setScanned(result.scanned)
        const next: Record<string, boolean> = {}
        const nameMap: Record<string, string> = {}
        for (const cluster of result.clusters) {
          next[cluster.key] = true
          nameMap[cluster.key] = cluster.label
        }
        setPicked(next)
        setNames(nameMap)
      })
      .catch((error) => toast((error as Error).message || '生成建议失败', 'error'))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [open, scope, toast])

  const chosen = useMemo(() => clusters.filter((cluster) => picked[cluster.key]), [clusters, picked])

  const apply = async () => {
    if (!chosen.length) return
    setApplying(true)
    try {
      const result = await api.organizeApply(
        chosen.map((cluster) => ({
          name: names[cluster.key] || cluster.label,
          icon: cluster.icon,
          bookmarkIds: cluster.bookmarkIds,
          existingCollectionId: cluster.existingCollectionId,
        })),
      )
      await invalidateAll(qc)
      toast(`整理完成：新建 ${result.created} 个分组，收进 ${result.moved} 个收藏`)
      onClose()
    } catch (error) {
      toast((error as Error).message || '整理失败', 'error')
    } finally {
      setApplying(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="智能整理" description="按标签和域名帮你拟好分组，勾选后一键归档" width="max-w-2xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-line bg-paper p-0.5">
            {(
              [
                { key: 'ungrouped', label: '只整理未分组' },
                { key: 'all', label: '全部收藏' },
              ] as const
            ).map((option) => (
              <button
                key={option.key}
                onClick={() => setScope(option.key)}
                className={`rounded-[10px] px-3 py-1.5 text-[12px] transition ${
                  scope === option.key ? 'bg-surface font-medium text-ink shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="text-[11.5px] text-muted">扫描了 {scanned} 个收藏</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted">
            <Spinner className="h-4 w-4" /> 正在寻找合适的归类…
          </div>
        ) : clusters.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
            <Sparkles className="mx-auto h-6 w-6 text-muted/50" />
            <p className="mt-3 text-[13px] font-medium">暂时没有可以自动归类的收藏</p>
            <p className="mt-1 text-[11.5px] text-muted">给收藏打上标签，再来试试。</p>
          </div>
        ) : (
          <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
            {clusters.map((cluster) => (
              <div key={cluster.key} className="rounded-2xl border border-line bg-surface p-3">
                <CheckRow checked={Boolean(picked[cluster.key])} onChange={(next) => setPicked((prev) => ({ ...prev, [cluster.key]: next }))}>
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="text-[16px] leading-none">{cluster.icon}</span>
                    <input
                      value={names[cluster.key] ?? cluster.label}
                      onChange={(event) => setNames((prev) => ({ ...prev, [cluster.key]: event.target.value }))}
                      className="h-8 min-w-0 max-w-[220px] rounded-lg border border-transparent bg-transparent px-1.5 text-[13px] font-medium focus:border-line focus:bg-paper"
                    />
                    <Badge tone={cluster.kind === 'tag' ? 'green' : 'neutral'}>{cluster.kind === 'tag' ? '按标签' : '按域名'}</Badge>
                    <span className="text-[11px] text-muted">{cluster.count} 个</span>
                    {cluster.existingCollectionId ? <span className="text-[10.5px] text-accent">并入已有分组</span> : null}
                  </div>
                </CheckRow>
                <p className="mt-1 truncate pl-7 text-[11px] text-muted/70">{cluster.sampleTitles.join(' · ')}</p>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line pt-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <FolderPlus className="h-3.5 w-3.5" /> 选中的收藏会移动进对应分组
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" disabled={!chosen.length || applying} onClick={apply}>
              <WandSparkles className="h-4 w-4" />
              {applying ? '整理中…' : `整理 ${chosen.reduce((sum, item) => sum + item.count, 0)} 个`}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
