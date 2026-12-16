# syntax=docker/dockerfile:1
# Caddy image for both origins (static SPAs + reverse proxy). Runs as a non-root user on ports 8443/8080
# (04 §12.2); the host maps 443 → 8443. Build context = repository root.
#   docker build -f infra/docker/caddy.Dockerfile --target base .      (local stack: dist mounted)
#   docker build -f infra/docker/caddy.Dockerfile --target runtime .   (staging/production: dist baked in — T0.14)

ARG CADDY_IMAGE=caddy:2.11.7-alpine@sha256:d8542f48d34a9cf4e4c11a478865229840e87e4c96ea3f439101f31a5d35f75f
ARG NODE_IMAGE=node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7
ARG CADDY_BUILDER_IMAGE=caddy:2.11.9-builder-alpine@sha256:9b3b78b3c3217d80a9c3b1ed0bef225f88a08b13b6ab49d2acb9c25236ce2d8b

# ---------------------------------------------------------------------------------------------------
# Caddy 2.11.7 compiled from source (DECISIONS #49): the official 2.11.7 binary is built with Go 1.26.8 and
# golang.org/x/net 0.59.0, which carry HIGH HTTP/2 + Range-header DoS CVEs (Trivy, 14 Oct 2026). The builder image
# (2.11.9-builder, still building v2.11.7) ships Go 1.27.5 (16 Dec 2026: Go 1.27.3 stdlib CVE-2026-97044 … 97053 —
# DECISIONS #194; the official 2.11.9 binary is not clean either). x/net is raised to 0.64.0 (0.60.0 for the HTTP/2
# CVEs; 0.62.0 for CVE-2026-78661, x/net/html DoS — 8 Nov 2026; 0.64.0 for CVE-2026-97044 IDNA — 16 Dec 2026), go-jose
# to 4.1.6 (CVE-2026-116587, JWK RSA parsing DoS — Trivy, 28 Oct 2026) and klauspost/compress to 1.20.2
# (CVE-2026-116591 — 16 Dec 2026). Back to the official binary once a Caddy release
# includes the fixes (PROGRESS F24).
FROM ${CADDY_BUILDER_IMAGE} AS caddy-build
RUN xcaddy build v2.11.7 \
      --output /usr/bin/caddy \
      --replace golang.org/x/net=golang.org/x/net@v0.64.0 \
      --replace github.com/go-jose/go-jose/v4=github.com/go-jose/go-jose/v4@v4.1.6 \
      --replace github.com/klauspost/compress=github.com/klauspost/compress@v1.20.2

FROM ${CADDY_IMAGE} AS base
COPY --from=caddy-build /usr/bin/caddy /usr/bin/caddy
# Caddy's builder also gives the binary the cap_net_bind_service file capability (for ports < 1024). With
# no-new-privileges + cap_drop ALL a non-root user may not exec a binary with file capabilities ("operation not
# permitted"), and we listen on high ports anyway — so strip it. libcap is a build-time tool removed in the same
# layer, so its version isn't pinned (Alpine drops old package versions); the base image is pinned by digest.
# curl (+ libcurl, brotli, nghttp2, c-ares, …) is removed: nothing here uses it — healthchecks use busybox wget —
# and it was the only path for CVE-2026-111497 (brotli-libs, Trivy 24 Oct 2026). `apk upgrade` takes Alpine's security
# fixes the pinned base image predates (musl CVE-2026-107891, zlib CVE-2026-85091 — Trivy, 8 Nov 2026).
# hadolint ignore=DL3017,DL3018
RUN apk upgrade --no-cache && \
    apk add --no-cache --virtual .setcap libcap && \
    setcap -r /usr/bin/caddy && \
    apk del .setcap curl && \
    addgroup -S -g 1000 caddy && adduser -S -u 1000 -G caddy -H -s /sbin/nologin caddy
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
EXPOSE 8443 8080

# ---------------------------------------------------------------------------------------------------
# Both PWAs built for one environment. VITE_PUBLIC_* are public by definition (they end up in the bundle) and
# come from the GitHub environment's variables as build args; every other variable is refused by the build
# (parseClientEnv) and scanned for afterwards. Source maps are removed (uploaded to Sentry in CI — T0.13).
FROM ${NODE_IMAGE} AS web-build
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    LEFTHOOK=0 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN corepack install
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --offline
ARG RELEASE=dev
# `production` only from deploy-prod.yml: the build then refuses legal texts still marked draft (05 §10, T8.6).
ARG MC_BUILD_ENV=
ARG VITE_PUBLIC_APP_ORIGIN \
    VITE_PUBLIC_MEDIA_ORIGIN \
    VITE_PUBLIC_VAPID_PUBLIC_KEY \
    VITE_PUBLIC_TURNSTILE_SITE_KEY \
    VITE_PUBLIC_SENTRY_DSN \
    VITE_PUBLIC_SHOWCASE
# The API base differs per app and is fixed by design (same-origin paths, DECISIONS #6), so it is set here per build.
# Source maps (+ their bundles) move to /maps for the optional Sentry upload (web-maps stage, T0.13); the served
# dist/ keeps none. Then: no dev-only code, no secrets in the bundles. Staging builds (VITE_PUBLIC_SHOWCASE=true, set
# only by deploy-staging.yml — DECISIONS #58) may carry the showcase, but only as a lazy, non-precached chunk.
RUN MC_BUILD_ENV="${MC_BUILD_ENV}" MC_RELEASE="${RELEASE}" VITE_PUBLIC_API_BASE=/api/v1 pnpm --filter @mc/app build && \
    MC_BUILD_ENV="${MC_BUILD_ENV}" MC_RELEASE="${RELEASE}" VITE_PUBLIC_API_BASE=/api/admin pnpm --filter @mc/admin build && \
    for app in app admin; do \
      mkdir -p "/maps/$app" && \
      cp apps/$app/dist/assets/*.js "/maps/$app/" && \
      find apps/$app/dist -name '*.map' -exec mv {} "/maps/$app/" \; ; \
    done && \
    if [ "$VITE_PUBLIC_SHOWCASE" = true ]; then node scripts/check-dist.mjs --allow-showcase; \
    else node scripts/check-dist.mjs; fi && \
    node scripts/scan-bundles.mjs

# Deployable web image (staging/production): Caddy + the built apps baked in, pulled by digest.
FROM base AS runtime
COPY --from=web-build --chown=0:0 /repo/apps/app/dist /srv/app
COPY --from=web-build --chown=0:0 /repo/apps/admin/dist /srv/admin

# ---------------------------------------------------------------------------------------------------
# Export-only (never an image): both apps' bundles + source maps for the Sentry upload in deploy-staging.yml.
# Built with the same build args as `runtime`, so it reuses the identical web-build layer.
FROM scratch AS web-maps
COPY --from=web-build /maps /
