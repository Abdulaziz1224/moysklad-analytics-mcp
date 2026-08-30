# Single image: NestJS API plus the built dashboard, so the deployment is one
# container behind one Caddy route.
#
# Build from the repository root:
#   docker build -t moysklad-stats:latest .
#
# pnpm is pinned: these lockfiles are lockfileVersion 9.0 written by pnpm 9, and
# newer pnpm additionally enforces a minimum-release-age supply-chain policy that
# rejects freshly published dependencies (NestJS 11.1.29 among them).

# ── web bundle ───────────────────────────────────────────────────
FROM node:22-alpine AS web
ARG PNPM_VERSION=9.15.0
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /build

COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY web/ ./
RUN pnpm build

# ── server build ─────────────────────────────────────────────────
FROM node:22-alpine AS server
ARG PNPM_VERSION=9.15.0
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /build

COPY server/package.json server/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY server/ ./
RUN pnpm build && pnpm prune --prod

# ── runtime ──────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    STATIC_ROOT=/app/public

COPY --from=server /build/node_modules ./node_modules
COPY --from=server /build/dist ./dist
COPY --from=server /build/package.json ./package.json
COPY --from=web /build/dist ./public

# Drop privileges: the process only needs to read its own bundle and reach the
# MoySklad API outbound.
USER node

EXPOSE 8787

# The health route is deliberately exempt from basic auth.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
