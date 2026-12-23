#!/usr/bin/env bash
# Tests how the real Caddyfile serves /.well-known (PHASE_09 T9.7, DECISIONS #237) with a small web root of its own: the
# Android app's link statement as application/json without a redirect, a plain 404 while the build wrote none, and never
# the SPA shell. Then the public privacy page next to it.
# Run (from the repo root; needs Docker):  bash infra/caddy/test/assetlinks.test.sh
set -uo pipefail

CADDY_IMAGE=${CADDY_IMAGE:-caddy:2.11.7-alpine}
id=mc-assetlinks-$$
repo=$(cd "$(dirname "$0")/../../.." && pwd)
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as they are
trap 'docker rm -f "$id" >/dev/null 2>&1' EXIT

# The web root is made inside the container: nothing is written to the repository.
# shellcheck disable=SC2016 # single-quoted on purpose: it runs inside the container
docker run -d --name "$id" -v "$repo/infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -e APP_HOST=app.localhost -e ADMIN_HOST=admin.localhost -e CADDY_TLS=local -e MEDIA_ORIGIN=https://media.test \
  -e API_PUBLIC_UPSTREAM=127.0.0.1:9 -e API_ADMIN_UPSTREAM=127.0.0.1:9 \
  "$CADDY_IMAGE" sh -c '
    mkdir -p /srv/app/legal /srv/admin
    echo "<title>shell</title>" >/srv/app/index.html; cp /srv/app/index.html /srv/admin/
    echo "<title>policy</title>" >/srv/app/legal/privacy.html
    exec caddy run --config /etc/caddy/Caddyfile' >/dev/null || { echo "FAIL  caddy did not start"; exit 1; }

get() { # <path> — status line, headers and body as they come over the wire (a redirect would show)
  docker exec "$id" sh -c "printf 'GET $1 HTTP/1.1\r\nHost: app.localhost\r\nConnection: close\r\n\r\n' |
    timeout 10 openssl s_client -quiet -connect 127.0.0.1:8443 -servername app.localhost 2>/dev/null" | tr -d '\r'
}
failures=0
check() { # <label> <answer> <pattern> [not]
  if grep -qiE "$3" <<<"$2"; then found=yes; else found=no; fi
  if { [ "${4:-}" = not ] && [ "$found" = no ]; } || { [ -z "${4:-}" ] && [ "$found" = yes ]; }; then echo "PASS  $1"
  else echo "FAIL  $1"; failures=$((failures + 1)); fi
}

docker exec "$id" sh -c 'command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null 2>&1'
for _ in $(seq 1 30); do get / | grep -q shell && break; sleep 1; done
check "the app itself answers" "$(get /)" '<title>shell'

for path in /.well-known/assetlinks.json /.well-known/other /.well-known/ /.well-known; do
  answer=$(get "$path")
  check "no fingerprint: $path is 404" "$answer" '^HTTP/1.1 404'
  check "no fingerprint: $path is not the shell" "$answer" 'shell' not
  check "no fingerprint: $path is not stored" "$answer" '^cache-control: no-store'
done

docker exec "$id" sh -c "mkdir -p /srv/app/.well-known && echo '[{\"relation\":[]}]' >/srv/app/.well-known/assetlinks.json"
answer=$(get /.well-known/assetlinks.json)
check "statement: 200 without a redirect" "$answer" '^HTTP/1.1 200'
check "statement: exactly application/json" "$answer" '^content-type: application/json$'
check "statement: always asked for again" "$answer" '^cache-control: no-cache$'
check "statement: nosniff and the other headers" "$answer" '^x-content-type-options: nosniff'
check "statement: the file itself" "$answer" '"relation"'
check "statement: with a query too" "$(get '/.well-known/assetlinks.json?x=1')" '^content-type: application/json$'
check "nothing else beside it" "$(get /.well-known/other.json)" '^HTTP/1.1 404'

answer=$(get /legal/privacy.html)
check "privacy page: the page, not the shell" "$answer" '<title>policy'
check "privacy page: always asked for again" "$answer" '^cache-control: no-cache$'

if [ "$failures" -ne 0 ]; then docker logs "$id" 2>&1 | tail -20; fi
echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
