import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronDown,
  Compass,
  FolderPlus,
  Library,
  Lock,
  LogOut,
  Menu as MenuIcon,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Trash2,
  FolderTree,
  CloudCheck,
} from 'lucide-react'
import type { Collection, CollectionWithCount } from '@nest/core'
import { buildTree, flattenTree } from '@nest/core'
import { BookmarkEditor } from './BookmarkEditor'
import { CollectionEditor } from './CollectionEditor'
import { Button, IconButton, MenuItem, MenuList, Modal, Spinner, useToast } from './ui'
import { cn, hostOf } from '../lib/format'
import { useCollections, useMe, useSyncState, invalidateAll } from '../lib/queries'
import { api } from '../lib/api'
import { useUI } from '../store/ui'
import { useNav } from '../store/nav'
import { applyTheme } from '../lib/theme'
import { useQueryClient } from '@tanstack/react-query'

export function Shell() {
  const { data: me } = useMe()
  const { data: collections } = useCollections()
  const { data: sync } = useSyncState()
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const sidebarOpen = useUI((s) => s.sidebarOpen)
  const setSidebarOpen = useUI((s) => s.setSidebarOpen)
  const setPaletteOpen = useUI((s) => s.setPaletteOpen)
  const addOpen = useUI((s) => s.addOpen)
  const setAddOpen = useUI((s) => s.setAddOpen)
  const collapsedGroups = useNav((s) => s.collapsedGroups)
  const toggleGroup = useNav((s) => s.toggleGroup)
  const theme = useUI((s) => s.theme)
  const setTheme = useUI((s) => s.setTheme)

  const [collectionEditor, setCollectionEditor] = useState<{ open: boolean; collection?: Collection | null; parentId?: string | null }>({ open: false })
  const [deleting, setDeleting] = useState<Collection | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)

  const activeCollection = params.get('collection')

  const tree = useMemo(
    () => buildTree((collections?.items ?? []).filter((c) => !c.deletedAt && c.showInNav !== false)),
    [collections],
  )
  const flat = useMemo(() => flattenTree(tree), [tree])

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname, location.search, setSidebarOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setPaletteOpen])

  const cycleTheme = () => {
    setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light')
  }

  const logout = async () => {
    try {
      await api.logout()
      await qc.clear()
      navigate('/auth')
    } catch {
      toast('退出失败', 'error')
    }
  }

  const removeCollection = async () => {
    if (!deleting) return
    try {
      await api.deleteCollection(deleting.id)
      await invalidateAll(qc)
      toast('分组已删除，收藏已移动到未分组')
      setDeleting(null)
      if (activeCollection === deleting.id) navigate('/library')
    } catch (error) {
      toast((error as Error).message || '删除失败', 'error')
    }
  }

  const runSync = async () => {
    setSyncing(true)
    try {
      const result = await api.runSync()
      toast(result.run.message || '同步完成')
      await invalidateAll(qc)
    } catch (error) {
      toast((error as Error).message || '同步失败', 'error')
    } finally {
      setSyncing(false)
    }
  }

  const isSettings = location.pathname.startsWith('/settings')
  const hasChildren = useMemo(() => {
    const set = new Set<string>()
    for (const node of flat) if (node.parentId) set.add(node.parentId)
    return set
  }, [flat])
  const visibleFlat = useMemo(() => {
    const hidden = new Set<string>()
    const out: typeof flat = []
    for (const node of flat) {
      if (node.kind === 'smart') continue
      if (node.parentId && hidden.has(node.parentId)) {
        hidden.add(node.id)
        continue
      }
      out.push(node)
      if (collapsedGroups.includes(node.id)) hidden.add(node.id)
    }
    return out
  }, [flat, collapsedGroups])

  const navItems = [
    { to: '/', label: '导航', icon: Compass, end: true },
    { to: '/library', label: '收藏夹', icon: Library },
    { to: '/trash', label: '回收站', icon: Trash2 },
  ]

  return (
    <div className="flex min-h-screen bg-paper">
      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-[2px] lg:hidden" onClick={() => setSidebarOpen(false)} />
      ) : null}

      {!isSettings ? (
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[268px] flex-col border-r border-line bg-surface/80 backdrop-blur-xl transition-transform duration-300 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:bg-surface/60',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-6">
          <img src="/logo.svg" alt="" className="h-9 w-9 rounded-xl shadow-sm" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-[19px] font-semibold leading-none tracking-tight">Nest</div>
            <div className="mt-1 text-[10.5px] tracking-[0.18em] text-muted">巢 · 收藏的家</div>
          </div>
          <IconButton label="关闭侧栏" className="lg:hidden" onClick={() => setSidebarOpen(false)}>
            <MenuIcon className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="px-3">
          <button
            onClick={() => {
              navigate('/library')
              setPaletteOpen(true)
            }}
            className="flex h-9 w-full items-center gap-2 rounded-xl border border-line bg-paper/60 px-3 text-[12.5px] text-muted transition hover:border-ink/15 hover:text-ink"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1 text-left">搜索收藏、标签、网址…</span>
            <kbd className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10px] text-muted">⌘K</kbd>
          </button>
        </div>

        <nav className="mt-4 space-y-0.5 px-3">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition',
                  isActive && location.pathname !== '/library'
                    ? 'bg-accent-soft font-medium text-accent'
                    : location.pathname === '/library' && !activeCollection && item.to === '/library'
                      ? 'bg-accent-soft font-medium text-accent'
                      : 'text-muted hover:bg-ink/[0.04] hover:text-ink dark:hover:bg-white/[0.05]',
                )
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-5 flex items-center justify-between px-5">
          <span className="text-[10.5px] font-medium uppercase tracking-[0.16em] text-muted/80">分组</span>
          <button
            onClick={() => setCollectionEditor({ open: true, parentId: null })}
            className="rounded-md p-1 text-muted transition hover:bg-ink/[0.05] hover:text-ink"
            aria-label="新建分组"
          >
            <FolderPlus className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-1.5 flex-1 overflow-y-auto px-3 pb-4">
          {flat.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-3 py-4 text-[11.5px] leading-relaxed text-muted">
              还没有分组。建一个「工具箱」，把常去的地方分门别类收好。
            </p>
          ) : (
            <div className="space-y-0.5">
              {visibleFlat.map((node) => (
                <div key={node.id} className="group relative">
                  <button
                    onClick={() => navigate(`/library?collection=${node.id}`)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-xl py-1.5 pr-2 text-[12.5px] transition',
                      activeCollection === node.id
                        ? 'bg-accent-soft font-medium text-accent'
                        : 'text-muted hover:bg-ink/[0.04] hover:text-ink dark:hover:bg-white/[0.05]',
                    )}
                    style={{ paddingLeft: 6 + node.depth * 14 }}
                  >
                    {hasChildren.has(node.id) ? (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(event) => {
                          event.stopPropagation()
                          event.preventDefault()
                          toggleGroup(node.id)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.stopPropagation()
                            event.preventDefault()
                            toggleGroup(node.id)
                          }
                        }}
                        className="flex h-4 w-3 shrink-0 items-center justify-center rounded text-muted/60 hover:text-ink"
                        aria-label={collapsedGroups.includes(node.id) ? '展开分组' : '收起分组'}
                      >
                        <ChevronDown className={cn('h-3 w-3 transition', collapsedGroups.includes(node.id) && '-rotate-90')} />
                      </span>
                    ) : (
                      <span className="w-3 shrink-0" />
                    )}
                    <span className="w-4 text-center text-[13px] leading-none">{node.icon ?? <FolderTree className="h-3.5 w-3.5" />}</span>
                    <span className="flex-1 truncate text-left">{node.name}</span>
                    {node.kind === 'smart' ? <span className="text-[9.5px] text-accent/70">智能</span> : null}
                    {typeof (node as unknown as CollectionWithCount).totalCount === 'number' && (node as unknown as CollectionWithCount).totalCount! > 0 ? (
                      <span className="text-[10.5px] tabular-nums text-muted/60">{(node as unknown as CollectionWithCount).totalCount}</span>
                    ) : null}
                  </button>
                  {node.userId === me?.user.id ? (
                    <button
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted opacity-0 transition hover:bg-surface group-hover:opacity-100"
                      onClick={(event) => {
                        event.stopPropagation()
                        setMenuFor(menuFor === node.id ? null : node.id)
                      }}
                      aria-label="分组操作"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span title="管理员分享的分组，只读" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted/50">
                      <Lock className="h-3 w-3" />
                    </span>
                  )}
                  {menuFor === node.id ? (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setMenuFor(null)} />
                      <div className="absolute left-6 top-8 z-40">
                        <MenuList onClose={() => setMenuFor(null)}>
                          <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => { setCollectionEditor({ open: true, collection: node }); setMenuFor(null) }}>
                            编辑分组
                          </MenuItem>
                          <MenuItem icon={<FolderPlus className="h-3.5 w-3.5" />} onClick={() => { setCollectionEditor({ open: true, parentId: node.id }); setMenuFor(null) }}>
                            新建子分组
                          </MenuItem>
                          <MenuItem danger icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => { setDeleting(node); setMenuFor(null) }}>
                            删除分组
                          </MenuItem>
                        </MenuList>
                      </div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-line px-3 py-3">
          <button
            onClick={runSync}
            disabled={syncing || !sync?.config.enabled}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[11.5px] text-muted transition hover:bg-ink/[0.04] disabled:opacity-60 dark:hover:bg-white/[0.05]"
          >
            {syncing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : sync?.config.enabled ? (
              <CloudCheck className="h-3.5 w-3.5 text-accent" />
            ) : (
              <CloudCheck className="h-3.5 w-3.5" />
            )}
            <span className="flex-1 truncate">
              {sync?.config.enabled
                ? sync.config.lastSyncAt
                  ? `已同步 · ${new Date(sync.config.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                  : '同步已就绪'
                : '未开启云同步'}
            </span>
            {sync?.config.enabled ? <span className="text-[10px] text-accent/80">立即同步</span> : null}
          </button>

          <div className="mt-1 flex items-center gap-1 rounded-xl px-1 py-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">
              {(me?.user.displayName || me?.user.username || 'N').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 px-1">
              <div className="truncate text-[12px] font-medium">{me?.user.displayName || me?.user.username}</div>
              <div className="truncate text-[10px] text-muted">{window.location.host}</div>
            </div>
            <IconButton label="切换主题" onClick={cycleTheme}>
              {theme === 'dark' ? <Moon className="h-4 w-4" /> : theme === 'light' ? <Sun className="h-4 w-4" /> : <Sun className="h-4 w-4 opacity-60" />}
            </IconButton>
            <IconButton label="设置" onClick={() => navigate('/settings')}>
              <Settings className="h-4 w-4" />
            </IconButton>
            <IconButton label="退出" onClick={logout} className="hidden sm:inline-flex">
              <LogOut className="h-4 w-4" />
            </IconButton>
          </div>
        </div>
      </aside>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line/70 bg-paper/85 px-4 backdrop-blur-xl sm:px-6">
          {isSettings ? (
            <button
              onClick={() => navigate('/')}
              className="flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-[12.5px] text-muted transition hover:bg-ink/[0.04] hover:text-ink dark:hover:bg-white/[0.05]"
            >
              <ChevronDown className="h-3.5 w-3.5 rotate-90" /> 返回导航
            </button>
          ) : (
            <IconButton label="打开侧栏" className="lg:hidden" onClick={() => setSidebarOpen(true)}>
              <MenuIcon className="h-4 w-4" />
            </IconButton>
          )}
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-[12.5px] text-muted transition hover:bg-ink/[0.04] sm:max-w-sm dark:hover:bg-white/[0.05]"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="truncate">搜索收藏…</span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => setAddOpen(true)} className="gap-1.5">
              <Plus className="h-4 w-4" /> 收藏
            </Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1180px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
          <Outlet />
        </main>
      </div>

      <BookmarkEditor open={addOpen} onClose={() => setAddOpen(false)} />
      <CollectionEditor
        open={collectionEditor.open}
        onClose={() => setCollectionEditor({ open: false })}
        collection={collectionEditor.collection}
        defaultParentId={collectionEditor.parentId}
      />
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="删除分组？"
        description={`「${deleting?.name ?? ''}」里的收藏会被移动到未分组，不会丢失。`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>取消</Button>
            <Button variant="danger" onClick={removeCollection}>删除分组</Button>
          </div>
        }
      >
        <p className="text-[13px] text-muted">子分组会一并删除。如果只是想换个位置，可以改编辑里的「上级分组」。</p>
      </Modal>
      {syncing ? (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-[12px] shadow-lift">
          <Spinner /> 正在同步…
        </div>
      ) : null}
    </div>
  )
}
