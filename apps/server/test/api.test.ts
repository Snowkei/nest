import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type AppBundle } from '../src/app'

let bundle: AppBundle
let dataDir: string
let cookie = ''

async function call(method: string, url: string, body?: unknown) {
  const response = await bundle.app.inject({
    method: method as never,
    url,
    headers: cookie ? { cookie } : {},
    payload: body as never,
  })
  return { status: response.statusCode, json: response.body ? response.json() : null, headers: response.headers }
}

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'nest-test-'))
  bundle = await buildApp({
    dataDir,
    dbFile: path.join(dataDir, 'nest.db'),
    keyFile: path.join(dataDir, 'secret.key'),
    backupDir: path.join(dataDir, 'backups'),
    publicOrigin: null,
    logLevel: 'silent',
  })
})

afterAll(async () => {
  await bundle.app.close()
  bundle.db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('api', () => {
  it('健康检查与首次注册', async () => {
    const health = await call('GET', '/api/health')
    expect(health.status).toBe(200)
    expect(health.json.name).toBe('nest')

    const register = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'tester', password: 'nesttest123', displayName: '测试' },
    })
    expect(register.statusCode).toBe(201)
    const raw = register.headers['set-cookie']
    const header = Array.isArray(raw) ? raw[0] : String(raw)
    cookie = header.split(';')[0]
    expect(cookie.startsWith('nest_session=')).toBe(true)

    const second = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'another', password: 'nesttest123' },
    })
    expect(second.statusCode).toBe(403)

    const meta = await call('GET', '/api/meta')
    expect(meta.status).toBe(200)
    expect(meta.json.hasUsers).toBe(true)
    expect(meta.json.registrationOpen).toBe(false)
    expect(meta.json.app).toBe('nest')
  })

  it('管理员可以打开注册，普通用户不行', async () => {
    const me = await call('GET', '/api/auth/me')
    expect(me.json.user.role).toBe('admin')

    const open = await call('PUT', '/api/settings', { key: 'auth.allowRegistration', value: true })
    expect(open.status).toBe(200)
    const meta = await call('GET', '/api/meta')
    expect(meta.json.registrationOpen).toBe(true)

    const joined = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'friend', password: 'nesttest123' },
    })
    expect(joined.statusCode).toBe(201)
    const rawJoined = joined.headers['set-cookie']
    const joinedCookie = (Array.isArray(rawJoined) ? rawJoined[0] : String(rawJoined)).split(';')[0]
    const friendMe = await bundle.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: joinedCookie } })
    expect(friendMe.json<{ user: { role: string } }>().user.role).toBe('member')
    const denied = await bundle.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: { cookie: joinedCookie },
      payload: { key: 'auth.allowRegistration', value: false },
    })
    expect(denied.statusCode).toBe(403)
  })

  it('未登录会被挡住', async () => {
    const response = await bundle.app.inject({ method: 'GET', url: '/api/bookmarks' })
    expect(response.statusCode).toBe(401)
  })

  it('分组与收藏的增删改查', async () => {
    const created = await call('POST', '/api/collections', { name: '工具箱', icon: '🧰' })
    expect(created.status).toBe(201)
    const collectionId = created.json.collection.id

    const bookmark = await call('POST', '/api/bookmarks', {
      url: 'github.com/Snowkei/nest?utm_source=test',
      title: 'Nest',
      collectionId,
      tags: ['代码', '开源'],
      account: { username: 'fish', plan: 'Plus', expiresAt: '2027-01-05', amount: 96, currency: 'CNY', cycle: 'yearly' },
    })
    expect(bookmark.status).toBe(201)
    expect(bookmark.json.created).toBe(true)
    expect(bookmark.json.bookmark.url).toBe('https://github.com/Snowkei/nest')
    expect(bookmark.json.bookmark.account.status).toBe('active')

    const duplicate = await call('POST', '/api/bookmarks', { url: 'https://github.com/Snowkei/nest', tags: ['新标签'] })
    expect(duplicate.status).toBe(200)
    expect(duplicate.json.created).toBe(false)
    expect(duplicate.json.bookmark.tags).toEqual(expect.arrayContaining(['代码', '新标签']))

    const list = await call('GET', '/api/bookmarks?q=Nest')
    expect(list.json.total).toBe(1)

    const filtered = await call('GET', '/api/bookmarks?account=active')
    expect(filtered.json.total).toBe(1)

    const stats = await call('GET', '/api/stats')
    expect(stats.json.bookmarks).toBe(1)
    expect(stats.json.expiring).toBeGreaterThanOrEqual(1)
  })

  it('导入 Netscape HTML 并导出', async () => {
    const html = `<DL><p><DT><H3>导入组</H3><DL><p>
      <DT><A HREF="https://example.com/">Example</A>
      <DT><A HREF="https://news.ycombinator.com/">HN</A>
    </DL><p></DL>`
    const imported = await call('POST', '/api/import', { data: html, filename: 'bookmarks.html' })
    expect(imported.status).toBe(200)
    expect(imported.json.bookmarks).toBe(2)

    const exported = await bundle.app.inject({ method: 'GET', url: '/api/export?format=html', headers: { cookie } })
    expect(exported.statusCode).toBe(200)
    expect(exported.body).toContain('Example')
    expect(exported.body).toContain('NETSCAPE-Bookmark-file-1')
  })

  it('回收站、恢复与批量操作', async () => {
    const list = await call('GET', '/api/bookmarks')
    const target = list.json.items[0]
    const removed = await call('DELETE', `/api/bookmarks/${target.id}`)
    expect(removed.status).toBe(200)

    const inTrash = await call('GET', '/api/bookmarks?trash=true')
    expect(inTrash.json.items.some((item: { id: string }) => item.id === target.id)).toBe(true)
    const normal = await call('GET', '/api/bookmarks')
    expect(normal.json.items.some((item: { id: string }) => item.id === target.id)).toBe(false)

    const restored = await call('POST', `/api/bookmarks/${target.id}/restore`)
    expect(restored.status).toBe(200)
    const after = await call('GET', '/api/bookmarks')
    expect(after.json.items.some((item: { id: string }) => item.id === target.id)).toBe(true)

    const bulk = await call('POST', '/api/bookmarks/bulk', {
      ids: [target.id],
      action: { type: 'tag', add: ['批量'] },
    })
    expect(bulk.status).toBe(200)
    const tagged = await call('GET', '/api/bookmarks?tag=批量')
    expect(tagged.json.total).toBeGreaterThanOrEqual(1)
  })

  it('文件夹同步可写可读，二次合并幂等', async () => {
    const folder = path.join(dataDir, 'sync')
    const saved = await call('PUT', '/api/sync', { kind: 'folder', enabled: true, folder: { path: folder } })
    expect(saved.status).toBe(200)

    const first = await call('POST', '/api/sync/run')
    expect(first.status).toBe(200)
    expect(first.json.run.ok).toBe(true)

    const second = await call('POST', '/api/sync/run')
    expect(second.json.run.ok).toBe(true)
    expect(second.json.run.added).toBe(0)
    expect(second.json.run.updated).toBe(0)
  })

  it('导航配置可创建、修改，并随快照同步', async () => {
    const created = await call('POST', '/api/nav-profiles', {
      name: '配置一',
      config: { groups: [], columns: 3, background: { type: 'color', color: '#223344' } },
    })
    expect(created.status).toBe(201)
    expect(created.json.profile.name).toBe('配置一')
    expect(created.json.profile.config.columns).toBe(3)

    const updated = await call('PATCH', `/api/nav-profiles/${created.json.profile.id}`, {
      name: '工作台',
      config: { showRadar: false, note: '专注做事' },
    })
    expect(updated.json.profile.name).toBe('工作台')
    expect(updated.json.profile.config.showRadar).toBe(false)
    expect(updated.json.profile.config.note).toBe('专注做事')

    const list = await call('GET', '/api/nav-profiles')
    expect(list.json.items.length).toBeGreaterThanOrEqual(1)

    const dup = await call('POST', `/api/nav-profiles/${created.json.profile.id}/duplicate`)
    expect(dup.json.profile.name).toContain('副本')

    const removed = await call('DELETE', `/api/nav-profiles/${dup.json.profile.id}`)
    expect(removed.json.ok).toBe(true)
  })

  it('分组可保存封面、强调色与导航页可见性', async () => {
    const created = await call('POST', '/api/collections', {
      name: '影音',
      icon: '🎬',
      coverUrl: '/api/uploads/demo.png',
      accent: '#aa3311',
      showInNav: false,
    })
    expect(created.status).toBe(201)
    expect(created.json.collection.accent).toBe('#aa3311')
    expect(created.json.collection.showInNav).toBe(false)
    const list = await call('GET', '/api/collections')
    const found = list.json.items.find((item: { id: string }) => item.id === created.json.collection.id)
    expect(found.coverUrl).toBe('/api/uploads/demo.png')
    expect(found.showInNav).toBe(false)
  })

  it('智能整理能生成建议并按标签归档', async () => {
    await call('POST', '/api/bookmarks', { url: 'https://a.example.com/1', title: 'A1', tags: ['整理标签'] })
    await call('POST', '/api/bookmarks', { url: 'https://a.example.com/2', title: 'A2', tags: ['整理标签'] })
    const preview = await call('GET', '/api/organize/preview?scope=all')
    expect(preview.status).toBe(200)
    const cluster = preview.json.clusters.find((item: { label: string }) => item.label === '整理标签')
    expect(cluster).toBeTruthy()

    const applied = await call('POST', '/api/organize/apply', {
      clusters: [{ name: '整理标签', icon: '🏷️', bookmarkIds: cluster.bookmarkIds }],
    })
    expect(applied.status).toBe(200)
    expect(applied.json.moved).toBeGreaterThanOrEqual(2)
  })

  it('背景图上传后可读取', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const saved = await call('POST', '/api/uploads', { data: png })
    expect(saved.status).toBe(201)
    expect(saved.json.url.startsWith('/api/uploads/')).toBe(true)
    const file = await bundle.app.inject({ method: 'GET', url: saved.json.url })
    expect(file.statusCode).toBe(200)
    expect(file.headers['content-type']).toContain('image/png')
  })

  it('同步快照带上了导航配置与设置', async () => {
    await call('PUT', '/api/settings', { key: 'ui.view', value: 'list' })
    const folder = path.join(dataDir, 'sync-v2')
    await call('PUT', '/api/sync', { kind: 'folder', enabled: true, folder: { path: folder } })
    const run = await call('POST', '/api/sync/run')
    expect(run.json.run.ok).toBe(true)
    const backup = await call('GET', '/api/export?format=json')
    const snapshot = backup.json
    expect(Array.isArray(snapshot.navProfiles)).toBe(true)
    expect(snapshot.navProfiles.length).toBeGreaterThanOrEqual(1)
    expect(snapshot.settings.some((item: { key: string }) => item.key === 'ui.view')).toBe(true)
  })

  it('API Token 可调用且撤销后失效', async () => {
    const created = await call('POST', '/api/auth/tokens', { name: 'ci' })
    const token = created.json.token as string
    expect(token.startsWith('nest_')).toBe(true)

    const withToken = await bundle.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(withToken.statusCode).toBe(200)

    await call('DELETE', `/api/auth/tokens/${created.json.id}`)
    const after = await bundle.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(after.statusCode).toBe(401)
  })

  it('分组规则可以导入、导出并归类', async () => {
    const rules = {
      bundles: [
        {
          name: '设计素材',
          icon: '🎨',
          match: 'any',
          rules: [
            { field: 'tag', op: 'has', value: 'design' },
            { field: 'domain', op: 'contains', value: 'dribbble.com' },
          ],
        },
        {
          name: '开发资源',
          icon: '🧰',
          rules: [{ field: 'domain', op: 'contains', value: 'github.com' }],
        },
      ],
    }
    const imported = await call('POST', '/api/rules/import', { rules, apply: true })
    expect(imported.status).toBe(200)
    expect(imported.json.ok).toBe(true)
    expect(imported.json.bundles.map((item: { name: string }) => item.name)).toEqual(['设计素材', '开发资源'])
    expect(imported.json.moved).toBeGreaterThanOrEqual(1)

    const exported = await call('GET', '/api/rules/export')
    expect(exported.status).toBe(200)
    expect(exported.json.bundles.some((item: { name: string }) => item.name === '设计素材')).toBe(true)

    const bad = await call('POST', '/api/rules/import', { rules: { nope: true } })
    expect(bad.json.errors.length).toBeGreaterThan(0)
  })

  it('成员只能看到管理员分享的分组，且只读', async () => {
    await call('PUT', '/api/settings', { key: 'auth.allowRegistration', value: true })
    const created = await call('POST', '/api/collections', { name: '共享工具箱', shared: true })
    expect(created.status).toBe(201)
    const sharedId = created.json.collection.id as string
    await call('POST', '/api/bookmarks', { url: 'https://shared.example.com/', title: '共享站点', collectionId: sharedId })

    const reg = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'member1', password: 'member12345' },
    })
    expect(reg.statusCode).toBe(201)
    const raw = reg.headers['set-cookie']
    const memberCookie = (Array.isArray(raw) ? raw[0] : String(raw)).split(';')[0]

    const list = await bundle.app.inject({ method: 'GET', url: '/api/collections', headers: { cookie: memberCookie } })
    expect(list.statusCode).toBe(200)
    expect(list.json().items.some((item: { id: string }) => item.id === sharedId)).toBe(true)

    const bookmarks = await bundle.app.inject({ method: 'GET', url: '/api/bookmarks?q=共享', headers: { cookie: memberCookie } })
    expect(bookmarks.statusCode).toBe(200)
    expect(bookmarks.json().items.some((item: { title: string }) => item.title === '共享站点')).toBe(true)

    const editCollection = await bundle.app.inject({
      method: 'PATCH',
      url: `/api/collections/${sharedId}`,
      headers: { cookie: memberCookie },
      payload: { name: '改名失败' },
    })
    expect(editCollection.statusCode).toBeGreaterThanOrEqual(400)

    const bookmarkId = bookmarks.json().items[0].id as string
    const editBookmark = await bundle.app.inject({
      method: 'PATCH',
      url: `/api/bookmarks/${bookmarkId}`,
      headers: { cookie: memberCookie },
      payload: { title: '改标题失败' },
    })
    expect(editBookmark.statusCode).toBeGreaterThanOrEqual(400)

    await call('PUT', '/api/settings', { key: 'auth.allowRegistration', value: false })
  })
})
