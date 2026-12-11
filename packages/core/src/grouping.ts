import type { Collection, ID } from './types'

export interface CollectionNode extends Collection {
  children: CollectionNode[]
  depth: number
}

/** 构建分组树。孤儿节点提升为根，环会在遍历时被截断，保证 UI 不崩。 */
export function buildTree(collections: readonly Collection[]): CollectionNode[] {
  const byId = new Map<ID, CollectionNode>()
  for (const c of collections) {
    if (c.deletedAt) continue
    byId.set(c.id, { ...c, children: [], depth: 0 })
  }
  const roots: CollectionNode[] = []
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : null
    if (parent && parent.id !== node.id) parent.children.push(node)
    else roots.push(node)
  }
  const byPosition = (a: Collection, b: Collection) =>
    a.position - b.position || a.name.localeCompare(b.name, 'zh-Hans-CN')
  const visit = (nodes: CollectionNode[], depth: number, seen: Set<ID>) => {
    nodes.sort(byPosition)
    for (const node of nodes) {
      if (seen.has(node.id)) {
        node.children = []
        continue
      }
      node.depth = depth
      seen.add(node.id)
      if (node.children.length) visit(node.children, depth + 1, seen)
    }
  }
  visit(roots, 0, new Set())
  return roots
}

export function flattenTree(nodes: readonly CollectionNode[]): CollectionNode[] {
  const out: CollectionNode[] = []
  const walk = (list: readonly CollectionNode[]) => {
    for (const n of list) {
      out.push(n)
      if (n.children.length) walk(n.children)
    }
  }
  walk(nodes)
  return out
}

export function collectionMap(collections: readonly Collection[]): Map<ID, Collection> {
  return new Map(collections.filter((c) => !c.deletedAt).map((c) => [c.id, c]))
}

export function pathTo(collections: readonly Collection[], id: ID | null | undefined): Collection[] {
  if (!id) return []
  const map = collectionMap(collections)
  const out: Collection[] = []
  let cur = map.get(id)
  const seen = new Set<ID>()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    out.unshift(cur)
    cur = cur.parentId ? map.get(cur.parentId) : undefined
  }
  return out
}

export function descendantIds(collections: readonly Collection[], id: ID): Set<ID> {
  const children = new Map<ID | null, Collection[]>()
  for (const c of collections) {
    if (c.deletedAt) continue
    const key = c.parentId ?? null
    const list = children.get(key) ?? []
    list.push(c)
    children.set(key, list)
  }
  const out = new Set<ID>()
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    if (out.has(cur)) continue
    out.add(cur)
    for (const child of children.get(cur) ?? []) stack.push(child.id)
  }
  return out
}

/** 目标父节点不能是自己或自己的后代。 */
export function canMove(collections: readonly Collection[], id: ID, newParentId: ID | null): boolean {
  if (!newParentId) return true
  if (id === newParentId) return false
  return !descendantIds(collections, id).has(newParentId)
}

/** 拖拽到两个相邻项之间时的 position。 */
export function positionBetween(prev: number | undefined, next: number | undefined): number {
  if (prev == null && next == null) return 1
  if (prev == null) return (next as number) - 1
  if (next == null) return prev + 1
  return (prev + next) / 2
}

export function nextPosition(siblings: readonly { position: number }[]): number {
  if (!siblings.length) return 1
  return Math.max(...siblings.map((s) => s.position)) + 1
}

/** 扁平列表转成带缩进的可选下拉项。 */
export function selectOptions(collections: readonly Collection[]): { id: ID; label: string; depth: number }[] {
  return flattenTree(buildTree(collections)).map((n) => ({
    id: n.id,
    label: n.name,
    depth: n.depth,
  }))
}
