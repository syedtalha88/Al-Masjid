#!/usr/bin/env bash
# The server's own watch (04 §12.2 "Monitoring", PHASE_09 T9.5) — every 5 minutes by mc-watch.timer, as root.
# It looks at five things and changes none of them:
#   disk     a file system holding the system, Docker or the log archive is 85 % full, or 95 % (space or inodes)
#   memory   less than 10 % of the memory is available
#   cpu      over the last 15 minutes, more than 1.5 tasks per CPU were running or waiting (load average)
#   service  a container is missing, stopped, unhealthy or keeps restarting; Docker does not answer; a deploy or
#            log-archive run failed; no log archive for 3 hours (CERT-In)
#   login    somebody logged in over SSH. News, not a problem: told in the run that sees it, several logins as one. Who and
#            from where stays in the journal; neither this output nor the alert says it
# A problem seen in two runs in a row is alerted through the app's own routes: `ops.mjs alert` inside a running api-admin
# container (Super Admin push + Sentry e-mail) — so this script needs no credential and no new service — and again every
# 24 hours while it lasts. Each problem (a disk, one service of one environment, a server task) counts on its own, so a
# stopped staging never hides a production problem; one that comes back within an hour is the same one. One that gets worse
# (the last healthy copy of a service is gone, a disk is almost full) is a new one, one that gets better is not. The
# details go to the journal (archived) and to <state>/watch, where check.sh shows them.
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
LOADAVG=${MC_LOADAVG:-/proc/loadavg}
DISK_MAX=85           # percent used
DISK_CRITICAL=95      # percent used: a problem of its own, next to the first one
MEMORY_MIN=10         # percent available
LOAD_MAX=150          # percent: load average over 15 minutes per CPU (100 = every CPU busy, nothing waits)
RESTARTS_PER_HOUR=3   # of one container
REALERT_S=86400
QUIET_S=3600          # after a problem has gone, or when the push could not go out
SENTRY_ONLY=75        # exit code of `ops.mjs alert`: Redis or the worker is away (apps/server/src/ops-command.ts)
UNKNOWN_TYPE=2        # … of a release from before this type of alert

umask 077
mkdir -p "$WATCH"
now=$(date +%s)
declare -A details=([disk]='' [memory]='' [cpu]='' [service]='') # lines "<key> TAB <what>"
found() { details[$1]+="$2"$'\t'"$3"$'\n'; } # <disk|memory|cpu|service> <key: which problem> <what>

# --- Disk ---------------------------------------------------------------------------------------------------------
full() { # <percent> <key> <what> <what, when almost full>
  [[ "$1" =~ ^[0-9]+$ ]] || return 0
  if [ "$1" -ge "$DISK_MAX" ]; then found disk "$2" "$3"; fi
  if [ "$1" -ge "$DISK_CRITICAL" ]; then found disk "$2 critical" "$4"; fi
}
while read -r used inodes mount; do
  used=${used%\%} inodes=${inodes%\%}
  full "$used" "$mount space" "$mount is $used% full" "$mount is almost full ($used%)"
  full "$inodes" "$mount inodes" "$mount has used $inodes% of its inodes" "$mount has almost no inodes left ($inodes% used)"
done < <(df --output=pcent,ipcent,target / /var/lib/docker "$ARCHIVE" 2>/dev/null | tail -n +2 | sort -u)

# --- Memory -------------------------------------------------------------------------------------------------------
available=$(awk '$1 == "MemTotal:" {t = $2} $1 == "MemAvailable:" {a = $2} END {if (t > 0) print int(a * 100 / t)}' "$MEMINFO")
if [ -n "$available" ] && [ "$available" -lt "$MEMORY_MIN" ]; then found memory memory "only $available% of the memory is available"; fi

# --- CPU ----------------------------------------------------------------------------------------------------------
load=$(awk -v cpus="$(nproc)" 'cpus > 0 && $3 ~ /^[0-9.]+$/ {print int($3 * 100 / cpus)}' "$LOADAVG")
if [ -n "$load" ] && [ "$load" -gt "$LOAD_MAX" ]; then found cpu cpu "the load of the last 15 minutes is $load% of what the CPUs can do"; fi

# --- Containers (not while a deploy replaces them) ----------------------------------------------------------------
deploying() { [ -e "$DEPLOY_LOCK" ] && ! flock -n "$DEPLOY_LOCK" true; }
label() { printf 'label=com.docker.compose.%s' "$1"; }

containers() { # keys: "container <environment, or edge> <service>" when no healthy copy is left, "… degraded" for one copy
  local env svc id name status health restarts first bad project history="$WATCH/restarts" kept expected=()
  local -A healthy=() running=()
  for env in staging production; do
    [ -s "$STATE_ROOT/$env/releases.log" ] || continue # not deployed on this server
    for svc in web api-public api-admin worker redis; do expected+=("$env $svc"); done
  done
  [ "${#expected[@]}" -gt 0 ] || return 0
  expected+=("edge router")

  # Restart counts of the last hour, one line per run and container: "<epoch> <container id> <count>".
  kept=$(awk -v since=$((now - 3600)) '$1 >= since' "$history" 2>/dev/null)
  for project in mc-edge mc-staging mc-production; do
    for id in $(docker ps -aq --no-trunc --filter "$(label "project=$project")" --filter "$(label oneoff=False)"); do
      read -r name status health restarts svc < <(docker inspect \
        -f '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{.RestartCount}} {{index .Config.Labels "com.docker.compose.service"}}' "$id" 2>/dev/null)
      [[ "${restarts:-}" =~ ^[0-9]+$ ]] || continue # removed meanwhile
      name=${name#/} svc="${project#mc-} $svc" bad=0
      if [ "$status" = running ]; then
        running[$svc]=1
      else
        bad=1
        found service "container $svc degraded" "$name is $status"
      fi
      if [ "$health" = unhealthy ]; then
        bad=1
        found service "container $svc degraded" "$name is unhealthy"
      fi
      first=$(awk -v id="$id" '$2 == id {print $3; exit}' <<<"$kept")
      if [ $((restarts - ${first:-$restarts})) -ge "$RESTARTS_PER_HOUR" ]; then
        bad=1
        found service "container $svc degraded" "$name restarted $((restarts - first)) times within an hour"
      fi
      [ "$bad" -eq 1 ] || healthy[$svc]=1
      kept+=$'\n'"$now $id $restarts"
    done
  done
  printf '%s\n' "$kept" | sed '/^$/d' >"$history"

  for svc in "${expected[@]}"; do
    if [ -n "${healthy[$svc]:-}" ]; then continue; fi
    if [ -n "${running[$svc]:-}" ]; then
      found service "container $svc" "${svc% *}: no healthy ${svc#* } is running"
    elif [ "$svc" = "edge router" ]; then
      found service "container $svc" "the edge router is not running"
    else
      found service "container $svc" "${svc% *}: ${svc#* } is not running"
    fi
  done
}
# Not looked at is not "fine": what was known about the containers stays as it is, without an alert.
unknown=''
if ! docker info >/dev/null 2>&1; then
  found service docker "Docker does not answer"
  unknown=$(grep '^container ' "$WATCH/service.seen" 2>/dev/null)
elif deploying; then
  unknown=$(grep '^container ' "$WATCH/service.seen" 2>/dev/null)
else
  containers
fi

# --- Server tasks: recorded failures (mc-failure@.service) and the log archive ------------------------------------
for marker in "$FAILURES"/*; do
  [ -e "$marker" ] || continue
  unit=$(basename "$marker")
  [ "$unit" = mc-watch.service ] || found service "task $unit" "the server task $unit failed at $(cat "$marker")"
done
if [ -s "$ENV_ROOT/log-archive.pub" ] &&
  [ -z "$(find "$ARCHIVE" -name '*.log.gz.age' -mmin -180 -print -quit 2>/dev/null)" ]; then
  found service log-archive "no log archive was written in the last 3 hours"
fi

# --- Alerts -------------------------------------------------------------------------------------------------------
hand_over() { # <type> — production's api-admin first; the first push that goes out is enough
  local env id sentry_only=0 unknown_type=0
  for env in production staging; do
    for id in $(docker ps -q --filter "$(label "project=mc-$env")" --filter "$(label service=api-admin)" 2>/dev/null); do
      timeout 40 docker exec "$id" /nodejs/bin/node dist/ops.mjs alert "server_$1" >/dev/null 2>&1
      case $? in
        0) return 0 ;;
        "$SENTRY_ONLY") sentry_only=1 && break ;; # Redis or the worker of this environment is away: its other containers say the same
        "$UNKNOWN_TYPE") unknown_type=1 && break ;;
      esac
    done
  done
  [ "$sentry_only" -eq 0 ] || return "$SENTRY_ONLY"
  [ "$unknown_type" -eq 0 ] || return "$UNKNOWN_TYPE"
  return 1
}

rc=0
review() { # <type> — compares what is wrong now with the run before, alerts, and remembers
  local type=$1 key what until quiet
  local -A before=() present=() quiet_until=()
  local due=()
  local seen=$WATCH/$type.seen       # this run's lines, for the next run
  local problem=$WATCH/$type.problem # what is wrong now (check.sh prints it)
  local alerted=$WATCH/$type.alerted # "<quiet until (epoch)> <key>"

  while IFS=$'\t' read -r key _; do before[$key]=1; done < <(cat "$seen" 2>/dev/null)
  while read -r until key; do
    if [[ "$until" =~ ^[0-9]+$ ]] && [ "$until" -gt "$now" ]; then quiet_until[$key]=$until; fi
  done < <(cat "$alerted" 2>/dev/null)

  while IFS=$'\t' read -r key what; do
    [ -n "$key" ] || continue
    echo "watch: $type: $what"
    # A single bad moment is not a problem yet: it must have been there in the run before, too.
    if [ -z "${present[$key]:-}" ] && [ -n "${before[$key]:-}" ] && [ -z "${quiet_until[$key]:-}" ]; then due+=("$key"); fi
    present[$key]=1
  done <<<"${details[$type]}"
  if [ "$type" = service ] && [ -n "$unknown" ]; then
    details[$type]+=$unknown$'\n'
    while IFS=$'\t' read -r key _; do present[$key]=1; done <<<"$unknown"
  fi
  for key in "${!before[@]}"; do
    [ -n "${present[$key]:-}" ] || echo "watch: $type: fine again: $key"
  done
  for key in "${!quiet_until[@]}"; do
    if [ -z "${present[$key]:-}" ] && [ "${quiet_until[$key]}" -gt $((now + QUIET_S)) ]; then
      quiet_until[$key]=$((now + QUIET_S))
    fi
  done

  if [ "${#due[@]}" -gt 0 ]; then
    quiet=0
    hand_over "$type"
    case $? in
      0)
        quiet=$REALERT_S
        echo "watch: $type: the Super Admin was alerted (${due[*]})"
        ;;
      "$SENTRY_ONLY")
        quiet=$QUIET_S
        echo "watch: $type: only Sentry could be told, tried again in an hour (${due[*]})"
        ;;
      "$UNKNOWN_TYPE") # server scripts newer than the app: the other alerts must go on
        quiet=$QUIET_S
        echo "watch: $type: no alert, the app's release does not know this one yet, tried again in an hour (${due[*]})"
        ;;
      *)
        echo "watch: $type: NO ALERT could be sent (no api-admin container took it)" >&2
        rc=1
        ;;
    esac
    if [ "$quiet" -gt 0 ]; then for key in "${due[@]}"; do quiet_until[$key]=$((now + quiet)); done; fi
  fi

  for key in "${!quiet_until[@]}"; do echo "${quiet_until[$key]} $key"; done >"$alerted"
  [ -s "$alerted" ] || rm -f "$alerted"
  if [ -n "${details[$type]}" ]; then
    printf '%s' "${details[$type]}" >"$seen"
    cut -f 2- "$seen" >"$problem"
  else
    rm -f "$seen" "$problem"
  fi
}

logins() { # SSH logins since the last run
  local since lines count until
  local seen=$WATCH/login.since      # up to when the journal was read (epoch)
  local pending=$WATCH/login.pending # there is something to tell, not before this time (epoch)

  since=$(cat "$seen" 2>/dev/null)
  if ! [[ "$since" =~ ^[0-9]+$ ]] || [ "$since" -gt "$now" ]; then
    echo "$now" >"$seen" # the first run (or the clock was set back): what was before is not news
  # By name and not by unit: a login's process moves from ssh.service to its session while it writes the line. sshd-session
  # writes it from OpenSSH 9.8 on. Only root's own lines count, so no other user can fake one.
  elif lines=$(journalctl --quiet --no-pager -o cat -t sshd -t sshd-session \
    --since "$(date -u -d "@$since" '+%Y-%m-%d %H:%M:%S UTC')" \
    --until "$(date -u -d "@$now" '+%Y-%m-%d %H:%M:%S UTC')" _UID=0); then
    count=$(grep -cE '^Accepted [^ ]+ for ' <<<"$lines")
    if [ "$count" -gt 0 ]; then
      echo "watch: login: $count new SSH login(s)"
      echo 0 >"$pending"
    fi
    echo "$now" >"$seen"
  else
    echo "watch: login: the journal could not be read, the next run reads the same time again" >&2
    rc=1
  fi

  until=$(cat "$pending" 2>/dev/null)
  if ! [[ "$until" =~ ^[0-9]+$ ]] || [ "$until" -gt "$now" ]; then return 0; fi
  hand_over login
  case $? in
    0)
      rm -f "$pending"
      echo "watch: login: the Super Admin was alerted"
      ;;
    "$SENTRY_ONLY")
      echo $((now + QUIET_S)) >"$pending"
      echo "watch: login: only Sentry could be told, tried again in an hour"
      ;;
    "$UNKNOWN_TYPE")
      rm -f "$pending"
      echo "watch: login: no alert, the app's release does not know this one yet"
      ;;
    *)
      echo "watch: login: NO ALERT could be sent (no api-admin container took it)" >&2
      rc=1
      ;;
  esac
}

for type in disk memory cpu service; do review "$type"; done
logins
touch "$WATCH/last-run"
exit "$rc"
