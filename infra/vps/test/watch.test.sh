#!/usr/bin/env bash
# watch.sh — what it notices, when it alerts and what it leaves for check.sh (PHASE_09 T9.5). Throw-away container (CI):
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" ubuntu:24.04 bash /vps/test/watch.test.sh
# docker, df, nproc and journalctl are stubs that read files; the memory and load figures come from files too.
# shellcheck disable=SC2016,SC2034 # check() conditions are single-quoted and eval'd after each run (they read got)
set -uo pipefail

root=$(mktemp -d)
stub="$root/bin"
state="$root/state"
mkdir -p "$stub" "$state/staging" "$root/archive/day" "$root/etc" "$root/c"
export STUB_DIR="$root"

# $STUB_DIR/c/<id>: "<project> <service> <status> <health> <restarts>"; $STUB_DIR/exec-fails: no container takes alerts
# (its content is the exit code of `ops.mjs alert`, default 1); $STUB_DIR/old/<id>: an app from before server_cpu and
# server_login, which answers those with its usage and exit 2 (apps/server/src/ops.ts).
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
    echo "/$p-$s-1 $status $health $restarts $s"
    ;;
  exec)
    echo "$2 ${*:4}" >>"$STUB_DIR/asked"
    if [ -e "$STUB_DIR/exec-fails" ]; then
      code=$(cat "$STUB_DIR/exec-fails")
      exit "${code:-1}"
    fi
    case "${*: -1}" in server_cpu | server_login) [ ! -e "$STUB_DIR/old/$2" ] || exit 2 ;; esac
    echo "$2 ${*:4}" >>"$STUB_DIR/alerts"
    ;;
esac
EOF
cat >"$stub/df" <<'EOF'
#!/usr/bin/env bash
cat "$STUB_DIR/df"
EOF
printf '#!/usr/bin/env bash\necho 2\n' >"$stub/nproc"
# $STUB_DIR/journal: "<epoch> <identifier> <uid> <message>"
cat >"$stub/journalctl" <<'EOF'
#!/usr/bin/env bash
[ ! -e "$STUB_DIR/journal-fails" ] || exit 1
names=' ' uid=''
while [ $# -gt 0 ]; do
  case "$1" in
    -t) names+="$2 " && shift ;;
    --since) since=$(date -d "$2" +%s) && shift ;;
    --until) until=$(date -d "$2" +%s) && shift ;;
    _UID=*) uid=${1#_UID=} ;;
  esac
  shift
done
while read -r at name by message; do
  [[ "$names" == *" $name "* ]] && [ "$by" = "$uid" ] && [ "$at" -ge "$since" ] && [ "$at" -le "$until" ] && echo "$message"
done <"$STUB_DIR/journal"
exit 0
EOF
chmod +x "$stub"/*

failures=0
check() { # <label> <condition>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; sed 's/^/      /' "$root/out" "$root/alerts"; failures=$((failures + 1)); fi
}
run() {
  PATH="$stub:$PATH" MC_STATE_ROOT="$state" MC_ENV_ROOT="$root/etc" MC_LOG_ARCHIVE="$root/archive" \
    MC_LOCK_FILE="$root/deploy.lock" MC_MEMINFO="$root/meminfo" MC_LOADAVG="$root/loadavg" bash /vps/watch.sh >"$root/out" 2>&1
  got=$?
}
fine() { # everything as it should be, nothing remembered
  find "$root/c" "$state/watch" "$state/failures" -type f -delete 2>/dev/null
  rm -rf "$root/exec-fails" "$root/docker-down" "$root/journal-fails" "$root/old"
  : >"$root/journal"
  echo '0.40 0.30 0.20 1/300 4000' >"$root/loadavg"
  : >"$root/alerts"
  : >"$root/asked"
  printf 'Use%% IUse%% Mounted on\n 41%%   12%% /\n 41%%   12%% /\n' >"$root/df"
  printf 'MemTotal: 4000000 kB\nMemFree: 100000 kB\nMemAvailable: 2000000 kB\n' >"$root/meminfo"
  for svc in web api-public api-admin worker redis; do echo "mc-staging $svc running healthy 0" >"$root/c/s-$svc"; done
  echo "mc-edge router running healthy 0" >"$root/c/e-router"
  echo age1x >"$root/etc/log-archive.pub"
  touch "$root/archive/day/worker-1.log.gz.age"
}
echo "2026-12-23T00:00:00Z abc def" >"$state/staging/releases.log"
alerts() { wc -l <"$root/alerts"; }
later() { # <seconds> <type> — as if that much time had passed since the alerts of this type
  awk -v s="$1" '{$1 -= s; print}' "$state/watch/$2.alerted" >"$root/later" && cp "$root/later" "$state/watch/$2.alerted"
}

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
later 86400 disk; run
check "alerted again after a day" '[ "$(alerts)" -eq 2 ]'
printf 'Use%% IUse%% Mounted on\n 60%%   12%% /\n' >"$root/df"; run
check "space again: the problem is cleared" '[ ! -e "$state/watch/disk.problem" ] && grep -q "disk: fine again: / space" "$root/out"'
printf 'Use%% IUse%% Mounted on\n 91%%   12%% /\n' >"$root/df"; run; run
check "full again within the hour: the same problem, no new alert" '[ -e "$state/watch/disk.problem" ] && [ "$(alerts)" -eq 2 ]'
later 3601 disk; run
check "still full when the hour is over: alerted" '[ "$(alerts)" -eq 3 ]'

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

# Each problem counts on its own (security review M1).
fine; mkdir -p "$state/production"; echo "2026-12-23T00:00:00Z abc def" >"$state/production/releases.log"
for svc in web api-public api-admin worker redis; do echo "mc-production $svc running healthy 0" >"$root/c/p-$svc"; done
rm "$root"/c/s-*; run; run
check "staging stopped: one alert for all of it" '[ "$(alerts)" -eq 1 ] && [ "$(wc -l <"$state/watch/service.alerted")" -eq 5 ]'
rm "$root/c/p-redis"; run
check "production's Redis stops too: noted" '[ "$(alerts)" -eq 1 ] && grep -q "production: redis is not running" "$state/watch/service.problem"'
run
check "and alerted, although staging was alerted minutes ago" '[ "$(alerts)" -eq 2 ] && grep -q "alerted (container production redis)" "$root/out"'
run; run
check "then quiet" '[ "$(alerts)" -eq 2 ]'
rm -r "$state/production"

# A problem that gets worse is a new one (security re-review, B15).
fine; echo "mc-staging api-public running healthy 0" >"$root/c/s-api-public2"
echo "mc-staging api-public running unhealthy 0" >"$root/c/s-api-public"; run; run
check "one of two copies unhealthy: alerted" '[ "$(alerts)" -eq 1 ] && ! grep -q "no healthy api-public" "$root/out"'
echo "mc-staging api-public running unhealthy 0" >"$root/c/s-api-public2"; run
check "both unhealthy: noted" '[ "$(alerts)" -eq 1 ] && grep -q "staging: no healthy api-public is running" "$state/watch/service.problem"'
run
check "and alerted, although the first copy was alerted minutes ago" '[ "$(alerts)" -eq 2 ]'
echo "mc-staging api-public running healthy 0" >"$root/c/s-api-public2"; run; run; run
check "one copy back: better, so no alert" '[ "$(alerts)" -eq 2 ] && grep -q "is unhealthy" "$state/watch/service.problem"'
rm -f "$root/c/s-api-public2"
fine; echo "mc-staging api-public running healthy 0" >"$root/c/s-api-public2"
echo "mc-staging api-public exited - 0" >"$root/c/s-api-public"; run; run
echo "mc-staging api-public exited - 0" >"$root/c/s-api-public2"; run; run
check "one copy stopped, then the other: two alerts" '[ "$(alerts)" -eq 2 ] && grep -q "staging: api-public is not running" "$state/watch/service.problem"'
fine; echo "mc-staging worker running healthy 0" >"$root/c/s-worker"; run
echo "mc-staging worker running starting 4" >"$root/c/s-worker"; run
check "the only copy restarts again and again: not healthy, whatever it says at the moment" 'grep -q "no healthy worker" "$state/watch/service.problem"'

fine; printf 'Use%% IUse%% Mounted on\n 86%%   12%% /\n' >"$root/df"; run; run
check "disk 86 % full: alerted" '[ "$(alerts)" -eq 1 ]'
printf 'Use%% IUse%% Mounted on\n 96%%   12%% /\n' >"$root/df"; run; run
check "then 96 %: alerted again, nearly full is another problem" '[ "$(alerts)" -eq 2 ] && grep -q "/ is almost full (96%)" "$state/watch/disk.problem"'
run; printf 'Use%% IUse%% Mounted on\n 90%%   12%% /\n' >"$root/df"; run; run
check "back to 90 %: better, so no alert" '[ "$(alerts)" -eq 2 ] && ! grep -q "almost full" "$state/watch/disk.problem"'

# A deploy, or a Docker that does not answer, says nothing about the containers (security review L1).
fine; rm "$root/c/s-worker"; run; run
( flock 9; sleep 3 ) 9>"$root/deploy.lock" &
sleep 0.5; run
check "a deploy in between keeps what was known, without calling it fine" \
  '[ "$got" -eq 0 ] && grep -q "worker is not running" "$state/watch/service.problem" && ! grep -q "fine again" "$root/out" && [ -s "$state/watch/service.alerted" ]'
wait; run; run
check "after it the old problem is not alerted a second time" '[ "$(alerts)" -eq 1 ]'
touch "$root/docker-down"; run; rm "$root/docker-down"; run; run
check "nor after Docker was away for a moment" '[ "$(alerts)" -eq 1 ]'
echo "mc-staging worker running healthy 0" >"$root/c/s-worker"; run
check "the worker is back: fine again" '[ ! -e "$state/watch/service.problem" ] && grep -q "fine again: container staging worker" "$root/out"'
fine; rm "$root/c/s-worker"; run
( flock 9; sleep 3 ) 9>"$root/deploy.lock" &
sleep 0.5; run
check "a problem seen once is not alerted during a deploy" '[ "$(alerts)" -eq 0 ]'
wait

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

# Redis away: `ops.mjs` could tell only Sentry (exit 75, security review L3).
fine; echo "mc-staging api-admin running healthy 0" >"$root/c/s-api-admin2"; rm "$root/c/s-redis"
echo 75 >"$root/exec-fails"; run; run; run; run
check "only Sentry: asked once, not once per container and run" \
  '[ "$got" -eq 0 ] && [ "$(wc -l <"$root/asked")" -eq 1 ] && ! grep -q "NO ALERT" "$root/out"'
rm "$root/exec-fails"; later 3601 service; run
check "an hour later the push is tried again" '[ "$(alerts)" -eq 1 ]'

fine; rm "$state/staging/releases.log"; find "$root/c" -type f -delete; run
check "nothing deployed on this server: no containers expected" '[ "$got" -eq 0 ] && [ ! -e "$state/watch/service.problem" ]'

# --- CPU, SSH logins (F89, DECISIONS #269) ---
echo "2026-12-23T00:00:00Z abc def" >"$state/staging/releases.log"
fine; echo '9.00 9.00 3.00 9/300 4000' >"$root/loadavg"; run; run
check "2 CPUs with 3 tasks over 15 minutes, and a short peak: no alarm" '[ ! -e "$state/watch/cpu.problem" ] && [ "$(alerts)" -eq 0 ]'
echo '0.10 0.10 3.12 9/300 4000' >"$root/loadavg"; run
check "3.12 tasks: noted at once, not alerted yet" 'grep -q "is 156% of" "$state/watch/cpu.problem" && [ "$(alerts)" -eq 0 ]'
run; run
check "still so: one alert" '[ "$got" -eq 0 ] && [ "$(cat "$root/alerts")" = "s-api-admin dist/ops.mjs alert server_cpu" ]'
later 86400 cpu; run
check "and again after a day" '[ "$(alerts)" -eq 2 ]'

login() { # <seconds ago> [identifier] [uid] [message]
  echo "$(($(date +%s) - $1)) ${2:-sshd} ${3:-0} ${4:-Accepted publickey for somebody from 192.0.2.7 port 50000 ssh2: ED25519 SHA256:x}" >>"$root/journal"
}
last_run() { echo $(($(date +%s) - $1)) >"$state/watch/login.since"; } # <seconds ago>
fine; login 100; run
check "the first run says nothing about older logins" '[ "$got" -eq 0 ] && [ "$(alerts)" -eq 0 ] && [ -s "$state/watch/login.since" ]'
last_run 300; run
check "a login since the last run: alerted at once" '[ "$got" -eq 0 ] && [ "$(cat "$root/alerts")" = "s-api-admin dist/ops.mjs alert server_login" ]'
check "the output names nobody and no address" '! grep -qE "somebody|192\.0\.2" "$root/out"'
check "a login is no problem for check.sh" '! ls "$state"/watch/*.problem 2>/dev/null'
run
check "told once" '[ "$(alerts)" -eq 1 ]'
last_run 90; login 60 sshd-session; login 50; run
check "the next logins, minutes later: one more alert for both" '[ "$(alerts)" -eq 2 ] && grep -q "2 new SSH login" "$root/out"'
fine; last_run 300
login 60 sshd 0 "Failed password for somebody from 192.0.2.7 port 1 ssh2"
login 60 sshd 0 "Connection closed by invalid user Accepted publickey for x from 192.0.2.7 port 1 [preauth]"
login 60 sshd 0 "Accepted key ED25519 SHA256:x found at /home/somebody/.ssh/authorized_keys:1"
login 60 sshd 1000; login 60 other 0; run
check "failed logins, other lines, other users and other programs are no login" '[ "$got" -eq 0 ] && [ "$(alerts)" -eq 0 ]'

fine; last_run 300; login 60; touch "$root/journal-fails"; run
check "journal not readable: the run fails" '[ "$got" -eq 1 ] && [ "$(alerts)" -eq 0 ]'
rm "$root/journal-fails"; run
check "and the next one finds the login" '[ "$got" -eq 0 ] && [ "$(alerts)" -eq 1 ]'
fine; last_run 300; login 60; touch "$root/exec-fails"; run
check "nobody takes the alert: the run fails" '[ "$got" -eq 1 ] && grep -q "login: NO ALERT" "$root/out"'
echo 75 >"$root/exec-fails"; run; run
check "then only Sentry: not asked again in every run" '[ "$got" -eq 0 ] && [ "$(wc -l <"$root/asked")" -eq 2 ]'
rm "$root/exec-fails"; echo 1 >"$state/watch/login.pending"; run; run
check "an hour later the push goes out, once" '[ "$(alerts)" -eq 1 ] && [ ! -e "$state/watch/login.pending" ]'

# New server scripts, an app from before these two alerts.
fine; mkdir "$root/old"; touch "$root/old/s-api-admin"; echo '9 9 9 9/300 4000' >"$root/loadavg"
printf 'MemTotal: 4000000 kB\nMemAvailable: 300000 kB\n' >"$root/meminfo"; last_run 300; login 60; run; run
check "an older app: the alerts it knows still go out, and the run does not fail" \
  '[ "$got" -eq 0 ] && [ "$(cat "$root/alerts")" = "s-api-admin dist/ops.mjs alert server_memory" ] && ! grep -q "NO ALERT" "$root/out"'
run
check "it is not asked in every run" '[ "$(wc -l <"$root/asked")" -eq 3 ]'
rm "$root/old/s-api-admin"; later 3601 cpu; run
check "after the app's update the CPU alert goes out" '[ "$(alerts)" -eq 2 ] && grep -q "server_cpu" "$root/alerts"'
fine; mkdir -p "$root/old" "$state/production"; cp "$state/staging/releases.log" "$state/production/releases.log"
for svc in web api-public api-admin worker redis; do echo "mc-production $svc running healthy 0" >"$root/c/p-$svc"; done
touch "$root/old/p-api-admin"; last_run 300; login 60; run
check "production older than staging: staging's app takes it" '[ "$(cat "$root/alerts")" = "s-api-admin dist/ops.mjs alert server_login" ]'
rm -r "$state/production"

echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
