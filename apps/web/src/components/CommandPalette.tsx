import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Compass, CornerDownLeft, Library, Plus, Search, Settings, Trash2 } from 'lucide-react'
import type { Bookmark } from '@nest/core'
import { api } from '../lib/api'
import { hostOf, useDebounced } from '../lib/hooks'
import { Favicon } from './BookmarkCard'
import { cn } from '../lib/format'
import { Spinner } from './ui'

interface Action {
  id: string
  label: string
  hint?: string
  icon: React.ReactNode
  run: () => void
}

export function CommandPalette({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd?: () => void }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const debounced = useDebounced(query, 180)
  const [results, setResults] = useState<Bookmark[]>([])
  const [loading, setLoading] = useState(false)
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setIndex(0)
    setResults([])
    const timer = setTimeout(() => inputRef.current?.focus(), 30)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    api
      .listBookmarks(debounced.trim() ? { q: debounced.trim(), pageSize: 8 } : { sort: 'recent', pageSize: 6 })
      .then((page) => {
        if (!cancelled) setResults(page.items)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [debounced, open])

  const go = (path: string) => {
    onClose()
    navigate(path)
  }

  const actions = useMemo<Action[]>(() => {
    const base: Action[] = [
      { id: 'add', label: '收藏新网址', hint: '把当前页面或网址收进巢里', icon: <Plus className="h-4 w-4" />, run: () => { if (onAdd) onAdd(); else { onClose(); go('/library') } } },
      { id: 'nav', label: '打开导航页', hint: '常去的网站与会员状态', icon: <Compass className="h-4 w-4" />, run: () => go('/') },
      { id: 'library', label: '打开收藏夹', hint: '全部收藏与分组', icon: <Library className="h-4 w-4" />, run: () => go('/library') },
      { id: 'trash', label: '回收站', hint: '找回误删的收藏', icon: <Trash2 className="h-4 w-4" />, run: () => go('/trash') },
      { id: 'settings', label: '设置与同步', hint: '外观、云同步、导入导出', icon: <Settings className="h-4 w-4" />, run: () => go('/settings') },
    ]
    const q = query.trim().toLowerCase()
    if (!q) return base.slice(0, 3)
    return base.filter((action) => action.label.toLowerCase().includes(q) || action.hint?.toLowerCase().includes(q))
  }, [query, onAdd]) // eslint-disable-line react-hooks/exhaustive-deps

  const rows = [
    ...actions.map((action) => ({ type: 'action' as const, action })),
    ...results.map((bookmark) => ({ type: 'bookmark' as const, bookmark })),
  ]

  const total = rows.length

  useEffect(() => {
    if (index >= total) setIndex(Math.max(0, total - 1))
  }, [total, index])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (row: (typeof rows)[number] | undefined) => {
    if (!row) return
    if (row.type === 'action') row.action.run()
    else {
      window.open(row.bookmark.url, '_blank', 'noopener,noreferrer')
      onClose()
    }
  }

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-ink/25 px-4 pt-[12vh] backdrop-blur-[3px]" onMouseDown={onClose}>
      <div
        className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex h-12 items-center gap-2 border-b border-line px-4">
          <Search className="h-4 w-4 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setIndex((i) => Math.min(i + 1, total - 1))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setIndex((i) => Math.max(i - 1, 0))
              } else if (event.key === 'Enter') {
                event.preventDefault()
                choose(rows[index])
              } else if (event.key === 'Escape') {
                onClose()
              }
            }}
            placeholder="搜索收藏、分组或执行命令…"
            className="h-full flex-1 bg-transparent text-[14px] placeholder:text-muted/60"
          />
          {loading ? <Spinner className="h-4 w-4" /> : <kbd className="rounded-md border border-line px-1.5 py-0.5 text-[10px] text-muted">ESC</kbd>}
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {rows.length === 0 ? (
            <p className="px-3 py-8 text-center text-[12.5px] text-muted">没有找到「{query}」</p>
          ) : (
            rows.map((row, i) => (
              <div
                key={row.type === 'action' ? `a-${row.action.id}` : row.bookmark.id}
                data-row={i}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(row)}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition',
                  i === index ? 'bg-accent-soft/70' : 'hover:bg-ink/[0.03] dark:hover:bg-white/[0.04]',
                )}
              >
                {row.type === 'action' ? (
                  <>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-muted ring-1 ring-line">{row.action.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{row.action.label}</div>
                      {row.action.hint ? <div className="truncate text-[11px] text-muted">{row.action.hint}</div> : null}
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-muted/50" />
                  </>
                ) : (
                  <>
                    <Favicon bookmark={row.bookmark} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{row.bookmark.title || hostOf(row.bookmark.url)}</div>
                      <div className="truncate text-[11px] text-muted">{hostOf(row.bookmark.url)}</div>
                    </div>
                    {row.bookmark.tags.slice(0, 2).map((tag) => (
                      <span key={tag} className="rounded bg-ink/[0.04] px-1.5 py-0.5 text-[10px] text-muted dark:bg-white/[0.06]">#{tag}</span>
                    ))}
                  </>
                )}
                {i === index ? <CornerDownLeft className="h-3.5 w-3.5 text-muted/50" /> : null}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[10.5px] text-muted">
          <span>↑↓ 选择 · ↵ 打开</span>
          <span>Nest 快速跳转</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
