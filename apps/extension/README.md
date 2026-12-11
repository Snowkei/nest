# Nest · 巢 —— 浏览器扩展

在任意网页上把当前页面（或右键链接）收进你的 Nest。MV3、纯 JavaScript、无需构建，加载即用。

## 安装（Chrome / Edge / Brave）

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），右上角打开「开发者模式」。
2. 点「加载已解压的扩展程序」，选择本目录 `apps/extension`。
3. 点扩展图标 → 齿轮，填上 Nest 地址（例如 `http://192.168.31.129:8787`）。
4. 在 Nest 网页版「设置 → 账号 → API Token」里创建一个 Token，粘贴进扩展设置，点「测试连接 → 保存设置」。

> Firefox 109+ 也支持 MV3，但 `background.service_worker` 需要换成 `background.scripts` 并使用 `browser.*` API；本版先以 Chromium 系为准，后续会补 Firefox 构建。

## 用法

- 点工具栏图标：弹出小窗，可改分组、标签、备注，顺手记下会员到期日。
- 右键页面 / 选中的链接：`收藏到 Nest` / `收藏这个链接到 Nest`。
- 快捷键：`Alt + Shift + N`（可在 `chrome://extensions/shortcuts` 改）。
- 设置里可以指定「默认分组」和「默认标签」，之后每次收藏都会带上。

## 设计取舍

- 只保存 Nest 地址与 API Token，不碰浏览器 Cookie、不读取浏览记录。
- 收藏走 `POST /api/bookmarks`，服务端按规范化 URL 去重：重复收藏会合并标签并返回 `created: false`，扩展提示「已经在巢里」。
- 图标由服务端抓取（带 SSRF 防护），扩展只负责把网址递过去。
- 没有「替换浏览器书签栏」这种侵入式功能；想双向同步浏览器书签，用 floccus + WebDAV 指向 Nest 的 WebDAV 存储，或直接导入 HTML 书签文件。

## 打包

```bash
pnpm --filter @nest/extension package
# 生成 dist/nest-extension-0.1.0.zip
```
