import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowDownUp,
  FolderPlus,
  Grid2X2,
  List,
  Pin,
  Plus,
  Search,
  Tag as TagIcon,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react'
import type { Bookmark } from '@nest/core'
import { evaluateRules } from '@nest/core'
import { BookmarkCard } from '../components/BookmarkCard'
import { BookmarkEditor } from '../components/BookmarkEditor'
import { CollectionEditor } from '../components/CollectionEditor'
import { OrganizeDialog } from '../components/OrganizeDialog'
import { Badge, Button, EmptyState, IconButton, Select, Spinner, useToast } from '../components/ui'
import { cn } from '../lib/format'
import { useBookmarks, useCollections, useDeleteBookmark, useUpdateBookmark } from '../lib/queries'
import { useUI } from '../store/ui'

const PAGE_SIZE = 60

export function LibraryPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const { data: collections } = useCollections()
  const toast = useToast()
  const del = useDeleteBookmark()
  const update = useUpdateBookmark()
  const view = useUI((s) => s.view)
  const setView = useUI((s) => s.setView)

  const q = params.get('q') ?? ''
  const collectionId = params.get('collection')
  const tag = params.get('tag')
  const account = params.get('account')
  const sort = params.get('sort') ?? 'recent'

  const collection = (collections?.items ?? []).find((c) => c.id === collectionId)
  const smart = collection?.kind === 'smart'

  const [pageNum, setPageNum] = useState(1)
  const [items, setItems] = useState<Bookmark[]>([])
  const [organizing, setOrganizing] = useState(false)
  const [editor, setEditor] = useState<Bookmark | null | undefined>(undefined)

  const query = smart
    ? { sort: 'recent', pageSize: 200 }
    : {
        q: q || undefined,
        collection: collectionId ?? undefined,
        children: true,
        tag: tag ?? undefined,
        account: account ?? undefined,
        sort,
        page: pageNum,
        pageSize: PAGE_SIZE,
      }

  const { data: page, isFetching, isLoading } = useBookmarks(query)

  useEffect(() => {
    setPageNum(1)
    setItems([])
  }, [q, collectionId, tag, account, sort])

  useEffect(() => {
    if (!page) return
    setItems((prev) => (pageNum === 1 ? page.items : [...prev, ...page.items]))
  }, [page, pageNum])

  const smartItems = useMemo(() => {
    if (!smart || !collection) return []
    const filtered = (page?.items ?? []).filter((bookmark) => {
      try {
        return evaluateRules(bookmark, collection.rules as never)
      } catch {
        return false
      }
    })
    const needle = q.trim().toLowerCase()
    return needle
      ? filtered.filter((bookmark) =>
          [bookmark.title, bookmark.url, ...bookmark.tags].some((value) => value.toLowerCase().includes(needle)),
        )
      : filtered
  }, [smart, collection, page, q])

  const shown = smart ? smartItems.slice(0, pageNum * PAGE_SIZE) : items
  const total = smart ? smartItems.length : (page?.total ?? shown.length)
  const hasMore = smart ? smartItems.length > shown.length : Boolean(page?.hasMore)

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value === null || value === '') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  const title = q
    ? `搜索「${q}」`
    : tag
      ? `#${tag}`
      : collection
        ? collection.name
        : account === 'expiring'
          ? '即将到期'
          : account === 'expired'
            ? '已过期'
            : '全部收藏'

  const subtitle = collection?.description || (q ? `${total} 条相关收藏` : `${total} 个地方，各自有归处`)

  const pin = (bookmark: Bookmark, pinned: boolean) => {
    update.mutate(
      {
        id: bookmark.id,
        input: {
          url: bookmark.url,
          title: bookmark.title,
          description: bookmark.description,
          collectionId: bookmark.collectionId,
          tags: bookmark.tags,
          account: bookmark.account,
          hasPassword: bookmark.hasPassword,
          pinned,
        },
      },
      { onSuccess: () => toast(pinned ? '已置顶' : '已取消置顶') },
    )
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11.5px] text-muted">
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
              title="返回上一页"
              className="pressable -ml-1 rounded-full p-1 text-muted hover:bg-ink/[0.05] hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <span>收藏夹</span>
            <span className="text-muted/40">/</span>
            <span className="truncate">{title}</span>
          </div>
          <h1 className="mt-1 flex items-center gap-2 font-display text-[27px] leading-tight tracking-tight">
            {collection?.icon ? <span className="text-[24px]">{collection.icon}</span> : null}
            <span className="truncate">{title}</span>
            {collection?.kind === 'smart' ? <Badge tone="green">智能</Badge> : null}
          </h1>
          <p className="mt-1 truncate text-[12.5px] text-muted">{subtitle}</p>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-y border-line/70 py-2.5">
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(event) => setParam('q', event.target.value)}
            placeholder="在这个范围里找…"
            className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[12.5px] placeholder:text-muted/60 focus:border-accent/50"
          />
        </div>

        {tag ? (
          <button
            onClick={() => setParam('tag', null)}
            className="flex h-8 items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-[11.5px] text-accent"
          >
            <TagIcon className="h-3 w-3" /> #{tag} <X className="h-3 w-3" />
          </button>
        ) : null}
        {account ? (
          <button
            onClick={() => setParam('account', null)}
            className="flex h-8 items-center gap-1 rounded-lg bg-amber-500/10 px-2.5 text-[11.5px] text-amber-700 dark:text-amber-400"
          >
            会员：{account === 'expiring' ? '30 天内到期' : account} <X className="h-3 w-3" />
          </button>
        ) : null}

        <div className="ml-auto flex items-center gap-1.5">
          <div className="hidden items-center gap-1.5 text-[11.5px] text-muted sm:flex">
            <ArrowDownUp className="h-3.5 w-3.5" />
          </div>
          <Select
            className="h-8 w-auto min-w-[104px] rounded-lg border-line py-0 text-[12px]"
            value={sort}
            onChange={(event) => setParam('sort', event.target.value)}
            disabled={smart}
          >
            <option value="recent">最近收藏</option>
            <option value="updated">最近更新</option>
            <option value="title">按名称</option>
            <option value="visits">最多访问</option>
            <option value="oldest">最早收藏</option>
            <option value="domain">按域名</option>
          </Select>
          <Button variant="secondary" size="sm" onClick={() => setOrganizing(true)}>
            <WandSparkles className="h-3.5 w-3.5" /> 智能整理
          </Button>
          <div className="flex items-center rounded-lg border border-line bg-surface p-0.5">
            <IconButton label="网格" className={cn('h-7 w-7', view === 'grid' && 'bg-accent-soft text-accent')} onClick={() => setView('grid')}>
              <Grid2X2 className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="列表" className={cn('h-7 w-7', view === 'list' && 'bg-accent-soft text-accent')} onClick={() => setView('list')}>
              <List className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        </div>
      </div>

      {isLoading && !items.length ? (
        <div className="flex h-64 items-center justify-center"><Spinner className="h-5 w-5" /></div>
      ) : shown.length === 0 ? (
        <EmptyState
          title={q ? '没有找到匹配的收藏' : '这里还空着'}
          description={q ? '换个关键词，或者清空搜索再看看。' : collection ? '把网址收进这个分组，或从别的分组移动过来。' : '收下第一个网站，慢慢把巢筑起来。'}
          action={
            q ? (
              <Button variant="secondary" onClick={() => setParam('q', null)}>清空搜索</Button>
            ) : (
              <Button variant="primary" onClick={() => setEditor(null)}><Plus className="h-4 w-4" /> 收藏网址</Button>
            )
          }
        />
      ) : view === 'grid' ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((bookmark) => (
            <BookmarkCard
              key={bookmark.id}
              bookmark={bookmark}
              view="grid"
              onEdit={(bookmark) => setEditor(bookmark)}
              onDelete={(item) => del.mutate({ id: item.id }, { onSuccess: () => toast('已移到回收站') })}
              onTagClick={(value) => setParam('tag', value)}
              onPin={pin}
            />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-line/60 rounded-2xl border border-line bg-surface px-1 py-1">
          {shown.map((bookmark) => (
            <BookmarkCard
              key={bookmark.id}
              bookmark={bookmark}
              view="list"
              onEdit={(bookmark) => setEditor(bookmark)}
              onDelete={(item) => del.mutate({ id: item.id }, { onSuccess: () => toast('已移到回收站') })}
              onTagClick={(value) => setParam('tag', value)}
              onPin={pin}
            />
          ))}
        </div>
      )}

      {hasMore ? (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" onClick={() => setPageNum((n) => n + 1)} disabled={isFetching}>
            {isFetching ? <Spinner className="h-3.5 w-3.5" /> : null}
            {isFetching ? '加载中…' : '加载更多'}
          </Button>
        </div>
      ) : shown.length > 12 ? (
        <p className="pt-2 text-center text-[11px] text-muted/60">已经到底了 · 共 {total} 条</p>
      ) : null}

      <BookmarkEditor
        open={editor !== undefined}
        bookmark={editor ?? undefined}
        defaultCollectionId={collection?.kind === 'folder' ? collection.id : null}
        onClose={() => setEditor(undefined)}
      />
      <OrganizeDialog open={organizing} onClose={() => setOrganizing(false)} />
    </div>
  )
}
