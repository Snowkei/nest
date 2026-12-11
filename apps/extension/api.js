/* Nest 扩展的极简 API 客户端 —— 不依赖任何构建工具，popup / options / service worker 共用。 */
;((global) => {
  const DEFAULT_CONFIG = {
    serverUrl: '',
    token: '',
    defaultCollectionId: '',
    defaultTags: '',
    openAfterSave: false,
  }

  async function getConfig() {
    const stored = await chrome.storage.local.get('nestConfig')
    return { ...DEFAULT_CONFIG, ...(stored.nestConfig || {}) }
  }

  async function saveConfig(patch) {
    const next = { ...(await getConfig()), ...patch }
    next.serverUrl = String(next.serverUrl || '').trim().replace(/\/+$/, '')
    await chrome.storage.local.set({ nestConfig: next })
    return next
  }

  class ApiError extends Error {
    constructor(status, message, code) {
      super(message)
      this.status = status
      this.code = code || 'error'
    }
  }

  async function request(config, method, path, body) {
    if (!config.serverUrl) throw new ApiError(0, '还没有填写 Nest 地址，先到设置里填一下')
    if (!config.token) throw new ApiError(0, '还没有填写 API Token，去 Nest 的「设置 → 账号」里创建一个')
    let response
    try {
      response = await fetch(`${config.serverUrl}/api${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.token}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      })
    } catch (error) {
      throw new ApiError(0, '连不上 Nest，检查地址与网络', 'network')
    }
    const type = response.headers.get('content-type') || ''
    const payload = type.includes('application/json') ? await response.json().catch(() => null) : null
    if (!response.ok) {
      const message = payload && payload.error ? String(payload.error) : `请求失败（${response.status}）`
      throw new ApiError(response.status, message, payload && payload.code)
    }
    return payload
  }

  const api = {
    DEFAULT_CONFIG,
    getConfig,
    saveConfig,
    ApiError,
    health: (config) => request({ ...config, token: config.token || 'x' }, 'GET', '/health'),
    me: (config) => request(config, 'GET', '/auth/me'),
    listCollections: (config) => request(config, 'GET', '/collections'),
    listTags: (config) => request(config, 'GET', '/tags'),
    listBookmarks: (config, query) => {
      const search = new URLSearchParams()
      for (const [key, value] of Object.entries(query || {})) {
        if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
      }
      const suffix = search.toString() ? `?${search}` : ''
      return request(config, 'GET', `/bookmarks${suffix}`)
    },
    createBookmark: (config, input) => request(config, 'POST', '/bookmarks', input),
  }

  global.NestAPI = api
})(typeof self !== 'undefined' ? self : this)
