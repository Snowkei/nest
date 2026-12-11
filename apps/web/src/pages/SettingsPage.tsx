import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Check,
  Cloud,
  Compass,
  Copy,
  Image as ImageIcon,
  LayoutGrid,
  Download,
  FileJson,
  FileText,
  HardDrive,
  KeyRound,
  Loader2,
  Palette,
  RefreshCw,
  ServerCog,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react'
import type { SyncRun, SyncState } from '@nest/core'
import { Badge, Button, Field, Input, Segmented, Switch, useToast } from '../components/ui'
import { cn } from '../lib/format'
import { api } from '../lib/api'
import { formatDate, relativeTime } from '../lib/format'
import { invalidateAll, useCollections, useMe, useMeta, useNavProfiles, useSettings, useSyncState } from '../lib/queries'
import { useQueryClient } from '@tanstack/react-query'
import { useUI } from '../store/ui'
import { useNav } from '../store/nav'
import { RULE_BUNDLE_EXAMPLE, buildTree, flattenTree, type NavProfileConfig } from '@nest/core'
import { CheckRow, Modal } from '../components/ui'
import type { ThemeMode } from '../lib/theme'

type Tab = 'appearance' | 'nav' | 'data' | 'sync' | 'account' | 'about'

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'appearance', label: '外观', icon: <Palette className="h-4 w-4" /> },
  { id: 'nav', label: '导航页', icon: <Compass className="h-4 w-4" /> },
  { id: 'data', label: '数据', icon: <HardDrive className="h-4 w-4" /> },
  { id: 'sync', label: '同步', icon: <Cloud className="h-4 w-4" /> },
  { id: 'account', label: '账号', icon: <UserRound className="h-4 w-4" /> },
  { id: 'about', label: '关于', icon: <Sparkles className="h-4 w-4" /> },
]

export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab') as Tab | null
  const tab: Tab = TABS.some((item) => item.id === tabParam) ? (tabParam as Tab) : 'appearance'

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-[27px] tracking-tight">设置</h1>
        <p className="mt-1 text-[12.5px] text-muted">让巢更像你，也把数据安排妥当。</p>
      </header>

      <div className="flex gap-1 overflow-x-auto border-b border-line pb-px no-scrollbar">
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setParams({ tab: item.id }, { replace: true })}
            className={cn(
              'flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-[12.5px] transition',
              tab === item.id ? 'border-accent font-medium text-accent' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'appearance' ? <AppearancePanel /> : null}
      {tab === 'nav' ? (
        <>
          <NavPanel />
          <RulesCard />
        </>
      ) : null}
      {tab === 'data' ? <DataPanel /> : null}
      {tab === 'sync' ? <SyncPanel /> : null}
      {tab === 'account' ? <AccountPanel /> : null}
      {tab === 'about' ? <AboutPanel /> : null}
    </div>
  )
}

function Panel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="font-display text-[16px] font-medium tracking-tight">{title}</h2>
      {description ? <p className="mt-1 text-[12px] text-muted">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function AppearancePanel() {
  const theme = useUI((s) => s.theme)
  const setTheme = useUI((s) => s.setTheme)
  const density = useUI((s) => s.density)
  const setDensity = useUI((s) => s.setDensity)
  const view = useUI((s) => s.view)
  const setView = useUI((s) => s.setView)
  const { data } = useSettings()
  const toast = useToast()
  const [fallback, setFallback] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (data?.settings['icon.remoteFallback'] !== undefined) setFallback(Boolean(data.settings['icon.remoteFallback']))
  }, [data])

  const toggleFallback = async (value: boolean) => {
    setFallback(value)
    try {
      await api.saveSetting('icon.remoteFallback', value)
      toast('已保存')
    } catch (error) {
      toast((error as Error).message || '保存失败', 'error')
    }
  }

  const refreshIcons = async () => {
    setRefreshing(true)
    try {
      const result = await api.refreshAllIcons()
      toast(`已排队刷新 ${result.queued} 个图标`)
    } catch (error) {
      toast((error as Error).message || '刷新失败', 'error')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="space-y-4">
      <Panel title="主题" description="跟随系统，或固定为你喜欢的明暗。">
        <Segmented
          value={theme}
          onChange={(value) => setTheme(value as ThemeMode)}
          options={[
            { value: 'light', label: '浅色' },
            { value: 'dark', label: '深色' },
            { value: 'system', label: '跟随系统' },
          ]}
        />
      </Panel>
      <Panel title="布局密度" description="紧凑一点，可以看到更多收藏。">
        <Segmented
          value={density}
          onChange={(value) => setDensity(value as 'cozy' | 'compact')}
          options={[
            { value: 'cozy', label: '舒展' },
            { value: 'compact', label: '紧凑' },
          ]}
        />
      </Panel>
      <Panel title="默认视图" description="书签库打开时的默认排列方式。">
        <Segmented
          value={view}
          onChange={(value) => setView(value as 'grid' | 'list')}
          options={[
            { value: 'grid', label: '卡片网格' },
            { value: 'list', label: '紧凑列表' },
          ]}
        />
      </Panel>
      <Panel title="网站图标" description="抓取不到图标时，是否使用 DuckDuckGo / Google 的图标服务兜底。">
        <div className="flex items-center justify-between gap-4">
          <label className="flex items-center gap-2 text-[12.5px]">
            <Switch checked={fallback} onChange={toggleFallback} />
            使用第三方图标兜底
          </label>
          <Button size="sm" variant="secondary" onClick={refreshIcons} disabled={refreshing}>
            {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            刷新缺失的图标
          </Button>
        </div>
      </Panel>
    </div>
  )
}



function RulesCard() {
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState(() => JSON.stringify(RULE_BUNDLE_EXAMPLE, null, 2))
  const [busy, setBusy] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const run = async (apply: boolean) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      toast('JSON 格式不对，先检查一下括号和引号', 'error')
      return
    }
    setBusy(apply ? 'apply' : 'import')
    try {
      const result = await api.importRules({ rules: parsed, apply })
      await invalidateAll(qc)
      const names = result.bundles.map((item) => `${item.name}${apply ? `（${item.matched} 条）` : ''}`).join('、')
      const head = apply ? `已归拢 ${result.moved} 条收藏` : `已导入 ${result.created + result.updated} 个规则分组`
      toast(result.errors.length ? `${head}；${result.errors[0]}` : `${head}：${names || '（空）'}`)
    } catch (error) {
      toast((error as Error).message || '导入失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const exportRules = async () => {
    setBusy('export')
    try {
      const result = await api.exportRules()
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'nest-rules.json'
      link.click()
      URL.revokeObjectURL(link.href)
      toast(`已导出 ${result.bundles.length} 个规则分组`)
    } catch (error) {
      toast((error as Error).message || '导出失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const pickFile = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setText(String(reader.result ?? ''))
    reader.readAsText(file)
  }

  return (
    <div className="rounded-[20px] border border-line/70 bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-[18px] tracking-tight">分组规则</h2>
          <p className="mt-1 text-[12px] text-muted">
            一份 JSON 描述「哪些收藏归到哪个分组」。导入后会自动生成规则分组；选择「导入并归类」会同时建好实体分组并把匹配的收藏移进去。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => pickFile(event.target.files?.[0])}
          />
          <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" /> 选文件
          </Button>
          <Button variant="ghost" size="sm" onClick={exportRules} disabled={busy !== null}>
            <Download className="h-4 w-4" /> 导出
          </Button>
        </div>
      </div>

      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        spellCheck={false}
        rows={11}
        className="mt-3 w-full resize-y rounded-xl border border-line bg-paper/60 p-3 font-mono text-[11.5px] leading-relaxed outline-none focus:border-accent/50"
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => run(true)} disabled={busy !== null}>
          <Sparkles className="h-4 w-4" /> 导入并归类
        </Button>
        <Button variant="secondary" size="sm" onClick={() => run(false)} disabled={busy !== null}>
          <FileJson className="h-4 w-4" /> 只建规则分组
        </Button>
        <button
          type="button"
          className="ml-auto text-[11.5px] text-muted underline-offset-2 hover:text-ink hover:underline"
          onClick={() => setText(JSON.stringify(RULE_BUNDLE_EXAMPLE, null, 2))}
        >
          载入示例
        </button>
      </div>
    </div>
  )
}

function NavPanel() {
  const { data: profiles, isLoading } = useNavProfiles()
  const { data: collections } = useCollections()
  const qc = useQueryClient()
  const toast = useToast()
  const activeId = useNav((s) => s.activeProfileId)
  const setActive = useNav((s) => s.setActiveProfile)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ name: string; config: NavProfileConfig } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const current = useMemo(
    () => (profiles ?? []).find((profile) => profile.id === (selectedId ?? activeId)) ?? (profiles ?? [])[0] ?? null,
    [profiles, selectedId, activeId],
  )

  useEffect(() => {
    if (!current) {
      setDraft(null)
      return
    }
    setDraft({ name: current.name, config: structuredClone(current.config) })
  }, [current])

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['nav-profiles'] })
  }

  const create = async () => {
    setBusy('create')
    try {
      const result = await api.createNavProfile({
        name: `配置${(profiles?.length ?? 0) + 1}`,
        config: { groups: [], smartIds: [], background: { type: 'none', color: '#f3efe6', url: '', overlay: 35, blur: 0 } },
      })
      await refresh()
      setSelectedId(result.profile.id)
      setActive(result.profile.id)
      toast('导航配置已创建')
    } catch (error) {
      toast((error as Error).message || '创建失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    if (!current || !draft) return
    setBusy('save')
    try {
      await api.updateNavProfile(current.id, { name: draft.name, config: draft.config })
      await refresh()
      toast('导航配置已保存')
    } catch (error) {
      toast((error as Error).message || '保存失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const duplicate = async () => {
    if (!current) return
    setBusy('dup')
    try {
      const result = await api.duplicateNavProfile(current.id)
      await refresh()
      setSelectedId(result.profile.id)
      toast('已复制一份配置')
    } catch (error) {
      toast((error as Error).message || '复制失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (!deleting) return
    setBusy('del')
    try {
      await api.deleteNavProfile(deleting.id)
      if (activeId === deleting.id) setActive(null)
      setSelectedId(null)
      await refresh()
      toast('导航配置已删除')
    } catch (error) {
      toast((error as Error).message || '删除失败', 'error')
    } finally {
      setBusy(null)
      setDeleting(null)
    }
  }

  const upload = async (file: File) => {
    if (!draft) return
    if (file.size > 8 * 1024 * 1024) {
      toast('图片不能超过 8MB', 'error')
      return
    }
    setBusy('upload')
    try {
      const data = await fileToBase64(file)
      const result = await api.uploadBackground(data)
      setDraft((prev) =>
        prev
          ? { ...prev, config: { ...prev.config, background: { ...prev.config.background, type: 'image', url: result.url } } }
          : prev,
      )
      toast('背景图已上传，记得保存配置')
    } catch (error) {
      toast((error as Error).message || '上传失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const groups = useMemo(() => {
    const folders = (collections?.items ?? []).filter((c) => c.kind !== 'smart' && !c.deletedAt)
    return flattenTree(buildTree(folders))
  }, [collections])

  if (isLoading) {
    return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>
  }

  return (
    <div className="space-y-4">
      <Panel title="导航配置" description="一套配置可以藏起一些分组、换个背景，适合工作、家庭或不同设备使用；配置会随云同步一起走。">
        <div className="flex flex-wrap items-center gap-2">
          {(profiles ?? []).map((profile) => (
            <button
              key={profile.id}
              onClick={() => setSelectedId(profile.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] transition',
                current?.id === profile.id ? 'border-accent/40 bg-accent-soft font-medium text-accent' : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              {profile.name}
              {profile.id === activeId ? <Check className="h-3 w-3" /> : null}
            </button>
          ))}
          <Button variant="secondary" size="sm" onClick={create} disabled={busy !== null}>
            <Sparkles className="h-3.5 w-3.5" /> 新建配置
          </Button>
        </div>

        {!current || !draft ? (
          <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12px] text-muted">
            还没有导航配置。建一个「配置一」，之后就能在导航页顶部切换它。
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="配置名称" className="min-w-[220px] flex-1">
                <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </Field>
              <Button variant="secondary" size="sm" onClick={() => setActive(current.id)} disabled={current.id === activeId}>
                {current.id === activeId ? <Check className="h-4 w-4" /> : <Compass className="h-4 w-4" />}
                {current.id === activeId ? '正在使用' : '设为当前'}
              </Button>
              <Button variant="ghost" size="sm" onClick={duplicate} disabled={busy !== null}>
                <Copy className="h-4 w-4" /> 复制
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleting({ id: current.id, name: current.name })} disabled={busy !== null}>
                <Trash2 className="h-4 w-4" /> 删除
              </Button>
            </div>

            <div className="rounded-2xl border border-line/70 p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium"><LayoutGrid className="h-4 w-4 text-accent" /> 显示哪些分组</div>
              <p className="mb-2 text-[11px] text-muted">不勾选则显示全部；勾选后只显示选中的根分组（子分组会一起带出来）。</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {groups.map((node: { id: string; name: string; icon?: string | null; depth: number }) => (
                  <CheckRow
                    key={node.id}
                    checked={draft.config.groups.includes(node.id)}
                    onChange={(next) =>
                      setDraft({
                        ...draft,
                        config: {
                          ...draft.config,
                          groups: next
                            ? [...draft.config.groups, node.id]
                            : draft.config.groups.filter((id) => id !== node.id),
                        },
                      })
                    }
                  >
                    <span style={{ paddingLeft: node.depth * 12 }} className="truncate text-[12px]">
                      {node.icon} {node.name}
                    </span>
                  </CheckRow>
                ))}
                {groups.length === 0 ? <p className="text-[11.5px] text-muted">还没有分组。</p> : null}
              </div>
            </div>

            <div className="rounded-2xl border border-line/70 p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium"><Sparkles className="h-4 w-4 text-accent" /> 规则分组（智能整理）</div>
              <p className="mb-2 text-[11px] text-muted">不勾选则显示全部规则分组；只勾选这套配置想看到的那几个。</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(collections?.items ?? [])
                  .filter((item) => item.kind === 'smart' && !item.deletedAt)
                  .map((item) => (
                    <CheckRow
                      key={item.id}
                      checked={(draft.config.smartIds ?? []).includes(item.id)}
                      onChange={(next) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            smartIds: next
                              ? [...(draft.config.smartIds ?? []), item.id]
                              : (draft.config.smartIds ?? []).filter((id) => id !== item.id),
                          },
                        })
                      }
                    >
                      <span className="truncate text-[12px]">{item.icon} {item.name}</span>
                    </CheckRow>
                  ))}
                {(collections?.items ?? []).filter((item) => item.kind === 'smart').length === 0 ? (
                  <p className="text-[11.5px] text-muted">还没有规则分组，往下滚动可以导入一份规则。</p>
                ) : null}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  ['showFolders', '实体分组'],
                  ['showStats', '统计卡片'],
                  ['showPinned', '置顶'],
                  ['showRadar', '会员雷达'],
                  ['showRecent', '最近收藏'],
                  ['showSmart', '智能分组'],
                  ['showUngrouped', '未分组'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex items-center justify-between rounded-xl border border-line/70 px-3 py-2 text-[12px]">
                  {label}
                  <Switch
                    checked={Boolean(draft.config[key])}
                    onChange={(value) => setDraft({ ...draft, config: { ...draft.config, [key]: value } })}
                  />
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="每行卡片数">
                <Segmented
                  value={String(draft.config.columns)}
                  onChange={(value) => setDraft({ ...draft, config: { ...draft.config, columns: Number(value) as 2 | 3 | 4 } })}
                  options={[
                    { value: '2', label: '2 列' },
                    { value: '3', label: '3 列' },
                    { value: '4', label: '4 列' },
                  ]}
                />
              </Field>
              <Field label="问候语备注" hint="显示在问候语后面，留空使用默认">
                <Input
                  placeholder="今天从哪里出发？"
                  value={draft.config.note}
                  onChange={(event) => setDraft({ ...draft, config: { ...draft.config, note: event.target.value } })}
                />
              </Field>
            </div>

            <div className="rounded-2xl border border-line/70 p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium"><ImageIcon className="h-4 w-4 text-accent" /> 背景</div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  value={draft.config.background.type}
                  onChange={(value) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, background: { ...draft.config.background, type: value as 'none' | 'color' | 'image' } },
                    })
                  }
                  options={[
                    { value: 'none', label: '无' },
                    { value: 'color', label: '纯色' },
                    { value: 'image', label: '图片' },
                  ]}
                />
                {draft.config.background.type === 'color' ? (
                  <input
                    type="color"
                    value={draft.config.background.color}
                    onChange={(event) =>
                      setDraft({ ...draft, config: { ...draft.config, background: { ...draft.config.background, color: event.target.value } } })
                    }
                    className="h-8 w-10 cursor-pointer rounded-lg border border-line bg-transparent p-0.5"
                  />
                ) : null}
                {draft.config.background.type === 'image' ? (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
                      {busy === 'upload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} 上传图片
                    </Button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (file) void upload(file)
                        event.target.value = ''
                      }}
                    />
                    {draft.config.background.url ? (
                      <img src={draft.config.background.url} alt="" className="h-9 w-16 rounded-lg object-cover" />
                    ) : null}
                  </>
                ) : null}
              </div>
              {draft.config.background.type !== 'none' ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label={`遮罩 ${draft.config.background.overlay}%`} hint="调高会让文字更清楚">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={draft.config.background.overlay}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            background: { ...draft.config.background, overlay: Number(event.target.value) },
                          },
                        })
                      }
                      className="w-full accent-[hsl(var(--accent))]"
                    />
                  </Field>
                  <Field label={`模糊 ${draft.config.background.blur}px`}>
                    <input
                      type="range"
                      min={0}
                      max={24}
                      value={draft.config.background.blur}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            background: { ...draft.config.background, blur: Number(event.target.value) },
                          },
                        })
                      }
                      className="w-full accent-[hsl(var(--accent))]"
                    />
                  </Field>
                </div>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <Button variant="primary" onClick={save} disabled={busy !== null}>
                {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} 保存配置
              </Button>
              <span className="text-[11px] text-muted">保存后回到导航页即可看到效果。</span>
            </div>
          </div>
        )}
      </Panel>

      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title="删除导航配置" description="只删除这套视图配置，不会动收藏和分组。">
        <p className="text-[12.5px] text-muted">确定删除「{deleting?.name}」吗？</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleting(null)}>取消</Button>
          <Button variant="danger" onClick={remove} disabled={busy !== null}>删除</Button>
        </div>
      </Modal>
    </div>
  )
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function DataPanel() {
  const toast = useToast()
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const download = async (kind: 'html' | 'json') => {
    setBusy(kind)
    try {
      const text = kind === 'html' ? await api.exportHtml() : await api.exportJson()
      const blob = new Blob([text], { type: kind === 'html' ? 'text/html' : 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `nest-bookmarks-${new Date().toISOString().slice(0, 10)}.${kind}`
      anchor.click()
      URL.revokeObjectURL(url)
      toast('已导出')
    } catch (error) {
      toast((error as Error).message || '导出失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const importFile = async (file: File) => {
    setBusy('import')
    setResult(null)
    try {
      const text = await file.text()
      const res = await api.importData(text, file.name)
      setResult(
        `导入完成：新增 ${res.bookmarks} 条收藏、${res.folders} 个分组${res.skipped ? `，跳过 ${res.skipped} 条` : ''}${res.merged ? '（与现有数据合并）' : ''}。`,
      )
      await invalidateAll(qc)
      toast('导入完成')
    } catch (error) {
      toast((error as Error).message || '导入失败', 'error')
    } finally {
      setBusy(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const restore = async (file: File) => {
    setBusy('restore')
    try {
      const text = await file.text()
      const res = await api.restoreBackup(text)
      setResult(`备份已恢复：${res.bookmarks} 条收藏、${res.collections} 个分组。`)
      await invalidateAll(qc)
      toast('备份已恢复')
    } catch (error) {
      toast((error as Error).message || '恢复失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <Panel title="导出" description="把收藏带走，HTML 可以直接再导回任何浏览器。">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => download('html')} disabled={busy !== null}>
            <FileText className="h-4 w-4" /> 导出书签 HTML
          </Button>
          <Button variant="secondary" onClick={() => download('json')} disabled={busy !== null}>
            <FileJson className="h-4 w-4" /> 导出完整备份
          </Button>
        </div>
      </Panel>

      <Panel title="导入" description="支持 Chrome / Edge / Safari / Firefox 导出的书签 HTML，以及 Nest 的完整备份 JSON。">
        <label
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            const file = event.dataTransfer.files[0]
            if (!file) return
            if (file.name.endsWith('.json')) void restore(file)
            else void importFile(file)
          }}
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-ink/[0.015] px-4 py-8 text-center transition hover:border-accent/40 hover:bg-accent-soft/30 dark:bg-white/[0.02]"
        >
          {busy === 'import' || busy === 'restore' ? <Loader2 className="h-5 w-5 animate-spin text-accent" /> : <Upload className="h-5 w-5 text-accent" />}
          <span className="text-[13px] font-medium">点击选择文件，或拖到这里</span>
          <span className="text-[11.5px] text-muted">浏览器书签 HTML · Nest 备份 JSON</span>
          <input
            ref={fileRef}
            type="file"
            accept=".html,.htm,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              if (file.name.endsWith('.json')) void restore(file)
              else void importFile(file)
            }}
          />
        </label>
        {result ? <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-[12px] text-accent">{result}</p> : null}
        <p className="mt-3 text-[11px] leading-relaxed text-muted/70">
          小提示：导入是合并而不是覆盖，同一个网址会自动去重。恢复备份会按更新时间合并，不会删掉本地更新的记录。
        </p>
      </Panel>
    </div>
  )
}

function SyncPanel() {
  const { data: state, isLoading } = useSyncState()
  const toast = useToast()
  const qc = useQueryClient()
  const [form, setForm] = useState({
    enabled: false,
    kind: 'folder' as 'folder' | 'webdav' | 's3' | 'github',
    intervalMinutes: 30,
    folderPath: '',
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: '',
    s3Endpoint: '',
    s3Region: 'us-east-1',
    s3Bucket: '',
    s3AccessKeyId: '',
    s3Secret: '',
    s3PathStyle: true,
    githubOwner: '',
    githubRepo: '',
    githubPath: 'nest/sync.json',
    githubBranch: 'main',
    githubToken: '',
    passphrase: '',
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [runs, setRuns] = useState<SyncRun[]>([])

  useEffect(() => {
    if (!state) return
    const config = state.config
    setForm({
      enabled: config.enabled,
      kind: config.kind,
      intervalMinutes: config.intervalMinutes,
      folderPath: config.folder.path,
      webdavUrl: config.webdav.url,
      webdavUsername: config.webdav.username,
      webdavPassword: '',
      s3Endpoint: config.s3.endpoint,
      s3Region: config.s3.region,
      s3Bucket: config.s3.bucket,
      s3AccessKeyId: config.s3.accessKeyId,
      s3Secret: '',
      s3PathStyle: config.s3.pathStyle,
      githubOwner: config.github.owner,
      githubRepo: config.github.repo,
      githubPath: config.github.path,
      githubBranch: config.github.branch,
      githubToken: '',
      passphrase: '',
    })
    setRuns(state.runs)
  }, [state])

  const patch = () => ({
    enabled: form.enabled,
    kind: form.kind,
    intervalMinutes: form.intervalMinutes,
    folder: { path: form.folderPath },
    webdav: { url: form.webdavUrl, username: form.webdavUsername, ...(form.webdavPassword ? { password: form.webdavPassword } : {}) },
    s3: {
      endpoint: form.s3Endpoint,
      region: form.s3Region,
      bucket: form.s3Bucket,
      accessKeyId: form.s3AccessKeyId,
      pathStyle: form.s3PathStyle,
      ...(form.s3Secret ? { secretAccessKey: form.s3Secret } : {}),
    },
    github: {
      owner: form.githubOwner,
      repo: form.githubRepo,
      path: form.githubPath,
      branch: form.githubBranch,
      ...(form.githubToken ? { token: form.githubToken } : {}),
    },
    ...(form.passphrase ? { passphrase: form.passphrase } : {}),
  })

  const save = async () => {
    setBusy('save')
    try {
      await api.saveSync(patch())
      await qc.invalidateQueries({ queryKey: ['sync'] })
      setForm((prev) => ({ ...prev, webdavPassword: '', s3Secret: '', githubToken: '', passphrase: '' }))
      toast('同步设置已保存')
    } catch (error) {
      toast((error as Error).message || '保存失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const test = async () => {
    setBusy('test')
    try {
      const result = await api.testSync(patch())
      toast(result.message || '连接成功')
    } catch (error) {
      toast((error as Error).message || '连接失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const run = async () => {
    setBusy('run')
    try {
      const result = await api.runSync()
      toast(result.run.message || '同步完成')
      setRuns(result.state.runs)
      await invalidateAll(qc)
    } catch (error) {
      toast((error as Error).message || '同步失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  if (isLoading) {
    return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>
  }

  return (
    <div className="space-y-4">
      <Panel
        title="云同步"
        description="把一份快照放在 WebDAV、S3、GitHub 或本地目录里，多台设备通过它对齐收藏；导航配置和外观设置也会一起同步。"
      >
        <div className="flex items-center justify-between rounded-xl bg-ink/[0.025] px-3 py-2.5 dark:bg-white/[0.03]">
          <div className="flex items-center gap-2 text-[12.5px]">
            <ShieldCheck className={cn('h-4 w-4', state?.config.enabled ? 'text-accent' : 'text-muted')} />
            开启同步
          </div>
          <Switch checked={form.enabled} onChange={(value) => setForm((prev) => ({ ...prev, enabled: value }))} />
        </div>

        <div className="mt-4 space-y-3.5">
          <Field label="同步方式">
            <Segmented
              value={form.kind}
              onChange={(value) => setForm((prev) => ({ ...prev, kind: value as typeof form.kind }))}
              options={[
                { value: 'webdav', label: 'WebDAV' },
                { value: 's3', label: 'S3' },
                { value: 'github', label: 'GitHub' },
                { value: 'folder', label: '本地目录' },
              ]}
            />
          </Field>

          {form.kind === 'folder' ? (
            <Field label="目录路径" hint="留空则使用服务端 data/sync 目录">
              <Input placeholder="/path/to/sync" value={form.folderPath} onChange={(event) => setForm((prev) => ({ ...prev, folderPath: event.target.value }))} />
            </Field>
          ) : null}

          {form.kind === 'webdav' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="WebDAV 地址" className="sm:col-span-2">
                <Input placeholder="https://example.com/remote.php/dav/files/me" value={form.webdavUrl} onChange={(event) => setForm((prev) => ({ ...prev, webdavUrl: event.target.value }))} />
              </Field>
              <Field label="用户名">
                <Input value={form.webdavUsername} onChange={(event) => setForm((prev) => ({ ...prev, webdavUsername: event.target.value }))} />
              </Field>
              <Field label="密码" hint={state?.config.webdav.hasPassword ? '已保存，留空则不修改' : undefined}>
                <Input type="password" placeholder={state?.config.webdav.hasPassword ? '••••••' : ''} value={form.webdavPassword} onChange={(event) => setForm((prev) => ({ ...prev, webdavPassword: event.target.value }))} />
              </Field>
            </div>
          ) : null}

          {form.kind === 's3' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Endpoint" hint="AWS 可留空">
                <Input placeholder="https://s3.example.com" value={form.s3Endpoint} onChange={(event) => setForm((prev) => ({ ...prev, s3Endpoint: event.target.value }))} />
              </Field>
              <Field label="Region">
                <Input value={form.s3Region} onChange={(event) => setForm((prev) => ({ ...prev, s3Region: event.target.value }))} />
              </Field>
              <Field label="Bucket">
                <Input value={form.s3Bucket} onChange={(event) => setForm((prev) => ({ ...prev, s3Bucket: event.target.value }))} />
              </Field>
              <Field label="Access Key ID">
                <Input value={form.s3AccessKeyId} onChange={(event) => setForm((prev) => ({ ...prev, s3AccessKeyId: event.target.value }))} />
              </Field>
              <Field label="Secret Access Key" hint={state?.config.s3.hasSecret ? '已保存，留空则不修改' : undefined}>
                <Input type="password" placeholder={state?.config.s3.hasSecret ? '••••••' : ''} value={form.s3Secret} onChange={(event) => setForm((prev) => ({ ...prev, s3Secret: event.target.value }))} />
              </Field>
              <Field label="Path Style" hint="MinIO / 自建 S3 通常需要开启">
                <div className="flex h-10 items-center gap-2 rounded-xl border border-line px-3">
                  <Switch checked={form.s3PathStyle} onChange={(value) => setForm((prev) => ({ ...prev, s3PathStyle: value }))} />
                  <span className="text-[12px] text-muted">{form.s3PathStyle ? '已开启' : '未开启'}</span>
                </div>
              </Field>
            </div>
          ) : null}

          {form.kind === 'github' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Owner" hint="用户名或组织名">
                <Input placeholder="Snowkei" value={form.githubOwner} onChange={(event) => setForm((prev) => ({ ...prev, githubOwner: event.target.value }))} />
              </Field>
              <Field label="仓库">
                <Input placeholder="nest-sync" value={form.githubRepo} onChange={(event) => setForm((prev) => ({ ...prev, githubRepo: event.target.value }))} />
              </Field>
              <Field label="文件路径">
                <Input placeholder="nest/sync.json" value={form.githubPath} onChange={(event) => setForm((prev) => ({ ...prev, githubPath: event.target.value }))} />
              </Field>
              <Field label="分支">
                <Input placeholder="main" value={form.githubBranch} onChange={(event) => setForm((prev) => ({ ...prev, githubBranch: event.target.value }))} />
              </Field>
              <Field label="Token" className="sm:col-span-2" hint={state?.config.github.hasToken ? '已保存，留空则不修改' : '建议单独建一个只对同步仓库有 contents 读写权限的 fine-grained token'}>
                <Input type="password" placeholder={state?.config.github.hasToken ? '••••••' : 'github_pat_…'} value={form.githubToken} onChange={(event) => setForm((prev) => ({ ...prev, githubToken: event.target.value }))} />
              </Field>
              <p className="text-[11px] leading-relaxed text-muted sm:col-span-2">
                工作原理：把快照写到仓库里的一个 JSON 文件。仓库本身可以是私有的，记得别把 Token 提交进任何代码。
              </p>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="自动同步间隔（分钟）">
              <Input type="number" min={5} max={1440} value={form.intervalMinutes} onChange={(event) => setForm((prev) => ({ ...prev, intervalMinutes: Number(event.target.value) }))} />
            </Field>
            <Field label="端到端口令" hint={state?.config.hasPassphrase ? '已设置，留空则不修改' : '可选，设置后快照会加密'}>
              <Input type="password" placeholder={state?.config.hasPassphrase ? '••••••' : '可选'} value={form.passphrase} onChange={(event) => setForm((prev) => ({ ...prev, passphrase: event.target.value }))} />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" onClick={save} disabled={busy !== null}>
              {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} 保存设置
            </Button>
            <Button variant="secondary" onClick={test} disabled={busy !== null}>
              {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ServerCog className="h-4 w-4" />} 测试连接
            </Button>
            <Button variant="secondary" onClick={run} disabled={busy !== null || !state?.config.enabled}>
              {busy === 'run' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} 立即同步
            </Button>
            {state?.config.lastSyncAt ? (
              <span className="text-[11px] text-muted">上次同步 {relativeTime(state.config.lastSyncAt)}</span>
            ) : null}
            {state?.config.lastError ? <span className="text-[11px] text-red-500">{state.config.lastError}</span> : null}
          </div>
        </div>
      </Panel>

      <Panel title="同步记录" description="最近几次同步的结果。">
        {runs.length === 0 ? (
          <p className="text-[12px] text-muted">还没有同步记录。</p>
        ) : (
          <div className="space-y-1.5">
            {runs.slice(0, 8).map((run) => (
              <div key={run.id} className="flex items-center gap-2 rounded-xl border border-line/70 px-3 py-2 text-[11.5px]">
                <Badge tone={run.ok ? 'green' : 'red'}>{run.ok ? '成功' : '失败'}</Badge>
                <span className="text-muted">{formatDate(run.startedAt)}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{run.message}</span>
                <span className="text-muted/70">+{run.added} / ~{run.updated}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

function AccountPanel() {
  const { data: me } = useMe()
  const { data: settingsData } = useSettings()
  const toast = useToast()
  const [allowRegistration, setAllowRegistration] = useState(false)
  useEffect(() => {
    if (settingsData?.settings['auth.allowRegistration'] !== undefined) {
      setAllowRegistration(Boolean(settingsData.settings['auth.allowRegistration']))
    }
  }, [settingsData])
  const saveRegistration = async (value: boolean) => {
    setAllowRegistration(value)
    try {
      await api.saveSetting('auth.allowRegistration', value)
      toast(value ? '已允许新用户注册' : '已关闭注册')
    } catch (error) {
      setAllowRegistration(!value)
      toast((error as Error).message || '保存失败', 'error')
    }
  }
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [tokens, setTokens] = useState<{ id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[]>([])
  const [newToken, setNewToken] = useState<string | null>(null)
  const [tokenName, setTokenName] = useState('浏览器插件')
  const [busy, setBusy] = useState(false)

  const loadTokens = async () => {
    try {
      const result = await api.listTokens()
      setTokens(result.items)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void loadTokens()
  }, [])

  const changePassword = async () => {
    if (next.length < 8) {
      toast('新密码至少 8 位', 'error')
      return
    }
    setBusy(true)
    try {
      await api.changePassword(current, next)
      toast('密码已更新')
      setCurrent('')
      setNext('')
    } catch (error) {
      toast((error as Error).message || '修改失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const createToken = async () => {
    setBusy(true)
    try {
      const result = await api.createToken(tokenName.trim() || 'API Token')
      setNewToken(result.token)
      await loadTokens()
      toast('Token 已创建，请立刻复制保存')
    } catch (error) {
      toast((error as Error).message || '创建失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const removeToken = async (id: string) => {
    try {
      await api.deleteToken(id)
      await loadTokens()
      toast('已撤销')
    } catch (error) {
      toast((error as Error).message || '撤销失败', 'error')
    }
  }

  return (
    <div className="space-y-4">
      <Panel title="账号" description="这是你自己的账号；同一实例可以邀请家人或朋友各用各的空间。">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-[15px] font-semibold text-accent">
            {(me?.user.displayName || me?.user.username || 'N').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div className="text-[14px] font-medium">{me?.user.displayName || me?.user.username}</div>
            <div className="text-[11.5px] text-muted">@{me?.user.username} · 创建于 {formatDate(me?.user.createdAt)}</div>
          </div>
        </div>
      </Panel>

      {me?.user.role === 'admin' ? (
        <Panel title="新成员" description="关闭后只有已有账号能登录；第一个账号始终是管理员。">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px]">允许新用户注册</div>
              <p className="mt-0.5 text-[11.5px] text-muted">打开后，登录页会出现「创建账号」入口。</p>
            </div>
            <Switch checked={allowRegistration} onChange={saveRegistration} />
          </div>
        </Panel>
      ) : null}

      <Panel title="修改密码" description="修改后，其他设备上的登录状态会失效。">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="当前密码">
            <Input type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="新密码">
            <Input type="password" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <Button className="mt-3" variant="secondary" onClick={changePassword} disabled={busy || !current || !next}>
          <KeyRound className="h-4 w-4" /> 更新密码
        </Button>
      </Panel>

      <Panel title="API Token" description="给浏览器插件或其他客户端使用，可随时撤销。">
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-48">
            <Field label="名称">
              <Input value={tokenName} onChange={(event) => setTokenName(event.target.value)} />
            </Field>
          </div>
          <Button variant="secondary" onClick={createToken} disabled={busy}>创建 Token</Button>
        </div>
        {newToken ? (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-accent">{newToken}</code>
            <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(newToken); toast('已复制') }}>
              <Copy className="h-3.5 w-3.5" /> 复制
            </Button>
          </div>
        ) : null}
        <div className="mt-3 space-y-1.5">
          {tokens.length === 0 ? (
            <p className="text-[12px] text-muted">还没有 Token。</p>
          ) : (
            tokens.map((token) => (
              <div key={token.id} className="flex items-center gap-2 rounded-xl border border-line/70 px-3 py-2">
                <KeyRound className="h-3.5 w-3.5 text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px]">{token.name}</div>
                  <div className="truncate text-[10.5px] text-muted">
                    {token.prefix}… · 创建 {formatDate(token.createdAt)}{token.lastUsedAt ? ` · 最近使用 ${relativeTime(token.lastUsedAt)}` : ''}
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="text-muted hover:text-red-500" onClick={() => removeToken(token.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))
          )}
        </div>
      </Panel>
    </div>
  )
}

function AboutPanel() {
  const { data: meta } = useMeta()
  const toast = useToast()
  const [health, setHealth] = useState<string | null>(null)

  useEffect(() => {
    api
      .health()
      .then((result) => setHealth(result.ok ? '服务运行正常' : '服务异常'))
      .catch(() => setHealth('无法连接'))
  }, [])

  const copyExtension = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}/extension.zip`)
    toast('下载地址已复制')
  }

  return (
    <div className="space-y-4">
      <Panel title="Nest · 巢" description="把喜欢的网站，收进一个巢。">
        <div className="flex items-start gap-4">
          <img src="/logo.svg" alt="" className="h-14 w-14 rounded-2xl" />
          <div className="text-[12.5px] leading-relaxed text-muted">
            <p>版本 {meta?.version ?? '…'} · 网站收藏夹</p>
            <p className="mt-1">数据存放在你自己的服务器上；云同步只负责在多端之间传递一份快照。</p>
            <p className="mt-1">当前状态：{health ?? '检查中…'}</p>
          </div>
        </div>
      </Panel>
      <Panel title="浏览器插件" description="在网页上随手收藏，也能快速打开导航页。">
        <p className="text-[12px] leading-relaxed text-muted">
          插件使用 API Token 连接这个实例。在「账号」里创建一个 Token，然后到插件的选项页填入服务地址和 Token 即可。
        </p>
        <Button className="mt-3" variant="secondary" onClick={copyExtension}>
          <Download className="h-4 w-4" /> 复制插件下载地址
        </Button>
      </Panel>
    </div>
  )
}
