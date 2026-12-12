# 用 Cloudflare 部署 / 暴露 Nest

Nest 是一个标准的 HTTP 服务，Cloudflare 有两种用法：

| 方式 | 适合 | 说明 |
| --- | --- | --- |
| **Cloudflare Tunnel**（推荐） | NAS、家里的电脑、没有公网 IP 的服务器 | 不用开端口、不用公网 IP，Cloudflare 负责 TLS 与域名 |
| Cloudflare 代理（橙云） | 已有公网 IP 的 VPS | 在 DNS 里把域名指向服务器并开启代理即可 |

> Cloudflare Workers / Pages 目前**不能**直接跑 Nest 服务端：Nest 依赖 `node:sqlite`、文件系统与长连接，Workers 运行时没有这些。Pages 只适合放纯静态页面，前端需要 API 才能工作。想用 Workers，需要把存储层改写成 D1 + R2，这是一个独立的大改动，当前版本没有做。

## 方案一：Cloudflare Tunnel + Docker Compose

1. 在 Cloudflare Zero Trust → **Networks → Tunnels** 新建一个 tunnel。
2. 添加 Public Hostname：域名 → `http://nest:8787`（compose 里的服务名）。
3. 复制 token，填进 `deploy/cloudflare/.env`：

   ```bash
   cd deploy/cloudflare
   cp .env.example .env
   # 编辑 .env：TUNNEL_TOKEN=...  NEST_PUBLIC_ORIGIN=https://nest.example.com
   docker compose up -d
   ```

4. 打开 `https://nest.example.com`，注册第一个账号（自动成为管理员）。

### 关键环境变量

| 变量 | 值 | 原因 |
| --- | --- | --- |
| `NEST_SECURE_COOKIES` | `1` | 公网必须走 HTTPS Cookie |
| `NEST_PUBLIC_ORIGIN` | `https://你的域名` | 写操作会校验 Origin，反代后必须与真实访问地址一致 |
| `NEST_TRUST_PROXY` | `true` | 让 Fastify 读取 `CF-Connecting-IP` / `X-Forwarded-For` |

## 方案二：已有公网 IP 的 VPS

```nginx
server {
  listen 443 ssl http2;
  server_name nest.example.com;
  client_max_body_size 60m;

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

然后 `docker run` 时加 `-e NEST_SECURE_COOKIES=1 -e NEST_PUBLIC_ORIGIN=https://nest.example.com`。

## 常见问题

- **登录后立刻掉线**：`NEST_PUBLIC_ORIGIN` 与浏览器地址不一致，或 `NEST_SECURE_COOKIES=1` 但用的是 http。
- **写操作 403 `bad_origin`**：同上，Origin 校验失败。
- **上传背景图失败**：Cloudflare 免费版请求体上限 100MB，Nest 本身限制 8MB，一般不受影响。
- **同步**：Cloudflare 只负责转发，同步仍然走你配置的 WebDAV / S3 / GitHub；也可以把 `./data` 定期备份到 R2。

## 路线 B：Cloudflare Workers（D1 + R2）

仓库里另有一个完整的 Workers 版本（`apps/worker`），不依赖 NAS，直接跑在 Cloudflare 边缘：

- 数据库：D1（SQLite），自动建表
- 图标与背景图：R2
- 前端：Workers Assets（复用 `apps/web/dist`）
- 同步：GitHub / WebDAV / S3

部署命令见 `apps/worker/README.md`。与本文的 Tunnel 方案的区别：

| | Tunnel + 自托管 | Workers |
| --- | --- | --- |
| 数据位置 | 你的 NAS | Cloudflare D1/R2 |
| 是否需要常开设备 | 是 | 否 |
| 全文搜索 | FTS5 | LIKE |
| 本地文件夹同步 | ✅ | ❌ |
| 成本 | 电费 | 免费额度内通常为 0 |


## 已部署实例（2026-12）

- 地址：https://nest.lq2757333816.workers.dev
- Worker `nest`，D1 `nest`（`622a8788-7ef3-4d9f-b111-cfe6e2756fbd`），R2 `nest-icons`，静态资源为 `apps/web/dist`。
- 与 NAS 版共用 GitHub 同步仓库 `Snowkei/nest-sync`（私有），快照 `nest/sync.json`，所以两边收藏/分组/导航配置一致。
- 迁移注意：D1 单条 SQL 最多 100 个绑定参数；批量写入必须用 `env.DB.batch()` 分批（同步快照已在 `snapshot.ts` 按 50 条一批处理）；`wrangler d1 execute --command` 一次只执行第一条语句。
- Workers 的 PBKDF2 迭代上限 100000，密码哈希与 Node 版 scrypt 不互通，两个实例需各自注册账号。
