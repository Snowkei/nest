import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Density, ThemeMode } from '../lib/theme'

export type ViewMode = 'grid' | 'list'

interface UIState {
  theme: ThemeMode
  density: Density
  view: ViewMode
  sidebarOpen: boolean
  paletteOpen: boolean
  addOpen: boolean
  setTheme: (theme: ThemeMode) => void
  setDensity: (density: Density) => void
  setView: (view: ViewMode) => void
  setSidebarOpen: (open: boolean) => void
  setPaletteOpen: (open: boolean) => void
  setAddOpen: (open: boolean) => void
}

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      theme: 'system',
      density: 'cozy',
      view: 'grid',
      sidebarOpen: false,
      paletteOpen: false,
      addOpen: false,
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setView: (view) => set({ view }),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      setAddOpen: (addOpen) => set({ addOpen }),
    }),
    {
      name: 'nest-ui',
      partialize: (state) => ({ theme: state.theme, density: state.density, view: state.view }),
    },
  ),
)
