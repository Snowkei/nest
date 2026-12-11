# 架构设计

> 第一版工程骨架的"说明书"。目标不是功能最多的书签工具，而是**一个能长期长大的底座**：新增一个平台、一种存储、一类视图，都只写适配层，不动核心。

## 1. 原则

1. **Server as hub，数据在 NAS**：所有端读写同一份 SQLite；端上不做"另一套真相"。
2. **核心无关平台**：URL 规范化、导入导出、合并、智能规则全在 `@nest/core`，不碰 DOM/Node API。
3. **一切远程存储都是适配器**：WebDAV / S3 / 本地目录实现同一接口，新增 Git/Gist 只加一个文件。
4. **可解释的同步**：记录级 LWW + 墓碑 + 条件写；不引入 CRDT 黑盒。
5. **零原生依赖**：`node:sqlite`、`node:crypto`、`fetch`，NAS 上一条 `docker run` 就能跑。
6. **界面安静**：低饱和、留白、克制动效；信息密度可调，不堆入口。

## 2. 仓库结构

```
nest/
├── apps/
│   ├── server/            Fastify API + 静态站点 + 图标抓取 + 同步守护
│   ├── web/               React PWA（桌面/移动浏览器、可安装）
│   └── extension/         MV3 扩展（Chrome / Edge / Firefox）
├── packages/
│   ├── core/              领域模型、URL 工具、导入导出、合并、规则求值
│   └── sdk/               带类型的 HTTP 客户端（Web / 扩展 / 未来 CLI 共用）
├── docs/
│   ├── RESEARCH.md        竞品与方向取舍
│   ├── ARCHITECTURE.md    本文
│   └── API.md             接口速查
├── docker/                compose 示例、反向代理片段
├── .github/workflows/     CI：typecheck + test + build
├── Dockerfile
└── docker-compose.yml
```

`@nest/core` 与 `@nest/sdk` 是**源码包**（`exports` 指向 `src/index.ts`），由各端的打包器直接编译，避免"改了 core 还要先 build"的循环。服务端用 tsup 打包，产物是单文件，镜像里不需要 node_modules。

## 3. 运行时拓扑

```
浏览器 / PWA ─┐
扩展 ─────────┼── HTTP/JSON ──► Nest Server (NAS)
未来 Tauri ───┘                    │
                                   ├── SQLite（data/nest.db，WAL）
                                   ├── 图标 BLOB（同库）
                                   ├── 每日备份（data/backups）
                                   └── 同步守护 ──► WebDAV / S3 / 本地目录
```

- 所有端只认服务端 API；扩展在设置里填「服务器地址 + API Token」。
- PWA 缓存只读数据用于离线浏览；写操作需要在线（离线队列留到后续版本）。
- 服务端同时托管 Web 静态资源，一个端口对外。

## 4. 数据模型

SQLite，表结构由 `apps/server/src/db/migrations.ts` 管理（`PRAGMA user_version` 递增）。

| 表 | 作用 | 关键字段 |
| --- | --- | --- |
| `users` | 账号（单用户，但结构支持多用户） | `id, username, password_hash`（scrypt） |
| `sessions` | 网页登录态 | `token_hash, expires_at` |
| `api_tokens` | 扩展/CLI 令牌 | `token_hash, prefix, last_used_at` |
| `collections` | 分组（树 + 智能组） | `parent_id, position, icon, color, kind('folder'\|'smart'), rules, deleted_at, rev` |
| `bookmarks` | 书签 | `collection_id, url, url_norm, title, description, notes, icon_hash, pinned, position, search_text, deleted_at, rev` |
| `bookmark_tags` | 标签（多对多） | `(bookmark_id, tag)` |
| `icons` | 图标缓存 | `hash(PK), mime, width, height, data BLOB, fetched_at` |
| `bookmark_fts` | 全文索引（trigram） | `bookmark_id, body` |
| `settings` | 用户偏好 | `(user_id, key, value)` |
| `sync_settings` | 同步配置（密钥加密） | `adapter, config_enc, interval_min, remote_etag, last_status` |
| `sync_runs` | 同步历史 | `started_at, status, message, stats` |

约定：

- **ID**：`crypto.randomUUID()`，跨端/跨实例合并不会撞。
- **时间**：ISO 8601 UTC 字符串，比较即排序。
- **`rev`**：每次写 +1，客户端增量拉取用；与 `updated_at` 一起做 LWW 判据。
- **删除**：软删除写 `deleted_at` + `rev`，即墓碑；保留 90 天，回收站可恢复。
- **标签**：规范化（trim、去 `#`、小写英文、去重、限制 32 字）；`search_text` = 标题 + URL + 描述 + 标签。
- **位置**：`REAL` 分数排序，拖拽时取相邻中点；间隙过小则整组重排。
- **唯一性**：不强制 URL 唯一（允许同一站点多条），新增时做 `url_norm` 查重并提示；导入可 `skip/merge`。

## 5. API 一览

完整清单见 `docs/API.md`。约定：

- 前缀 `/api`，JSON；错误统一 `{ error: { code, message } }`，HTTP 状态语义化。
- 认证：网页用 `nest_session` Cookie（HttpOnly、SameSite=Lax）；扩展/CLI 用 `Authorization: Bearer nest_...`。
- 写操作校验 `Origin`（存在且不同源则拒绝），扩展用 Bearer 不受影响。
- 列表统一 `{ items, total, nextCursor }`；批量操作 `POST /api/bookmarks/batch`。

核心端点：

```
GET    /api/health
GET    /api/auth/state                 # setupRequired?
POST   /api/auth/setup                 # 首次创建管理员
POST   /api/auth/login | logout | password
GET    /api/auth/me
GET    /api/collections                # 带计数
POST   /api/collections
PATCH  /api/collections/:id
DELETE /api/collections/:id?mode=move|delete
POST   /api/collections/reorder
GET    /api/bookmarks?q&collectionId&tag&pinned&sort&cursor&limit&trash
POST   /api/bookmarks                  # 可传 dedupe=false
PATCH  /api/bookmarks/:id
DELETE /api/bookmarks/:id              # 软删除
POST   /api/bookmarks/:id/restore
POST   /api/bookmarks/batch
POST   /api/metadata                   # 抓标题/描述/图标
GET    /api/tags
GET    /api/stats
POST   /api/import/preview | /api/import
GET    /api/export?format=json|html
GET    /api/icons/:hash
POST   /api/icons/refresh
GET    /api/sync                       # 配置 + 状态
PUT    /api/sync
POST   /api/sync/run
GET    /api/sync/runs
GET    /api/sync/changes?since=<rev>   # 增量
GET    /api/settings | PATCH
```

## 6. 同步设计（WebDAV / S3 / 本地目录）

### 6.1 远端格式

单文件快照 `nest-<userId>.json`：

```json
{
  "format": "nest-sync",
  "version": 1,
  "generatedAt": "2026-12-11T10:00:00.000Z",
  "app": "0.1.0",
  "collections": [],
  "bookmarks": [],
  "icons": [{ "hash": "...", "mime": "image/png", "data": "base64" }],
  "tombstones": { "collections": {}, "bookmarks": {} }
}
```

可选端到端加密：设置口令后，整个 JSON 用 PBKDF2-SHA256(210k) 派生密钥 + AES-256-GCM 封装为 `{ format: "nest-encrypted", v: 1, ... }`；口令不落库，只缓存派生密钥于内存。

### 6.2 合并

1. 读远端（404 = 空）；`etag` 与本地 `remote_etag` 相同则跳过。
2. 逐实体按 `id` 合并：比较 `updatedAt`，相同则比 `rev`；胜者保留；墓碑同理（删除时间更晚则删）。
3. 组关系修复：父组不存在/已删 → 提升到根；书签组不存在 → 未分组。
4. 写回：`If-Match: <etag>`（无则 `If-None-Match: *`）；412 → 重新拉取合并，最多 3 次。
5. 同步锁：远端 `<file>.lock`，条件写；超过 10 分钟视为陈锁可接管。
6. 每次运行写 `sync_runs`，UI 显示"上次同步于…/失败原因"。

### 6.3 适配器接口

```ts
export interface RemoteStore {
  readonly kind: 'webdav' | 's3' | 'folder'
  test(): Promise<{ ok: boolean; message?: string }>
  read(key: string): Promise<{ data: Uint8Array | null; etag?: string; modifiedAt?: string }>
  write(key: string, data: Uint8Array, opts: { ifMatch?: string; ifNoneMatch?: boolean }): Promise<{ etag?: string }>
  remove(key: string): Promise<void>
}
```

- `webdav`：`PUT/GET/HEAD`，Basic Auth；目录不存在时 `MKCOL` 逐级创建。
- `s3`：手写 SigV4（`node:crypto`），支持 path-style endpoint，兼容 MinIO/R2/OSS/B2。
- `folder`：服务端 `fs`，适合 NAS 本地盘 + rclone/Syncthing 接力。

### 6.4 客户端增量

`GET /api/sync/changes?since=<rev>` 返回 `rev > since` 的书签/分组（含墓碑）+ `latestRev`。Web/扩展缓存 `lastRev`，启动时拉增量；首次全量。PWA 的 Service Worker 只缓存壳与图标，数据由 IndexedDB 快照提供（只读离线）。

## 7. 图标管线

```
URL → 抓 HTML（8s、3 跳、3MB、SSRF 过滤）
    → 解析 <link rel=icon|apple-touch-icon|mask-icon>、manifest、meta
    → 候选评分（SVG > 180px PNG > 最大 sizes > ico）
    → 下载候选（≤512KB，校验 content-type/魔数）
    → 失败则 /favicon.ico、/apple-touch-icon.png
    → 仍失败：可选的公共图标服务（默认关）
    → 仍失败：前端字母/渐变兜底
    → 存 icons 表（BLOB + 尺寸 + mime），bookmark.icon_hash 关联
```

- 同域复用：同域名优先复用最近成功的图标，手动"换图标"可强制刷新。
- SSRF：只允许 http/https；DNS 解析后拒绝私网/回环/链路本地/云元数据地址；每一跳重定向重新校验；禁止 `file:`、`data:` 以外的协议（data: 仅允许小体积图片）。
- 缓存：30 天软过期；`/api/icons/:hash` 返回 `Cache-Control: public, max-age=31536000, immutable`。
- 兜底图：`/api/icons/fallback?seed=<domain>` 生成确定性渐变 SVG，不写库。

## 8. 认证与安全

- 密码：`scrypt`（N=16384, r=8, p=1, 32B）+ 16B 盐；比较用 `timingSafeEqual`。
- 会话：32B 随机 token，SHA-256 存库；Cookie HttpOnly + SameSite=Lax + 30 天；HTTPS 下自动 Secure。
- API Token：`nest_` + 40 位随机；只在创建时显示一次；可撤销。
- 登录限速：同 IP 10 分钟内 8 次失败后指数退避。
- 同步配置加密：AES-256-GCM，密钥来自 `data/secret.key`（0600，首次自动生成）。
- 响应头：CSP（self + inline styles 需要 `'unsafe-inline'`，禁外部脚本）、`X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`。
- 备份：每日 `VACUUM INTO data/backups/nest-<date>.db`，保留 7 份；下载备份需登录。

## 9. Web 前端架构

```
src/
├── main.tsx / App.tsx
├── lib/        api client、query keys、utils、theme、hotkeys
├── stores/     auth、ui（侧栏/主题/视图）
├── components/ layout/ sidebar/ bookmark/ group/ dialog/ common/
├── pages/      Login, Setup, Library, Trash, Settings
└── styles/     globals.css + design tokens
```

- 数据：TanStack Query 缓存 + 乐观更新；`queryKey` 与筛选条件一一对应。
- 状态：Zustand 管 UI（侧栏开合、视图模式、选中项、命令面板）；服务端数据不进全局 store。
- 路由：`/`、`/c/:id`、`/tag/:tag`、`/trash`、`/settings`、`/login`、`/setup`。
- 拖拽：`@dnd-kit`，分组树（排序/嵌套）与书签→分组两个 DnD 上下文。
- 移动端：<1024px 侧栏抽屉；<768px 底部导航 + 单列卡片。
- 主题：CSS 变量 + `.dark`；强调色 5 套；`prefers-color-scheme` 跟随系统。
- 可访问性：焦点环、`aria-*`、Esc 关闭、Tab 顺序、`prefers-reduced-motion`。

## 10. 扩展（MV3）

- 页面：`popup`（当前页收藏：分组/标签/备注）、`options`（服务器 + Token + 连接测试 + 导入浏览器书签）、`background`（右键菜单、快捷键、badge）。
- 权限：`activeTab`、`storage`、`contextMenus`、`bookmarks`（仅导入时请求）、`scripting`（可选）。
- 跨浏览器：`chrome.*` 为主，`browser.*` 存在时优先；Firefox 用 `browser_specific_settings.gecko.id`。
- 保存逻辑复用 `@nest/sdk`；离线时提示"服务器不可达"并保留草稿。

## 11. 构建与部署

- 开发：`pnpm dev`（server 8787 + web 5173 代理 /api）。
- 构建：`pnpm build` → `apps/web/dist`、`apps/server/dist/server.js`、`apps/extension/dist`。
- 镜像：多阶段 `node:24-bookworm-slim`；构建阶段装依赖 + 打包；运行阶段只拷 `dist` + web 静态 + 扩展 zip。数据卷 `/data`。
- 端口：`8787`（可用 `PORT` 覆盖）；健康检查 `GET /api/health`。
- 环境变量：`PORT`、`DATA_DIR`、`PUBLIC_URL`、`TRUST_PROXY`、`LOG_LEVEL`。
- NAS：`docker compose up -d`，卷映射到 NAS 可写目录；反向代理可选（Caddy/NPM）。

## 12. 测试

- `@nest/core`：URL 规范化、导入解析（HTML/JSON）、合并/墓碑、智能规则、搜索语法、导出往返。
- server：数据库迁移、鉴权、CRUD、去重、图标 SSRF 过滤、SigV4 签名（AWS 测试向量）。
- web：关键组件与工具函数（jsdom）。
- 手测：真实浏览器跑一遍"首次设置 → 导入 → 分组拖拽 → 搜索 → 同步 → 导出"。

## 13. 新平台接入清单

1. 用 `@nest/sdk` 连接服务器（`baseUrl + token`）。
2. 只实现三件事：列出/搜索、新增、打开链接；其余交给 Web UI。
3. 若需要离线，缓存 `GET /api/sync/changes` 的结果与 `lastRev`。
4. 图标直接用 `iconUrl`，不要自己抓。
5. 新存储后端：实现 `RemoteStore` 并在 `sync/adapters/index.ts` 注册，补一个 `test()`。

## 14. 路线图

- 0.2：离线写入队列、链接健康检查、重复合并 UI、分组封面、导入 Raindrop/Pocket。
- 0.3：AI 可选插件（摘要/自动标签，走 OpenAI 兼容接口，默认关）、网页快照。
- 0.4：Tauri 桌面壳、Capacitor 移动壳、CLI、浏览器书签双向同步。
- 1.0：多用户与分享、审计日志、插件市场（视图/导入器/通知）。

## 15. 实现现状（v0.1.0）

- 服务端：Fastify 5 + `node:sqlite`（DatabaseSync）；`tsup` 打单文件入口、依赖保持 external，Docker 运行阶段由 `pnpm deploy --prod --legacy` 生成独立 `node_modules`。
  - 坑：esbuild 不认识 `node:sqlite`，静态 `import` 会被改写成裸 `sqlite` 导致运行时 `ERR_MODULE_NOT_FOUND`；`apps/server/src/db.ts` 用变量持有模块名做动态 `import()` 规避，`tsup` 保留 external 即可。
  - 静态资源：`@fastify/static` 注册 `/assets/` 时 `root` 必须指向 `apps/web/dist/assets`（插件会剥掉 prefix），否则 JS 会以 `text/html` 返回、页面白屏。
- Web：React 19 + Vite 8 + Tailwind；路由 `BrowserRouter`，`/` 导航页、`/library` 书签库、`/trash` 回收站、`/settings` 设置、`/auth` 登录。全局「收藏」状态放 `store/ui.ts`（`addOpen`），Shell、CommandPalette 共用同一个编辑器。
- 扩展：MV3、纯 JavaScript（`apps/extension`），无需构建；`api.js` 走 Bearer Token；popup 支持分组/标签/备注/会员信息；background 提供右键菜单（页面/链接）、`Alt+Shift+N` 快捷键、通知与 badge；options 配置地址、Token、默认分组/标签。
- 测试：`@nest/core` 15 项（URL/tags/search/grouping/规则/导入导出/合并）、`@nest/server` 6 项集成（注册、鉴权、CRUD、去重、导入、文件夹同步幂等、Token 撤销）、`@nest/web` 3 项（会员状态、金额、域名/时间）。
- 部署：`Dockerfile` 多阶段（node:24-alpine），运行阶段 `USER node`，数据卷 `/data`，`NEST_WEB_DIST=/app/web`，健康检查 `/api/health`；`docker-compose.yml` 映射 8787 与 `./data`。
- 已知限制：Firefox MV3 未适配；拖拽排序仅桌面端；图标抓取依赖外网 favicon 服务（可关）；同步为整份快照，超大书签库（>2 万条）建议改用 S3 并降低频率。


## 0.2.1 · 多用户与注册

- `users.role`（`admin` / `member`）：首个注册用户自动成为管理员；旧库在启动迁移时补列并提升最早创建的用户。
- 注册策略：实例无用户时始终允许（创建管理员）；之后由管理员在「设置 → 账号 → 新成员」打开 `auth.allowRegistration`，关闭时 `POST /api/auth/register` 返回 403。
- `GET /api/meta` 是公开端点，返回 `{ app, version, hasUsers, registrationOpen, collections }`，登录页据此决定是否显示「创建账号」。
- 数据隔离沿用以 `user_id` 为边界的查询与写入；设置分两类：外观/同步等按用户存储，注册开关以 `getSharedSetting` 读取最新一份，仅管理员可写。


## 0.3.0 · 分组规则、可见性与 Cloudflare

- **分组规则 JSON**：`packages/core/src/rules.ts` 定义 `RuleBundle` 与 `parseRuleBundles`，兼容数组 / `{bundles}` / 单包。服务端 `POST /api/rules/import`（`apply` 决定是否建实体分组并移动收藏）、`GET /api/rules/export`。规则分组复用 `collections.kind='smart'` 与 `rules` 字段，因此自动进入快照 v2 同步。
- **按配置选规则**：`NavProfileConfig.smartIds` 记录该配置要展示的规则分组；空数组表示全部；`apply` 生成的规则分组默认 `showInNav=false`，避免与实体分组重复。
- **可见性（管理员控制）**：`collections.shared` 标记「分享给成员」。成员的分组列表与书签查询采用 `b.user_id = ? OR b.collection_id IN (SELECT id FROM collections WHERE shared = 1)`；写操作仍按 `user_id` 收紧，成员对共享内容只读；快照同步包含 `shared`。
- **Cloudflare**：`deploy/cloudflare/docker-compose.yml` + `docs/CLOUDFLARE.md` 走 Cloudflare Tunnel；Workers/Pages 不能直接承载服务端（依赖 `node:sqlite` 与文件系统），文档中已说明。
- **命名**：「书签库」统一改为「收藏夹」；收藏夹页增加返回上一页按钮。
