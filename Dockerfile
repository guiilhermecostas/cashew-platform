# syntax=docker/dockerfile:1
# ------------------------------------------------------------------------------------------------------------------------
# Cash.ew: ONE container serving the API and the built web app on a single origin (see docs/deployment.md, "Docker").
#
#   docker build -t cashew .
#   docker run --init -p 10000:10000 --env-file prod.env -v cashew-data:/var/data cashew      (prod.env: see backend/.env.example)
#
# Stages:  build (all dependencies, compiles shared -> frontend -> backend)  ->  prod-deps (production dependencies only)
#          ->  runtime (Node + production dependencies + the two build outputs; no sources, no tests, no dev tools, no .env).
# The runtime image runs as the unprivileged user `node`. Secrets are NEVER baked in: pass them as environment variables.
# ------------------------------------------------------------------------------------------------------------------------
ARG NODE_VERSION=22.16.0

# ── 1. build ────────────────────────────────────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
ENV CI=true
# Manifests first: this layer (and the install) is cached until a dependency changes.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --include=dev
COPY tsconfig.base.json ./
COPY shared shared
COPY frontend frontend
COPY backend backend
# shared (type-check) -> frontend/dist (Vite, then pre-compressed .br/.gz) -> backend/dist/server.js (tsup, bundles shared)
RUN npm run build

# ── 2. production dependencies only ─────────────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# Only the backend's runtime dependencies (no vite, no tsup, no test tools). @cashew/shared is bundled into server.js, so its symlink is dropped.
RUN npm ci --omit=dev --workspace @cashew/backend --include-workspace-root=false \
    && rm -rf node_modules/@cashew \
    && npm cache clean --force

# ── 3. runtime ──────────────────────────────────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000 \
    UPLOAD_DIR=/var/data/uploads
WORKDIR /app
# Layout matters: the server finds the web app at ../../frontend/dist relative to backend/dist/server.js.
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node backend/package.json ./backend/package.json
COPY --from=build --chown=node:node /app/backend/dist ./backend/dist
COPY --from=build --chown=node:node /app/frontend/dist ./frontend/dist
# Encrypted KYC documents live here: mount a persistent volume on /var/data (they are lost with the container otherwise).
RUN mkdir -p /var/data/uploads && chown -R node:node /var/data
USER node
EXPOSE 10000
# Liveness only (no database call): the platform's own readiness probe should use /readyz.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Exec form: node is PID 1 and receives SIGTERM directly (graceful shutdown). `docker run --init` is still recommended.
CMD ["node", "backend/dist/server.js"]
