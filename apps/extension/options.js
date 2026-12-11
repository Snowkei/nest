const { NestAPI } = self
const $ = (id) => document.getElementById(id)

let config = null

function setStatus(text, kind = '') {
  const el = $('status')
  el.textContent = text
  el.className = `status ${kind}`
}

function fillCollections(items) {
  const select = $('collection')
  select.innerHTML = '<option value="">未分组</option>'
  const byParent = new Map()
  for (const item of items) {
    const key = item.parentId || ''
    byParent.set(key, [...(byParent.get(key) || []), item])
  }
  const walk = (parentId, depth) => {
    for (const item of byParent.get(parentId) || []) {
      const option = document.createElement('option')
      option.value = item.id
      option.textContent = `${'　'.repeat(depth)}${item.icon ? `${item.icon} ` : ''}${item.name}`
      select.append(option)
      walk(item.id, depth + 1)
    }
  }
  walk('', 0)
  select.value = config.defaultCollectionId || ''
}

async function loadCollections() {
  if (!config.serverUrl || !config.token) return
  try {
    const list = await NestAPI.listCollections(config)
    fillCollections(list.items || [])
  } catch {
    /* 连接还没配好时静默失败 */
  }
}

async function test() {
  const serverUrl = $('server-url').value.trim().replace(/\/+$/, '')
  const token = $('token').value.trim()
  if (!serverUrl || !token) {
    setStatus('先填地址和 Token', 'error')
    return null
  }
  $('test').disabled = true
  setStatus('正在连接…')
  try {
    const me = await NestAPI.me({ serverUrl, token })
    setStatus(`连上了：${me.user.displayName || me.user.username}`, 'ok')
    return { serverUrl, token }
  } catch (error) {
    setStatus(error.status === 401 ? 'Token 无效' : error.message || '连不上', 'error')
    return null
  } finally {
    $('test').disabled = false
  }
}

async function save() {
  const serverUrl = $('server-url').value.trim().replace(/\/+$/, '')
  const token = $('token').value.trim()
  if (!serverUrl || !token) {
    setStatus('地址和 Token 都要填', 'error')
    return
  }
  $('save').disabled = true
  try {
    const valid = await test()
    if (!valid) return
    config = await NestAPI.saveConfig({
      serverUrl,
      token,
      defaultCollectionId: $('collection').value,
      defaultTags: $('tags').value.trim(),
      openAfterSave: $('open-after-save').checked,
    })
    await loadCollections()
    setStatus('设置已保存', 'ok')
  } finally {
    $('save').disabled = false
  }
}

async function init() {
  config = await NestAPI.getConfig()
  $('server-url').value = config.serverUrl || ''
  $('token').value = config.token || ''
  $('tags').value = config.defaultTags || ''
  $('open-after-save').checked = Boolean(config.openAfterSave)
  await loadCollections()

  $('test').addEventListener('click', test)
  $('save').addEventListener('click', save)
  $('open-web').addEventListener('click', async () => {
    const serverUrl = $('server-url').value.trim().replace(/\/+$/, '')
    if (!serverUrl) {
      setStatus('先填地址', 'error')
      return
    }
    await chrome.tabs.create({ url: serverUrl })
  })
}

init()
