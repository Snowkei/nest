import { mkdirSync } from 'node:fs'
import path from 'node:path'

// esbuild 不认识 `node:sqlite`（Node 24 新增内置模块），静态 import 会被改写成裸 `sqlite`。
// 用变量持有模块名，让打包器保持原样，由 Node 在运行时解析内置模块。
const sqliteModule = 'node:sqlite'
const { DatabaseSync } = (await import(sqliteModule)) as typeof import('node:sqlite')

export type DB = InstanceType<typeof DatabaseSync>

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT,
  color TEXT,
  cover_url TEXT,
  accent TEXT,
  show_in_nav INTEGER NOT NULL DEFAULT 1,
  shared INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'folder',
  sort TEXT NOT NULL DEFAULT 'manual',
  view TEXT NOT NULL DEFAULT 'grid',
  rules TEXT NOT NULL DEFAULT '{"match":"all","rules":[]}',
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS collections_user ON collections(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS collections_parent ON collections(parent_id);

CREATE TABLE IF NOT EXISTS nav_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS nav_profiles_user ON nav_profiles(user_id, deleted_at);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collection_id TEXT,
  url TEXT NOT NULL,
  url_norm TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon_url TEXT,
  icon_hash TEXT,
  account TEXT,
  has_password INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  visit_count INTEGER NOT NULL DEFAULT 0,
  last_visited_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS bookmarks_user ON bookmarks(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS bookmarks_collection ON bookmarks(user_id, collection_id);
CREATE INDEX IF NOT EXISTS bookmarks_norm ON bookmarks(user_id, url_norm);

CREATE TABLE IF NOT EXISTS bookmark_tags (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (bookmark_id, tag)
);
CREATE INDEX IF NOT EXISTS bookmark_tags_tag ON bookmark_tags(user_id, tag);

CREATE TABLE IF NOT EXISTS icons (
  hash TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  source TEXT,
  fetched_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS bookmark_fts USING fts5(
  bookmark_id UNINDEXED,
  title,
  description,
  url,
  tags,
  tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS sync_settings (
  user_id TEXT PRIMARY KEY,
  config TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER NOT NULL DEFAULT 0,
  direction TEXT,
  stats TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS sync_runs_user ON sync_runs(user_id, started_at);
`

export function openDb(file: string): DB {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec(SCHEMA)
  migrate(db)
  return db
}

export function closeDb(db: DB): void {
  try {
    db.close()
  } catch {
    /* ignore */
  }
}

/** 给早期版本的数据库补列：SQLite 的 ADD COLUMN 不能重复执行，先查表结构。 */
function migrate(db: DB): void {
  const columns = (table: string): Set<string> => {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    return new Set(rows.map((row) => row.name))
  }
  const ensure = (table: string, name: string, ddl: string) => {
    if (!columns(table).has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
  }
  ensure('collections', 'cover_url', 'TEXT')
  ensure('collections', 'accent', 'TEXT')
  ensure('collections', 'show_in_nav', 'INTEGER NOT NULL DEFAULT 1')
  ensure('collections', 'shared', 'INTEGER NOT NULL DEFAULT 0')
  ensure('users', 'role', "TEXT NOT NULL DEFAULT 'member'")
  const promoted = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as { n: number }
  if (Number(promoted.n) === 0) {
    const first = db.prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1').get() as { id: string } | undefined
    if (first) db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(first.id)
  }
}
