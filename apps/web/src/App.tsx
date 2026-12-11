import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { Shell } from './components/Shell'
import { CommandPalette } from './components/CommandPalette'
import { Button, ToastProvider } from './components/ui'
import { AuthPage } from './pages/AuthPage'
import { NavPage } from './pages/NavPage'
import { LibraryPage } from './pages/LibraryPage'
import { TrashPage } from './pages/TrashPage'
import { SettingsPage } from './pages/SettingsPage'
import { useMe } from './lib/queries'
import { useUI } from './store/ui'
import { applyTheme, watchSystemTheme } from './lib/theme'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => (error as { status?: number }).status === 401 ? false : count < 2,
      refetchOnWindowFocus: false,
    },
  },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <Root />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

function Root() {
  const theme = useUI((s) => s.theme)
  const density = useUI((s) => s.density)
  const { data: me, isLoading, error } = useMe()
  const paletteOpen = useUI((s) => s.paletteOpen)
  const setPaletteOpen = useUI((s) => s.setPaletteOpen)
  const setAddOpen = useUI((s) => s.setAddOpen)

  useEffect(() => {
    applyTheme(theme)
    const stop = watchSystemTheme(() => {
      if (theme === 'system') applyTheme('system')
    })
    return stop
  }, [theme])

  useEffect(() => {
    document.documentElement.classList.toggle('density-compact', density === 'compact')
  }, [density])

  const openAdd = () => {
    setPaletteOpen(false)
    setAddOpen(true)
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper">
        <Loader2 className="h-5 w-5 animate-spin text-muted" />
      </div>
    )
  }

  const unauthorized = !me || (error as { status?: number } | null)?.status === 401

  if (unauthorized) {
    return (
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/auth" replace />} />
      </Routes>
    )
  }

  return (
    <>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<NavPage />} />
          <Route path="/auth" element={<Navigate to="/" replace />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="trash" element={<TrashPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onAdd={openAdd} />
    </>
  )
}

function NotFound() {
  return (
    <div className="flex h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <p className="font-display text-[42px] tracking-tight text-muted/40">404</p>
      <p className="text-[13px] text-muted">这条小路没有通向任何地方。</p>
      <Button variant="secondary" onClick={() => (window.location.href = '/')}>回到导航</Button>
    </div>
  )
}
