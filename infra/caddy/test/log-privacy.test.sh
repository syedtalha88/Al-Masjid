#!/usr/bin/env bash
# Tests that Caddy's own log holds no personal data (security review of T9.7, DECISIONS #240): log-archive.sh keeps every
# line for 200 days, and we promise that no request log holds internet addresses. With the real Caddyfile and an API that
# breaks off in the middle of an answer, the failure must still be in the log with its path and reason, but without
# address, browser, other headers and query. An API that is not there at all gets a 502 (Caddy writes no line for it today;
# if it ever does, the same rules hold).
# Run (from the repo root; needs Docker):  bash infra/caddy/test/log-privacy.test.sh
set -uo pipefail

CADDY_IMAGE=${CADDY_IMAGE:-caddy:2.11.7-alpine}
id=mc-log-privacy-$$
repo=$(cd "$(dirname "$0")/../../.." && pwd)
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as they are
trap 'docker rm -f "$id" >/dev/null 2>&1' EXIT

# shellcheck disable=SC2016 # single-quoted on purpose: it runs inside the container
docker run -d --name "$id" -v "$repo/infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -e APP_HOST=app.localhost -e ADMIN_HOST=admin.localhost -e CADDY_TLS=local -e MEDIA_ORIGIN=https://media.test \
  -e API_PUBLIC_UPSTREAM=127.0.0.1:9001 -e API_ADMIN_UPSTREAM=127.0.0.1:9 \
  "$CADDY_IMAGE" sh -c '
    mkdir -p /srv/app /srv/admin
    echo "<title>shell</title>" >/srv/app/index.html; cp /srv/app/index.html /srv/admin/
    printf "%s\n" "#!/bin/sh" "printf \"HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nContent-Length: 1000\\r\\n\\r\\n{\"" "sleep 1" >/cut.sh
    chmod +x /cut.sh
    nc -lk -p 9001 -e /cut.sh &
    exec caddy run --config /etc/caddy/Caddyfile' >/dev/null || { echo "FAIL  caddy did not start"; exit 1; }

# What a phone sends through Cloudflare; every value below is made up (documentation addresses, RFC 5737 / 3849).
get() { # <host> <path>
  docker exec "$id" sh -c "printf 'GET $2 HTTP/1.1\r\nHost: $1\r\nCf-Connecting-Ip: 203.0.113.77\r\nX-Forwarded-For: 2001:db8::77\r\nUser-Agent: SecretPhone/1\r\nAuthorization: Device secret-device\r\nCookie: a=secret-cookie\r\nReferer: https://secret-page.test/\r\nConnection: close\r\n\r\n' |
    timeout 12 openssl s_client -quiet -connect 127.0.0.1:8443 -servername $1 2>/dev/null" | tr -d '\r'
}
failures=0
check() { # <label> <text> <pattern> [not]
  if grep -qiE "$3" <<<"$2"; then found=yes; else found=no; fi
  if { [ "${4:-}" = not ] && [ "$found" = no ]; } || { [ -z "${4:-}" ] && [ "$found" = yes ]; }; then echo "PASS  $1"
  else echo "FAIL  $1"; failures=$((failures + 1)); fi
}

docker exec "$id" sh -c 'command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null 2>&1'
for _ in $(seq 1 30); do get app.localhost / | grep -q shell && break; sleep 1; done

check "the API breaks off: the phone gets the beginning" "$(get app.localhost '/api/v1/cut?ids=secret-query')" '^\{'
check "the API is not there: 502" "$(get admin.localhost '/api/admin/gone?x=secret-query')" '^HTTP/1.1 502'
sleep 1
log=$(docker logs "$id" 2>&1 | grep '"request"')

line=$(grep 'aborting with incomplete response' <<<"$log")
check "the failure is in the log" "$line" '"level":"warn"'
check "with the reason" "$line" '"error":"reading: '
check "with method, host and path, and the path ends there" "$line" '"method":"GET","host":"app.localhost","uri":"/api/v1/cut"'
check "no line holds a query" "$log" 'secret-query' not
check "no line holds an address" "$log" '203\.0\.113\.77|2001:db8|remote_ip|remote_port|client_ip' not
check "no line holds headers (browser, cookie, login, page before)" "$log" 'SecretPhone|secret-|"headers"' not

if [ "$failures" -ne 0 ]; then echo "$log" | tail -5; fi
echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
