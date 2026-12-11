# syntax=docker/dockerfile:1

# ---------- 构建 ----------
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @nest/web build
RUN pnpm --filter @nest/server build
RUN pnpm --filter @nest/server deploy --prod --legacy /out

# ---------- 运行 ----------
FROM node:24-alpine

LABEL org.opencontainers.image.title="Nest" \
      org.opencontainers.image.description="把喜欢的网站，收进一个巢。自托管书签收藏夹。" \
      org.opencontainers.image.source="https://github.com/Snowkei/nest" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    NEST_PORT=8787 \
    NEST_DATA_DIR=/data \
    NEST_WEB_DIST=/app/web

WORKDIR /app
COPY --from=build /out ./server
COPY --from=build /repo/apps/web/dist ./web

RUN mkdir -p /data && chown -R node:node /data /app
USER node

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/dist/server.js"]
