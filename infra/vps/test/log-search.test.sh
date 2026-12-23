#!/usr/bin/env bash
# log-search.sh — the whole way of a log line with the REAL `age` (PHASE_09 T9.5): log-archive.sh encrypts to a public
# key, `pack` collects a range of days, `find` opens them with the private key and filters by India-time days and words.
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" ubuntu:24.04 bash /vps/test/log-search.test.sh      (CI)
# docker and journalctl are stubs; the key pair is made here and thrown away.
# shellcheck disable=SC2016,SC2034 # check() conditions are single-quoted and eval'd after each run (they read got)
set -uo pipefail
apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq age >/dev/null

root=$(mktemp -d)
stub="$root/bin"
arch="$root/archive"
mkdir -p "$stub" "$arch"
export STUB_DIR="$root"
cat >"$stub/docker" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  inspect) echo "/${*: -1}" ;;
  logs) cat "$STUB_DIR/lines" ;;
esac
EOF
chmod +x "$stub/docker"
age-keygen -o "$root/key" 2>/dev/null
age-keygen -o "$root/other-key" 2>/dev/null
age-keygen -y "$root/key" >"$root/pub"

failures=0
check() { # <label> <condition>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; sed 's/^/      /' "$root/out"; failures=$((failures + 1)); fi
}
search() { MC_LOG_ARCHIVE="$arch" bash /vps/log-search.sh "$@" >"$root/out" 2>&1; }
archive_day() { # <UTC day> <container> — the lines on stdin, through the real log-archive.sh, into that day's folder
  local today
  cat >"$root/lines"
  today=$(date -u +%Y-%m-%d)
  PATH="$stub:$PATH" MC_LOG_RECIPIENT="$root/pub" MC_LOG_ARCHIVE="$arch" MC_LOG_LOCK="$root/lock" \
    bash /vps/log-archive.sh --container "$2" >/dev/null
  mkdir -p "$arch/$1" && mv "$arch/$today"/*.age "$arch/$1/" && rmdir "$arch/$today"
}

d0=$(date -u -d '5 days ago' +%Y-%m-%d) d1=$(date -u -d '4 days ago' +%Y-%m-%d) d2=$(date -u -d '3 days ago' +%Y-%m-%d)
d4=$(date -u -d '1 day ago' +%Y-%m-%d)
# 18:30 UTC is midnight in India: the first line below is still d1 there, the second already d2.
archive_day "$d1" api-public-1 <<EOF
${d1}T18:29:59.000000000Z {"msg":"before midnight"}
${d1}T18:30:00.000000000Z {"msg":"Login FAILED"}
EOF
archive_day "$d2" api-public-1 <<EOF
${d2}T18:29:59.000000000Z {"msg":"end of the day"}
  second line of the same message
${d2}T18:30:00.000000000Z {"msg":"next day"}
EOF
archive_day "$d2" worker-1 <<EOF
${d2}T06:00:00.000000000Z {"msg":"worker line"}
EOF
archive_day "$d4" worker-1 <<EOF
${d2}T10:00:00.000000000Z {"msg":"archived late, after an outage"}
EOF

search days; got=$?
check "days: oldest, newest, and the missing day fails the check" \
  '[ "$got" -eq 1 ] && grep -q "oldest day: *$d1" "$root/out" && grep -q "newest day: *$d4" "$root/out" && grep -q "missing days: $(date -u -d "2 days ago" +%Y-%m-%d)" "$root/out" && grep -q "days held: *3" "$root/out" && grep -q "180 days: not yet" "$root/out"'

search pack "$d2" "$d2" "$root/one.tar"; got=$?
check "pack: the day before, the day, and the first folder after it (late archives)" \
  '[ "$got" -eq 0 ] && [ "$(tar -tf "$root/one.tar" | grep -c "/$")" -eq 3 ] && [ "$(stat -c %a "$root/one.tar")" = 600 ]'
check "pack: what it holds is still encrypted" \
  'tar -xOf "$root/one.tar" --wildcards "*api-public*" | grep -qa "age-encryption.org" && ! grep -qa "Login FAILED" "$root/one.tar"'

search find "$root/one.tar" --key "$root/key" --from "$d2" --to "$d2"; got=$?
check "find: exactly the India-time day, continuation lines and late archives included" \
  '[ "$got" -eq 0 ] && grep -q "Login FAILED" "$root/out" && grep -q "end of the day" "$root/out" && grep -q "second line" "$root/out" && grep -q "archived late" "$root/out" && grep -q "worker line" "$root/out" && ! grep -q "before midnight" "$root/out" && ! grep -q "next day" "$root/out"'
search find "$root/one.tar" --key "$root/key" --from "$d2" --to "$d2" --text 'login failed' --container api-public; got=$?
check "find: words in any case, one container" \
  '[ "$got" -eq 0 ] && [ "$(grep -c "msg" "$root/out")" -eq 1 ] && grep -q "^api-public-1-.*Login FAILED" "$root/out"'
search find "$root/one.tar" --key "$root/other-key" --from "$d2" --to "$d2"; got=$?
check "find: the wrong key opens nothing and says so" '[ "$got" -eq 1 ] && grep -q "right key file" "$root/out" && ! grep -q "msg" "$root/out"'

search pack "$d2" "$d2" "$root/one.tar"; got=$?
check "pack never overwrites a file" '[ "$got" -eq 1 ] && grep -q "exists already" "$root/out"'
search pack "$d2" "$d1" "$root/two.tar"; got=$?
check "a range the wrong way round is refused" '[ "$got" -eq 1 ] && [ ! -e "$root/two.tar" ]'
search pack 23-12-2026 "$d1" "$root/two.tar"; got=$?
check "a date in another form is refused" '[ "$got" -eq 1 ] && grep -q "YYYY-MM-DD" "$root/out"'
search pack 2020-01-01 2020-01-02 "$root/two.tar"; got=$?
check "days before the archive began: nothing older is invented" \
  '[ "$got" -eq 0 ] && [ "$(tar -tf "$root/two.tar" | grep -c "/$")" -eq 1 ]'
search; got=$?
check "no command prints the help" '[ "$got" -eq 2 ] && grep -q "log-search.sh find" "$root/out"'

echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
