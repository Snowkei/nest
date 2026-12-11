import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { BookmarkQuery } from '@nest/sdk'
import { api } from './api'
import type { BookmarkInput } from '@nest/sdk'

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.me(), retry: false, staleTime: 60_000 })
}

export function useCollections() {
  return useQuery({ queryKey: ['collections'], queryFn: () => api.listCollections(), staleTime: 10_000 })
}

export function useBookmarks(query: BookmarkQuery) {
  return useQuery({
    queryKey: ['bookmarks', query],
    queryFn: () => api.listBookmarks(query),
    placeholderData: (prev) => prev,
  })
}

export function useTags() {
  return useQuery({ queryKey: ['tags'], queryFn: () => api.tags(), staleTime: 20_000 })
}

export function useStats() {
  return useQuery({ queryKey: ['stats'], queryFn: () => api.stats(), staleTime: 20_000 })
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.settings() })
}

export function useSyncState() {
  return useQuery({ queryKey: ['sync'], queryFn: () => api.syncState() })
}

export async function invalidateAll(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ['bookmarks'] }),
    qc.invalidateQueries({ queryKey: ['collections'] }),
    qc.invalidateQueries({ queryKey: ['tags'] }),
    qc.invalidateQueries({ queryKey: ['stats'] }),
    qc.invalidateQueries({ queryKey: ['sync'] }),
  ])
}

export function useCreateBookmark() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: BookmarkInput) => api.createBookmark(input),
    onSuccess: () => invalidateAll(qc),
  })
}

export function useUpdateBookmark() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: BookmarkInput }) => api.updateBookmark(id, input),
    onSuccess: () => invalidateAll(qc),
  })
}

export function useDeleteBookmark() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, hard }: { id: string; hard?: boolean }) => api.deleteBookmark(id, hard),
    onSuccess: () => invalidateAll(qc),
  })
}

export function useVisitBookmark() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.visit(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stats'] }),
  })
}
