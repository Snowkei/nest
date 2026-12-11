importScripts('api.js')

const MENU_PAGE = 'nest-save-page'
const MENU_LINK = 'nest-save-link'

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_PAGE,
      title: '收藏到 Nest',
      contexts: ['page', 'selection'],
    })
    chrome.contextMenus.create({
      id: MENU_LINK,
      title: '收藏这个链接到 Nest',
      contexts: ['link'],
    })
  })
})

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_PAGE && info.menuItemId !== MENU_LINK) return
  const url = info.menuItemId === MENU_LINK ? info.linkUrl : info.pageUrl || (tab && tab.url)
  const title = info.menuItemId === MENU_LINK ? info.selectionText || info.linkUrl : (tab && tab.title) || url
  await saveInBackground(url, title)
})

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'save-page') return
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab && /^https?:/i.test(tab.url || '')) await saveInBackground(tab.url, tab.title)
})

async function saveInBackground(url, title) {
  if (!/^https?:/i.test(url || '')) {
    notify('这个页面收不进来', '浏览器内部页面或本地文件不能收藏。')
    return
  }
  const config = await self.NestAPI.getConfig()
  if (!config.serverUrl || !config.token) {
    notify('还差一步', '先在扩展设置里填上 Nest 地址与 API Token。')
    chrome.runtime.openOptionsPage()
    return
  }
  try {
    const result = await self.NestAPI.createBookmark(config, {
      url,
      title: title || '',
      collectionId: config.defaultCollectionId || null,
      tags: config.defaultTags
        ? config.defaultTags.split(/[\s,，、]+/).filter(Boolean)
        : [],
    })
    flashBadge('✓')
    notify(
      result.created ? '收进巢里了' : '已经在巢里',
      result.created ? title || url : '这个网址之前收藏过，信息已更新。',
    )
  } catch (error) {
    const text = error && error.status === 401 ? 'API Token 无效或已撤销' : (error && error.message) || '保存失败'
    notify('没能收进来', text)
  }
}

let badgeTimer = null
function flashBadge(text) {
  chrome.action.setBadgeBackgroundColor({ color: '#36634b' })
  chrome.action.setBadgeText({ text })
  clearTimeout(badgeTimer)
  badgeTimer = setTimeout(() => chrome.action.setBadgeText({ text: '' }), 1800)
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title,
    message: message || '',
    silent: true,
  })
}
