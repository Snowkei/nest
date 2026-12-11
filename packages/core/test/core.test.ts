import { describe, expect, it } from 'vitest'
import {
  accountDaysLeft,
  accountState,
  buildNetscape,
  buildTree,
  canMove,
  descendantIds,
  evaluateRules,
  fallbackPalette,
  getDomain,
  mergeRecords,
  normalizeTag,
  normalizeTags,
  normalizeUrl,
  parseNetscape,
  parseSearch,
  parseTagInput,
  positionBetween,
  pruneTombstones,
  tagColor,
  urlKey,
  type Bookmark,
  type NetscapeItem,
} from '../src/index'

const now = new Date('2026-12-11T12:00:00+08:00')

function fakeBookmark(patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 'b1',
    userId: 'u1',
    collectionId: null,
    url: 'https://github.com/',
    urlNorm: 'github.com',
    title: 'GitHub',
    description: '',
    iconHash: null,
    iconUrl: null,
    account: null,
    hasPassword: false,
    pinned: false,
    visitCount: 0,
    lastVisitedAt: null,
    domain: 'github.com',
    tags: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    deletedAt: null,
    ...patch,
  } as Bookmark
}

describe('url', () => {
  it('补齐协议并去掉 www / 锚点 / 跟踪参数', () => {
    expect(normalizeUrl('github.com/Snowkei/nest')).toBe('https://github.com/Snowkei/nest')
    expect(normalizeUrl('https://www.Example.com/a/?utm_source=x&b=1#frag')).toContain('example.com/a')
    expect(normalizeUrl('https://www.Example.com/a/?utm_source=x&b=1#frag')).not.toContain('utm_source')
    expect(normalizeUrl('http://127.0.0.1:8787/api/health')).toBe('http://127.0.0.1:8787/api/health')
  })

  it('拒绝非 http(s)', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeUrl('chrome://extensions')).toBeNull()
    expect(normalizeUrl('')).toBeNull()
  })

  it('规范化后的 key 稳定且能去重', () => {
    expect(urlKey('https://Example.com/a/')).toBe(urlKey('example.com/a'))
    expect(getDomain('https://www.example.com/x')).toBe('example.com')
    const palette = fallbackPalette('github.com')
    expect(Object.keys(palette)).toEqual(['bg', 'fg', 'accent'])
    expect(palette.bg).toMatch(/^hsl\(/)
  })
})

describe('tags', () => {
  it('清洗标签', () => {
    expect(normalizeTag('  #设计   ')).toBe('设计')
    expect(normalizeTags(['设计', '设计', 'AI', ' ai ', ''])).toEqual(['设计', 'AI'])
    expect(parseTagInput('设计, 工具  灵感')).toEqual(['设计', '工具', '灵感'])
    expect(tagColor('设计')).toMatch(/^hsl\(/)
  })
})

describe('search', () => {
  it('解析限定符', () => {
    const parsed = parseSearch('#设计 site:github.com in:工具箱 is:pinned react')
    expect(parsed.tags).toEqual(['设计'])
    expect(parsed.sites).toEqual(['github.com'])
    expect(parsed.collections).toEqual(['工具箱'])
    expect(parsed.pinned).toBe(true)
    expect(parsed.terms).toEqual(['react'])
  })

  it('支持引号短语与空查询', () => {
    expect(parseSearch('"machine learning"').terms).toEqual(['machine learning'])
    expect(parseSearch('   ').terms).toEqual([])
  })
})

describe('grouping', () => {
  const items = [
    { id: 'a', parentId: null, name: '工具箱', position: 2 },
    { id: 'b', parentId: null, name: '设计', position: 1 },
    { id: 'c', parentId: 'a', name: '子组', position: 1 },
    { id: 'orphan', parentId: 'missing', name: '孤儿', position: 3 },
  ]

  it('建树、排序、提升孤儿', () => {
    const tree = buildTree(items as never)
    expect(tree.map((node) => node.id)).toEqual(['b', 'a', 'orphan'])
    expect(tree[1].children[0].id).toBe('c')
  })

  it('防环与后代查询', () => {
    expect(canMove(items as never, 'a', 'c')).toBe(false)
    expect(canMove(items as never, 'a', 'b')).toBe(true)
    expect([...descendantIds(items as never, 'a')]).toEqual(['a', 'c'])
  })

  it('位置计算', () => {
    expect(positionBetween(null, null)).toBe(1)
    expect(positionBetween(1000, 3000)).toBe(2000)
    expect(positionBetween(1000, 1002)).toBe(1001)
  })
})

describe('smart rules', () => {
  it('会员状态与剩余天数', () => {
    expect(accountDaysLeftFor({ expiresAt: '2026-12-20' })).toBe(9)
    expect(accountStateFor({ expiresAt: '2026-12-20', status: 'active' })).toBe('expiring')
    expect(accountStateFor({ expiresAt: '2026-12-01', status: 'active' })).toBe('expired')
    expect(accountStateFor({ status: 'lifetime' })).toBe('lifetime')
    expect(accountStateFor(null)).toBe('none')
  })

  it('规则求值 all / any', () => {
    const bookmark = fakeBookmark({ pinned: true, tags: ['设计'] })
    expect(evaluateRules(bookmark, { match: 'all', rules: [{ field: 'pinned', op: 'is', value: true }] }, now)).toBe(true)
    expect(
      evaluateRules(
        bookmark,
        {
          match: 'any',
          rules: [
            { field: 'domain', op: 'contains', value: 'git' },
            { field: 'tag', op: 'contains', value: '不存在' },
          ],
        },
        now,
      ),
    ).toBe(true)
    expect(evaluateRules(bookmark, { match: 'all', rules: [] }, now)).toBe(true)
  })
})

function accountDaysLeftFor(account: NonNullable<Bookmark['account']>): number | null {
  return accountDaysLeft(fakeBookmark({ account }), now)
}

function accountStateFor(account: Bookmark['account']) {
  return accountState(fakeBookmark({ account }), now)
}

describe('netscape bookmark', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1700000000">工具箱</H3>
  <DL><p>
    <DT><A HREF="https://github.com/" ADD_DATE="1700000000" TAGS="代码,开发">GitHub</A>
    <DT><A HREF="https://example.com/a">Example</A>
  </DL><p>
  <DT><A HREF="https://news.ycombinator.com/">Hacker News</A>
</DL>`

  it('解析嵌套文件夹与标签', () => {
    const parsed = parseNetscape(html)
    expect(parsed.count).toBe(3)
    const folder = parsed.items.find((item) => item.type === 'folder') as Extract<NetscapeItem, { type: 'folder' }>
    expect(folder.name).toBe('工具箱')
    const github = folder.children.find((item) => item.type === 'bookmark' && item.title === 'GitHub')
    expect(github).toMatchObject({ url: 'https://github.com/', tags: ['代码', '开发'] })
  })

  it('导出再导入保持层级', () => {
    const exported = buildNetscape([
      {
        type: 'folder',
        name: '工具箱',
        children: [{ type: 'bookmark', url: 'https://github.com/', title: 'GitHub', tags: ['代码'] }],
      },
      { type: 'bookmark', url: 'https://example.com/', title: 'Example', tags: [] },
    ])
    const reparsed = parseNetscape(exported)
    expect(reparsed.count).toBe(2)
    const folder = reparsed.items.find((item) => item.type === 'folder')
    expect(folder && folder.type === 'folder' ? folder.name : '').toBe('工具箱')
  })
})

describe('sync merge', () => {
  const local = [
    { id: 'a', title: '本地新', updatedAt: '2026-12-11T10:00:00.000Z' },
    { id: 'b', title: '本地删', updatedAt: '2026-12-11T09:20:00.000Z', deletedAt: '2026-12-11T09:20:00.000Z' },
    { id: 'c', title: '只在本地', updatedAt: '2026-12-11T08:00:00.000Z' },
  ]
  const remote = [
    { id: 'a', title: '远端旧', updatedAt: '2026-12-11T09:00:00.000Z' },
    { id: 'b', title: '远端活', updatedAt: '2026-12-11T09:10:00.000Z' },
    { id: 'd', title: '只在远端', updatedAt: '2026-12-11T08:00:00.000Z' },
  ]

  it('记录级 LWW 与墓碑', () => {
    const result = mergeRecords(local, remote)
    expect(result.merged.map((item) => item.id).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(result.merged.find((item) => item.id === 'a')?.title).toBe('本地新')
    expect(result.merged.find((item) => item.id === 'b')?.deletedAt).toBeTruthy()
    expect(result.conflicts.map((item) => item.id).sort()).toEqual(['a', 'b'])
    expect(result.stats.tombstoned).toBe(1)
  })

  it('清理过期墓碑', () => {
    const old = [{ id: 'x', title: '', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: '2026-01-02T00:00:00.000Z' }]
    expect(pruneTombstones(old, 60, new Date('2026-12-11T00:00:00Z'))).toHaveLength(0)
    expect(pruneTombstones(old, 60, new Date('2026-01-10T00:00:00Z'))).toHaveLength(1)
  })
})
