# Nest · 巢

> 把喜欢的网站，收进一个巢。一个跨端、安静好用的网站收藏夹。

Nest 是一个把「喜欢的网站」收在一处的产品：电脑上随手收，手机上翻得到，导航页一眼找到今天要去的地方。分组、标签、会员到期提醒、多端同步和导入导出都在一套数据里——你可以把它放在自己的 NAS、VPS、树莓派或任何一台服务器上，也可以只在自己的电脑上跑。没有云端订阅，数据归自己。

![导航页](docs/screenshots/nav.png)

## 为什么是 Nest

| | Raindrop | Linkwarden | floccus | **Nest** |
| --- | --- | --- | --- | --- |
| 自托管 | ✗ | ✓（依赖 Postgres + Meilisearch） | ✓ | **✓ 单容器 + SQLite** |
| 多端 | 全平台 App | Web / 扩展 | 浏览器间同步书签 | **Web（手机/平板/桌面）+ 浏览器扩展 + PWA** |
| 分组与检索 | 强 | 中 | 无 | **层级分组 + 标签 + FTS5 搜索语法** |
| 会员/订阅到期 | 无 | 无 | 无 | **内置：到账日、到期日、金额、自动提醒** |
| 同步 | 云 | 自建 | WebDAV / S3 | **GitHub / WebDAV / S3 / 本地文件夹，端到端加密可选** |
| 导入浏览器书签 | ✓ | ✓ | 原生 | **Netscape HTML 导入 + 导出，JSON 备份** |

Nest 不试图做「网页存档」「AI 摘要」「团队协作」——那些交给更专门的工具。它把「收藏、归置、找回、记得续费」这四件事做扎实。

## 功能

- **导航页**：问候语、统计卡、置顶、会员雷达、按分组铺开的收藏、最近收藏、未分组收件箱；分组可展开/收起，背景支持纯色或上传图片。
- **多套导航配置**：像「配置一 · 日常」「配置二 · 专注工作」一样建多套导航页，分别挑分组、区块、列数、背景与问候语，导航页顶部一键切换。
- **收藏夹**：网格/列表两种密度，服务端分页，按分组（含子分组）、标签、会员状态筛选，六种排序。
- **分组**：无限层级、拖拽排序、每组的图标（emoji）、强调色、封面图、描述、是否出现在导航页；智能分组按规则自动聚合（最近添加、30 天内到期、已过期、未分组、置顶）。
- **分组规则 JSON**：一份规则描述「哪些收藏归到哪个分组」，支持按标签、域名、标题、网址、会员状态等条件；导入后生成规则分组，也可以「导入并归类」直接建分组、把匹配的收藏移进去。规则可以导出、再导入到另一台设备。
- **智能整理**：按标签与域名把散落收藏聚成候选分组，预览、勾选、一键归档，不用一个个手动归类。
- **会员/账号**：每个网址可记录用户名、套餐、状态、开通日、到期日、金额、币种、周期、自动续费、备注和自定义字段；导航页会提前 30 天提醒，过期标红。
- **搜索**：标题/描述/网址/标签全文（SQLite FTS5 trigram），支持 `#标签`、`tag:`、`site:github.com`、`in:分组`、`is:pinned` 语法，中文短词自动回退 LIKE。
- **图标**：抓取页面 `<link rel=icon>`，逐级回退 `/favicon.ico` 与 DuckDuckGo/Google 服务；带 SSRF 防护、大小与类型校验、本地缓存与 90 天清理。
- **导入导出**：浏览器 Netscape HTML（Chrome/Edge/Firefox/Safari/Raindrop 都能导出）、Nest JSON 全量备份与恢复。
- **同步**：GitHub 仓库、WebDAV、S3（兼容 MinIO/R2/B2/七牛等 S3 协议）、本地文件夹；书签、分组、导航配置、外观设置一起同步；单快照 v2 + 记录级 LWW + 墓碑 + 条件写 + 锁文件；可选口令端到端加密（AES-256-GCM）。
- **多端**：响应式 Web（手机浏览器可用）、PWA 可安装、Chrome/Edge MV3 扩展（弹窗收藏、右键收藏、快捷键）。
- **多用户与可见性**：同一实例可以给家人或朋友各开账号，数据按用户隔离；注册默认关闭，管理员在「设置 → 账号」里决定是否开放。管理员可以把某个分组标记为「分享给成员」，成员登录后能看到并打开里面的网址，但不能修改——谁能看到哪些收藏，由管理员决定。
- **认证**：scrypt 密码、会话 Cookie、`nest_` API Token、登录限速、写操作 Origin 校验；密钥文件与数据同目录，备份即迁移。

## 快速开始（Docker，推荐）

```bash
git clone https://github.com/Snowkei/nest.git
cd nest
docker compose up -d --build
```

打开 `http://<服务器地址>:8787`，第一个注册的账号即为管理员。数据保存在 `./data`（SQLite + 图标 + 密钥），备份这个目录即可搬家。

也可以直接用镜像：

```bash
docker run -d --name nest -p 8787:8787 \
  -v /path/to/nest-data:/data \
  -e TZ=Asia/Shanghai \
  ghcr.io/snowkei/nest:latest
```

环境变量：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `NEST_PORT` | `8787` | 监听端口 |
| `NEST_DATA_DIR` | `/data` | 数据目录（数据库、图标、密钥、备份） |
| `NEST_PUBLIC_ORIGIN` | 空 | 反代后的对外地址，例如 `https://nest.example.com` |
| `NEST_SECURE_COOKIES` | `0` | 走 HTTPS 时设为 `1` |
| `NEST_SESSION_DAYS` | `30` | 登录保持天数 |
| `NEST_TRUST_PROXY` | `1` | 是否信任反代头 |
| `NEST_LOG_LEVEL` | `info` | 日志级别 |

### 反向代理

Nginx 示例：

```nginx
location / {
  proxy_pass http://127.0.0.1:8787;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

启用 HTTPS 后把 `NEST_SECURE_COOKIES=1`，并建议设置 `NEST_PUBLIC_ORIGIN`。

### Cloudflare

没有公网 IP 也能用：Cloudflare Tunnel + docker compose 的现成配置在 [`deploy/cloudflare`](deploy/cloudflare)，步骤见 [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md)。注意 Workers / Pages 不能直接跑 Nest 服务端（依赖 SQLite 与文件系统），Cloudflare 在这里承担的是隧道与 TLS。

## 浏览器扩展

1. `chrome://extensions` → 打开开发者模式 → 「加载已解压的扩展程序」→ 选择 `apps/extension`。
2. 在 Nest「设置 → 账号 → API Token」创建 Token，填进扩展设置。
3. 点图标收藏当前页，或右键页面/链接收藏；快捷键 `Alt+Shift+N`。

![扩展](docs/screenshots/extension.png)

打包分发：`pnpm --filter @nest/extension package` 生成 `dist/nest-extension-0.1.0.zip`。
Firefox 的 MV3 适配（`background.scripts` + `browser.*`）在路线图里。

## 分组规则 JSON

`设置 → 导航页 → 分组规则` 里可以粘贴或选择一份 JSON：

```json
{
  "bundles": [
    {
      "name": "设计灵感",
      "icon": "🎨",
      "color": "#8b6cc9",
      "description": "配色、排版与素材站",
      "match": "any",
      "rules": [
        { "field": "tag", "op": "has", "value": "设计" },
        { "field": "domain", "op": "contains", "value": "dribbble.com" }
      ]
    }
  ]
}
```

- `name` 会成为分组名；`match` 为 `any`（任一条件）或 `all`（全部条件）。
- `field` 支持：`tag`、`domain`、`title`、`url`、`collection`、`pinned`、`createdAt`、`updatedAt`、`expiresAt`、`accountStatus`。
- `op` 支持：`is`、`isNot`、`contains`、`notContains`、`startsWith`、`has`、`notHas`、`withinDays`、`isTrue`、`isFalse`、`isEmpty`、`isNotEmpty`。
- 「只建规则分组」= 动态聚合，不移动收藏；「导入并归类」= 同时建实体分组并把匹配收藏移进去。
- 每个导航配置可以勾选自己要看哪些规则分组，互不干扰；配置随同步一起走。

## 同步怎么配

在「设置 → 同步」里选一种：

- **本地文件夹**：填容器内可写的绝对路径（配合挂载），适合 Syncthing/Nextcloud 客户端再往外同步。
- **WebDAV**：Nextcloud、坚果云、群晖 WebDAV 等，填地址、账号、密码和远端目录。
- **S3**：填 Endpoint、Region、Bucket、Access Key、Secret、路径；支持 MinIO、Cloudflare R2、Backblaze B2 等。
- **GitHub**：填 owner/repo、分支与路径，Token 只需该仓库的 Contents 读写权限；用 Contents API 做条件写，适合不想额外开存储的场景。小提示：仓库建议设为私有。

所有端共用 `nest/sync.json` 一个快照文件（schemaVersion 2，包含书签、分组、导航配置与设置），写入前会做条件写（WebDAV/S3 用 If-Match，GitHub 用 Contents API 的 sha），避免多端并发覆盖；合并以记录为单位取更新时间较新者，删除通过墓碑传播。需要更强隐私时设置「同步口令」，快照会在上传前用口令派生的密钥加密（口令丢失无法恢复，请自行保管）。

也可以完全不用自动同步：手动导出 JSON 备份、在另一台机器恢复；或导出 Netscape HTML 再导入浏览器。

## 本地开发

要求 Node ≥ 22.5（用到内置 `node:sqlite`）与 pnpm 11。

```bash
pnpm install
pnpm dev          # 同时起 server(8787) 与 web(5173，代理 /api)
pnpm build        # 构建 Web 与 Server
pnpm typecheck
pnpm test         # core / server / web 的单元与集成测试
```

目录：

```
apps/
  server/       Fastify 5 + node:sqlite，图标抓取、同步、导入导出
  web/          React 19 + Vite + Tailwind，响应式 SPA / PWA
  extension/    纯 JS 的 MV3 扩展，无需构建
packages/
  core/         领域模型、URL 规范化、搜索语法、分组、导入导出、合并
  sdk/          类型化 HTTP 客户端（Web 与未来桌面/移动端共用）
docs/
  RESEARCH.md   竞品与方向调研
  ARCHITECTURE.md 数据模型、API、同步协议、安全设计
```

## 技术栈

- 服务端：Fastify 5、`node:sqlite`（零原生依赖）、FTS5 trigram、`node-html-parser`、AWS SigV4 手写实现。
- 前端：React 19、Vite 8、TypeScript 5.9、Tailwind 3.4、TanStack Query、Zustand、dnd-kit、lucide-react。
- 设计：暖纸色 + 松绿 + 琥珀，衬线标题与无衬线正文，明暗双主题，移动端底部弹层。
- 测试：Vitest（core 15 项、server 6 项集成、web 3 项），GitHub Actions 跑 typecheck + build + test。

## Roadmap

- [ ] Firefox 扩展构建与上架
- [ ] 浏览器书签双向同步（floccus 兼容的 WebDAV 布局）
- [ ] 桌面端（Tauri）与移动端（Capacitor）壳
- [ ] 分组拖拽排序的触摸端优化
- [ ] 图标代理缓存与本地化（离线内网可用）
- [ ] 多用户权限与分享链接

## 安全

- 密码 scrypt（N=16384, r=8, p=1），会话令牌只存哈希；API Token 同样只存 SHA-256。
- 图标抓取拒绝私网、回环、链路本地与云元数据地址，逐跳校验重定向，限时 8s、3 跳、3MB。
- 同步凭据与端到端口令用服务端密钥（`data/secret.key`，0600）加密后落库。
- 发现安全问题请发邮件到 `security@example.com`，不要公开开 issue。

## License

MIT © Snowkei
