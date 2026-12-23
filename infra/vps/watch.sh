#!/usr/bin/env bash
# The server's own watch (04 §12.2 "Monitoring", PHASE_09 T9.5) — every 5 minutes by mc-watch.timer, as root.
# It looks at three things and changes none of them:
#   disk     a file system holding the system, Docker or the log archive is 85 % full (space or inodes)
#   memory   less than 10 % of the memory is available
#   service  a container is missing, stopped, unhealthy or keeps restarting; Docker does not answer; a deploy or
#            log-archive run failed; no log archive for 3 hours (CERT-In)
# A problem seen in two runs in a row is alerted through the app's own routes: `ops.mjs alert` inside a running api-admin
# container (Super Admin push + Sentry e-mail) — so this script needs no credential and no new service — and again every
# 24 hours while it lasts. The details go to the journal (archived) and to <state>/watch, where check.sh shows them.
# An alert that cannot be handed over fails the run (mc-failure marker). A server that is gone altogether cannot report
# itself: that is the outside uptime monitor's job.
set -uo pipefail

ENV_ROOT=${MC_ENV_ROOT:-/etc/masjid-connect}
STATE_ROOT=${MC_STATE_ROOT:-/var/lib/masjid-connect}
FAILURES=${MC_FAILURES_DIR:-$STATE_ROOT/failures}
WATCH=$STATE_ROOT/watch
ARCHIVE=${MC_LOG_ARCHIVE:-/var/log/masjid-connect/archive}
DEPLOY_LOCK=${MC_LOCK_FILE:-/run/lock/masjid-connect-deploy.lock}
MEMINFO=${MC_MEMINFO:-/proc/meminfo}
DISK_MAX=85           # percent used
MEMORY_MIN=10         # percent available
RESTARTS_PER_HOUR=3   # of one container
REALERT_S=86400

umask 077
mkdir -p "$WATCH"
now=$(date +%s)
declare -A details=([disk]='' [memory]='' [service]='')
found() { details[$1]+="$2"$'\n'; } # <disk|memory|service> <what>

# --- Disk ---------------------------------------------------------------------------------------------------------
while read -r used inodes mount; do
  used=${used%\%} inodes=${inodes%\%}
  [[ "$used" =~ ^[0-9]+$ ]] && [ "$used" -ge "$DISK_MAX" ] && found disk "$mount is $used% full"
  [[ "$inodes" =~ ^[0-9]+$ ]] && [ "$inodes" -ge "$DISK_MAX" ] && found disk "$mount has used $inodes% of its inodes"
done < <(df --output=pcent,ipcent,target / /var/lib/docker "$ARCHIVE" 2>/dev/null | tail -n +2 | sort -u)

# --- Memory -------------------------------------------------------------------------------------------------------
available=$(awk '$1 == "MemTotal:" {t = $2} $1 == "MemAvailable:" {a = $2} END {if (t > 0) print int(a * 100 / t)}' "$MEMINFO")
if [ -n "$available" ] && [ "$available" -lt "$MEMORY_MIN" ]; then found memory "only $available% of the memory is available"; fi

# --- Containers (not while a deploy replaces them) ----------------------------------------------------------------
deploying() { [ -e "$DEPLOY_LOCK" ] && ! flock -n "$DEPLOY_LOCK" true; }
label() { printf 'label=com.docker.compose.%s' "$1"; }

containers() {
  local env svc id name status health restarts first history="$WATCH/restarts" kept deployed=0
  for env in staging production; do
    [ -s "$STATE_ROOT/$env/releases.log" ] || continue # not deployed on this server
    deployed=1
    for svc in web api-public api-admin worker redis; do
      [ -n "$(docker ps -q --filter "$(label "project=mc-$env")" --filter "$(label "service=$svc")")" ] ||
        found service "$env: $svc is not running"
    done
  done
  [ "$deployed" -eq 1 ] || return 0
  [ -n "$(docker ps -q --filter "$(label project=mc-edge)")" ] || found service "the edge router is not running"

  # Restart counts of the last hour, one line per run and container: "<epoch> <container id> <count>".
  kept=$(awk -v since=$((now - 3600)) '$1 >= since' "$history" 2>/dev/null)
  for id in $(for project in mc-edge mc-staging mc-production; do
    docker ps -aq --no-trunc --filter "$(label "project=$project")" --filter "$(label oneoff=False)"
  done); do
    read -r name status health restarts < <(docker inspect \
      -f '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{.RestartCount}}' "$id" 2>/dev/null)
    [[ "${restarts:-}" =~ ^[0-9]+$ ]] || continue # removed meanwhile
    name=${name#/}
    if [ "$status" != running ]; then found service "$name is $status"; fi
    if [ "$health" = unhealthy ]; then found service "$name is unhealthy"; fi
    first=$(awk -v id="$id" '$2 == id {print $3; exit}' <<<"$kept")
    if [ $((restarts - ${first:-$restarts})) -ge "$RESTARTS_PER_HOUR" ]; then
      found service "$name restarted $((restarts - first)) times within an hour"
    fi
    kept+=$'\n'"$now $id $restarts"
  done
  printf '%s\n' "$kept" | sed '/^$/d' >"$history"
}
if ! docker info >/dev/null 2>&1; then
  found service "Docker does not answer"
elif ! deploying; then
  containers
fi

# --- Server tasks: recorded failures (mc-failure@.service) and the log archive ------------------------------------
for marker in "$FAILURES"/*; do
  [ -e "$marker" ] || continue
  unit=$(basename "$marker")
  [ "$unit" = mc-watch.service ] || found service "the server task $unit failed at $(cat "$marker")"
done
if [ -s "$ENV_ROOT/log-archive.pub" ] &&
  [ -z "$(find "$ARCHIVE" -name '*.log.gz.age' -mmin -180 -print -quit 2>/dev/null)" ]; then
  found service "no log archive was written in the last 3 hours"
fi

# --- Alerts -------------------------------------------------------------------------------------------------------
hand_over() { # <type> — production's api-admin first; any one that takes it is enough
  local env id
  for env in production staging; do
    for id in $(docker ps -q --filter "$(label "project=mc-$env")" --filter "$(label service=api-admin)" 2>/dev/null); do
      timeout 40 docker exec "$id" /nodejs/bin/node dist/ops.mjs alert "server_$1" >/dev/null 2>&1 && return 0
    done
  done
  return 1
}

rc=0
for type in disk memory service; do
  problem=$WATCH/$type.problem # what is wrong now (check.sh prints it)
  alerted=$WATCH/$type.alerted # epoch of the last alert
  if [ -z "${details[$type]}" ]; then
    if [ -e "$problem" ]; then echo "watch: $type is fine again"; fi
    rm -f "$problem" "$alerted"
    continue
  fi
  seen_before=0
  [ -e "$problem" ] && seen_before=1
  printf '%s' "${details[$type]}" >"$problem"
  printf '%s' "${details[$type]}" | sed "s/^/watch: $type: /"
  [ "$seen_before" -eq 1 ] || continue # a single bad moment is not a problem yet
  last=$(cat "$alerted" 2>/dev/null || echo 0)
  [ $((now - last)) -ge "$REALERT_S" ] || continue
  if hand_over "$type"; then
    printf '%s\n' "$now" >"$alerted"
    echo "watch: $type: the Super Admin was alerted"
  else
    echo "watch: $type: NO ALERT could be sent (no api-admin container took it)" >&2
    rc=1
  fi
done
touch "$WATCH/last-run"
exit "$rc"
