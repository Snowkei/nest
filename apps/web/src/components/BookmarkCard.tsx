import { useMemo, useState } from 'react'
import {
  CalendarClock,
  Copy,
  ExternalLink,
  Lock,
  MoreHorizontal,
  Pencil,
  Star,
  Trash2,
  UserRound,
} from 'lucide-react'
import type { Bookmark } from '@nest/core'
import { cn, accountLabel, accountState, formatMoney, hostOf, relativeTime, CYCLE_LABEL } from '../lib/format'
import { useToast } from './ui'
import { IconButton, MenuItem, MenuList, Badge } from './ui'

export function Favicon({ bookmark, size = 'md' }: { bookmark: Bookmark; size?: 'sm' | 'md' | 'lg' }) {
  const [failed, setFailed] = useState(false)
  const letter = (hostOf(bookmark.url)[0] || '?').toUpperCase()
  const src = !failed ? (bookmark.iconHash ? `/api/icons/${bookmark.iconHash}` : bookmark.iconUrl || null) : null
  const dimensions = size === 'lg' ? 'h-12 w-12 rounded-2xl text-lg' : size === 'sm' ? 'h-7 w-7 rounded-lg text-[11px]' : 'h-10 w-10 rounded-xl text-sm'
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden border border-line/70 bg-[#f6f3ec] font-display font-semibold text-accent shadow-sm dark:bg-[#ece8df]',
        dimensions,
      )}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className="h-[62%] w-[62%] object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{letter}</span>
      )}
    </div>
  )
}

export function AccountChip({ bookmark }: { bookmark: Bookmark }) {
  if (!bookmark.account) return null
  const state = accountState(bookmark.account)
  const label = accountLabel(bookmark.account)
  const tone = state === 'expired' ? 'red' : state === 'expiring' ? 'amber' : state === 'lifetime' ? 'violet' : 'green'
  return (
    <Badge tone={tone} className="gap-1">
      <CalendarClock className="h-3 w-3" />
      {label}
      {bookmark.account.plan ? <span className="opacity-70">· {bookmark.account.plan}</span> : null}
    </Badge>
  )
}

export function BookmarkCard({
  bookmark,
  view = 'grid',
  onEdit,
  onDelete,
  onTagClick,
  onPin,
}: {
  bookmark: Bookmark
  view?: 'grid' | 'list'
  onEdit: (bookmark: Bookmark) => void
  onDelete: (bookmark: Bookmark) => void
  onTagClick?: (tag: string) => void
  onPin?: (bookmark: Bookmark, pinned: boolean) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const toast = useToast()
  const money = useMemo(
    () => formatMoney(bookmark.account?.amount ?? null, bookmark.account?.currency ?? 'CNY'),
    [bookmark.account],
  )

  const open = () => {
    window.open(bookmark.url, '_blank', 'noopener,noreferrer')
    void fetch(`/api/bookmarks/${bookmark.id}/visit`, { method: 'POST', credentials: 'include' }).catch(() => undefined)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bookmark.url)
      toast('链接已复制')
    } catch {
      toast('复制失败', 'error')
    }
    setMenuOpen(false)
  }

  if (view === 'list') {
    return (
      <div className="group relative flex items-center gap-4 rounded-2xl border border-transparent px-3 py-2.5 transition hover:border-line hover:bg-surface">
        <button onClick={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Favicon bookmark={bookmark} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[14px] font-medium">{bookmark.title || bookmark.domain}</span>
              {bookmark.hasPassword ? <Lock className="h-3 w-3 shrink-0 text-muted" /> : null}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
              <span className="truncate">{hostOf(bookmark.url)}</span>
              {bookmark.account ? <span className="truncate opacity-80">· {bookmark.account.username || bookmark.account.plan}</span> : null}
            </div>
          </div>
          <div className="hidden items-center gap-1.5 md:flex">
            {bookmark.tags.slice(0, 3).map((tag) => (
              <button
                key={tag}
                onClick={(event) => {
                  event.stopPropagation()
                  onTagClick?.(tag)
                }}
                className="rounded-md bg-ink/[0.04] px-1.5 py-0.5 text-[11px] text-muted hover:text-ink dark:bg-white/[0.06]"
              >
                #{tag}
              </button>
            ))}
          </div>
          <AccountChip bookmark={bookmark} />
        </button>
        <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
          <IconButton label="编辑" onMouseDown={(e) => e.stopPropagation()} onClick={() => onEdit(bookmark)}>
            <Pencil className="h-4 w-4" />
          </IconButton>
          <div className="relative">
            <IconButton label="更多" onClick={() => setMenuOpen((v) => !v)}>
              <MoreHorizontal className="h-4 w-4" />
            </IconButton>
            {menuOpen ? (
              <MenuList onClose={() => setMenuOpen(false)} className="right-0 top-10">
                <MenuItem icon={<ExternalLink className="h-4 w-4" />} onClick={open}>
                  打开网站
                </MenuItem>
                <MenuItem icon={<Copy className="h-4 w-4" />} onClick={copy}>
                  复制链接
                </MenuItem>
                <MenuItem icon={<Star className="h-4 w-4" />} onClick={() => { onPin?.(bookmark, !bookmark.pinned); setMenuOpen(false) }}>
                  {bookmark.pinned ? '取消置顶' : '置顶'}
                </MenuItem>
                <MenuItem danger icon={<Trash2 className="h-4 w-4" />} onClick={() => { onDelete(bookmark); setMenuOpen(false) }}>
                  移到回收站
                </MenuItem>
              </MenuList>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="group relative flex flex-col rounded-2xl border border-line bg-surface p-4 transition duration-200 hover:-translate-y-0.5 hover:border-line hover:shadow-lift">
      <div className="flex items-start gap-3">
        <button onClick={open} aria-label={bookmark.title} className="shrink-0">
          <Favicon bookmark={bookmark} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-1">
            <button onClick={open} className="min-w-0 text-left">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[14px] font-medium leading-snug">{bookmark.title || bookmark.domain}</span>
                {bookmark.hasPassword ? <Lock className="h-3 w-3 shrink-0 text-muted" /> : null}
              </div>
              <div className="mt-0.5 truncate text-[12px] text-muted">{hostOf(bookmark.url)}</div>
            </button>
            <div className="relative -mr-1 -mt-1 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
              {onPin ? (
                <IconButton
                  label={bookmark.pinned ? '取消置顶' : '置顶'}
                  onClick={() => onPin(bookmark, !bookmark.pinned)}
                  className={bookmark.pinned ? 'text-amber-500 opacity-100' : ''}
                >
                  <Star className={cn('h-4 w-4', bookmark.pinned && 'fill-current')} />
                </IconButton>
              ) : null}
              <IconButton label="更多" onClick={() => setMenuOpen((v) => !v)}>
                <MoreHorizontal className="h-4 w-4" />
              </IconButton>
            </div>
          </div>
        </div>
      </div>

      {bookmark.description ? (
        <p className="mt-3 line-clamp-2 text-[12.5px] leading-relaxed text-muted">{bookmark.description}</p>
      ) : null}

      {bookmark.tags.length ? (
        <div className="mt-3 flex flex-wrap gap-1">
          {bookmark.tags.slice(0, 4).map((tag) => (
            <button
              key={tag}
              onClick={() => onTagClick?.(tag)}
              className="rounded-md bg-ink/[0.04] px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-accent-soft hover:text-accent dark:bg-white/[0.06]"
            >
              #{tag}
            </button>
          ))}
        </div>
      ) : null}

      {bookmark.account ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ink/[0.025] px-2.5 py-2 dark:bg-white/[0.03]">
          {bookmark.account.username ? (
            <span className="flex items-center gap-1 truncate text-[11.5px] text-muted">
              <UserRound className="h-3 w-3" /> {bookmark.account.username}
            </span>
          ) : null}
          <AccountChip bookmark={bookmark} />
          {money ? (
            <span className="text-[11px] text-muted/80">
              {money}
              {bookmark.account.cycle ? ` / ${CYCLE_LABEL[bookmark.account.cycle] ?? ''}` : ''}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-muted/70">
        <span>{bookmark.updatedAt ? `更新于 ${relativeTime(bookmark.updatedAt)}` : ''}</span>
        {bookmark.visitCount ? <span>访问 {bookmark.visitCount}</span> : null}
      </div>

      {menuOpen ? (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
          <div className="absolute right-3 top-12 z-40">
            <MenuList onClose={() => setMenuOpen(false)}>
              <MenuItem icon={<ExternalLink className="h-4 w-4" />} onClick={open}>打开网站</MenuItem>
              <MenuItem icon={<Copy className="h-4 w-4" />} onClick={copy}>复制链接</MenuItem>
              <MenuItem icon={<Pencil className="h-4 w-4" />} onClick={() => { onEdit(bookmark); setMenuOpen(false) }}>编辑信息</MenuItem>
              <MenuItem danger icon={<Trash2 className="h-4 w-4" />} onClick={() => { onDelete(bookmark); setMenuOpen(false) }}>移到回收站</MenuItem>
            </MenuList>
          </div>
        </>
      ) : null}
    </div>
  )
}
