# syntax=docker/dockerfile:1
# Server image for api-public, api-admin, worker and migrate (one image; the command selects the process).
# Build context = repository root:  docker build -f infra/docker/server.Dockerfile --target runtime .
# Targets (DECISIONS #31): runtime = shipped image; runtime-test = runtime + the e2e test-hook module (CI/local only).
# Base images are pinned by digest (04 §2 R9); Renovate proposes updates.

ARG NODE_IMAGE=node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7
# Debian 13.8 base, Node 24.24.0 (glibc / OpenSSL / zstd fixes — DECISIONS #194); Trivy HIGH/CRITICAL fixable: 0 on 16 Dec 2026.
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe

# ---------------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    LEFTHOOK=0 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# ---------------------------------------------------------------------------------------------------
# Dependencies: fetched from the lockfile alone (cached layer), then installed offline.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# Installs the exact pnpm version from package.json "packageManager".
RUN corepack install
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --offline

# ---------------------------------------------------------------------------------------------------
# Build the server bundles and prune to production dependencies (bullmq + ioredis — DECISIONS #34).
FROM deps AS build
# The build also moves the test-hook module to dist-test/ and fails if dist/ contains any hook code.
# Source maps (+ their bundles) move to /maps for the optional Sentry upload (server-maps stage, T0.13); the
# shipped dist/ keeps none.
RUN pnpm --filter @mc/server build && \
    mkdir -p /maps && \
    cp apps/server/dist/*.mjs /maps/ && \
    mv apps/server/dist/*.map /maps/ && \
    rm -f apps/server/dist-test/*.map
# deploy copies the package (incl. dist/, per "files" in package.json) + its production node_modules.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @mc/server --prod deploy /out

# ---------------------------------------------------------------------------------------------------
# Runtime: distroless (no shell, no package manager), non-root user 65532.
FROM ${RUNTIME_IMAGE} AS runtime
ARG RELEASE=dev
ENV NODE_ENV=production \
    RELEASE=${RELEASE}
WORKDIR /app
COPY --from=build --chown=65532:65532 /out/node_modules ./node_modules
COPY --from=build --chown=65532:65532 /out/package.json ./package.json
COPY --from=build --chown=65532:65532 /out/dist ./dist
# Demo masjid photo (DECISIONS #200; CC BY-SA 4.0, assets/demo/CREDITS.md): the worker uploads it on staging only.
COPY --from=build --chown=65532:65532 /repo/assets/demo/masjid.jpg ./assets/demo/masjid.jpg
# The books drive's cover (demo plan D8; CC0, assets/demo/CREDITS.md): same, staging only.
COPY --from=build --chown=65532:65532 /repo/assets/demo/books.jpg ./assets/demo/books.jpg
# The demo bayans' thumbnails (O64; YouTube's own image of each video, assets/demo/CREDITS.md): same, staging only.
COPY --from=build --chown=65532:65532 /repo/assets/demo/bayan-*.jpg ./assets/demo/
# Library import files (QuranEnc / HadeethEnc, #196): the staging demo job loads them (DECISIONS #203), never production.
COPY --from=build --chown=65532:65532 /repo/content/library/*.json ./content/library/
USER 65532:65532
# Default checks api-public; compose overrides the healthcheck for api-admin and worker.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["/nodejs/bin/node", "dist/healthcheck.mjs", "api-public"]
# Distroless entrypoint is node; the command selects the process: dist/public.mjs | admin.mjs | worker.mjs | migrate.mjs
CMD ["dist/public.mjs"]

# ---------------------------------------------------------------------------------------------------
# E2E only (never deployed): the shipped runtime + the test-hook module, which the API entrypoints load only
# when APP_ENV=local and NODE_ENV=test (10 §3). Staging/production refuse NODE_ENV=test at boot (env.ts).
FROM runtime AS runtime-test
ENV NODE_ENV=test
COPY --from=build --chown=65532:65532 /repo/apps/server/dist-test/test-hooks.mjs ./dist/test-hooks.mjs

# ---------------------------------------------------------------------------------------------------
# Export-only (never an image): the server bundles + source maps for the Sentry upload in deploy-staging.yml.
#   docker buildx build -f infra/docker/server.Dockerfile --target server-maps --output type=local,dest=maps .
FROM scratch AS server-maps
COPY --from=build /maps /
