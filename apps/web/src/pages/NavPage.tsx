import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Layers,
  Pin,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Star,
  Tag,
  WandSparkles,
} from 'lucide-react'
import type { Bookmark, Collection, NavProfileConfig } from '@nest/core'
import { buildTree, descendantIds, evaluateRules, flattenTree } from '@nest/core'
import { BookmarkCard, Favicon } from '../components/BookmarkCard'
import { BookmarkEditor } from '../components/BookmarkEditor'
import { OrganizeDialog } from '../components/OrganizeDialog'
import { Badge, Button, Spinner, useToast } from '../components/ui'
import { api } from '../lib/api'
import { accountLabel, accountState, cn, greeting, hostOf, longDate } from '../lib/format'
import { useCollections, useDeleteBookmark, useNavBookmarks, useNavProfiles, useStats, invalidateAll } from '../lib/queries'
import { useNav } from '../store/nav'
import { useQueryClient } from '@tanstack/react-query'

const FALLBACK: NavProfileConfig = {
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

const COLUMNS: Record<number, string> = {
  2: 'sm:grid-cols-2 lg:grid-cols-2',
  3: 'sm:grid-cols-2 lg:grid-cols-3',
  4: 'sm:grid-cols-3 lg:grid-cols-4',
}

export function NavPage() {
  const { data: collections, isLoading: loadingCollections } = useCollections()
  const { data: allBookmarks, isLoading } = useNavBookmarks()
  const { data: stats } = useStats()
  const { data: profiles } = useNavProfiles()
  const qc = useQueryClient()
  const toast = useToast()
  const del = useDeleteBookmark()
  const activeId = useNav((s) => s.activeProfileId)
  const setActive = useNav((s) => s.setActiveProfile)
  const toggleSection = useNav((s) => s.toggleSection)
  const collapsedSections = useNav((s) => s.collapsedSections)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Bookmark | null>(null)
  const [creating, setCreating] = useState(false)
  const [organizing, setOrganizing] = useState(false)

  const activeProfile = useMemo(
    () => profiles?.find((profile) => profile.id === activeId) ?? profiles?.[0] ?? null,
    [profiles, activeId],
  )
  const config = activeProfile?.config ?? FALLBACK

  const bookmarks = allBookmarks ?? []
  const folders = useMemo(
    () => (collections?.items ?? []).filter((c) => c.kind !== 'smart' && !c.deletedAt),
    [collections],
  )
  const smartFolders = useMemo(
    () => (collections?.items ?? []).filter((c) => c.kind === 'smart' && !c.deletedAt),
    [collections],
  )
  const tree = useMemo(() => {
    if (!config.groups.length) return flattenTree(buildTree(folders))
    const keep = new Set<string>()
    for (const id of config.groups) {
      keep.add(id)
      for (const child of descendantIds(folders, id)) keep.add(child)
    }
    const visible = folders.filter((c) => keep.has(c.id))
    const ids = new Set(visible.map((c) => c.id))
    const roots = visible.filter((c) => !c.parentId || !ids.has(c.parentId))
    return flattenTree(buildTree(roots.length ? roots : visible))
  }, [folders, config.groups])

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
    if (!config.showSmart) return []
    const picked = config.smartIds ?? []
    return smartFolders
      .filter((collection) => (picked.length === 0 ? collection.showInNav !== false : picked.includes(collection.id)))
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
  }, [smartFolders, filtered, config.showSmart, config.smartIds])

  const ungrouped = byCollection.get('') ?? []

  const radar = useMemo(() => {
    if (!config.showRadar) return []
    return bookmarks
      .filter((bookmark) => bookmark.account)
      .map((bookmark) => ({ bookmark, state: accountState(bookmark.account), left: accountLabel(bookmark.account) }))
      .filter((entry) => entry.state === 'expired' || entry.state === 'expiring' || entry.state === 'lifetime')
      .slice(0, 6)
  }, [bookmarks, config.showRadar])

  const treeWithItems = useMemo(
    () => tree.filter((node) => (byCollection.get(node.id) ?? []).length > 0),
    [tree, byCollection],
  )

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

  const background = config.background
  const hasBackground = background.type !== 'none'
  const columnsClass = COLUMNS[config.columns] ?? COLUMNS[4]

  const shell = (content: React.ReactNode) => (
    <div className={cn('relative', hasBackground && '-mx-4 -mt-6 px-4 pb-2 pt-6 sm:-mx-8 sm:-mt-8 sm:px-8 sm:pt-8')}>
      {hasBackground ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-b-[28px]">
          {background.type === 'image' && background.url ? (
            <div
              className="absolute -inset-6 bg-cover bg-center"
              style={{ backgroundImage: `url(${background.url})`, filter: `blur(${background.blur}px)` }}
            />
          ) : (
            <div className="absolute inset-0" style={{ background: background.color }} />
          )}
          <div className="absolute inset-0 bg-paper" style={{ opacity: background.overlay / 100 }} />
          <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-b from-transparent to-paper" />
        </div>
      ) : null}
      <div className="relative">{content}</div>
    </div>
  )

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Spinner className="h-5 w-5" />
      </div>
    )
  }

  if (bookmarks.length === 0) {
    return shell(
      <div className="mx-auto max-w-2xl">
        <ProfileBar profiles={profiles ?? []} activeId={activeProfile?.id ?? null} onPick={setActive} />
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
        <BookmarkEditor open={creating} onClose={() => setCreating(false)} initialUrl="" />
      </div>,
    )
  }

  return shell(
    <div className="space-y-8">
      <ProfileBar profiles={profiles ?? []} activeId={activeProfile?.id ?? null} onPick={setActive} />

      <header className="flex flex-col gap-5 pt-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11.5px] uppercase tracking-[0.18em] text-muted">{longDate()}</p>
          <h1 className="mt-1.5 font-display text-[30px] leading-tight tracking-tight sm:text-[34px]">
            {greeting()}，{query ? `在找「${query}」` : config.note || '今天从哪里出发？'}
          </h1>
          {activeProfile ? (
            <p className="mt-1.5 text-[11.5px] text-muted/80">
              正在使用导航配置「{activeProfile.name}」· <Link className="text-accent hover:underline" to="/settings?tab=nav">管理配置</Link>
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="在这个页面里筛选…"
              className="h-9 w-full rounded-xl border border-line bg-surface/90 pl-9 pr-3 text-[12.5px] placeholder:text-muted/60 focus:border-accent/50"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => setOrganizing(true)} title="智能整理">
            <WandSparkles className="h-4 w-4" /> 整理
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> 收藏
          </Button>
        </div>
      </header>

      {config.showStats ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Stat icon={<Star className="h-4 w-4" />} label="收藏" value={stats?.bookmarks ?? bookmarks.length} hint={`${stats?.pinned ?? pinned.length} 个置顶`} />
          <Stat icon={<FolderPlus className="h-4 w-4" />} label="分组" value={stats?.collections ?? folders.length} hint={smartFolders.length ? `含 ${smartFolders.length} 个智能分组` : '手动整理'} />
          <Stat icon={<CalendarClock className="h-4 w-4" />} label="30 天内到期" value={stats?.expiring ?? 0} hint="会员提醒" tone={stats?.expiring ? 'warn' : undefined} />
          <Stat icon={<Tag className="h-4 w-4" />} label="标签" value={stats?.tags ?? 0} hint="自由组合" />
        </div>
      ) : null}

      {config.showPinned && pinned.length ? (
        <Section title="置顶" icon={<Pin className="h-4 w-4" />} hint="每天最先看到的地方">
          <div className={cn('grid grid-cols-2 gap-2.5', columnsClass)}>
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

      {(!config.showFolders || treeWithItems.length === 0) && smartLists.length === 0 && ungrouped.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface/60 px-5 py-10 text-center">
          <p className="text-[13px] text-ink">这套配置选中的分组里暂时没有收藏</p>
          <p className="mt-1.5 text-[11.5px] text-muted">
            去 <Link to="/settings?tab=nav" className="text-accent hover:underline">导航配置</Link> 里多勾几个分组，或者先把收藏整理进来。
          </p>
        </div>
      ) : null}

      {(config.showFolders ? treeWithItems : []).map((node) => {
        const items = byCollection.get(node.id) ?? []
        const collapsed = collapsedSections.includes(node.id)
        return (
          <Section
            key={node.id}
            title={node.name}
            icon={<span className="text-[15px] leading-none">{node.icon ?? '🗂️'}</span>}
            hint={node.description || undefined}
            action={{ label: '查看全部', to: `/library?collection=${node.id}` }}
            collapsed={collapsed}
            onToggle={() => toggleSection(node.id)}
          >
            <div className={cn('grid grid-cols-2 gap-2.5', columnsClass)}>
              {(collapsed ? [] : items.slice(0, 8)).map((bookmark) => (
                <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
              ))}
              {!collapsed && items.length > 8 ? (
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
          <div className={cn('grid grid-cols-2 gap-2.5', columnsClass)}>
            {items.slice(0, 4).map((bookmark) => (
              <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
            ))}
          </div>
        </Section>
      ))}

      {config.showUngrouped && ungrouped.length ? (
        <Section title="未分组" icon={<Layers className="h-4 w-4" />} hint="还没找到归宿的收藏" action={{ label: '智能整理', to: '/library' }}>
          <div className={cn('grid grid-cols-2 gap-2.5', columnsClass)}>
            {ungrouped.slice(0, 8).map((bookmark) => (
              <Tile key={bookmark.id} bookmark={bookmark} onEdit={() => setEditing(bookmark)} />
            ))}
          </div>
        </Section>
      ) : null}

      {config.showRecent ? (
        <Section title="最近收藏" icon={<Sparkles className="h-4 w-4" />} hint="刚刚收进来的地方" action={{ label: '收藏夹', to: '/library' }}>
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
      ) : null}

      <footer className="flex flex-col items-center gap-3 border-t border-line/60 pb-4 pt-8 text-center">
        <img src="/logo.svg" alt="" className="h-7 w-7 rounded-lg opacity-60" />
        <p className="text-[11px] text-muted/60">Nest · 把喜欢的网站，收进一个巢。数据属于你。</p>
      </footer>

      <BookmarkEditor open={creating} onClose={() => setCreating(false)} initialUrl="" />
      <BookmarkEditor open={Boolean(editing)} bookmark={editing} onClose={() => setEditing(null)} />
      <OrganizeDialog open={organizing} onClose={() => setOrganizing(false)} />
    </div>,
  )
}

function ProfileBar({
  profiles,
  activeId,
  onPick,
}: {
  profiles: { id: string; name: string }[]
  activeId: string | null
  onPick: (id: string) => void
}) {
  if (!profiles.length) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-dashed border-line bg-surface/60 px-3 py-2">
        <p className="text-[11.5px] text-muted">还没有导航配置。建一套「配置一」，把常用的分组和背景放进来。</p>
        <Link to="/settings?tab=nav" className="flex shrink-0 items-center gap-1 text-[11.5px] text-accent hover:underline">
          <Settings2 className="h-3.5 w-3.5" /> 新建
        </Link>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {profiles.map((profile) => (
        <button
          key={profile.id}
          onClick={() => onPick(profile.id)}
          className={cn(
            'rounded-full border px-3 py-1 text-[11.5px] transition',
            profile.id === activeId
              ? 'border-accent/40 bg-accent-soft font-medium text-accent'
              : 'border-line bg-surface/80 text-muted hover:border-ink/15 hover:text-ink',
          )}
        >
          {profile.name}
        </button>
      ))}
      <Link
        to="/settings?tab=nav"
        className="ml-1 flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-muted transition hover:text-ink"
      >
        <Settings2 className="h-3.5 w-3.5" /> 管理
      </Link>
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
  collapsed,
  onToggle,
}: {
  title: string
  icon: React.ReactNode
  hint?: string
  action?: { label: string; to: string }
  children: React.ReactNode
  collapsed?: boolean
  onToggle?: () => void
}) {
  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <button
          onClick={onToggle}
          disabled={!onToggle}
          className={cn('flex min-w-0 items-center gap-2 text-left', onToggle && 'group')}
        >
          {onToggle ? (
            <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-muted/60 transition', collapsed && '-rotate-90')} />
          ) : null}
          <span className="flex items-center gap-1.5 text-[13px] font-medium">{icon}{title}</span>
          {hint ? <span className="truncate text-[11px] text-muted/70">· {hint}</span> : null}
        </button>
        {action ? (
          <Link to={action.to} className="ml-auto flex shrink-0 items-center gap-0.5 text-[11px] text-muted transition hover:text-accent">
            {action.label} <ChevronRight className="h-3 w-3" />
          </Link>
        ) : null}
      </div>
      {collapsed ? null : children}
    </section>
  )
}

function Tile({ bookmark, onEdit }: { bookmark: Bookmark; onEdit: () => void }) {
  return (
    <a
      href={bookmark.url}
      target="_blank"
      rel="noreferrer"
      className="group flex min-h-[76px] items-center gap-2.5 rounded-2xl border border-line bg-surface p-2.5 transition hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-soft"
      onContextMenu={(event) => {
        event.preventDefault()
        onEdit()
      }}
    >
      <Favicon bookmark={bookmark} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span className="truncate text-[12.5px] font-medium">{bookmark.title || bookmark.domain}</span>
          {bookmark.pinned ? <Pin className="h-3 w-3 shrink-0 text-warm" /> : null}
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-[10.5px] text-muted">
          <span className="truncate">{bookmark.domain}</span>
          {bookmark.account ? (
            <span className="shrink-0 rounded bg-warm/10 px-1 text-[9.5px] text-warm">
              {accountLabel(bookmark.account)}
            </span>
          ) : null}
        </div>
      </div>
    </a>
  )
}
