#!/usr/bin/env bash
# check.sh — re-review L6 checks in a throw-away ubuntu:24.04 container (CI):
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" ubuntu:24.04 bash /vps/test/check-ops.test.sh
# Recorded unit failures, log-archive freshness, host-layer ownership/VERSION, and the live origin-lock probe (an
# openssl server on 127.0.0.1:443 that requires a client certificate must pass; one that does not must fail).
set -uo pipefail
apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssl curl >/dev/null

failures=0
expect() { # <label> <PASS|FAIL> <check.sh line label>
  local got
  got=$(bash /vps/check.sh 2>/dev/null | grep -F "  $3" | head -n 1 | cut -c1-4)
  if [ "$got" = "$2" ]; then echo "PASS  $1"; else echo "FAIL  $1 (expected $2, got '${got:-no line}')"; failures=$((failures + 1)); fi
}

# A deployed staging with an app host.
mkdir -p /etc/masjid-connect/staging /var/lib/masjid-connect/staging
echo "2026-10-16T00:00:00Z abc def" >/var/lib/masjid-connect/staging/releases.log
printf 'APP_HOST=app-staging.example.test\n' >/etc/masjid-connect/staging/web.env
chmod 600 /etc/masjid-connect/staging/web.env

# One Cloudinary cloud in the three files (T9.6)
label="staging: web, api-admin and worker use the same Cloudinary cloud"
echo 'CLOUDINARY_CLOUD_NAME=cloud-a' >>/etc/masjid-connect/staging/web.env
for file in api-admin worker; do install -m 600 <(echo 'CLOUDINARY_CLOUD_NAME=cloud-a') "/etc/masjid-connect/staging/$file.env"; done
expect "one cloud in web, api-admin and worker" PASS "$label"
echo 'CLOUDINARY_CLOUD_NAME=cloud-b' >/etc/masjid-connect/staging/worker.env
expect "another cloud in one file is reported" FAIL "$label"
echo 'CLOUDINARY_CLOUD_NAME=' >/etc/masjid-connect/staging/worker.env
expect "an empty name is reported" FAIL "$label"
echo 'CLOUDINARY_CLOUD_NAME=cloud-a' >/etc/masjid-connect/staging/worker.env

# Keys of its own for the live app, names that are missing, and the notification key inside the web apps (T9.6, review M1, L1)
prod=/etc/masjid-connect/production
expect "no production files: nothing said about its keys" "" "production: no key is the same as on staging"
mkdir -p "$prod"
for file in api-admin worker; do install -m 600 <(echo 'VAPID_PUBLIC_KEY=staging-public-key') "/etc/masjid-connect/staging/$file.env.vapid"; done
for file in api-admin worker; do cat "/etc/masjid-connect/staging/$file.env.vapid" >>"/etc/masjid-connect/staging/$file.env"; rm "/etc/masjid-connect/staging/$file.env.vapid"; done
printf 'SMTP_PASS=staging-mail-key\nGOOGLE_CLIENT_SECRET=\n' >>/etc/masjid-connect/staging/api-admin.env
for file in api-public api-admin worker; do install -m 600 <(echo 'SENTRY_DSN=https://k@example.invalid/1') "$prod/$file.env"; done
echo 'VAPID_PUBLIC_KEY=production-public-key' | tee -a "$prod/api-admin.env" >>"$prod/worker.env"
printf 'SMTP_HOST=h\nSMTP_PORT=587\nSMTP_USER=u\nMAIL_FROM=f\nGOOGLE_CLIENT_ID=g\nGOOGLE_CLIENT_SECRET=\n' >>"$prod/api-admin.env"
expect "different keys, two empty ones: pass" PASS "production: no key is the same as on staging"
expect "a missing and an empty name are both named" WARN "production: not set: api-admin.env SMTP_PASS, api-admin.env GOOGLE_CLIENT_SECRET (e-mail"
printf 'SMTP_PASS=staging-mail-key\nGOOGLE_CLIENT_SECRET=s\n' >>"$prod/api-admin.env"
expect "staging's mail key on production is named" FAIL "production: no key is the same as on staging (the same: api-admin.env SMTP_PASS)"
if bash /vps/check.sh 2>/dev/null | grep -qE 'staging-mail-key|(staging|production)-public-key|example.invalid'; then
  echo "FAIL  no value is printed"; failures=$((failures + 1))
else
  echo "PASS  no value is printed"
fi
sed -i 's/^SMTP_PASS=.*/SMTP_PASS=production-mail-key/' "$prod/api-admin.env"
expect "all names set: pass" PASS "production: e-mail login, Google login and error reports are set"
mkdir -p /var/lib/masjid-connect/production /tmp/web/app /tmp/web/admin
echo "2026-10-16T00:00:00Z abc def" >/var/lib/masjid-connect/production/releases.log
cat >/usr/local/bin/docker <<'EOF'
#!/usr/bin/env bash
case "$*" in
  *project=mc-production*service=web*) echo web1 ;;
  "cp web1:/srv/app -") tar -C /tmp/web -cf - app ;;
  "cp web1:/srv/admin -") tar -C /tmp/web -cf - admin ;;
esac
EOF
chmod +x /usr/local/bin/docker
label="production: the web apps carry this server's notification key"
echo 'const k="production-public-key"' | tee /tmp/web/app/a.js >/tmp/web/admin/a.js
expect "both apps carry the server's key" PASS "$label"
echo 'const k="staging-public-key"' >/tmp/web/admin/a.js
expect "one app was built with staging's key" FAIL "$label"
rm -rf /usr/local/bin/docker /tmp/web "$prod" /var/lib/masjid-connect/production

# Recorded failures
expect "no failure markers" PASS "no recorded deploy / log-archive failures"
mkdir -p /var/lib/masjid-connect/failures
echo "2026-10-16T03:00:00Z" >/var/lib/masjid-connect/failures/mc-deploy@staging.service
expect "a failure marker is reported" FAIL "unit mc-deploy@staging.service failed at 2026-10-16T03:00:00Z"
rm -f /var/lib/masjid-connect/failures/*

# Log archive freshness
mkdir -p /var/log/masjid-connect/archive/2026-10-16 && chmod 700 /var/log/masjid-connect/archive
touch -d '5 hours ago' /var/log/masjid-connect/archive/2026-10-16/api-public-010000.log.gz.age
expect "only old archives: stale" FAIL "log archive is fresh (an archive from the last 2 hours)"
touch /var/log/masjid-connect/archive/2026-10-16/api-public-050000.log.gz.age
expect "a recent archive: fresh" PASS "log archive is fresh (an archive from the last 2 hours)"

# The server watch (T9.5)
expect "no watch run: reported" FAIL "the server watch ran in the last 15 minutes"
mkdir -p /var/lib/masjid-connect/watch && touch /var/lib/masjid-connect/watch/last-run
expect "a recent watch run" PASS "the server watch ran in the last 15 minutes"
expect "no problem file" PASS "the server watch sees no problem"
echo "/ is 91% full" >/var/lib/masjid-connect/watch/disk.problem
expect "a problem the watch saw is shown" FAIL "watch: / is 91% full"
rm -f /var/lib/masjid-connect/watch/disk.problem

# Background jobs, answered by a stub in place of the api-admin container
cat >/usr/local/bin/docker <<'EOF'
#!/usr/bin/env bash
case "$*" in
  *project=mc-staging*service=api-admin*) echo admin1 ;;
  "exec admin1 /nodejs/bin/node dist/ops.mjs jobs") cat /tmp/jobs ;;
esac
EOF
chmod +x /usr/local/bin/docker
echo ok >/tmp/jobs
expect "jobs on time" PASS "staging: background jobs run on time"
printf 'worker_down\n' >/tmp/jobs
expect "a dead worker is named" FAIL "staging: background jobs: worker_down"
: >/tmp/jobs
expect "a release without the check: a warning, no failure" WARN "staging: background jobs not checked"
rm -f /usr/local/bin/docker /tmp/jobs

# Host layer
lib=/usr/local/lib/masjid-connect
mkdir -p "$lib" && chmod 755 "$lib" && printf '%040d\n' 7 >"$lib/VERSION" && chmod 644 "$lib/VERSION"
expect "root-owned, not writable by others" PASS "host layer is root-owned and not group/world-writable"
expect "VERSION is a commit" PASS "host layer VERSION"
chmod 666 "$lib/VERSION"
expect "a world-writable file fails" FAIL "host layer is root-owned and not group/world-writable"
chmod 644 "$lib/VERSION" && echo "not-a-sha" >"$lib/VERSION"
expect "a VERSION that is no commit fails" FAIL "host layer VERSION records the reviewed commit"

# Origin lock probe
cd /tmp || exit 1
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 1 -subj /CN=app-staging.example.test 2>/dev/null
expect "nothing listening is not a pass" FAIL "staging: origin lock probe inconclusive"
openssl s_server -accept 443 -cert cert.pem -key key.pem -Verify 1 -www -quiet >/dev/null 2>&1 &
server=$!
sleep 1
expect "client certificate required: pass" PASS "staging: origin refuses TLS without the Cloudflare client certificate"
kill "$server" 2>/dev/null
wait "$server" 2>/dev/null
openssl s_server -accept 443 -cert cert.pem -key key.pem -www -quiet >/dev/null 2>&1 &
server=$!
sleep 1
expect "no client certificate needed: fail" FAIL "staging: origin answered without the Cloudflare client certificate"
kill "$server" 2>/dev/null

if [ "$failures" -ne 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all check.sh L6 checks passed"
