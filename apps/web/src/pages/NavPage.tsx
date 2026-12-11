import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  FolderPlus,
  Layers,
  Pin,
  Plus,
  Search,
  Sparkles,
  Star,
  Tag,
} from 'lucide-react'
import type { Bookmark, Collection } from '@nest/core'
import { buildTree, evaluateRules, flattenTree } from '@nest/core'
import { BookmarkCard, Favicon } from '../components/BookmarkCard'
import { BookmarkEditor } from '../components/BookmarkEditor'
import { CollectionEditor } from '../components/CollectionEditor'
import { Badge, Button, EmptyState, Spinner, useToast } from '../components/ui'
import { api } from '../lib/api'
import { accountLabel, accountState, cn, greeting, hostOf, longDate } from '../lib/format'
import { useBookmarks, useCollections, useDeleteBookmark, useStats, invalidateAll } from '../lib/queries'
import { useQueryClient } from '@tanstack/react-query'

export function NavPage() {
  const { data: collections, isLoading: loadingCollections } = useCollections()
  const { data: page, isLoading } = useBookmarks({ pageSize: 200, sort: 'manual' })
  const { data: stats } = useStats()
  const qc = useQueryClient()
  const toast = useToast()
  const del = useDeleteBookmark()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Bookmark | null>(null)
  const [creating, setCreating] = useState(false)
  const [collectionEditor, setCollectionEditor] = useState(false)

  const bookmarks = page?.items ?? []
  const folders = useMemo(
    () => (collections?.items ?? []).filter((c) => c.kind !== 'smart' && !c.deletedAt),
    [collections],
  )
  const smartFolders = useMemo(
    () => (collections?.items ?? []).filter((c) => c.kind === 'smart' && !c.deletedAt),
    [collections],
  )
  const tree = useMemo(() => flattenTree(buildTree(folders)), [folders])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return bookmarks
    return bookmarks.filter((bookmark) =>
      [bookmark.title, bookmark.url, bookmark.domain, ...bookmark.tags].some((value) =>
        value.toLowerCase().includes(needle),
      ),
    )
  }, [bookmarks, query])

  const pinned = filtered.filter((bookmark) => bookmark.pinned)
  const byCollection = useMemo(() => {
    const map = new Map<string, Bookmark[]>()
    for (const bookmark of filtered) {
      const key = bookmark.collectionId ?? ''
      const list = map.get(key) ?? []
      list.push(bookmark)
      map.set(key, list)
    }
    return map
  }, [filtered])

  const smartLists = useMemo(() => {
    return smartFolders
      .map((collection) => ({
        collection,
        items: filtered.filter((bookmark) => {
          try {
            return evaluateRules(bookmark, collection.rules as never)
          } catch {
            return false
          }
        }),
      }))
      .filter((entry) => entry.items.length > 0)
  }, [smartFolders, filtered])

  const ungrouped = byCollection.get('') ?? []

  const radar = useMemo(() => {
    return bookmarks
      .filter((bookmark) => bookmark.account)
      .map((bookmark) => ({ bookmark, state: accountState(bookmark.account), left: accountLabel(bookmark.account) }))
      .filter((entry) => entry.state === 'expired' || entry.state === 'expiring' || entry.state === 'lifetime')
      .slice(0, 6)
  }, [bookmarks])

  const recent = useMemo(
    () => [...bookmarks].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8),
    [bookmarks],
  )

  const createSample = async () => {
    try {
      const samples = [
        { name: '工具箱', icon: '🧰', description: '每天都会用到的网站' },
        { name: '设计灵感', icon: '🎨', description: '配色、排版与界面参考' },
        { name: '阅读清单', icon: '📚', description: '值得慢慢读的长文与博客' },
      ]
      for (const sample of samples) await api.createCollection(sample)
      await invalidateAll(qc)
      toast('已经为你建好三个示例分组')
    } catch (error) {
      toast((error as Error).message || '创建失败', 'error')
    }
  }

  const loading = isLoading || loadingCollections

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Spinner className="h-5 w-5" />
      </div>
    )
  }

  if (bookmarks.length === 0) {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="mb-8 pt-6">
          <p className="text-[12px] uppercase tracking-[0.2em] text-muted">{longDate()}</p>
          <h1 className="mt-2 font-display text-[30px] tracking-tight">{greeting()}，这里还空着</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
            收下第一个网站，或者把浏览器里的书签一次性搬进来。之后这里会成为你每天出发的地方。
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <button onClick={() => setCreating(true)} className="card group p-5 text-left transition hover:-translate-y-0.5 hover:shadow-lift">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent"><Plus className="h-5 w-5" /></div>
            <div className="mt-4 text-[14px] font-medium">收藏一个网址</div>
            <p className="mt-1 text-[12px] text-muted">手动添加，自动抓取图标</p>
          </button>
          <Link to="/settings?tab=data" className="card group p-5 transition hover:-translate-y-0.5 hover:shadow-lift">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent"><Layers className="h-5 w-5" /></div>
            <div className="mt-4 text-[14px] font-medium">导入浏览器书签</div>
            <p className="mt-1 text-[12px] text-muted">支持 Chrome / Edge / Safari 导出的 HTML</p>
          </Link>
          <button onClick={createSample} className="card group p-5 text-left transition hover:-translate-y-0.5 hover:shadow-lift">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent"><Sparkles className="h-5 w-5" /></div>
            <div className="mt-4 text-[14px] font-medium">先建几个分组</div>
            <p className="mt-1 text-[12px] text-muted">工具箱 / 设计灵感 / 阅读清单</p>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-5 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11.5px] uppercase tracking-[0.18em] text-muted">{longDate()}</p>
          <h1 className="mt-1.5 font-display text-[30px] leading-tight tracking-tight sm:text-[34px]">
            {greeting()}，{query ? `在找「${query}」` : '今天从哪里出发？'}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="在这个页面里筛选…"
              className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[12.5px] placeholder:text-muted/60 focus:border-accent/50"
            />
          </div>
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> 收藏
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat icon={<Star className="h-4 w-4" />} label="收藏" value={stats?.bookmarks ?? bookmarks.length} hint={`${stats?.pinned ?? pinned.length} 个置顶`} />
        <Stat icon={<FolderPlus className="h-4 w-4" />} label="分组" value={stats?.collections ?? folders.length} hint={smartFolders.length ? `含 ${smartFolders.length} 个智能分组` : '手动整理'} />
        <Stat icon={<CalendarClock className="h-4 w-4" />} label="30 天内到期" value={stats?.expiring ?? 0} hint="会员提醒" tone={stats?.expiring ? 'warn' : undefined} />
        <Stat icon={<Tag className="h-4 w-4" />} label="标签" value={stats?.tags ?? 0} hint="自由组合" />
      </div>

      {pinned.length ? (
        <Section title="置顶" icon={<Pin className="h-4 w-4" />} hint="每天最先看到的地方">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {pinned.map((bookmark) => (
              <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
            ))}
          </div>
        </Section>
      ) : null}

      {radar.length ? (
        <Section title="会员雷达" icon={<CalendarClock className="h-4 w-4" />} hint="到账与到期，一眼看清" action={{ label: '全部书签', to: '/library?account=expiring' }}>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {radar.map(({ bookmark, state, left }) => (
              <Link
                key={bookmark.id}
                to={`/library?q=${encodeURIComponent(bookmark.title)}`}
                className="group flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 transition hover:border-accent/30 hover:shadow-soft"
              >
                <Favicon bookmark={bookmark} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{bookmark.title || bookmark.domain}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                    <span className="truncate">{bookmark.account?.username || hostOf(bookmark.url)}</span>
                    {bookmark.account?.startedAt ? <span className="shrink-0">· 到账 {bookmark.account.startedAt.slice(5)}</span> : null}
                  </div>
                </div>
                <Badge tone={state === 'expired' ? 'red' : state === 'lifetime' ? 'violet' : 'amber'}>{left}</Badge>
                <ChevronRight className="h-3.5 w-3.5 text-muted/40 transition group-hover:translate-x-0.5" />
              </Link>
            ))}
          </div>
        </Section>
      ) : null}

      {tree.map((node) => {
        const items = byCollection.get(node.id) ?? []
        if (!items.length) return null
        return (
          <Section
            key={node.id}
            title={node.name}
            icon={<span className="text-[15px] leading-none">{node.icon ?? '🗂️'}</span>}
            hint={node.description || undefined}
            action={{ label: '查看全部', to: `/library?collection=${node.id}` }}
          >
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {items.slice(0, 8).map((bookmark) => (
                <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
              ))}
              {items.length > 8 ? (
                <Link
                  to={`/library?collection=${node.id}`}
                  className="flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-line text-[12px] text-muted transition hover:border-accent/40 hover:text-accent"
                >
                  <ArrowUpRight className="h-4 w-4" />
                  还有 {items.length - 8} 个
                </Link>
              ) : null}
            </div>
          </Section>
        )
      })}

      {smartLists.map(({ collection, items }) => (
        <Section
          key={collection.id}
          title={collection.name}
          icon={<Sparkles className="h-4 w-4 text-accent" />}
          hint="智能分组 · 自动收录"
          action={{ label: '查看全部', to: `/library?collection=${collection.id}` }}
        >
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {items.slice(0, 4).map((bookmark) => (
              <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
            ))}
          </div>
        </Section>
      ))}

      {ungrouped.length ? (
        <Section title="未分组" icon={<Layers className="h-4 w-4" />} hint="还没找到归宿的收藏" action={{ label: '整理', to: '/library' }}>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {ungrouped.slice(0, 8).map((bookmark) => (
              <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
            ))}
          </div>
        </Section>
      ) : null}

      <Section title="最近收藏" icon={<Sparkles className="h-4 w-4" />} hint="刚刚收进来的地方" action={{ label: '书签库', to: '/library' }}>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {recent.map((bookmark) => (
            <BookmarkCard
              key={bookmark.id}
              bookmark={bookmark}
              view="list"
              onEdit={setEditing}
              onDelete={(item) => del.mutate({ id: item.id })}
            />
          ))}
        </div>
      </Section>

      <footer className="flex flex-col items-center gap-3 border-t border-line/60 pb-4 pt-8 text-center">
        <img src="/logo.svg" alt="" className="h-7 w-7 rounded-lg opacity-60" />
        <p className="text-[11px] text-muted/60">
          Nest · 把喜欢的网站，收进一个巢。数据属于你。
        </p>
      </footer>

      <BookmarkEditor open={creating} onClose={() => setCreating(false)} initialUrl="" />
      <BookmarkEditor open={Boolean(editing)} bookmark={editing} onClose={() => setEditing(null)} />
      <CollectionEditor open={collectionEditor} onClose={() => setCollectionEditor(false)} />
    </div>
  )
}

function Stat({ icon, label, value, hint, tone }: { icon: React.ReactNode; label: string; value: number; hint?: string; tone?: 'warn' }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-[11px] text-muted">
        <span className={cn('text-accent', tone === 'warn' && 'text-warm')}>{icon}</span>
        {label}
      </div>
      <div className={cn('mt-1.5 font-display text-[22px] leading-none tracking-tight', tone === 'warn' && 'text-warm')}>{value}</div>
      {hint ? <div className="mt-1 text-[10.5px] text-muted/70">{hint}</div> : null}
    </div>
  )
}

function Section({
  title,
  icon,
  hint,
  action,
  children,
}: {
  title: string
  icon: React.ReactNode
  hint?: string
  action?: { label: string; to: string }
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-soft/70 text-accent">{icon}</span>
          <h2 className="truncate font-display text-[17px] font-medium tracking-tight">{title}</h2>
          {hint ? <span className="hidden truncate text-[11px] text-muted/70 sm:inline">· {hint}</span> : null}
        </div>
        {action ? (
          <Link to={action.to} className="flex shrink-0 items-center gap-0.5 text-[11.5px] text-muted transition hover:text-accent">
            {action.label}
            <ChevronRight className="h-3 w-3" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

function Tile({ bookmark, onEdit }: { bookmark: Bookmark; onEdit: () => void }) {
  const state = accountState(bookmark.account)
  const label = accountLabel(bookmark.account)
  const open = () => {
    window.open(bookmark.url, '_blank', 'noopener,noreferrer')
    void fetch(`/api/bookmarks/${bookmark.id}/visit`, { method: 'POST', credentials: 'include' }).catch(() => undefined)
  }
  return (
    <div className="group relative flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 transition hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-soft">
      <button onClick={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Favicon bookmark={bookmark} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium">{bookmark.title || bookmark.domain}</span>
            {bookmark.pinned ? <Pin className="h-3 w-3 shrink-0 rotate-45 text-amber-500" /> : null}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
            <span className="truncate">{hostOf(bookmark.url)}</span>
            {bookmark.account ? (
              <span
                className={cn(
                  'shrink-0 rounded px-1 py-0.5 text-[9.5px]',
                  state === 'expired'
                    ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                    : state === 'expiring'
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                      : state === 'lifetime'
                        ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                )}
              >
                {label}
              </span>
            ) : null}
          </div>
        </div>
      </button>
      <button
        onClick={onEdit}
        className="absolute right-1.5 top-1.5 rounded-md p-1 text-muted opacity-0 transition hover:bg-ink/[0.05] group-hover:opacity-100"
        aria-label="编辑"
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
