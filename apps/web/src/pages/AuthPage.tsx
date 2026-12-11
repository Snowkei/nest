import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Loader2, LockKeyhole, UserRound } from 'lucide-react'
import { Button, Input, useToast } from '../components/ui'
import { api } from '../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { useMeta } from '../lib/queries'

export function AuthPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { data: meta } = useMeta()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const firstRun = meta ? !meta.hasUsers : false
  const canRegister = meta ? meta.registrationOpen : false

  useEffect(() => {
    if (firstRun) setMode('register')
  }, [firstRun])

  useEffect(() => {
    api
      .health()
      .then(() => {
        api
          .me()
          .then(() => navigate('/', { replace: true }))
          .catch(() => undefined)
      })
      .catch(() => setError('无法连接到 Nest 服务，请确认它已经启动'))
  }, [navigate])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!username.trim() || !password) return
    setBusy(true)
    setError(null)
    try {
      if (mode === 'register') {
        await api.register(username.trim(), password, displayName.trim() || undefined)
      } else {
        await api.login(username.trim(), password)
      }
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      navigate('/', { replace: true })
    } catch (err) {
      const message = (err as Error).message || '登录失败'
      setError(message)
      toast(message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#1d2922] p-12 text-[#f2ede2] lg:flex">
        <div className="absolute inset-0 opacity-[0.18]" style={{ backgroundImage: 'radial-gradient(circle at 20% 20%, #d9c9a3 0, transparent 45%), radial-gradient(circle at 80% 80%, #7fa88f 0, transparent 40%)' }} />
        <div className="relative">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="" className="h-10 w-10 rounded-xl" />
            <div>
              <div className="font-display text-xl font-semibold tracking-wide">Nest · 巢</div>
              <div className="text-[11px] tracking-[0.2em] text-[#f2ede2]/50">YOUR QUIET CORNER OF THE WEB</div>
            </div>
          </div>
        </div>
        <div className="relative max-w-md">
          <p className="font-display text-[38px] leading-[1.25] tracking-tight text-balance">
            把喜欢的网站，
            <br />
            收进一个巢。
          </p>
          <p className="mt-5 text-[13.5px] leading-relaxed text-[#f2ede2]/65">
            分组、标签、会员到期提醒，还有一块可定制的导航页。
            收一次，手机、平板、桌面和浏览器插件上都能找到。
          </p>
          <div className="mt-10 flex gap-8 text-[11.5px] text-[#f2ede2]/45">
            <div><div className="font-display text-lg text-[#f2ede2]/85">私有</div>数据留在你自己的服务器</div>
            <div><div className="font-display text-lg text-[#f2ede2]/85">多端</div>浏览器 / 手机 / 桌面</div>
            <div><div className="font-display text-lg text-[#f2ede2]/85">开放</div>随时导入导出</div>
          </div>
        </div>
        <div className="relative text-[11px] text-[#f2ede2]/35">Nest · 把喜欢的网站收进一个巢</div>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 lg:hidden">
            <img src="/logo.svg" alt="" className="mb-3 h-11 w-11 rounded-2xl" />
            <h1 className="font-display text-2xl font-semibold">Nest · 巢</h1>
          </div>
          <h2 className="font-display text-[26px] tracking-tight">{mode === 'login' ? '欢迎回来' : '开始筑巢'}</h2>
          <p className="mt-1.5 text-[13px] text-muted">
            {mode === 'login'
              ? '输入账号，回到你的收藏。'
              : firstRun
                ? '第一次部署，先创建一个管理员账号。'
                : '创建一个只属于你的账号。'}
          </p>

          <form onSubmit={submit} className="mt-7 space-y-3.5">
            <div className="relative">
              <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                className="field-lg pl-10"
                placeholder="用户名"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            {mode === 'register' ? (
              <Input
                className="field-lg"
                placeholder="昵称（可选）"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            ) : null}
            <div className="relative">
              <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                className="field-lg pl-10"
                type="password"
                placeholder={mode === 'register' ? '设置密码（至少 8 位）' : '密码'}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            {error ? <p className="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-400">{error}</p> : null}
            <Button type="submit" variant="primary" size="lg" className="w-full justify-between" disabled={busy}>
              <span>{busy ? '请稍候…' : mode === 'login' ? '进入巢' : '创建账号'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          {canRegister || mode === 'register' ? (
            <button
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login')
                setError(null)
              }}
              className="mt-5 w-full text-center text-[12px] text-muted transition hover:text-ink"
            >
              {mode === 'login' ? (firstRun ? '第一次部署？创建管理员账号' : '第一次来？创建一个账号') : '已经有账号了？去登录'}
            </button>
          ) : (
            <p className="mt-5 text-center text-[11.5px] text-muted/70">这个巢暂时不接受新成员。需要账号的话，找管理员开通。</p>
          )}
          <p className="mt-10 text-center text-[10.5px] leading-relaxed text-muted/60">
            账号与数据都保存在你自己的服务器上。
            <br />
            第一个注册的账号即为管理员。
          </p>
        </div>
      </div>
    </div>
  )
}
