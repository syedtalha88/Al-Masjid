#!/usr/bin/env bash
# watch.sh — what it notices, when it alerts and what it leaves for check.sh (PHASE_09 T9.5). Throw-away container (CI):
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" ubuntu:24.04 bash /vps/test/watch.test.sh
# docker and df are stubs that read files; the memory figures come from a file too.
# shellcheck disable=SC2016,SC2034 # check() conditions are single-quoted and eval'd after each run (they read got)
set -uo pipefail

root=$(mktemp -d)
stub="$root/bin"
state="$root/state"
mkdir -p "$stub" "$state/staging" "$root/archive/day" "$root/etc" "$root/c"
export STUB_DIR="$root"

# $STUB_DIR/c/<id>: "<project> <service> <status> <health> <restarts>"; $STUB_DIR/exec-fails: no container takes alerts.
cat >"$stub/docker" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  info) [ ! -e "$STUB_DIR/docker-down" ] ;;
  ps)
    all=0 project='' service=''
    for arg in "$@"; do
      case "$arg" in
        -a*) all=1 ;;
        label=com.docker.compose.project=*) project=${arg##*=} ;;
        label=com.docker.compose.service=*) service=${arg##*=} ;;
      esac
    done
    for file in "$STUB_DIR"/c/*; do
      [ -e "$file" ] || continue
      read -r p s status _ <"$file"
      [ "$p" = "$project" ] || continue
      [ -z "$service" ] || [ "$s" = "$service" ] || continue
      [ "$all" -eq 1 ] || [ "$status" = running ] || continue
      basename "$file"
    done
    ;;
  inspect)
    read -r p s status health restarts <"$STUB_DIR/c/${*: -1}" || exit 1
    echo "/$p-$s-1 $status $health $restarts"
    ;;
  exec)
    [ ! -e "$STUB_DIR/exec-fails" ] || exit 1
    echo "$2 ${*:4}" >>"$STUB_DIR/alerts"
    ;;
esac
EOF
cat >"$stub/df" <<'EOF'
#!/usr/bin/env bash
cat "$STUB_DIR/df"
EOF
chmod +x "$stub"/*

failures=0
check() { # <label> <condition>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; sed 's/^/      /' "$root/out" "$root/alerts"; failures=$((failures + 1)); fi
}
run() {
  PATH="$stub:$PATH" MC_STATE_ROOT="$state" MC_ENV_ROOT="$root/etc" MC_LOG_ARCHIVE="$root/archive" \
    MC_LOCK_FILE="$root/deploy.lock" MC_MEMINFO="$root/meminfo" bash /vps/watch.sh >"$root/out" 2>&1
  got=$?
}
fine() { # everything as it should be, nothing remembered
  find "$root/c" "$state/watch" "$state/failures" -type f -delete 2>/dev/null
  rm -f "$root/exec-fails" "$root/docker-down"
  : >"$root/alerts"
  printf 'Use%% IUse%% Mounted on\n 41%%   12%% /\n 41%%   12%% /\n' >"$root/df"
  printf 'MemTotal: 4000000 kB\nMemFree: 100000 kB\nMemAvailable: 2000000 kB\n' >"$root/meminfo"
  for svc in web api-public api-admin worker redis; do echo "mc-staging $svc running healthy 0" >"$root/c/s-$svc"; done
  echo "mc-edge router running healthy 0" >"$root/c/e-router"
  echo age1x >"$root/etc/log-archive.pub"
  touch "$root/archive/day/worker-1.log.gz.age"
}
echo "2026-12-23T00:00:00Z abc def" >"$state/staging/releases.log"
alerts() { wc -l <"$root/alerts"; }

fine; run; run
check "all is well: quiet, exit 0, the run is recorded" \
  '[ "$got" -eq 0 ] && [ ! -s "$root/out" ] && [ "$(alerts)" -eq 0 ] && [ -e "$state/watch/last-run" ] && ! ls "$state"/watch/*.problem 2>/dev/null'

fine; printf 'Use%% IUse%% Mounted on\n 91%%   12%% /\n' >"$root/df"; run
check "disk 91 % full: noted at once, not alerted yet" \
  '[ "$got" -eq 0 ] && grep -q "/ is 91% full" "$state/watch/disk.problem" && [ "$(alerts)" -eq 0 ]'
run
check "still full in the next run: one alert through api-admin" \
  '[ "$got" -eq 0 ] && [ "$(cat "$root/alerts")" = "s-api-admin dist/ops.mjs alert server_disk" ]'
run; run
check "not alerted again within a day" '[ "$(alerts)" -eq 1 ]'
echo $(($(date +%s) - 86500)) >"$state/watch/disk.alerted"; run
check "alerted again after a day" '[ "$(alerts)" -eq 2 ]'
printf 'Use%% IUse%% Mounted on\n 60%%   12%% /\n' >"$root/df"; run
check "space again: the problem is cleared" '[ ! -e "$state/watch/disk.problem" ] && grep -q "disk is fine again" "$root/out"'

fine; printf 'Use%% IUse%% Mounted on\n 40%%   90%% /\n -    -  /x\n' >"$root/df"; run
check "inodes used up count as a full disk" 'grep -q "90% of its inodes" "$state/watch/disk.problem"'

fine; printf 'MemTotal: 4000000 kB\nMemAvailable: 300000 kB\n' >"$root/meminfo"; run; run
check "7 % memory available: alerted" 'grep -q "only 7%" "$state/watch/memory.problem" && grep -q "server_memory" "$root/alerts"'

fine; rm "$root/c/s-worker"; run; run
check "a missing worker" 'grep -q "staging: worker is not running" "$state/watch/service.problem" && grep -q "server_service" "$root/alerts"'
fine; echo "mc-staging worker restarting unhealthy 1" >"$root/c/s-worker"; run
check "a stopped and an unhealthy container" \
  'grep -q "mc-staging-worker-1 is restarting" "$state/watch/service.problem" && grep -q "is unhealthy" "$state/watch/service.problem"'

fine; run
echo "mc-staging api-public running healthy 2" >"$root/c/s-api-public"; run
check "two restarts within an hour are no alarm" '[ ! -e "$state/watch/service.problem" ]'
echo "mc-staging api-public running healthy 3" >"$root/c/s-api-public"; run
check "three are, even while the container looks healthy" 'grep -q "restarted 3 times within an hour" "$state/watch/service.problem"'
sed -i "s/^[0-9]*/$(($(date +%s) - 3700))/" "$state/watch/restarts"; run
check "restarts from more than an hour ago are forgotten" '[ ! -e "$state/watch/service.problem" ]'

fine; rm "$root/c/s-worker"; touch "$root/deploy.lock"
( flock 9; sleep 3 ) 9>"$root/deploy.lock" &
sleep 0.5; run
check "while a deploy replaces containers, a missing one is no problem" '[ ! -e "$state/watch/service.problem" ]'
wait; run
check "after the deploy it is" 'grep -q "worker is not running" "$state/watch/service.problem"'

fine; mkdir -p "$state/failures"; echo "2026-12-23T03:00:00Z" >"$state/failures/mc-log-archive.service"; run; run
check "a failed server task is alerted" \
  'grep -q "mc-log-archive.service failed at 2026-12-23T03:00:00Z" "$state/watch/service.problem" && grep -q "server_service" "$root/alerts"'
fine; echo "2026-12-23T03:00:00Z" >"$state/failures/mc-watch.service"; run
check "its own failure marker is not a new problem" '[ ! -e "$state/watch/service.problem" ]'
fine; touch -d '4 hours ago' "$root/archive/day/worker-1.log.gz.age"; run
check "no log archive for 3 hours" 'grep -q "no log archive" "$state/watch/service.problem"'
rm "$root/etc/log-archive.pub"; run
check "without an archive key (not set up yet) it is not expected" '[ ! -e "$state/watch/service.problem" ]'

fine; touch "$root/docker-down" "$root/exec-fails"; run
check "Docker down: noted" 'grep -q "Docker does not answer" "$state/watch/service.problem"'
run
check "an alert nobody takes fails the run (mc-failure marker)" '[ "$got" -eq 1 ] && grep -q "NO ALERT" "$root/out" && [ ! -e "$state/watch/service.alerted" ]'
rm "$root/exec-fails"; run
check "and is tried again in the next run" '[ "$got" -eq 0 ] && [ -e "$state/watch/service.alerted" ]'

fine; rm "$state/staging/releases.log"; find "$root/c" -type f -delete; run
check "nothing deployed on this server: no containers expected" '[ "$got" -eq 0 ] && [ ! -e "$state/watch/service.problem" ]'

echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
