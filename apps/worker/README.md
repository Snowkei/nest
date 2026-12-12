# Nest · Cloudflare Workers 版

同一套前端的无服务器版本：**Hono + D1 + R2 + Workers Assets**。适合不想维护 NAS/服务器、或想用 Cloudflare 免费额度跑一个私人收藏夹的人。

## 能力对照

| 能力 | 自托管 Node 版 | Workers 版 |
| --- | --- | --- |
| 收藏 / 分组 / 标签 / 搜索 | ✅ SQLite + FTS5 | ✅ D1 + LIKE |
| 导航配置 / 规则分组 / 智能整理 | ✅ | ✅ |
| 会员信息与提醒 | ✅ | ✅ |
| 图标抓取 | 本地文件 | R2 |
| 背景图上传 | 本地文件 | R2 |
| 导入导出 / 备份恢复 | ✅ | ✅ |
| 多用户 + 分组分享 | ✅ | ✅ |
| 同步：GitHub / WebDAV / S3 | ✅ | ✅ |
| 同步：本地文件夹 | ✅ | ❌（Workers 无文件系统） |
| 同步端到端加密口令 | ✅ | ❌（Workers 无法跑 Node 的 scrypt；快照为明文，建议私有仓库） |
| 账号体系互通 | scrypt 哈希 | PBKDF2 哈希，**两边密码不通用** |

> Workers 与 Node 版是两套独立部署，数据通过「导出快照 → 在另一边恢复」迁移；同步快照格式同为 v2，可以互相读写。

## 已部署实例

- 地址：https://nest.lq2757333816.workers.dev
- D1：`nest`（`622a8788-7ef3-4d9f-b111-cfe6e2756fbd`）
- R2：`nest-icons`
- 首个账号 `snowkei` 为管理员，注册已关闭

## 部署

前置：一个 Cloudflare 账号，`wrangler` 已在仓库依赖里。

```bash
cd apps/worker

# 1. 建 D1 与 R2（也可以用控制台）
npx wrangler d1 create nest
npx wrangler r2 bucket create nest-icons

# 2. 把 d1 create 输出里的 database_id 填进 wrangler.toml
#    并设置一个随机密钥（同步凭据加密用）
npx wrangler secret put NEST_SECRET

# 3. 执行建表
npx wrangler d1 migrations apply nest --remote

# 4. 部署（会带上 ../web/dist 作为静态资源）
pnpm -C ../.. build           # 先构建 web
npx wrangler deploy
```

部署完成后（本机用 Global API Key 时，wrangler 需要 `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`）：
- 访问 `https://nest.<你的子域>.workers.dev`
- 第一个注册的账号自动成为管理员
- 在「设置 → 同步」里可以选 GitHub / WebDAV / S3 做多端同步

### 自定义域名

在 Workers 控制台给这个 Worker 绑定自定义域名即可；如果前面还有一层反代，记得：

- `NEST_PUBLIC_ORIGIN` 设成最终访问地址（写操作会校验 Origin）
- 保持 Cookie `Secure`（`NEST_SECURE_COOKIES=1`，默认）

## 本地开发

```bash
cd apps/worker
pnpm exec wrangler dev --port 8790 --var NEST_SECURE_COOKIES:0
```

本地 D1/R2 由 miniflare 模拟，数据在 `.wrangler/state`。首次请求会自动建表（`ensureSchema`），也可以跑 `wrangler d1 migrations apply nest --local`。

## 已知限制

1. **没有 FTS5**：搜索是 `LIKE '%词%'`，数据量大（>2 万条）时比 Node 版慢；建议配合标签/分组缩小范围。
2. **密码哈希不同**：Workers 用 PBKDF2，Node 用 scrypt，账号不能直接跨端复制；数据可以导快照迁移，密码需要重设。
3. **同步凭据**：用 `NEST_SECRET` 派生的 AES-GCM 加密后存 D1；`NEST_SECRET` 丢了就要重新填 Token。
4. **本地文件夹同步不可用**，UI 里选它会返回明确错误。
5. **快照明文**：Workers 版不支持 Node 版的 scrypt 口令加密；同步到 GitHub 时请用私有仓库。
6. **无后台定时任务**：Workers 没有常驻进程，自动同步需要外部 Cron Trigger 定期 `POST /api/sync/run`（用 API Token 鉴权）。
