#!/usr/bin/env bash
# 打包成可上传 Chrome 应用商店 / 分发给朋友们的 zip。
set -euo pipefail
cd "$(dirname "$0")/.."
out="../../dist/nest-extension-$(node -p "require('./manifest.json').version").zip"
mkdir -p "$(dirname "$out")"
rm -f "$out"
zip -qr "$out" manifest.json background.js popup.html popup.js popup.css options.html options.js options.css api.js icons README.md
echo "已打包：$out"
