import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Plus, Trash2, UserRound } from 'lucide-react'
import type { AccountInfo, Bookmark, Collection, CustomField } from '@nest/core'
import { buildTree, flattenTree } from '@nest/core'
import { AccountChip } from './BookmarkCard'
import { Badge, Button, Field, Input, Modal, Segmented, Select, Switch, Textarea, useToast } from './ui'
import { CURRENCIES } from '../lib/format'
import { useCollections, useCreateBookmark, useUpdateBookmark } from '../lib/queries'

interface Draft {
  url: string
  title: string
  description: string
  collectionId: string
  tags: string
  pinned: boolean
  hasPassword: boolean
  accountEnabled: boolean
  account: AccountInfo
}

const emptyAccount: AccountInfo = {
  username: '',
  plan: '',
  status: 'active',
  startedAt: '',
  expiresAt: '',
  amount: undefined,
  currency: 'CNY',
  cycle: 'yearly',
  autoRenew: false,
  note: '',
  custom: [],
}

function toDraft(bookmark?: Bookmark | null, defaultCollectionId?: string | null): Draft {
  return {
    url: bookmark?.url ?? '',
    title: bookmark?.title ?? '',
    description: bookmark?.description ?? '',
    collectionId: bookmark?.collectionId ?? defaultCollectionId ?? '',
    tags: (bookmark?.tags ?? []).join(' '),
    pinned: bookmark?.pinned ?? false,
    hasPassword: bookmark?.hasPassword ?? false,
    accountEnabled: Boolean(bookmark?.account),
    account: { ...emptyAccount, ...(bookmark?.account ?? {}), custom: bookmark?.account?.custom ?? [] },
  }
}

export function BookmarkEditor({
  open,
  onClose,
  bookmark,
  defaultCollectionId,
  initialUrl,
  initialTitle,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  bookmark?: Bookmark | null
  defaultCollectionId?: string | null
  initialUrl?: string
  initialTitle?: string
  onSaved?: (bookmark: Bookmark) => void
}) {
  const toast = useToast()
  const { data } = useCollections()
  const create = useCreateBookmark()
  const update = useUpdateBookmark()
  const [draft, setDraft] = useState<Draft>(() => toDraft(bookmark, defaultCollectionId))
  const [tab, setTab] = useState<'info' | 'account'>('info')
  const editing = Boolean(bookmark)

  useEffect(() => {
    if (!open) return
    const base = toDraft(bookmark, defaultCollectionId)
    setDraft({
      ...base,
      url: initialUrl ?? base.url,
      title: initialTitle ?? base.title,
    })
    setTab('info')
  }, [open, bookmark, defaultCollectionId, initialUrl, initialTitle])

  const collectionOptions = useMemo(() => {
    const items = (data?.items ?? []).filter((c) => c.kind !== 'smart') as Collection[]
    return flattenTree(buildTree(items)).map((node) => ({
      id: node.id,
      label: `${'　'.repeat(node.depth)}${node.icon ? `${node.icon} ` : ''}${node.name}`,
    }))
  }, [data])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => ({ ...prev, [key]: value }))
  const setAccount = <K extends keyof AccountInfo>(key: K, value: AccountInfo[K]) =>
    setDraft((prev) => ({ ...prev, account: { ...prev.account, [key]: value } }))

  const setCustom = (index: number, patch: Partial<CustomField>) =>
    setDraft((prev) => ({
      ...prev,
      account: {
        ...prev.account,
        custom: (prev.account.custom ?? []).map((field, i) => (i === index ? { ...field, ...patch } : field)),
      },
    }))

  const addCustom = () =>
    setDraft((prev) => ({
      ...prev,
      account: { ...prev.account, custom: [...(prev.account.custom ?? []), { key: '', value: '' }] },
    }))

  const removeCustom = (index: number) =>
    setDraft((prev) => ({
      ...prev,
      account: { ...prev.account, custom: (prev.account.custom ?? []).filter((_, i) => i !== index) },
    }))

  const busy = create.isPending || update.isPending

  const submit = async () => {
    if (!draft.url.trim()) {
      toast('请填写网址', 'error')
      setTab('info')
      return
    }
    const tags = draft.tags
      .split(/[,，\s]+/)
      .map((tag) => tag.trim().replace(/^#/, ''))
      .filter(Boolean)
    const account: AccountInfo | null = draft.accountEnabled
      ? {
          ...draft.account,
          username: draft.account.username?.trim() || '',
          plan: draft.account.plan?.trim() || '',
          custom: (draft.account.custom ?? []).filter((field) => field.key.trim()),
        }
      : null
    const input = {
      url: draft.url.trim(),
      title: draft.title.trim(),
      description: draft.description.trim(),
      collectionId: draft.collectionId || null,
      tags,
      pinned: draft.pinned,
      hasPassword: draft.hasPassword,
      account,
    }
    try {
      if (editing && bookmark) {
        const result = await update.mutateAsync({ id: bookmark.id, input })
        toast('已保存')
        onSaved?.(result.bookmark)
      } else {
        const result = await create.mutateAsync(input)
        toast(result.created ? '已收进巢里' : '这个网址已经在巢里了，已合并信息')
        onSaved?.(result.bookmark)
      }
      onClose()
    } catch (error) {
      toast((error as Error).message || '保存失败', 'error')
    }
  }

  const preview: Bookmark = {
    id: 'preview',
    userId: '',
    collectionId: draft.collectionId || null,
    url: draft.url || 'https://example.com',
    urlNorm: '',
    title: draft.title || draft.url || '新收藏',
    description: draft.description,
    iconHash: null,
    iconUrl: null,
    account: draft.accountEnabled ? draft.account : null,
    hasPassword: draft.hasPassword,
    pinned: draft.pinned,
    visitCount: 0,
    lastVisitedAt: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
    domain: draft.url.replace(/^https?:\/\//, '').split('/')[0] ?? '',
    tags: [],
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? '编辑收藏' : '收进巢里'}
      description={editing ? '调整这条收藏的分组、标签与账号信息' : '把想留住的地方放进来'}
      width="lg"
      footer={
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-[12px] text-muted">
            <Switch checked={draft.pinned} onChange={(v) => set('pinned', v)} />
            置顶到导航页
          </label>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" onClick={submit} disabled={busy}>
              {busy ? '保存中…' : editing ? '保存修改' : '收藏'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-3 rounded-2xl border border-line bg-ink/[0.02] p-3 dark:bg-white/[0.02]">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-xl">
          {draft.accountEnabled && draft.account.expiresAt ? <CalendarClock className="h-5 w-5 text-accent" /> : <UserRound className="h-5 w-5 text-accent" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{preview.title}</div>
          <div className="truncate text-[12px] text-muted">{preview.domain}</div>
        </div>
        {draft.accountEnabled ? <AccountChip bookmark={preview} /> : <Badge tone="neutral">未记录账号</Badge>}
      </div>

      <Segmented
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'info', label: '基本信息' },
          { value: 'account', label: '会员 / 账号' },
        ]}
      />

      {tab === 'info' ? (
        <div className="space-y-3.5">
          <Field label="网址" hint="粘贴完整链接或直接输入域名，例如 github.com">
            <Input
              autoFocus
              className="field-lg font-mono text-[13px]"
              placeholder="https://…"
              value={draft.url}
              onChange={(event) => set('url', event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submit()
              }}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="名称">
              <Input placeholder="留空则使用网页标题" value={draft.title} onChange={(event) => set('title', event.target.value)} />
            </Field>
            <Field label="分组">
              <Select value={draft.collectionId} onChange={(event) => set('collectionId', event.target.value)}>
                <option value="">未分组</option>
                {collectionOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="描述" hint="一句话提醒自己为什么收藏它">
            <Textarea rows={3} placeholder="可选" value={draft.description} onChange={(event) => set('description', event.target.value)} />
          </Field>
          <Field label="标签" hint="用空格或逗号分隔，例如：设计 工具 灵感">
            <Input placeholder="#设计 #工具" value={draft.tags} onChange={(event) => set('tags', event.target.value)} />
          </Field>
          <CheckRowInline>
            <Switch checked={draft.hasPassword} onChange={(v) => set('hasPassword', v)} />
            <span>这个网站有单独密码</span>
            <span className="text-[11px] text-muted/70">（只做标记，不保存密码本身）</span>
          </CheckRowInline>
          <CheckRowInline>
            <Switch checked={draft.accountEnabled} onChange={(v) => set('accountEnabled', v)} />
            <span>记录会员 / 账号信息</span>
            <span className="text-[11px] text-muted/70">（用户名、到账日期、到期日等）</span>
          </CheckRowInline>
        </div>
      ) : (
        <div className="space-y-3.5">
          <CheckRowInline>
            <Switch checked={draft.accountEnabled} onChange={(v) => set('accountEnabled', v)} />
            <span>为这个网站记录账号与会员信息</span>
          </CheckRowInline>
          {draft.accountEnabled ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="用户名 / 账号">
                  <Input placeholder="例如 name@mail.com" value={draft.account.username ?? ''} onChange={(event) => setAccount('username', event.target.value)} />
                </Field>
                <Field label="会员套餐">
                  <Input placeholder="例如 Plus / 年费会员" value={draft.account.plan ?? ''} onChange={(event) => setAccount('plan', event.target.value)} />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="状态">
                  <Select value={draft.account.status ?? 'active'} onChange={(event) => setAccount('status', event.target.value as AccountInfo['status'])}>
                    <option value="active">生效中</option>
                    <option value="trial">试用中</option>
                    <option value="lifetime">永久</option>
                    <option value="expired">已过期</option>
                    <option value="none">未开通</option>
                  </Select>
                </Field>
                <Field label="续费周期">
                  <Select value={draft.account.cycle ?? 'yearly'} onChange={(event) => setAccount('cycle', event.target.value as AccountInfo['cycle'])}>
                    <option value="monthly">月付</option>
                    <option value="quarterly">季付</option>
                    <option value="yearly">年付</option>
                    <option value="once">买断</option>
                    <option value="custom">自定义</option>
                  </Select>
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="到账 / 开通日期">
                  <Input type="date" value={draft.account.startedAt ?? ''} onChange={(event) => setAccount('startedAt', event.target.value)} />
                </Field>
                <Field label="到期日期" hint="导航页会按剩余天数提醒你">
                  <Input type="date" value={draft.account.expiresAt ?? ''} onChange={(event) => setAccount('expiresAt', event.target.value)} />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="金额">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={draft.account.amount ?? ''}
                    onChange={(event) => setAccount('amount', event.target.value ? Number(event.target.value) : undefined)}
                  />
                </Field>
                <Field label="币种">
                  <Select value={draft.account.currency ?? 'CNY'} onChange={(event) => setAccount('currency', event.target.value)}>
                    {CURRENCIES.map((currency) => (
                      <option key={currency} value={currency}>{currency}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="自动续费">
                  <div className="flex h-10 items-center gap-2 rounded-xl border border-line px-3">
                    <Switch checked={Boolean(draft.account.autoRenew)} onChange={(v) => setAccount('autoRenew', v)} />
                    <span className="text-[12px] text-muted">{draft.account.autoRenew ? '已开启' : '未开启'}</span>
                  </div>
                </Field>
              </div>
              <Field label="备注">
                <Textarea rows={2} placeholder="例如：家庭共享 5 人、账单邮箱…" value={draft.account.note ?? ''} onChange={(event) => setAccount('note', event.target.value)} />
              </Field>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="label mb-0">自定义字段</span>
                  <Button size="sm" variant="ghost" onClick={addCustom}>
                    <Plus className="h-3.5 w-3.5" /> 添加
                  </Button>
                </div>
                {(draft.account.custom ?? []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line px-3 py-3 text-[12px] text-muted">
                    可以记录任意信息，例如「账单日」「车位号」「客服电话」。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(draft.account.custom ?? []).map((field, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          className="w-2/5"
                          placeholder="字段名"
                          value={field.key}
                          onChange={(event) => setCustom(index, { key: event.target.value })}
                        />
                        <Input
                          className="flex-1"
                          placeholder="值"
                          value={field.value}
                          onChange={(event) => setCustom(index, { value: event.target.value })}
                        />
                        <Button size="sm" variant="ghost" className="px-2 text-muted hover:text-red-500" onClick={() => removeCustom(index)} aria-label="删除字段">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="rounded-2xl border border-dashed border-line bg-ink/[0.015] px-4 py-6 text-center text-[12.5px] text-muted">
              打开上面的开关，就能为这个网站记录用户名、会员套餐、到账日期与到期日。
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}

function CheckRowInline({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink">{children}</div>
}
