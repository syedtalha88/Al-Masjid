#!/usr/bin/env bash
# The live app goes before staging when the CPU is short (PROGRESS F94, DECISIONS #242), with real containers:
#   1. the real compose file gives every service the weight deploy.sh sets for its environment;
#   2. one busy production container against eight busy staging ones, all on the same CPU: production gets most of it
#      (with equal weights it would get a ninth);
#   3. a weight is no limit: staging alone may use the whole CPU.
# Needs Docker on Linux (cgroup v2; Docker Desktop too), one CPU for about 15 seconds. Run (from the repo root):
#   bash infra/vps/test/cpu-priority.test.sh
# shellcheck disable=SC2016  # check() evaluates its condition itself, so it must stay unexpanded
set -uo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as they are

repo=$(cd "$(dirname "$0")/../../.." && pwd)
command -v cygpath >/dev/null && repo=$(cygpath -m "$repo")
compose_file=$repo/infra/compose/docker-compose.vps.yml
image=$(sed -n 's/^ *image: \(redis:[^ ]*\)$/\1/p' "$compose_file") # small, pinned, and needed anyway
prefix=mc-cpu-test-$$
config=$(mktemp -d)
command -v cygpath >/dev/null && config=$(cygpath -m "$config")
names=()
cleanup() {
  if [ "${#names[@]}" -gt 0 ]; then docker rm -f "${names[@]}" >/dev/null 2>&1; fi
  rm -rf "${config:?}"
}
trap cleanup EXIT
failures=0
check() { # <label> <condition as a command>
  if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; failures=$((failures + 1)); fi
}

# The weights as deploy.sh sets them: `case "$ENVIRONMENT" in production) export MC_CPU_SHARES=…`.
weights=$(grep -E 'export MC_CPU_SHARES=' "$repo/infra/vps/deploy.sh")
production=$(sed -nE 's/.*production\) export MC_CPU_SHARES=([0-9]+).*/\1/p' <<<"$weights")
staging=$(sed -nE 's/.*\*\) export MC_CPU_SHARES=([0-9]+).*/\1/p' <<<"$weights")
echo "weights: production $production, staging $staging"
check "deploy.sh sets both weights, production higher" '[ "${production:-0}" -gt "${staging:-0}" ] && [ "${staging:-0}" -ge 2 ]'

for file in web api-public api-admin worker redis migrate; do : >"$config/$file.env"; done
digest=sha256:$(printf '%064d' 1)
rendered() { # <environment> <weight> <services|config>
  MC_ENV=$1 MC_CPU_SHARES=$2 MC_CONFIG_DIR=$config MC_COMPOSE_DIR=$config SERVER_IMAGE=x@$digest WEB_IMAGE=y@$digest \
    docker compose -p "mc-$1" -f "$compose_file" --profile migrate config ${3:+"$3"}
}
services=$(rendered production "$production" --services | wc -l)
# shellcheck disable=SC2034 # read by the eval'd condition
weighted=$(rendered production "$production" | grep -c "cpu_shares: $production\$")
check "every service of the real compose file has the weight ($services services)" '[ "$services" -ge 6 ] && [ "$weighted" -eq "$services" ]'

busy() { # <name> <weight>
  names+=("$prefix-$1")
  docker run -d --name "$prefix-$1" --cpuset-cpus 0 --cpu-shares "$2" --memory 32m --network none --entrypoint sh "$image" \
    -c 'while :; do :; done' >/dev/null
}
used() { docker exec "$prefix-$1" sed -n 's/^usage_usec //p' /sys/fs/cgroup/cpu.stat; } # CPU time so far, in µs
share() { # <name> <seconds> — percent of one CPU that this container gets
  local before after
  before=$(used "$1")
  sleep "$2"
  after=$(used "$1")
  echo $(((after - before) / ($2 * 10000)))
}

busy staging-1 "$staging"
sleep 1
alone=$(share staging-1 3)
echo "staging alone: $alone % of the CPU"
check "a weight is no limit: staging alone uses the free CPU" '[ "$alone" -ge 70 ]'

for n in 2 3 4 5 6 7 8; do busy "staging-$n" "$staging"; done
busy production "$production"
sleep 1
together=$(share production 6)
echo "production against 8 busy staging containers: $together % (equal weights: 11 %)"
check "production gets more than half of a CPU that eight staging containers want too" '[ "$together" -gt 50 ]'

echo "== $failures failure(s)"
[ "$failures" -eq 0 ]
