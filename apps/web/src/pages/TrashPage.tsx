import { useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import type { Bookmark } from '@nest/core'
import { Favicon } from '../components/BookmarkCard'
import { Button, EmptyState, Spinner, useToast } from '../components/ui'
import { api } from '../lib/api'
import { formatDate, hostOf } from '../lib/format'
import { invalidateAll, useBookmarks } from '../lib/queries'
import { useQueryClient } from '@tanstack/react-query'

export function TrashPage() {
  const { data, isLoading } = useBookmarks({ trash: true, pageSize: 100 })
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)

  const restore = async (bookmark: Bookmark) => {
    setBusy(bookmark.id)
    try {
      await api.restoreBookmark(bookmark.id)
      await invalidateAll(qc)
      toast('已从回收站找回')
    } catch (error) {
      toast((error as Error).message || '恢复失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const purge = async (bookmark: Bookmark) => {
    if (!window.confirm(`彻底删除「${bookmark.title || bookmark.domain}」？此操作无法撤销。`)) return
    setBusy(bookmark.id)
    try {
      await api.deleteBookmark(bookmark.id, true)
      await invalidateAll(qc)
      toast('已彻底删除')
    } catch (error) {
      toast((error as Error).message || '删除失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const items = data?.items ?? []

  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-display text-[27px] tracking-tight">回收站</h1>
        <p className="mt-1 text-[12.5px] text-muted">删掉的收藏会先在这里待一会儿，随时可以捞回来。</p>
      </header>

      {isLoading ? (
        <div className="flex h-60 items-center justify-center"><Spinner /></div>
      ) : items.length === 0 ? (
        <EmptyState title="回收站是空的" description="被删掉的收藏会出现在这里，可以恢复或彻底清除。" />
      ) : (
        <div className="divide-y divide-line/60 rounded-2xl border border-line bg-surface">
          {items.map((bookmark) => (
            <div key={bookmark.id} className="flex items-center gap-3 px-4 py-3">
              <Favicon bookmark={bookmark} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{bookmark.title || bookmark.domain}</div>
                <div className="truncate text-[11.5px] text-muted">
                  {hostOf(bookmark.url)} · 删除于 {formatDate(bookmark.deletedAt)}
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => restore(bookmark)} disabled={busy === bookmark.id}>
                <RotateCcw className="h-3.5 w-3.5" /> 恢复
              </Button>
              <Button size="sm" variant="ghost" className="text-muted hover:text-red-500" onClick={() => purge(bookmark)} disabled={busy === bookmark.id}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
