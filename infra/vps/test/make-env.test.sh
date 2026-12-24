#!/usr/bin/env bash
# Tests infra/vps/make-env.sh (review S-M2, S-M3, verifier V-17) in a throwaway Ubuntu container:
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" -v "<out dir>:/out" ubuntu:24.04 bash /vps/test/make-env.test.sh
# Leaves the generated staging + production files in /out/{staging,production} for scripts/check-make-env.mjs, which
# validates them against the real env schemas (packages/shared/src/env.ts).
# shellcheck disable=SC2016,SC2034 # check() conditions are single-quoted and eval'd (they read got)
set -uo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null && apt-get install -y -qq openssl >/dev/null 2>&1 || exit 1

failures=0
check() { # <label> <condition>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; failures=$((failures + 1)); fi
}
val() { sed -n "s/^$2=//p" "$1"; } # <file> <NAME>
root=$(mktemp -d)
mkdir -p "$root/staging" "$root/production"
gen() { MC_CONFIG_DIR="$root/$1" bash /vps/make-env.sh "$@" >"$root/out" 2>&1; }

gen staging; got=$?
check "staging: files written" '[ "$got" -eq 0 ] && [ -s "$root/staging/worker.env" ] && [ -s "$root/staging/redis-users.acl" ]'
check "staging: env files 600, ACL 400 owned by Redis uid 999" \
  '[ "$(stat -c %a "$root/staging/api-admin.env")" = 600 ] && [ "$(stat -c "%a %u" "$root/staging/redis-users.acl")" = "400 999" ]'
check "staging: marked placeholders + Turnstile test secret" \
  'val "$root/staging/api-public.env" MONGODB_URI_PUBLIC | grep -q NOT-SET && [ "$(val "$root/staging/api-public.env" TURNSTILE_SECRET)" = 1x0000000000000000000000000000000AA ]'
check "staging: Redis ACL passwords match the URLs" \
  'grep -q ">$(val "$root/staging/worker.env" REDIS_URL_WORKER | sed -E "s#redis://worker:([^@]+)@.*#\1#") " "$root/staging/redis-users.acl"'
check "staging: API Redis users have neither SCAN nor RANDOMKEY (review L6, L-5)"   '[ "$(grep -cE "^user (rl_public|admin) .* -scan -randomkey$" "$root/staging/redis-users.acl")" -eq 2 ]'
check "staging: no secret printed (only the public VAPID key and origins)" \
  '! grep -qF -- "$(val "$root/staging/worker.env" VAPID_PRIVATE_KEY)" "$root/out" && ! grep -qF -- "$(val "$root/staging/api-admin.env" SESSION_PEPPER)" "$root/out"'
check "staging: no grievance seal lines until the owner adds them (empty is invalid there)" \
  '! grep -q "^GRIEVANCE_SEAL_" "$root/staging/api-public.env" "$root/staging/api-admin.env"'

gen staging; got=$?
check "a second run without --force refuses and changes nothing" '[ "$got" -eq 1 ]'

# --force keeps every value: generated keys/passwords and anything filled in by hand later (S-M3).
cp -r "$root/staging" "$root/before"
sed -i 's#^MONGODB_URI_ADMIN=.*#MONGODB_URI_ADMIN=mongodb+srv://mc_admin:real-password@cluster0.example.mongodb.net/#' "$root/staging/api-admin.env"
# The owner's grievance sealing pair (O53), added by hand — a throwaway test key, validated by check-make-env.mjs.
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$root/seal.key" 2>/dev/null
openssl pkey -in "$root/seal.key" -pubout -out "$root/seal.pub"
seal_private=$(base64 -w0 "$root/seal.key")
seal_public=$(base64 -w0 "$root/seal.pub")
printf 'GRIEVANCE_SEAL_PUBLIC_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$seal_public" >>"$root/staging/api-public.env"
printf 'GRIEVANCE_SEAL_PRIVATE_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$seal_private" >>"$root/staging/api-admin.env"
gen staging --force; got=$?
same() { [ "$(val "$root/before/$1" "$2")" = "$(val "$root/staging/$1" "$2")" ]; }
check "--force keeps FIELD_ENCRYPTION_KEY(+ID), SESSION_PEPPER, VAPID pair, Redis passwords" \
  '[ "$got" -eq 0 ] && same api-admin.env FIELD_ENCRYPTION_KEY && same api-admin.env FIELD_ENCRYPTION_KEY_ID && same api-admin.env SESSION_PEPPER && same worker.env VAPID_PRIVATE_KEY && same worker.env VAPID_PUBLIC_KEY && same worker.env REDIS_URL_WORKER && same redis.env REDIS_HEALTH_PASSWORD && cmp -s "$root/before/redis-users.acl" "$root/staging/redis-users.acl"'
check "--force keeps a real value entered later (Atlas URI)" \
  'val "$root/staging/api-admin.env" MONGODB_URI_ADMIN | grep -q real-password'
check "--force keeps the grievance sealing keys added by hand (O53), once each" \
  '[ "$(val "$root/staging/api-public.env" GRIEVANCE_SEAL_PUBLIC_KEY)" = "$seal_public" ] && [ "$(val "$root/staging/api-admin.env" GRIEVANCE_SEAL_PRIVATE_KEY)" = "$seal_private" ] && [ "$(val "$root/staging/api-public.env" GRIEVANCE_SEAL_KEY_ID)" = g1 ] && [ "$(val "$root/staging/api-admin.env" GRIEVANCE_SEAL_KEY_ID)" = g1 ] && [ "$(grep -c "^GRIEVANCE_SEAL_" "$root/staging/api-admin.env")" -eq 2 ] && ! grep -q "^GRIEVANCE_SEAL_PRIVATE" "$root/staging/api-public.env"'

# Sign-in mail (DECISIONS #199, O62): absent until the owner adds it, then kept by --force, once each.
check "staging: no sign-in mail lines until the owner adds them" '! grep -q "^SMTP_\|^MAIL_FROM" "$root/before/api-admin.env"'
printf 'SMTP_HOST=smtp.example.com\nSMTP_PORT=587\nSMTP_USER=fake-user\nSMTP_PASS=fake-smtp-password\nMAIL_FROM=Test <no-reply@example.com>\n' >>"$root/staging/api-admin.env"
gen staging --force; got=$?
check "--force keeps the sign-in mail settings (O62), once each" \
  '[ "$got" -eq 0 ] && [ "$(val "$root/staging/api-admin.env" SMTP_PASS)" = fake-smtp-password ] && [ "$(val "$root/staging/api-admin.env" MAIL_FROM)" = "Test <no-reply@example.com>" ] && [ "$(grep -cE "^(SMTP_|MAIL_FROM)" "$root/staging/api-admin.env")" -eq 5 ] && ! grep -q "^SMTP_" "$root/staging/worker.env"'
# Google sign-in (DECISIONS #199 D5d, O61): kept the same way.
printf 'GOOGLE_CLIENT_ID=123-abc.apps.googleusercontent.com\nGOOGLE_CLIENT_SECRET=fake-google-secret\n' >>"$root/staging/api-admin.env"
gen staging --force; got=$?
check "--force keeps the Google sign-in settings (O61), once each" \
  '[ "$got" -eq 0 ] && [ "$(val "$root/staging/api-admin.env" GOOGLE_CLIENT_SECRET)" = fake-google-secret ] && [ "$(grep -c "^GOOGLE_" "$root/staging/api-admin.env")" -eq 2 ] && ! grep -q "^GOOGLE_" "$root/staging/worker.env"'

# Lines the template does not know are kept too (F85), and only their names are printed.
for file in api-public api-admin worker; do echo 'SENTRY_DSN=https://fake-key@example.invalid/1' >>"$root/staging/$file.env"; done
printf 'STAGING_SEED=demo\nSTAGING_SEED=demo\n# a note\nEMPTY_ONE=\n' >>"$root/staging/worker.env"
gen staging --force; got=$?
check "--force keeps SENTRY_DSN and STAGING_SEED, once each, and names them without the values" \
  '[ "$got" -eq 0 ] && [ "$(cat "$root"/staging/*.env | grep -c "^SENTRY_DSN=https://fake-key@example.invalid/1$")" -eq 3 ] && [ "$(grep -c "^STAGING_SEED=demo$" "$root/staging/worker.env")" -eq 1 ] && ! grep -q "^EMPTY_ONE" "$root/staging/worker.env" && grep -q "worker.env: SENTRY_DSN STAGING_SEED" "$root/out" && ! grep -q fake-key "$root/out"'
cp "$root/staging/worker.env" "$root/worker.before"
gen staging --force; got=$?
check "and again in the next run" '[ "$got" -eq 0 ] && cmp -s "$root/worker.before" "$root/staging/worker.env"'
# An emptied password (key rotation) is made new; a file without any value used to end the script without a word.
health=$(val "$root/staging/redis.env" REDIS_HEALTH_PASSWORD)
sed -i 's/^REDIS_HEALTH_PASSWORD=.*/REDIS_HEALTH_PASSWORD=/' "$root/staging/redis.env"
gen staging --force; got=$?
check "--force makes a new health password when it was emptied, in both files" \
  '[ "$got" -eq 0 ] && new=$(val "$root/staging/redis.env" REDIS_HEALTH_PASSWORD) && [ -n "$new" ] && [ "$new" != "$health" ] && grep -q "^user health on >$new " "$root/staging/redis-users.acl"'

# The owner appends a value below its empty line (re-review N-L5): --force keeps the value, not the empty line.
sed -i '/^GRIEVANCE_SEAL_PUBLIC_KEY=/d; /^GRIEVANCE_SEAL_KEY_ID=/d' "$root/staging/api-public.env"
printf 'GRIEVANCE_SEAL_PUBLIC_KEY=\nGRIEVANCE_SEAL_KEY_ID=\nGRIEVANCE_SEAL_PUBLIC_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' \
  "$seal_public" >>"$root/staging/api-public.env"
gen staging --force; got=$?
check "--force keeps a value appended below its empty line (once)" \
  '[ "$got" -eq 0 ] && [ "$(val "$root/staging/api-public.env" GRIEVANCE_SEAL_PUBLIC_KEY)" = "$seal_public" ] && [ "$(grep -c "^GRIEVANCE_SEAL_" "$root/staging/api-public.env")" -eq 2 ]'
# Two different values for one name: refused, nothing rewritten.
cp "$root/staging/api-public.env" "$root/public.before"
echo "GRIEVANCE_SEAL_KEY_ID=g2" >>"$root/staging/api-public.env"
gen staging --force; got=$?
check "two different values for one name: refused, the file is left as it was" \
  '[ "$got" -eq 1 ] && grep -q "more than once" "$root/out" && [ "$(tail -n 1 "$root/staging/api-public.env")" = GRIEVANCE_SEAL_KEY_ID=g2 ]'
cp "$root/public.before" "$root/staging/api-public.env"

# Lines of the template that were changed by hand go back to the template, and are named (security re-review, B16).
sed -i 's/^LOG_LEVEL=.*/LOG_LEVEL=debug/; s/^PAYMENT_HOLD_MINUTES=.*/PAYMENT_HOLD_MINUTES=77/' "$root/staging/worker.env"
sed -i 's/^MEDIA_BACKEND=.*/MEDIA_BACKEND=other-value/' "$root/staging/web.env"
gen staging --force; got=$?
check "--force names the hand-changed lines it set back to the template, without the values" \
  '[ "$got" -eq 0 ] && [ "$(val "$root/staging/worker.env" LOG_LEVEL)" = info ] && [ "$(val "$root/staging/web.env" MEDIA_BACKEND)" = cloudinary ] && grep -q "worker.env: LOG_LEVEL PAYMENT_HOLD_MINUTES *$" "$root/out" && grep -q "web.env: MEDIA_BACKEND *$" "$root/out" && ! grep -q "other-value\|=77" "$root/out"'
gen staging --force; got=$?
check "and says nothing when there are none" '[ "$got" -eq 0 ] && ! grep -q "back to the template" "$root/out"'
# A line that Docker would read but this script would not (a space or "export" before the name): stop, or its key is lost.
cp "$root/staging/api-admin.env" "$root/admin.before"
for change in 's/^SESSION_PEPPER=/ SESSION_PEPPER=/' 's/^FIELD_ENCRYPTION_KEY=/export FIELD_ENCRYPTION_KEY=/' 's/^SMTP_PASS=/SMTP_PASS =/'; do
  sed "$change" "$root/admin.before" >"$root/staging/api-admin.env"
  cp "$root/staging/api-admin.env" "$root/admin.odd"
  number=$(grep -nvE '^#|^$|^[A-Z0-9_]+=' "$root/admin.odd" | cut -d: -f1)
  gen staging --force; got=$?
  check "a line with a space or 'export' ($change): refused with its number, not its value; nothing rewritten" \
    '[ "$got" -eq 1 ] && grep -q "api-admin.env.*line.* $number" "$root/out" && cmp -s "$root/admin.odd" "$root/staging/api-admin.env" && ! grep -qF -- "$(val "$root/admin.before" SESSION_PEPPER)" "$root/out" && ! grep -q fake-smtp "$root/out"'
done
cp "$root/admin.before" "$root/staging/api-admin.env"

gen production; got=$?
check "production: written; external services EMPTY (no placeholders, no test secret)" \
  '[ "$got" -eq 0 ] && [ -z "$(val "$root/production/api-public.env" TURNSTILE_SECRET)" ] && [ -z "$(val "$root/production/api-admin.env" MONGODB_URI_ADMIN)" ] && [ -z "$(val "$root/production/worker.env" CF_ZONE_ID)" ] && ! grep -rq "not-set\|NOT-SET" "$root/production"'
check "production: the Cloudinary cloud is empty in all three files, never staging's by default" \
  '[ "$(cat "$root"/production/{api-admin,worker,web}.env | grep -cx "CLOUDINARY_CLOUD_NAME=")" -eq 3 ] && ! grep -rqF "$(val "$root/staging/web.env" CLOUDINARY_CLOUD_NAME)" "$root/production"'
check "production: grievance sealing lines present and EMPTY (owner step O53)" \
  'grep -qx "GRIEVANCE_SEAL_PUBLIC_KEY=" "$root/production/api-public.env" && grep -qx "GRIEVANCE_SEAL_KEY_ID=" "$root/production/api-public.env" && grep -qx "GRIEVANCE_SEAL_PRIVATE_KEY=" "$root/production/api-admin.env" && grep -qx "GRIEVANCE_SEAL_KEY_ID=" "$root/production/api-admin.env" && ! grep -q "^GRIEVANCE_SEAL_OLD_KEYS" "$root/production/api-admin.env"'
check "production: 24 h payment hold, indexable app, own encryption key id" \
  '[ "$(val "$root/production/worker.env" PAYMENT_HOLD_MINUTES)" = 1440 ] && [ "$(val "$root/production/web.env" APP_ROBOTS)" = all ] && [ "$(val "$root/production/api-admin.env" FIELD_ENCRYPTION_KEY_ID)" = production1 ]'
check "staging and production share no secret" \
  '[ "$(val "$root/staging/api-admin.env" SESSION_PEPPER)" != "$(val "$root/production/api-admin.env" SESSION_PEPPER)" ] && [ "$(val "$root/staging/worker.env" VAPID_PRIVATE_KEY)" != "$(val "$root/production/worker.env" VAPID_PRIVATE_KEY)" ]'

if [ -d /out ]; then
  rm -rf /out/staging /out/production
  cp -r "$root/staging" "$root/production" /out/
  chmod -R a+rX /out/staging /out/production
fi
echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
