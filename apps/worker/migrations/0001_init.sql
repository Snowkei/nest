-- Nest · Cloudflare D1 schema (与 Node 版一致，搜索走 LIKE，无 FTS5)
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, display_name TEXT, role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT, color TEXT, cover_url TEXT, accent TEXT, show_in_nav INTEGER NOT NULL DEFAULT 1, shared INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'folder', sort TEXT NOT NULL DEFAULT 'manual', view TEXT NOT NULL DEFAULT 'grid', rules TEXT NOT NULL DEFAULT '{"match":"all","rules":[]}', position REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS collections_user ON collections(user_id, deleted_at);
CREATE TABLE IF NOT EXISTS nav_profiles (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', position REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, collection_id TEXT, url TEXT NOT NULL, url_norm TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon_url TEXT, icon_hash TEXT, account TEXT, has_password INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, visit_count INTEGER NOT NULL DEFAULT 0, last_visited_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS bookmarks_user ON bookmarks(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS bookmarks_collection ON bookmarks(user_id, collection_id);
CREATE TABLE IF NOT EXISTS bookmark_tags (bookmark_id TEXT NOT NULL, user_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (bookmark_id, tag));
CREATE INDEX IF NOT EXISTS bookmark_tags_tag ON bookmark_tags(user_id, tag);
CREATE TABLE IF NOT EXISTS icons (hash TEXT PRIMARY KEY, mime TEXT NOT NULL, source TEXT, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key));
CREATE TABLE IF NOT EXISTS sync_settings (user_id TEXT PRIMARY KEY, config TEXT NOT NULL, state TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, ok INTEGER NOT NULL DEFAULT 0, direction TEXT, stats TEXT, error TEXT);
