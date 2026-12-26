#!/usr/bin/env bash
# `provision.sh host <commit>` and what deploy.sh makes of it (PROGRESS F102, DECISIONS #260), in a throw-away container with
# the real paths, a local git repository instead of GitHub, and stubs for docker, systemctl and the firewall script:
#   docker run --rm -v "$PWD/infra:/infra:ro" ubuntu:24.04 bash /infra/vps/test/provision-host.test.sh
# Staging and production on one server: an update for one of them must leave --restart, --rollback, --verify-roles and
# --check-schema of the other one working. Also the move from the layout before #260, runs that were cut off, a second run.
# shellcheck disable=SC2016,SC2034 # check() conditions are single-quoted and eval'd after each run (they read got, good, scripts)
set -uo pipefail
# It removes and rebuilds the server's real folders: never outside a container.
[ -e /.dockerenv ] && [ -d /infra ] || { echo "only in a throw-away container (see above)" >&2; exit 2; }
export DEBIAN_FRONTEND=noninteractive
if ! { apt-get update -qq >/dev/null && apt-get install -y -qq openssh-client jq git curl >/dev/null; }; then
  echo "::error title=provision-host.test.sh::apt-get could not install the test tools (network / mirror)"
  exit 1
fi

LIB=/usr/local/lib/masjid-connect
STATE=/var/lib/masjid-connect
out=/tmp/out
failures=0
check() { # <label> <condition>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; sed 's/^/      /' "$out"; failures=$((failures + 1)); fi
}

# --- The repository: before #260, then two versions of the compose file -----------------------------------------------
repo=/tmp/repo
mkdir -p "$repo/infra"
cp -r /infra/. "$repo/infra/"
printf '#!/bin/sh\nexit 0\n' >"$repo/infra/vps/cloudflare-ips.sh" # no firewall in a container
git config --global init.defaultBranch main
git config --global user.email test@example.invalid
git config --global user.name Test
git config --global url."file://$repo".insteadOf https://github.com/syedtalha88/Al-Masjid.git
git -C "$repo" init -q
commit() { git -C "$repo" add -A && git -C "$repo" commit -qm "$1" && git -C "$repo" rev-parse HEAD; }
cp "$repo/infra/vps/deploy.sh" /tmp/deploy.sh
printf '#!/bin/sh\necho "deploy.sh from before 260"\n' >"$repo/infra/vps/deploy.sh"
before=$(commit "before 260")
cp /tmp/deploy.sh "$repo/infra/vps/deploy.sh"
first=$(commit "folders per version, compose file unchanged")
echo '# version 2' >>"$repo/infra/compose/docker-compose.vps.yml"
echo '# scripts of version 2' >>"$repo/infra/vps/watch.sh"
second=$(commit "another compose file")
echo '# version 3' >>"$repo/infra/compose/redis.conf"
printf '#!/bin/sh\nexit 0\n' >"$repo/infra/vps/log-archive.sh" # nothing to archive here
third=$(commit "another redis.conf")

# --- Stubs --------------------------------------------------------------------------------------------------------------
export CALLS=/tmp/calls CONTAINERS=/tmp/containers
mkdir -p "$CONTAINERS" /etc/systemd/system /run/lock
chmod 1777 /run/lock # as on Ubuntu
cat >/usr/local/bin/systemctl <<'STUB'
#!/bin/sh
echo "systemctl $*" >>"$CALLS"
STUB
# Records which version of the compose file each call used, and keeps fake containers so that a rolling restart works.
cat >/usr/local/bin/docker <<'STUB'
#!/bin/bash
file=$(sed -nE 's/.* -f ([^ ]+compose\.vps\.yml) .*/\1/p' <<<" $* ")
[ -z "$file" ] || echo "$3 $(sha256sum <"$file" | cut -c1-64) $(sha256sum <"$MC_COMPOSE_DIR/redis.conf" | cut -c1-64) $*" >>"$CALLS"
box=$CONTAINERS/${MC_ENV:-none}
mkdir -p "$box"
case " $* " in
  *" config --format json "*)
    jq -n --arg image "$SERVER_IMAGE" --arg redis "$MC_COMPOSE_DIR/redis.conf" '{services: {api: {image: $image, read_only: true, cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"], volumes: [{type: "bind", source: $redis}]}}}' ;;
  *" ps -q "*) cat "$box/${*: -1}" 2>/dev/null ;;
  *" --scale "*)
    spec=$(sed -E 's/.* --scale ([^ ]+) .*/\1/' <<<" $* ")
    touch "$box/${spec%=*}"
    while [ "$(wc -l <"$box/${spec%=*}")" -lt "${spec#*=}" ]; do echo "${spec%=*}-$RANDOM$RANDOM" >>"$box/${spec%=*}"; done ;;
  *" inspect "*) echo healthy ;;
esac
exit 0
STUB
chmod +x /usr/local/bin/docker /usr/local/bin/systemctl

# --- Two environments with releases ------------------------------------------------------------------------------------
ssh-keygen -q -t ed25519 -N '' -C test -f /tmp/key
hash_at() { git -C "$repo" show "$1:infra/compose/$2" | sha256sum | cut -c1-64; } # <commit> <file>
release() { # <environment> <commit the release was built from> — as if deployed
  local dir=$STATE/$1/releases
  mkdir -p "$dir" "/etc/masjid-connect/$1"
  touch "/etc/masjid-connect/$1/migrate.env"
  printf 'masjid-connect-%s namespaces="masjid-connect-release" %s\n' "$1" "$(cat /tmp/key.pub)" >"/etc/masjid-connect/$1/allowed_signers"
  if [ ! -e "$dir/$2.json" ]; then
    jq -n --arg env "$1" --arg release "$2" --arg compose "$(hash_at "$2" docker-compose.vps.yml)" --arg redis "$(hash_at "$2" redis.conf)" \
      --arg server "ghcr.io/syedtalha88/al-masjid-server@sha256:$(printf '%064d' 1)" --arg web "ghcr.io/syedtalha88/al-masjid-web@sha256:$(printf '%064d' 2)" \
      '{environment: $env, release: $release, created: "2026-12-01T00:00:00Z", images: {server: $server, web: $web},
        hostLayer: {compose: $compose, redis: $redis}}' >"$dir/$2.json"
    ssh-keygen -q -Y sign -f /tmp/key -n masjid-connect-release "$dir/$2.json"
    cp "$dir/$2.json" "$dir/$2.deployed.json"
  fi
  echo "2026-12-01T00:00:00Z $2 x" >>"$STATE/$1/releases.log"
}
provision() { bash /infra/vps/provision.sh host "$1" >"$out" 2>&1; }
deploy() { : >"$CALLS"; "$LIB/deploy.sh" "$@" >"$out" 2>&1; }
# Every Docker Compose call of the last command used the files of this commit.
used() { # <commit>
  local pair
  pair="$(hash_at "$1" docker-compose.vps.yml) $(hash_at "$1" redis.conf)"
  [ -s "$CALLS" ] && [ "$(cut -d' ' -f2,3 "$CALLS" | sort -u)" = "$pair" ]
}
# The four commands that must always work, each with the files of the running release (a rollback: of the one before it).
all_four() { # <environment> <commit it runs> [commit a rollback takes]
  local mode
  for mode in --restart --verify-roles --check-schema; do
    if ! deploy "$1" "$mode" || ! used "$2"; then echo "$1 $mode failed" >>"$out"; return 1; fi
  done
  [ -n "${3:-}" ] || return 0
  deploy "$1" --rollback && used "$3" && [ "$(tail -n 1 "$STATE/$1/releases.log" | cut -d' ' -f2)" = "$3" ]
}
version() { cat "$LIB/VERSION" 2>/dev/null; }
versions() { find "$LIB/compose" -mindepth 1 -maxdepth 1 -type d | wc -l; }
listing() { find "$LIB" -printf '%P %m %u:%g\n' | sort; find "$LIB" -type f -exec sha256sum {} + | sort; }
fresh_state() { rm -rf /var/lib/masjid-connect; }
# As provision.sh left the server before #260: one shared pair in compose/, the old scripts.
old_layout() {
  rm -rf /usr/local/lib/masjid-connect
  install -d -m 755 "$LIB" "$LIB/compose"
  git -C "$repo" show "$before:infra/vps/deploy.sh" >"$LIB/deploy.sh" && chmod 755 "$LIB/deploy.sh"
  for file in docker-compose.vps.yml redis.conf; do git -C "$repo" show "$before:infra/compose/$file" >"$LIB/compose/$file"; done
  echo "$before" >"$LIB/VERSION"
}

# --- The move from the old layout ---------------------------------------------------------------------------------------
old_layout
release staging "$before"
release production "$before"
old_files=$(sha256sum "$LIB"/compose/*)
provision "$first"; got=$?
check "old layout, first run: installed" '[ "$got" -eq 0 ] && [ "$(version)" = "$first" ] && grep -q "^select_host_layer()" "$LIB/deploy.sh"'
check "the running containers' redis.conf stays where they mount it" '[ "$(sha256sum "$LIB"/compose/*.yml "$LIB"/compose/*.conf)" = "$old_files" ]'
check "an unchanged compose file is one version, not two" '[ "$(versions)" -eq 1 ]'
listing >/tmp/one; provision "$first"; got=$?; listing >/tmp/two
check "run twice: nothing differs" '[ "$got" -eq 0 ] && cmp /tmp/one /tmp/two'
check "timers are switched on, the deploy timer is left alone" 'grep -q "systemctl enable --now mc-firewall-early" "$CALLS" && ! grep -q "mc-deploy" "$CALLS"'

provision "$third"; got=$?
check "an update with another compose file: both versions are there" '[ "$got" -eq 0 ] && [ "$(version)" = "$third" ] && [ "$(versions)" -eq 2 ]'
release staging "$third"
check "production still runs the version from before: restart, verify-roles, check-schema work" 'all_four production "$before"'
check "staging runs the new one, and rolls back over the change of the compose file" 'all_four staging "$third" "$before"'

# --- Old layout → straight to another compose file: production's files must not be lost ----------------------------------
old_layout; fresh_state
release production "$first"; release production "$before"
release staging "$before"; release staging "$third"
provision "$third"; got=$?
check "old layout, straight to another compose file: the old pair is kept as a version" '[ "$got" -eq 0 ] && [ "$(versions)" -eq 2 ]'
check "… and production's four commands work" 'all_four production "$before" "$first"'
check "… and staging's" 'all_four staging "$third" "$before"'

# --- An older commit: production behind staging -------------------------------------------------------------------------
release production "$second"
deploy production --restart; got=$?
check "a version that was never installed: refused, with the command to run, nothing started" \
  '[ "$got" -eq 1 ] && grep -q "provision.sh host $second" "$out" && ! grep -q " up " "$CALLS"'
scripts=$(sha256sum "$LIB"/*.sh "$LIB/VERSION" "$LIB/compose/latest")
provision "$second"; got=$?
check "that command, older than the scripts: adds the compose file, keeps the newer scripts" \
  '[ "$got" -eq 0 ] && [ "$(versions)" -eq 3 ] && [ "$(sha256sum "$LIB"/*.sh "$LIB/VERSION" "$LIB/compose/latest")" = "$scripts" ] && grep -q "scripts stay" "$out"'
check "… production works, staging too" 'all_four production "$second" && all_four staging "$before"'
rm -rf /usr/local/lib/masjid-connect; provision "$before"; got=$?
check "an empty server and a commit from before 260: refused, nothing written" '[ "$got" -eq 1 ] && [ ! -e "$LIB" ] && grep -q "Nothing was changed" "$out"'

# --- Cut-off runs, changed files, modes ----------------------------------------------------------------------------------
old_layout; fresh_state
release production "$before"; release staging "$third"
provision "$third"; good=$(listing)
new=$LIB/compose/$(cat "$LIB/compose/latest")
mv "$new/redis.conf" "$new/.redis.conf.new"; echo half >"$new/.redis.conf.new"; echo "$before" >"$LIB/VERSION"
deploy staging --restart; got=$?
check "a half-written version is never used" '[ "$got" -eq 1 ] && ! grep -q " up " "$CALLS"'
check "… production doesn't notice" 'all_four production "$before"'
provision "$third"; got=$?
check "the same command again completes it" '[ "$got" -eq 0 ] && [ "$(listing)" = "$good" ] && all_four staging "$third"'
git -C "$repo" show "$before:infra/vps/deploy.sh" >"$LIB/deploy.sh"; echo "$before" >"$LIB/VERSION"
provision "$third"; got=$?
check "cut off before the scripts: the same command again completes it" '[ "$got" -eq 0 ] && [ "$(listing)" = "$good" ]'
echo '# by hand' >>"$new/docker-compose.vps.yml"; chmod 600 "$new/redis.conf"
deploy staging --restart; got=$?
check "a file changed by hand is refused" '[ "$got" -eq 1 ] && ! grep -q " up " "$CALLS"'
(umask 077; bash /infra/vps/provision.sh host "$third" >"$out" 2>&1); got=$?
check "… and put back, readable for the containers whatever the umask" \
  '[ "$got" -eq 0 ] && [ "$(listing)" = "$good" ] && [ "$(stat -c "%a %U:%G" "$new/redis.conf")" = "644 root:root" ] && [ "$(stat -c "%a %U:%G" "$new")" = "755 root:root" ]'

# --- Not in the middle of a deploy ----------------------------------------------------------------------------------------
echo "$before" >"$LIB/VERSION"
(flock /run/lock/masjid-connect-deploy.lock sleep 6) &
sleep 1
provision "$third" & waiting=$!
sleep 3
check "other programs' lock folder keeps its mode" '[ "$(stat -c %a /run/lock)" = 1777 ]'
check "waits while a deploy runs" '[ "$(version)" = "$before" ]'
wait "$waiting"; got=$?
check "… and goes on when it is over" '[ "$got" -eq 0 ] && [ "$(version)" = "$third" ]'

# --- check.sh says it before it is needed, and the shared pair still counts --------------------------------------------------
says() { bash "$LIB/check.sh" >"$out" 2>/dev/null; grep -qF "$1" "$out"; }
check "check.sh: both environments have their files" 'says "PASS  production: compose files for --restart" && says "PASS  staging: compose files for --restart"'
# As if a provision.sh from before 260 had installed the third commit: the new scripts, the shared pair only.
old_layout
for file in deploy check log-archive; do git -C "$repo" show "$third:infra/vps/$file.sh" >"$LIB/$file.sh" && chmod 755 "$LIB/$file.sh"; done
for file in docker-compose.vps.yml redis.conf; do git -C "$repo" show "$third:infra/compose/$file" >"$LIB/compose/$file"; done
check "the new deploy.sh finds the shared pair too" 'all_four staging "$third"'
check "check.sh: a missing compose file of the running release fails" 'says "FAIL  production: compose file of the running release"'
release production "$third"
check "check.sh: a rollback that would be refused is a warning" 'says "WARN  production: --rollback refuses"'

echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
