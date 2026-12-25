# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY . .
RUN --mount=type=cache,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile --store-dir /pnpm/store \
  --filter-prod '@dashboard/server...'

FROM node:22-bookworm-slim AS server
ENV NODE_ENV=production \
  DASHBOARD_SERVER_HOST=0.0.0.0 \
  DASHBOARD_SERVER_PORT=3050 \
  DASHBOARD_DB_PATH=/data/dashboard.sqlite
COPY --from=dependencies /app /app
# A new named volume inherits this owner and mode.
RUN install -d -o node -g node -m 700 /data
WORKDIR /app/apps/server
USER node
EXPOSE 3050
# Without pnpm or tsx in between, node receives the stop signal itself.
CMD ["node", "--import", "tsx", "src/main.ts"]
