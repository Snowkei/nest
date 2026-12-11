const { NestAPI, ApiError } = self

const $ = (id) => document.getElementById(id)

let config = null
let tab = null
let collections = []

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url || ''
  }
}

function letterIcon(url) {
  const letter = (hostOf(url)[0] || '?').toUpperCase()
  const hue = [...(hostOf(url) || 'n')].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="hsl(${hue} 28% 88%)"/><text x="32" y="42" font-family="Georgia,serif" font-size="30" fill="hsl(${hue} 35% 32%)" text-anchor="middle">${letter}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function showOnly(id) {
  for (const section of ['setup', 'saving']) $(section).classList.toggle('hidden', section !== id)
}

function message(text, kind = 'ok') {
  const el = $('message')
  el.textContent = text
  el.classList.toggle('hidden', !text)
  el.classList.toggle('error', kind === 'error')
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
  if (config.defaultCollectionId && items.some((c) => c.id === config.defaultCollectionId)) {
    select.value = config.defaultCollectionId
  }
}

async function openPanel(path) {
  await chrome.tabs.create({ url: `${config.serverUrl}${path}` })
}

function wireLinks() {
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage())
  $('setup-open').addEventListener('click', () => chrome.runtime.openOptionsPage())
  $('open-panel').addEventListener('click', () => openPanel('/'))
  $('open-library').addEventListener('click', () => openPanel('/library'))
  $('account-toggle').addEventListener('change', (event) => {
    $('account-fields').classList.toggle('hidden', !event.target.checked)
  })
}

async function init() {
  wireLinks()
  config = await NestAPI.getConfig()
  if (!config.serverUrl || !config.token) {
    showOnly('setup')
    $('server-line').textContent = '还没有连接'
    return
  }

  $('server-line').textContent = config.serverUrl.replace(/^https?:\/\//, '')

  const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
  tab = active
  const isWeb = tab && /^https?:/i.test(tab.url || '')
  if (!isWeb) {
    showOnly('setup')
    $('setup').querySelector('.panel-title').textContent = '这个页面收不进来'
    $('setup').querySelector('.muted').textContent = '浏览器内部页面、空白页和本地文件不能收藏。换一个普通网页再试试。'
    $('setup-open').classList.add('hidden')
    return
  }

  showOnly('saving')
  $('page-title').textContent = tab.title || hostOf(tab.url)
  $('page-host').textContent = hostOf(tab.url)
  $('page-icon').src = tab.favIconUrl || letterIcon(tab.url)
  $('page-icon').addEventListener('error', () => {
    $('page-icon').src = letterIcon(tab.url)
  })
  if (config.defaultTags) $('tags').value = config.defaultTags

  try {
    const [me, list] = await Promise.all([NestAPI.me(config), NestAPI.listCollections(config)])
    collections = list.items || []
    fillCollections(collections)
    $('server-line').textContent = `${me.user.displayName || me.user.username} · ${config.serverUrl.replace(/^https?:\/\//, '')}`
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      message('API Token 无效或已撤销，去设置里换一个。', 'error')
    } else {
      message(error.message || '连不上 Nest', 'error')
    }
    $('save').disabled = true
  }
}

async function save() {
  const button = $('save')
  button.disabled = true
  button.innerHTML = '<span class="saving-spinner"></span>正在收…'
  message('')

  const accountOn = $('account-toggle').checked
  const expiresAt = $('account-expires').value
  const account = accountOn
    ? {
        username: $('account-username').value.trim() || null,
        plan: $('account-plan').value.trim() || null,
        expiresAt: expiresAt || null,
        status: expiresAt ? undefined : 'lifetime',
      }
    : null

  const payload = {
    url: tab.url,
    title: tab.title || '',
    collectionId: $('collection').value || null,
    tags: $('tags')
      .value.split(/[\s,，、]+/)
      .map((tag) => tag.trim())
      .filter(Boolean),
    description: $('description').value.trim(),
    pinned: $('pinned').checked,
    account,
  }

  try {
    const result = await NestAPI.createBookmark(config, payload)
    message(result.created ? '已经收进巢里了。' : '这个网址已经在巢里，信息已更新。')
    button.textContent = '收好了'
    if (config.openAfterSave) setTimeout(() => window.close(), 700)
    else setTimeout(() => {
      button.disabled = false
      button.textContent = '再收一次'
    }, 900)
  } catch (error) {
    message(error.message || '保存失败，稍再试试', 'error')
    button.disabled = false
    button.textContent = '收进巢里'
  }
}

$('save').addEventListener('click', save)
init()
