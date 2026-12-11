/**
 * Nest 的领域模型。
 *
 * 这些类型是 Web、浏览器扩展、服务端和未来桌面端共用的唯一真相。
 * 任何一端新增字段，都应该先改这里，再改数据库迁移和 API。
 */

export type ID = string

/** 分组类型：普通文件夹，或按规则自动聚合的智能组。 */
export type CollectionKind = 'folder' | 'smart'

export type SortMode = 'recent' | 'updated' | 'title' | 'visits' | 'domain' | 'oldest' | 'manual'

export type ViewMode = 'grid' | 'list' | 'compact'

export interface CustomField {
  key: string
  value: string
}

export interface AccountInfo {
  username?: string
  plan?: string
  /** active=生效中，trial=试用，lifetime=永久，expired=已过期，none=未开通 */
  status?: 'active' | 'trial' | 'lifetime' | 'expired' | 'none'
  /** 开通/到账日期（YYYY-MM-DD） */
  startedAt?: string
  /** 到期日期（YYYY-MM-DD） */
  expiresAt?: string
  amount?: number
  currency?: string
  cycle?: 'monthly' | 'quarterly' | 'yearly' | 'once' | 'custom'
  autoRenew?: boolean
  note?: string
  custom?: CustomField[]
}

export interface AccountView extends AccountInfo {
  /** 服务端是否存有加密密码 */
  hasPassword?: boolean
  /** 距离到期的天数，负数表示已过期 */
  daysLeft?: number | null
}

export type RuleField =
  | 'tag'
  | 'domain'
  | 'title'
  | 'url'
  | 'collection'
  | 'pinned'
  | 'createdAt'
  | 'updatedAt'
  | 'expiresAt'
  | 'accountStatus'

export type RuleOp =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'has'
  | 'notHas'
  | 'withinDays'
  | 'isTrue'
  | 'isFalse'
  | 'isEmpty'
  | 'isNotEmpty'

export interface SmartRule {
  field: RuleField
  op: RuleOp
  value?: string
}

export interface SmartRules {
  match: 'all' | 'any'
  rules: SmartRule[]
}

export interface Collection {
  id: ID
  userId: ID
  parentId: ID | null
  name: string
  description: string
  /** lucide 图标名，例如 'folder'、'code'、'sparkles' */
  icon: string | null
  /** 十六进制颜色，null 表示自动 */
  color: string | null
  /** 分组封面图（/api/uploads/... 或外链），显示在导航页分组标题处 */
  coverUrl: string | null
  /** 导航页强调色，null 表示跟随主题 */
  accent: string | null
  /** 是否出现在导航页 */
  showInNav: boolean
  /** 管理员把分组分享给成员（成员只读） */
  shared: boolean
  kind: CollectionKind
  sort: SortMode
  view: ViewMode
  rules: SmartRules
  position: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface Bookmark {
  id: ID
  userId: ID
  collectionId: ID | null
  url: string
  /** 规范化后的 URL，用于查重 */
  urlNorm: string
  title: string
  description: string
  /** 图标缓存 key，见 /api/icons/:hash */
  iconHash: string | null
  /** 原始 favicon 地址，缓存失效时用来重抓 */
  iconUrl: string | null
  account: AccountInfo | null
  /** 服务端返回：是否存在加密密码 */
  hasPassword: boolean
  pinned: boolean
  visitCount: number
  lastVisitedAt: string | null
  /** 从 url 推导，方便前端展示与分组 */
  domain: string
  tags: string[]
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** 列表接口的统一外壳 */
export interface Page<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  /** FTS 查询异常时退回 LIKE，仅调试用 */
  ftsFailed?: boolean
}

export interface CollectionWithCount extends Collection {
  count: number
  totalCount: number
}

export interface TagInfo {
  name: string
  count: number
}

export interface Stats {
  bookmarks: number
  collections: number
  tags: number
  pinned: number
  expiring: number
  expired: number
  domains: { domain: string; count: number }[]
}

export interface User {
  id: ID
  username: string
  displayName: string | null
  role: 'admin' | 'member'
  createdAt: string
}

export type SyncAdapterKind = 'folder' | 'webdav' | 's3' | 'github'

export interface SyncConfig {
  kind: SyncAdapterKind
  enabled: boolean
  intervalMinutes: number
  folder: { path: string }
  webdav: { url: string; username: string; hasPassword: boolean }
  s3: {
    endpoint: string
    region: string
    bucket: string
    accessKeyId: string
    pathStyle: boolean
    hasSecret: boolean
  }
  github: {
    owner: string
    repo: string
    path: string
    branch: string
    hasToken: boolean
  }
  hasPassphrase: boolean
  lastSyncAt: string | null
  lastError: string | null
}

export interface SyncRun {
  id: ID
  startedAt: string
  finishedAt: string | null
  ok: boolean
  direction: 'push' | 'pull' | 'both' | null
  message: string
  added: number
  updated: number
  conflicts: number
}

export interface SyncState {
  config: SyncConfig
  runs: SyncRun[]
  busy: boolean
}


/** 导航页背景：纯色，或一张上传的图片 */
export interface NavBackground {
  type: 'none' | 'color' | 'image'
  color: string
  /** 图片地址（/api/uploads/xxx 或外链） */
  url: string
  /** 遮罩强度 0-100 */
  overlay: number
  /** 模糊像素 0-24 */
  blur: number
}

/** 一套导航页配置：显示哪些分组、哪些区块、背景长什么样。 */
export interface NavProfileConfig {
  /** 要展示的根分组；空数组表示全部 */
  groups: ID[]
  /** 要展示的规则分组（智能分组）；空数组表示全部 */
  smartIds: ID[]
  showFolders: boolean
  showStats: boolean
  showPinned: boolean
  showRadar: boolean
  showRecent: boolean
  showSmart: boolean
  showUngrouped: boolean
  /** 卡片列数，桌面端 */
  columns: 2 | 3 | 4
  background: NavBackground
  note: string
}

export interface NavProfile {
  id: ID
  userId: ID
  name: string
  config: NavProfileConfig
  position: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** 同步快照里的设置项（键值 + 更新时间，用于 LWW 合并） */
export interface SettingRecord {
  key: string
  value: unknown
  updatedAt: string
}
