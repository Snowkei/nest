import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface NavState {
  /** 当前选中的导航配置 id */
  activeProfileId: string | null
  /** 侧栏折叠的分组 id */
  collapsedGroups: string[]
  /** 导航页折叠的分组 id（按 id 存，跨配置复用） */
  collapsedSections: string[]
  setActiveProfile: (id: string | null) => void
  toggleGroup: (id: string) => void
  toggleSection: (id: string) => void
  isGroupCollapsed: (id: string) => boolean
  isSectionCollapsed: (id: string) => boolean
}

export const useNav = create<NavState>()(
  persist(
    (set, get) => ({
      activeProfileId: null,
      collapsedGroups: [],
      collapsedSections: [],
      setActiveProfile: (id) => set({ activeProfileId: id }),
      toggleGroup: (id) =>
        set((state) => ({
          collapsedGroups: state.collapsedGroups.includes(id)
            ? state.collapsedGroups.filter((item) => item !== id)
            : [...state.collapsedGroups, id],
        })),
      toggleSection: (id) =>
        set((state) => ({
          collapsedSections: state.collapsedSections.includes(id)
            ? state.collapsedSections.filter((item) => item !== id)
            : [...state.collapsedSections, id],
        })),
      isGroupCollapsed: (id) => get().collapsedGroups.includes(id),
      isSectionCollapsed: (id) => get().collapsedSections.includes(id),
    }),
    { name: 'nest-nav' },
  ),
)
