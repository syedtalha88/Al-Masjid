#!/usr/bin/env bash
# Tests that Cloudinary learns nothing about the person who looks at a photo or plays a voice note (review of round E,
# M2, DECISIONS #246): with the real Caddyfile and a stand-in for res.cloudinary.com that writes down every request, only
# the file and what is needed to send it (Range, If-…, Accept…) may arrive: no address, browser, page before, cookie or login.
# Both environments' media hosts. Run (from the repo root; needs Docker):  bash infra/caddy/test/media-privacy.test.sh
set -uo pipefail

CADDY_IMAGE=${CADDY_IMAGE:-caddy:2.11.7-alpine}
id=mc-media-privacy-$$
repo=$(cd "$(dirname "$0")/../../.." && pwd)
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as they are
trap 'docker rm -f "$id" >/dev/null 2>&1' EXIT

failures=0
check() { # <label> <text> <pattern> [not]
  if grep -qiE "$3" <<<"$2"; then found=yes; else found=no; fi
  if { [ "${4:-}" = not ] && [ "$found" = no ]; } || { [ -z "${4:-}" ] && [ "$found" = yes ]; }; then echo "PASS  $1"
  else echo "FAIL  $1"; failures=$((failures + 1)); fi
}
uuid=11111111-1111-4111-8111-111111111111
photo=/i/480/webp/m/$uuid/$uuid
voice=/a/m4a/m/$uuid/a/$uuid

# What a phone sends through Cloudflare; every value below is made up (documentation addresses, RFC 5737 / 3849).
get() { # <host> <path>
  docker exec "$id" sh -c "printf 'GET $2 HTTP/1.1\r\nHost: $1\r\nCf-Connecting-Ip: 203.0.113.77\r\nCf-Ipcountry: IN\r\nCf-Ray: secret-ray\r\nTrue-Client-Ip: 203.0.113.77\r\nX-Forwarded-For: 2001:db8::77\r\nX-Real-Ip: 203.0.113.77\r\nForwarded: for=203.0.113.77\r\nUser-Agent: SecretPhone/1\r\nSec-Ch-Ua-Model: SecretPhone\r\nAccept-Language: secret-te\r\nAuthorization: Device secret-device\r\nCookie: a=secret-cookie\r\nReferer: https://secret-page.test/\r\nOrigin: https://secret-page.test\r\nRange: bytes=0-1\r\nConnection: close\r\n\r\n' |
    timeout 10 openssl s_client -quiet -connect 127.0.0.1:8443 -servername $1 2>/dev/null" | tr -d '\r'
}

for host in media-staging.localhost media.localhost; do
  # shellcheck disable=SC2016 # single-quoted on purpose: it runs inside the container
  docker run -d --name "$id" --add-host res.cloudinary.com:127.0.0.1 -v "$repo/infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
    -e APP_HOST=app.localhost -e ADMIN_HOST=admin.localhost -e MEDIA_HOST=$host -e CADDY_TLS=local \
    -e MEDIA_ORIGIN=https://$host -e MEDIA_BACKEND=cloudinary -e CLOUDINARY_CLOUD_NAME=testcloud \
    -e API_PUBLIC_UPSTREAM=127.0.0.1:9 -e API_ADMIN_UPSTREAM=127.0.0.1:9 \
    "$CADDY_IMAGE" sh -c '
      printf "%s\n" "{" "admin off" "http_port 8099" "}" "https://res.cloudinary.com {" "tls internal" "log {" "output file /upstream.log" "}" "respond \"stand-in\"" "}" >/upstream.caddy
      XDG_DATA_HOME=/up caddy run --config /upstream.caddy --adapter caddyfile 2>/dev/null &
      until [ -s /up/caddy/pki/authorities/local/root.crt ]; do sleep 0.2; done
      export SSL_CERT_FILE=/up/caddy/pki/authorities/local/root.crt
      exec caddy run --config /etc/caddy/Caddyfile' >/dev/null || { echo "FAIL  caddy did not start"; exit 1; }
  docker exec "$id" sh -c 'command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null 2>&1'
  for _ in $(seq 1 30); do get "$host" /none | grep -q '^HTTP/1.1 404' && break; sleep 1; done

  check "$host: a photo comes from the stand-in" "$(get "$host" "$photo")" 'stand-in'
  check "$host: a voice note comes from the stand-in" "$(get "$host" "$voice")" 'stand-in'
  sleep 1
  log=$(docker exec "$id" cat /upstream.log)
  check "$host: both requests arrived, with the file only" "$(grep -oE '"uri":"[^"]*"' <<<"$log" | paste -sd ' ')" \
    "^\"uri\":\"/testcloud/image/upload/t_mc_480_webp/m/$uuid/$uuid\" \"uri\":\"/testcloud/video/private/t_audio_m4a/m/$uuid/a/$uuid.m4a\"$"
  check "$host: parts of a voice note can be asked for" "$log" '"Range":\["bytes=0-1"\]'
  check "$host: no address" "$log" '203\.0\.113\.77|2001:db8' not
  check "$host: no browser, language, page before, cookie or login" "$log" 'SecretPhone|secret-|REDACTED' not
  check "$host: our own name instead of the browser's" "$log" '"User-Agent":\["media-proxy"\]'
  # Whatever Cloudflare or a browser adds one day must be noticed: only these names may arrive.
  names=$(grep -oE '"headers":\{[^}]*\}' <<<"$log" | grep -oE '"[A-Za-z-]+":\[' | tr -d '":[' | sort -u |
    grep -vxiE 'Accept|Accept-Encoding|User-Agent|Range|If-Range|If-None-Match|If-Modified-Since' | paste -sd ' ')
  check "$host: no other header (${names:-none})" "$names" '.' not
  if [ "$failures" -ne 0 ]; then docker logs "$id" 2>&1 | tail -5; fi
  docker rm -f "$id" >/dev/null 2>&1
done
echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
