#!/usr/bin/env bash
# Searching the 200-day log archive for a range of dates (DECISIONS #40, 05 §5 CERT-In; PHASE_09 T9.5). The archives are
# encrypted to the owner's key, which is never on the server, so a search has two halves:
#   on the server (sudo):
#     log-search.sh days                              which days the archive holds, and which are missing
#     log-search.sh pack <from> <to> <file.tar>       the still encrypted archives of these days in one file to copy;
#                                                     warns when lines of these days may be missing
#   on the owner's PC, in Git Bash (needs `age` and the key file):
#     log-search.sh find <file.tar> --key <key file> --from <from> --to <to> [--text <words>] [--container <name>]
#                                                     prints the lines; nothing decrypted is written to disk
# <from> and <to> are days as in the calendar here (YYYY-MM-DD, India time), both included. The times inside the log
# lines are UTC: India time minus 5 h 30 min.
set -euo pipefail

ARCHIVE=${MC_LOG_ARCHIVE:-/var/log/masjid-connect/archive}
MIN_DAYS=180
GAP_MIN=180 # minutes without an archive of a service (they are written every hour) before `pack` warns

die() { echo "log-search: $*" >&2; exit 1; }
usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
day_ok() { [[ "$1" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}$ ]] && date -u -d "$1" >/dev/null 2>&1; }
ist_midnight() { date -u -d "$1 00:00:00 +0530" +%s; } # epoch of the day's start in India
range() { # <from> <to> — checks both
  if ! day_ok "${1:-}" || ! day_ok "${2:-}"; then die "dates are written YYYY-MM-DD, for example 2026-12-23"; fi
  [[ ! "$1" > "$2" ]] || die "the first date is after the second"
}
folders() { find "$ARCHIVE" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' -printf '%f\n' | sort; }

days() {
  local all oldest newest day missing='' held=0
  all=$(folders)
  [ -n "$all" ] || die "no archives in $ARCHIVE"
  oldest=$(head -n 1 <<<"$all") newest=$(tail -n 1 <<<"$all")
  day=$oldest
  while [[ ! "$day" > "$newest" ]]; do
    if [ -n "$(find "$ARCHIVE/$day" -name '*.log.gz.age' -print -quit 2>/dev/null)" ]; then
      held=$((held + 1))
    else
      missing+="$day "
    fi
    day=$(date -u -d "$day + 1 day" +%Y-%m-%d)
  done
  echo "oldest day:   $oldest"
  echo "newest day:   $newest"
  echo "days held:    $held ($(du -sh "$ARCHIVE" | cut -f1))"
  echo "missing days: ${missing:-none}"
  if [ "$held" -ge "$MIN_DAYS" ]; then
    echo "at least $MIN_DAYS days: yes"
  else
    echo "at least $MIN_DAYS days: not yet — normal while this server is younger than that"
  fi
  [ -z "$missing" ]
}

# Every archive file, one line each, by service and time: "<service> <minute> <UTC day> <HH:MM> <container> <path>".
# File names are <container>-<HHMMSS>[-<n>].log.gz.age; a deploy gives the containers of a service new numbers.
archives() {
  find "$ARCHIVE" -mindepth 2 -maxdepth 2 -type f -path '*/20??-??-??/*' -name '*.log.gz.age' -printf '%P\n' |
    awk '
      function day_number(y, m, d) { # days since a fixed day, for differences only
        if (m < 3) { y--; m += 12 }
        return 365 * y + int(y / 4) - int(y / 100) + int(y / 400) + int((153 * (m - 3) + 2) / 5) + d
      }
      {
        day = substr($0, 1, 10); name = substr($0, 12); sub(/\.log\.gz\.age$/, "", name)
        if (!match(name, /-[0-9][0-9][0-9][0-9][0-9][0-9](-[0-9]+)?$/)) next
        hour = substr(name, RSTART + 1, 2); minute = substr(name, RSTART + 3, 2)
        name = substr(name, 1, RSTART - 1); service = name; sub(/-[0-9]+$/, "", service)
        at = day_number(substr(day, 1, 4) + 0, substr(day, 6, 2) + 0, substr(day, 9, 2) + 0) * 1440 + hour * 60 + minute
        print service, at, day, hour ":" minute, name, $0
      }' | sort -k1,1 -k2,2n -k6,6
}

pack() {
  local from=${1:-} to=${2:-} out=${3:-} all plan files warnings first begun
  range "$from" "$to"
  [ -n "$out" ] || usage
  [ ! -e "$out" ] || die "$out exists already"
  all=$(archives)
  [ -n "$all" ] || die "the archive holds nothing (see: log-search.sh days)"
  # Folders are UTC days of the archive run: a line is archived up to a run later, and after an archive outage only by the
  # next run that works for that container — so one day before, and for every container its first day after the range.
  first=$(date -u -d "$from - 1 day" +%Y-%m-%d)
  begun=$(date -u -d "@$(($(ist_midnight "$from") + GAP_MIN * 60))" '+%Y-%m-%d %H:%M') # a service archived by then has no gap at the start
  plan=$(awk -v first="$first" -v to="$to" -v gap="$GAP_MIN" -v begun="$begun" -v recent="$(date -u -d "$GAP_MIN minutes ago" '+%Y-%m-%d %H:%M')" '
    # The range in UTC: 18:30 on the day before it to 18:30 on its last day.
    function starts_before_end(day, clock) { return day < to || (day == to && clock < "18:30") }
    function ends_after_start(day, clock) { return day > first || (day == first && clock > "18:30") }
    function finish_service() { # is the last archive of the service older than the end of the range (and not just now)?
      if (service == "" || !starts_before_end(last_day, last_clock)) return
      if (last_day " " last_clock >= recent) return
      print "W " service ": nothing was archived after " last_day " " last_clock " UTC"
    }
    $1 != service {
      finish_service()
      service = $1; last_at = 0
      if ($3 " " $4 > begun) starts = starts "W " service ": the archive begins at " $3 " " $4 " UTC (no gap if it was first started then)\n"
    }
    {
      if (last_at && $2 - last_at > gap && starts_before_end(last_day, last_clock) && ends_after_start($3, $4))
        print "W " service ": nothing was archived from " last_day " " last_clock " to " $3 " " $4 " UTC"
      last_at = $2; last_day = $3; last_clock = $4
      if ($3 <= to) reached = 1
      if ($3 < first) next
      if ($3 > to) {
        if (!($5 in later)) later[$5] = $3
        if (later[$5] != $3) next
      }
      print "F " $6
    }
    END {
      finish_service()
      if (!reached) print "W the archive begins only after these days"
      printf "%s", starts
    }' <<<"$all")
  files=$(sed -n 's/^F //p' <<<"$plan" | sort) warnings=$(sed -n 's/^W /  /p' <<<"$plan")
  if [ -n "$files" ]; then
    (
      umask 077
      tar -cf "$out" -C "$ARCHIVE" -T - <<<"$files"
    )
    if [ -n "${SUDO_USER:-}" ]; then chown "$SUDO_USER" "$out"; fi # so the owner can copy it with scp
    echo "packed $(wc -l <<<"$files") archive(s) of $(cut -d/ -f1 <<<"$files" | uniq | tr '\n' ' ')into $out ($(du -h "$out" | cut -f1), still encrypted)"
  fi
  if [ -n "$warnings" ]; then
    printf 'log-search: WARNING — lines of these days may be missing:\n%s\n' "$warnings" >&2
    echo "log-search: lines from such a gap are in the next archive if Docker still had them; it is packed too" >&2
  fi
  [ -n "$files" ] || die "the archive holds nothing for these days (see: log-search.sh days)"
}

find_lines() {
  local tarfile=${1:-} key='' from='' to='' text='' container='' start end file name bad=0 total=0 closed=0 codes
  [ -n "$tarfile" ] || usage
  shift
  while [ $# -gt 0 ]; do
    [ $# -ge 2 ] || usage
    case "$1" in
      --key) key=$2 ;;
      --from) from=$2 ;;
      --to) to=$2 ;;
      --text) text=$2 ;;
      --container) container=$2 ;;
      *) usage ;;
    esac
    shift 2
  done
  range "$from" "$to"
  [ -r "$tarfile" ] || die "cannot read $tarfile"
  [ -r "$key" ] || die "cannot read the key file — give it with --key"
  command -v age >/dev/null || die "'age' is not installed (Windows: winget install FiloSottile.age)"
  start=$(date -u -d "@$(ist_midnight "$from")" +%Y-%m-%dT%H:%M:%S)
  end=$(date -u -d "@$(($(ist_midnight "$to") + 86400))" +%Y-%m-%dT%H:%M:%S)

  work=$(mktemp -d)
  trap 'rm -rf "${work:?}"' EXIT
  tar -xf - -C "$work" <"$tarfile" # by stdin: GNU tar reads "C:/…" as a host name (Git Bash)
  while read -r file; do
    name=$(basename "$file" .log.gz.age)
    [ -z "$container" ] || [[ "$name" == *"$container"* ]] || continue
    total=$((total + 1))
    # A line without its own time (the rest of a multi-line message) belongs to the line before it.
    set +e
    age -d -i "$key" "$file" | gzip -dc |
      TEXT=$text NAME=$name awk -v start="$start" -v end="$end" '
        BEGIN { text = tolower(ENVIRON["TEXT"]) }
        /^20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:/ { t = substr($0, 1, 19) }
        t >= start && t < end && (text == "" || index(tolower($0), text)) { print ENVIRON["NAME"] ": " $0 }'
    codes=("${PIPESTATUS[@]}")
    set -e
    # awk stops early only when nobody reads on (`… | head -n 5`): no fault of the key, and nothing more to do.
    if [ "${codes[2]}" -ne 0 ]; then closed=1 && break; fi
    if [ "${codes[0]}" -ne 0 ] || [ "${codes[1]}" -ne 0 ]; then bad=$((bad + 1)); fi
  done < <(find "$work" -name '*.log.gz.age' | sort)
  if [ "$closed" -eq 1 ]; then
    echo "log-search: stopped early, the output was closed (by head, for example)" >&2
    return 0
  fi
  echo "log-search: read $total archive(s), $from to $to (India time)" >&2
  [ "$total" -gt 0 ] || die "no archive matches"
  [ "$bad" -eq 0 ] || die "$bad archive(s) could not be opened — is this the right key file?"
}

command=${1:-}
shift || true
case "$command" in
  days) days ;;
  pack) pack "$@" ;;
  find) find_lines "$@" ;;
  *) usage ;;
esac
