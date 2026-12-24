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
same_label="production: no key is the same as on staging"
part_label="production: keys not fully compared with staging (missing, empty or not readable:"
expect "files that are not there: a warning that names them" WARN "$part_label staging/api-public.env, production/migrate.env, staging/migrate.env)"
expect "files that are not there: no pass" "" "$same_label"
# Addresses of the databases: the host always differs, the password must differ too.
mongo_line() { echo "$1=mongodb+srv://$2:$3@$4.example.invalid/?retryWrites=true"; } # <NAME> <user> <password> <host>
staging=/etc/masjid-connect/staging
install -m 600 <(mongo_line MONGODB_URI_PUBLIC mc_public staging-db-pw-1 stg) "$staging/api-public.env"
install -m 600 <(mongo_line MONGODB_URI_MIGRATOR mc_migrator staging-db-pw-2 stg) "$staging/migrate.env"
mongo_line MONGODB_URI_PUBLIC mc_public production-db-pw-1 prd >>"$prod/api-public.env"
install -m 600 <(mongo_line MONGODB_URI_MIGRATOR mc_migrator production-db-pw-2 prd) "$prod/migrate.env"
expect "different keys, two empty ones: pass" PASS "$same_label"
expect "a missing and an empty name are both named" WARN "production: not set: api-admin.env SMTP_PASS, api-admin.env GOOGLE_CLIENT_SECRET (e-mail"
printf 'SMTP_PASS=staging-mail-key\nGOOGLE_CLIENT_SECRET=s\n' >>"$prod/api-admin.env"
expect "staging's mail key on production is named" FAIL "production: no key is the same as on staging (the same: api-admin.env SMTP_PASS)"
mongo_line MONGODB_URI_MIGRATOR mc_migrator staging-db-pw-2 prd >"$prod/migrate.env"
expect "staging's database password behind another host is named" FAIL "$same_label (the same: api-admin.env SMTP_PASS, migrate.env MONGODB_URI_MIGRATOR)"
echo 'MONGODB_URI_MIGRATOR=mongodb+srv://production-db-pw-2.example.invalid/' >"$prod/migrate.env"
expect "an address without a password: a warning" WARN "$part_label migrate.env MONGODB_URI_MIGRATOR (no password found in the address))"
expect "what is the same is still named beside it" FAIL "$same_label (the same: api-admin.env SMTP_PASS)"
values='staging-mail-key|(staging|production)-(public-key|db-pw)|example.invalid|mongodb'
if bash /vps/check.sh 2>&1 | grep -qE "$values"; then
  echo "FAIL  no value is printed"; failures=$((failures + 1))
else
  echo "PASS  no value is printed"
fi
sed -i 's/^SMTP_PASS=.*/SMTP_PASS=production-mail-key/' "$prod/api-admin.env"
mongo_line MONGODB_URI_MIGRATOR mc_migrator staging-db-pw-2 prd >"$prod/migrate.env"
expect "only the database password is the same" FAIL "$same_label (the same: migrate.env MONGODB_URI_MIGRATOR)"
if bash /vps/check.sh 2>&1 | grep -qE "$values"; then
  echo "FAIL  no part of an address is printed"; failures=$((failures + 1))
else
  echo "PASS  no part of an address is printed"
fi
mongo_line MONGODB_URI_MIGRATOR mc_migrator production-db-pw-2 prd >"$prod/migrate.env"
expect "a password of its own again: pass" PASS "$same_label"
# A key that was not really compared never counts as different, and one written in another way is still the same.
key_case() { # <label> <PASS|FAIL|WARN> <end of the line> <production's line> <staging's line>
  cp "$prod/worker.env" /tmp/prod.bak && cp "$staging/worker.env" /tmp/staging.bak
  printf '%b\n' "$4" >>"$prod/worker.env"
  printf '%b\n' "$5" >>"$staging/worker.env"
  case "$2" in WARN) expect "$1" WARN "$part_label $3)" ;; FAIL) expect "$1" FAIL "$same_label (the same: $3)" ;; *) expect "$1" PASS "$same_label" ;; esac
  if [ "$2" = WARN ]; then expect "$1: no pass" "" "$same_label"; fi
  if bash /vps/check.sh 2>&1 | grep -qE 'key-[ab]|k%2|example.invalid'; then echo "FAIL  $1: no value is printed"; failures=$((failures + 1)); fi
  cat /tmp/prod.bak >"$prod/worker.env" && cat /tmp/staging.bak >"$staging/worker.env" && rm /tmp/prod.bak /tmp/staging.bak
}
name=CF_API_TOKEN_PURGE
line_no=$(($(wc -l <"$prod/worker.env") + 1))
key_case "two different keys" PASS "" "$name=key-a" "$name=key-b"
key_case "a name only on staging" WARN "worker.env $name (only on staging)" "" "$name=key-a"
key_case "a name only on production" WARN "worker.env $name (only on production)" "$name=key-a" "$name="
for odd in " $name=key-a" "export $name=key-a" "$name = key-a" "\\xEF\\xBB\\xBF$name=key-a" "key-a"; do
  key_case "an odd line on both sides, only its number is said" WARN \
    "production/worker.env line $line_no (does not begin with NAME=), staging/worker.env line $(($(wc -l <"$staging/worker.env") + 1)) (does not begin with NAME=)" "$odd" "$odd"
done
key_case "comments and blank lines are fine" PASS "" "# a note\\n\\n   # another\\n$name=key-a" "$name=key-b"
for other in "\"key-a\"" "'key-a'" "key-a  " "  key-a" "key-a\\r" "key-a # a note"; do
  key_case "the same key, written as [$other]" FAIL "worker.env $name" "$name=$other" "$name=key-a"
done
address=REDIS_URL_WORKER
key_case "the same password, one with %21" FAIL "worker.env $address" "$address=redis://worker:k%21y%2Fz@a:6379" "$address=redis://worker:k!y%2fz@b:6379"
key_case "two different passwords with %XX" PASS "" "$address=redis://worker:k%21y@a:6379" "$address=redis://worker:k%22y@b:6379"
echo 'GRIEVANCE_SEAL_PUBLIC_KEY=key-a' >>"$prod/api-public.env"
expect "a sealing key only on production: pass" PASS "$same_label"
sed -i '/^GRIEVANCE_SEAL/d' "$prod/api-public.env"
echo 'GRIEVANCE_SEAL_PUBLIC_KEY=key-a' >>"$staging/api-public.env"
expect "a sealing key only on staging: a warning" WARN "$part_label api-public.env GRIEVANCE_SEAL_PUBLIC_KEY (only on staging))"
sed -i '/^GRIEVANCE_SEAL/d' "$staging/api-public.env"
# Somebody who may see the files but not read them (not root): nothing is compared, so nothing passes.
unreadable=$(setpriv --reuid=65534 --regid=65534 --clear-groups bash /vps/check.sh 2>/dev/null)
if grep -qF "WARN  $part_label production/api-public.env, staging/api-public.env" <<<"$unreadable" &&
  ! grep -qF "PASS  $same_label" <<<"$unreadable"; then
  echo "PASS  files that can't be read: a warning, no pass"
else
  echo "FAIL  files that can't be read: a warning, no pass"; failures=$((failures + 1))
fi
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
rm -rf /usr/local/bin/docker /tmp/web "$prod" /var/lib/masjid-connect/production "$staging"/{api-public,migrate}.env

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
