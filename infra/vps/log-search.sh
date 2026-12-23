#!/usr/bin/env bash
# Searching the 200-day log archive for a range of dates (DECISIONS #40, 05 §5 CERT-In; PHASE_09 T9.5). The archives are
# encrypted to the owner's key, which is never on the server, so a search has two halves:
#   on the server (sudo):
#     log-search.sh days                              which days the archive holds, and which are missing
#     log-search.sh pack <from> <to> <file.tar>       the still encrypted archives of these days in one file to copy
#   on the owner's PC, in Git Bash (needs `age` and the key file):
#     log-search.sh find <file.tar> --key <key file> --from <from> --to <to> [--text <words>] [--container <name>]
#                                                     prints the lines; nothing decrypted is written to disk
# <from> and <to> are days as in the calendar here (YYYY-MM-DD, India time), both included. The times inside the log
# lines are UTC: India time minus 5 h 30 min.
set -euo pipefail

ARCHIVE=${MC_LOG_ARCHIVE:-/var/log/masjid-connect/archive}
MIN_DAYS=180

die() { echo "log-search: $*" >&2; exit 1; }
usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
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

pack() {
  local from=${1:-} to=${2:-} out=${3:-} first last day picked=()
  range "$from" "$to"
  [ -n "$out" ] || usage
  [ ! -e "$out" ] || die "$out exists already"
  # Folders are UTC days of the archive run: a line is archived up to a run later, and after an archive outage only by
  # the next run that works — so one day before, and up to the first folder after the range.
  first=$(date -u -d "$from - 1 day" +%Y-%m-%d) last=$to
  while read -r day; do
    [[ -n "$day" && ! "$day" < "$first" ]] || continue
    picked+=("$day")
    [[ ! "$day" > "$last" ]] || break
  done < <(folders)
  [ "${#picked[@]}" -gt 0 ] || die "the archive holds nothing for these days (see: log-search.sh days)"
  umask 077
  tar -cf "$out" -C "$ARCHIVE" "${picked[@]}"
  if [ -n "${SUDO_USER:-}" ]; then chown "$SUDO_USER" "$out"; fi # so the owner can copy it with scp
  echo "packed ${picked[*]} into $out ($(du -h "$out" | cut -f1), still encrypted)"
}

find_lines() {
  local tarfile=${1:-} key='' from='' to='' text='' container='' start end file name bad=0 total=0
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
    age -d -i "$key" "$file" | gzip -dc |
      TEXT=$text NAME=$name awk -v start="$start" -v end="$end" '
        BEGIN { text = tolower(ENVIRON["TEXT"]) }
        /^20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:/ { t = substr($0, 1, 19) }
        t >= start && t < end && (text == "" || index(tolower($0), text)) { print ENVIRON["NAME"] ": " $0 }' || bad=$((bad + 1))
  done < <(find "$work" -name '*.log.gz.age' | sort)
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
