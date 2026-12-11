import { useEffect, useMemo, useRef, useState } from 'react'
import { Image as ImageIcon, Loader2, Sparkles, Upload } from 'lucide-react'
import type { Collection } from '@nest/core'
import { buildTree, flattenTree, SMART_PRESETS } from '@nest/core'
import { Button, Field, Input, Modal, Segmented, Select, Switch, Textarea, useToast } from './ui'
import { cn } from '../lib/format'
import { api } from '../lib/api'
import { invalidateAll, useCollections } from '../lib/queries'
import { useQueryClient } from '@tanstack/react-query'

const EMOJIS = ['🗂️', '🧰', '✨', '📚', '🎨', '💻', '🧠', '🎧', '🎬', '🍜', '🏠', '💰', '🧭', '🌱', '🔮', '📮', '🛠️', '🧪']
const COLORS = ['#3f6b4f', '#b45309', '#2563eb', '#9d174d', '#6d28d9', '#0f766e', '#b91c1c', '#4b5563']

export function CollectionEditor({
  open,
  onClose,
  collection,
  defaultParentId,
}: {
  open: boolean
  onClose: () => void
  collection?: Collection | null
  defaultParentId?: string | null
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const { data } = useCollections()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState('🗂️')
  const [color, setColor] = useState<string | null>(null)
  const [parentId, setParentId] = useState('')
  const [kind, setKind] = useState<'folder' | 'smart'>('folder')
  const [preset, setPreset] = useState(SMART_PRESETS[0]?.id ?? '')
  const [coverUrl, setCoverUrl] = useState<string | null>(null)
  const [accent, setAccent] = useState<string | null>(null)
  const [showInNav, setShowInNav] = useState(true)
  const [shared, setShared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const coverRef = useRef<HTMLInputElement>(null)
  const editing = Boolean(collection)

  useEffect(() => {
    if (!open) return
    setName(collection?.name ?? '')
    setDescription(collection?.description ?? '')
    setIcon(collection?.icon ?? '🗂️')
    setColor(collection?.color ?? null)
    setParentId(collection?.parentId ?? defaultParentId ?? '')
    setKind(collection?.kind === 'smart' ? 'smart' : 'folder')
    setCoverUrl(collection?.coverUrl ?? null)
    setAccent(collection?.accent ?? null)
    setShowInNav(collection?.showInNav !== false)
    setShared(Boolean(collection?.shared))
    const presetId = SMART_PRESETS.find((item) =>
      JSON.stringify(item.rules) === JSON.stringify(collection?.rules ?? null),
    )?.id
    setPreset(presetId ?? SMART_PRESETS[0]?.id ?? '')
  }, [open, collection, defaultParentId])

  const parentOptions = useMemo(() => {
    const items = (data?.items ?? []).filter((c) => c.kind !== 'smart' && c.id !== collection?.id)
    return flattenTree(buildTree(items)).map((node) => ({
      id: node.id,
      label: `${'　'.repeat(node.depth)}${node.icon ? `${node.icon} ` : ''}${node.name}`,
    }))
  }, [data, collection?.id])

  const submit = async () => {
    if (!name.trim()) {
      toast('给分组起个名字吧', 'error')
      return
    }
    setBusy(true)
    const chosen = SMART_PRESETS.find((item) => item.id === preset)
    const payload = {
      name: name.trim(),
      description: description.trim(),
      icon,
      color,
      parentId: parentId || null,
      coverUrl,
      accent,
      showInNav,
      shared,
      kind,
      rules: kind === 'smart' ? chosen?.rules : { match: 'all' as const, rules: [] },
    }
    try {
      if (editing && collection) await api.updateCollection(collection.id, payload)
      else await api.createCollection(payload)
      await invalidateAll(qc)
      toast(editing ? '分组已更新' : '分组已创建')
      onClose()
    } catch (error) {
      toast((error as Error).message || '保存失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? '编辑分组' : '新建分组'}
      description={kind === 'smart' ? '按规则自动聚拢收藏，不用手动搬来搬去' : '把同类的地方放进同一个抽屉'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={kind}
          onChange={(value) => setKind(value)}
          options={[
            { value: 'folder', label: '普通分组' },
            { value: 'smart', label: '智能分组' },
          ]}
        />

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="名称">
              <Input autoFocus placeholder="例如：设计灵感" value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
          </div>
          <div className="w-24">
            <Field label="图标">
              <Input className="text-center text-lg" maxLength={4} value={icon} onChange={(event) => setIcon(event.target.value)} />
            </Field>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {EMOJIS.map((emoji) => (
            <button
              key={emoji}
              onClick={() => setIcon(emoji)}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg text-base transition hover:bg-ink/[0.05] dark:hover:bg-white/[0.06]',
                icon === emoji && 'bg-accent-soft ring-1 ring-accent/30',
              )}
            >
              {emoji}
            </button>
          ))}
        </div>

        {kind === 'folder' ? (
          <>
            <Field label="描述" hint="可选">
              <Textarea rows={2} placeholder="这个分组收什么？" value={description} onChange={(event) => setDescription(event.target.value)} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="上级分组">
                <Select value={parentId} onChange={(event) => setParentId(event.target.value)}>
                  <option value="">顶层</option>
                  {parentOptions.map((option) => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="强调色">
                <div className="flex h-10 items-center gap-1.5">
                  <button
                    onClick={() => setColor(null)}
                    className={cn('h-6 w-6 rounded-full border border-line bg-surface text-[10px] text-muted', !color && 'ring-2 ring-ink/30')}
                  >
                    —
                  </button>
                  {COLORS.map((value) => (
                    <button
                      key={value}
                      onClick={() => setColor(value)}
                      style={{ backgroundColor: value }}
                      className={cn('h-6 w-6 rounded-full transition', color === value ? 'ring-2 ring-offset-2 ring-ink/40 ring-offset-paper' : 'hover:scale-110')}
                    />
                  ))}
                </div>
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="封面图" hint="可选，显示在分组卡片上">
                <div className="flex items-center gap-2">
                  {coverUrl ? <img src={coverUrl} alt="" className="h-10 w-16 rounded-lg object-cover" /> : <div className="flex h-10 w-16 items-center justify-center rounded-lg border border-dashed border-line text-muted"><ImageIcon className="h-4 w-4" /></div>}
                  <Button variant="secondary" size="sm" type="button" onClick={() => coverRef.current?.click()} disabled={uploading}>
                    {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} 上传
                  </Button>
                  {coverUrl ? <button className="text-[11px] text-muted hover:text-ink" onClick={() => setCoverUrl(null)}>移除</button> : null}
                  <input
                    ref={coverRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    className="hidden"
                    onChange={async (event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (!file) return
                      setUploading(true)
                      try {
                        const data = await new Promise<string>((resolve, reject) => {
                          const reader = new FileReader()
                          reader.onload = () => resolve(String(reader.result ?? ''))
                          reader.onerror = () => reject(new Error('读取失败'))
                          reader.readAsDataURL(file)
                        })
                        const result = await api.uploadBackground(data)
                        setCoverUrl(result.url)
                      } catch (error) {
                        toast((error as Error).message || '上传失败', 'error')
                      } finally {
                        setUploading(false)
                      }
                    }}
                  />
                </div>
              </Field>
              <Field label="独立强调色" hint="可选，覆盖全局主题色">
                <div className="flex h-10 items-center gap-1.5">
                  <button onClick={() => setAccent(null)} className={cn('h-6 w-6 rounded-full border border-line bg-surface text-[10px] text-muted', !accent && 'ring-2 ring-ink/30')}>—</button>
                  {COLORS.map((value) => (
                    <button
                      key={value}
                      onClick={() => setAccent(value)}
                      style={{ backgroundColor: value }}
                      className={cn('h-6 w-6 rounded-full transition', accent === value ? 'ring-2 ring-offset-2 ring-ink/40 ring-offset-paper' : 'hover:scale-110')}
                    />
                  ))}
                </div>
              </Field>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-line/70 px-3 py-2 text-[12.5px]">
              在左侧边栏和导航页显示这个分组
              <Switch checked={showInNav} onChange={setShowInNav} />
            </div>
            <div className="flex items-center justify-between rounded-xl border border-line/70 px-3 py-2 text-[12.5px]">
              <span>
                分享给成员
                <span className="ml-1.5 text-[11px] text-muted">成员只能查看，不能修改</span>
              </span>
              <Switch checked={shared} onChange={setShared} />
            </div>
          </>
        ) : (
          <div className="space-y-3 rounded-2xl border border-line bg-ink/[0.02] p-3 dark:bg-white/[0.02]">
            <div className="flex items-center gap-2 text-[12px] text-muted">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              智能分组会自动收录符合条件的收藏，无需手动维护
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {SMART_PRESETS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setPreset(item.id)}
                  className={cn(
                    'rounded-xl border px-3 py-2.5 text-left text-[12.5px] transition',
                    preset === item.id ? 'border-accent/50 bg-accent-soft text-accent' : 'border-line bg-surface hover:border-ink/20',
                  )}
                >
                  <div className="font-medium">{item.name}</div>
                  <div className="mt-0.5 text-[11px] text-muted">{describePreset(item.id)}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function describePreset(id: string): string {
  switch (id) {
    case 'recent':
      return '最近 7 天收藏的网站'
    case 'expiring':
      return '30 天内到期的会员'
    case 'expired':
      return '已经过期、该续费了'
    case 'unsorted':
      return '还没放进任何分组'
    default:
      return '手动置顶的收藏'
  }
}
