#!/usr/bin/env bash
# The real Caddyfile configured like PRODUCTION (PHASE_09 T9.6); the e2e stack is configured like staging and can't show
# this: the app may be found by search engines, shared posts, the admin app and media may not; /robots.txt is a text file
# on both apps, never the app shell; HSTS without `preload` on all three origins (DECISIONS #29, #244).
# Run (from the repo root; needs Docker):  bash infra/caddy/test/production.test.sh
set -uo pipefail

CADDY_IMAGE=${CADDY_IMAGE:-caddy:2.11.7-alpine}
id=mc-production-caddy-$$
repo=$(cd "$(dirname "$0")/../../.." && pwd)
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as they are
trap 'docker rm -f "$id" >/dev/null 2>&1' EXIT

# The web root is made inside the container: nothing is written to the repository.
# shellcheck disable=SC2016 # single-quoted on purpose: it runs inside the container
docker run -d --name "$id" -v "$repo/infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -e APP_HOST=app.localhost -e ADMIN_HOST=admin.localhost -e MEDIA_HOST=media.localhost -e CADDY_TLS=local \
  -e MEDIA_ORIGIN=https://media.localhost -e MEDIA_BACKEND=cloudinary -e CLOUDINARY_CLOUD_NAME=none -e APP_ROBOTS=all \
  -e API_PUBLIC_UPSTREAM=127.0.0.1:9 -e API_ADMIN_UPSTREAM=127.0.0.1:9 \
  "$CADDY_IMAGE" sh -c '
    mkdir -p /srv/app /srv/admin
    echo "<title>shell</title>" >/srv/app/index.html; cp /srv/app/index.html /srv/admin/; cp /srv/app/index.html /srv/app/og.html
    exec caddy run --config /etc/caddy/Caddyfile' >/dev/null || { echo "FAIL  caddy did not start"; exit 1; }

get() { # <host> <path> — status line, headers and body as they come over the wire
  docker exec "$id" sh -c "printf 'GET $2 HTTP/1.1\r\nHost: $1.localhost\r\nConnection: close\r\n\r\n' |
    timeout 10 openssl s_client -quiet -connect 127.0.0.1:8443 -servername $1.localhost 2>/dev/null" | tr -d '\r'
}
failures=0
check() { # <label> <answer> <pattern> [not]
  if grep -qiE "$3" <<<"$2"; then found=yes; else found=no; fi
  if { [ "${4:-}" = not ] && [ "$found" = no ]; } || { [ -z "${4:-}" ] && [ "$found" = yes ]; }; then echo "PASS  $1"
  else echo "FAIL  $1"; failures=$((failures + 1)); fi
}
robots() { grep -i '^x-robots-tag:' <<<"$1" | cut -d' ' -f2- | paste -sd '|'; } # every such header, joined

docker exec "$id" sh -c 'command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null 2>&1'
for _ in $(seq 1 30); do get app / | grep -q shell && break; sleep 1; done

for path in / /m/TESTA001 /privacy; do check "app $path may be indexed" "$(robots "$(get app "$path")")" '^all$'; done
for path in /p/abc123 /p/abc123/ /p; do
  check "app $path (a shared post) is never indexed, one header" "$(robots "$(get app "$path")")" '^noindex, nofollow$'
done
check "admin is never indexed" "$(robots "$(get admin /)")" '^noindex, nofollow$'
check "media is never indexed" "$(robots "$(get media /)")" '^noindex$'

for host in app admin; do
  answer=$(get "$host" /robots.txt)
  check "$host /robots.txt: 200" "$answer" '^HTTP/1.1 200'
  check "$host /robots.txt: text, not the shell" "$answer" '^content-type: text/plain'
  check "$host /robots.txt: not the shell" "$answer" 'shell' not
  check "$host /robots.txt: https only" "$answer" '^strict-transport-security: max-age=63072000'
  check "$host /robots.txt: the type is final" "$answer" '^x-content-type-options: nosniff'
  # The noindex headers only work when crawlers may read the pages.
  check "$host /robots.txt: forbids nothing" "$answer" '^Disallow:$'
done
check "media /robots.txt: 404 (nothing is forbidden)" "$(get media /robots.txt)" '^HTTP/1.1 404'

for host in app admin media; do
  hsts=$(get "$host" / | grep -i '^strict-transport-security:')
  check "$host: HSTS for two years with subdomains" "$hsts" 'max-age=63072000; includeSubDomains$'
  check "$host: one HSTS header, no preload yet" "$(wc -l <<<"$hsts") $hsts" '^1 .*includeSubDomains$'
done

if [ "$failures" -ne 0 ]; then docker logs "$id" 2>&1 | tail -20; fi
echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
