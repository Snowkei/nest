export interface Env {
  DB: D1Database
  BUCKET: R2Bucket
  ASSETS: Fetcher
  NEST_SECRET?: string
  NEST_SESSION_DAYS?: string
  NEST_SECURE_COOKIES?: string
  NEST_PUBLIC_ORIGIN?: string
  NEST_ICON_FALLBACK?: string
}

export interface UserRow {
  id: string
  username: string
  password_hash: string
  display_name: string | null
  role: string
  created_at: string
  updated_at: string
}

export interface AuthedUser {
  id: string
  username: string
  displayName: string | null
  role: 'admin' | 'member'
  createdAt: string
}

export interface CollectionRow {
  id: string
  user_id: string
  parent_id: string | null
  name: string
  description: string
  icon: string | null
  color: string | null
  cover_url: string | null
  accent: string | null
  show_in_nav: number
  shared: number
  kind: string
  sort: string
  view: string
  rules: string
  position: number
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface BookmarkRow {
  id: string
  user_id: string
  collection_id: string | null
  url: string
  url_norm: string
  title: string
  description: string
  icon_url: string | null
  icon_hash: string | null
  account: string | null
  has_password: number
  pinned: number
  visit_count: number
  last_visited_at: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  tags?: string | null
}

export interface NavProfileRow {
  id: string
  user_id: string
  name: string
  config: string
  position: number
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}
