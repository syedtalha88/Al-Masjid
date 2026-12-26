#!/usr/bin/env bash
# VPS hardening checklist (04 §12.2, PHASE_00 T0.14) — READ-ONLY: it inspects, never changes anything.
# Run on the VPS as root:  sudo bash infra/vps/check.sh        (pnpm infra:check prints how)
# Output: one PASS / FAIL / WARN line per check, a summary, exit 1 when anything FAILs.
# Drafted 14 Oct 2026 before the server exists; reviewed and first run together with the owner in T0.14.
set -uo pipefail

ENV_ROOT=/etc/masjid-connect                 # per-environment env files (DECISIONS #42)
CF_IPS_FILE=$ENV_ROOT/cloudflare-ips.txt     # written by the weekly refresh timer (provision.sh)
LOG_ARCHIVE=/var/log/masjid-connect/archive  # 200-day encrypted log archive (DECISIONS #40)
WG_PORT=${WG_PORT:-51820}                    # WireGuard UDP port (DECISIONS #27)

pass=0 fail=0 warn=0
ok()   { printf 'PASS  %s\n' "$1"; pass=$((pass + 1)); }
bad()  { printf 'FAIL  %s\n' "$1"; fail=$((fail + 1)); }
note() { printf 'WARN  %s\n' "$1"; warn=$((warn + 1)); }
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; } # <label> <command>
has() { command -v "$1" >/dev/null 2>&1; }

echo "== Masjid Connect VPS hardening check — $(hostname) — $(date -u +%Y-%m-%dT%H:%MZ)"
[ "$(id -u)" -eq 0 ] || note "not running as root: some checks cannot read their files"

# --- OS & updates -------------------------------------------------------------------------------------
check "OS is Ubuntu 24.04 LTS" "grep -q 'VERSION_ID=\"24.04\"' /etc/os-release"
check "unattended-upgrades enabled" "grep -q 'Unattended-Upgrade \"1\"' /etc/apt/apt.conf.d/20auto-upgrades"
check "clock synchronised by NTP (CERT-In)" "timedatectl show -p NTPSynchronized --value | grep -qx yes"

# --- SSH (keys only, no root, only through WireGuard) -------------------------------------------------
if has sshd; then
  sshd_cfg=$(sshd -T 2>/dev/null)
  sshd_is() { grep -qix "$1 $2" <<<"$sshd_cfg"; }
  if sshd_is permitrootlogin no; then ok "SSH: root login disabled"; else bad "SSH: root login disabled"; fi
  if sshd_is passwordauthentication no; then ok "SSH: password login disabled"; else bad "SSH: password login disabled"; fi
  if sshd_is kbdinteractiveauthentication no; then ok "SSH: keyboard-interactive disabled"; else bad "SSH: keyboard-interactive disabled"; fi
  if sshd_is x11forwarding no; then ok "SSH: X11 forwarding off"; else bad "SSH: X11 forwarding off"; fi
  if grep -qi '^allowusers ' <<<"$sshd_cfg"; then ok "SSH: AllowUsers set"; else bad "SSH: AllowUsers set"; fi
  max_tries=$(awk 'tolower($1)=="maxauthtries"{print $2}' <<<"$sshd_cfg")
  if [ "${max_tries:-6}" -le 3 ]; then ok "SSH: MaxAuthTries <= 3"; else bad "SSH: MaxAuthTries <= 3 (is ${max_tries:-6})"; fi
else
  bad "SSH: sshd not found"
fi

# --- Firewall ------------------------------------------------------------------------------------------
if has ufw; then
  ufw_status=$(ufw status verbose 2>/dev/null)
  if grep -q '^Status: active' <<<"$ufw_status"; then ok "firewall: ufw active"; else bad "firewall: ufw active"; fi
  if grep -q 'Default: deny (incoming)' <<<"$ufw_status"; then ok "firewall: default deny incoming"; else bad "firewall: default deny incoming"; fi
  if grep -Eq '^(22|22/tcp|OpenSSH)( \(v6\))?[[:space:]]+ALLOW IN[[:space:]]+Anywhere' <<<"$ufw_status"; then
    bad "firewall: SSH must not be open to Anywhere (WireGuard only — DECISIONS #27)"
  else
    ok "firewall: SSH not open to Anywhere"
  fi
  if grep -Eq "^${WG_PORT}/udp[[:space:]]+ALLOW IN" <<<"$ufw_status"; then ok "firewall: WireGuard ${WG_PORT}/udp allowed"; else bad "firewall: WireGuard ${WG_PORT}/udp allowed"; fi
else
  bad "firewall: ufw not installed"
fi
if [ -s "$CF_IPS_FILE" ]; then
  ok "Cloudflare IP list present ($(wc -l <"$CF_IPS_FILE") ranges)"
  age_days=$(( ($(date +%s) - $(stat -c %Y "$CF_IPS_FILE")) / 86400 ))
  if [ "$age_days" -le 8 ]; then ok "Cloudflare IP list refreshed within 8 days"; else bad "Cloudflare IP list refreshed within 8 days (${age_days} days old)"; fi
else
  bad "Cloudflare IP list present ($CF_IPS_FILE)"
fi
if has iptables; then
  # Docker bypasses ufw; DOCKER-USER must drop non-Cloudflare traffic to host port 443 (04 §12.2). The rule matches
  # the ORIGINAL destination port (conntrack) because DOCKER-USER sees packets after Docker's DNAT.
  # (cloudflare-ips.sh writes exactly this rule.)
  cf_rule='-i [^ ]+ -p tcp -m conntrack --ctstate NEW --ctorigdstport 443 -m set ! --match-set cloudflare4 src .*-j DROP'
  if iptables -S DOCKER-USER 2>/dev/null | grep -Eq -- "$cf_rule"; then
    ok "firewall: DOCKER-USER drops non-Cloudflare IPv4 to 443"
  else
    bad "firewall: DOCKER-USER drops non-Cloudflare IPv4 to 443"
  fi
  if ip6tables -S DOCKER-USER 2>/dev/null | grep -Eq -- "${cf_rule/cloudflare4/cloudflare6}"; then
    ok "firewall: DOCKER-USER drops non-Cloudflare IPv6 to 443"
  else
    bad "firewall: DOCKER-USER drops non-Cloudflare IPv6 to 443"
  fi
else
  bad "firewall: iptables not available to inspect DOCKER-USER"
fi

# --- What listens on public interfaces ------------------------------------------------------------------
if has ss; then
  public=$(ss -H -tuln 2>/dev/null | awk '{print $1, $5}' |
    grep -Ev ' (127\.[0-9.]+|\[::1\]|::1|10\.[0-9.]+|\[fd[0-9a-f:]*\])(%[a-z0-9]+)?:[0-9]+$' || true)
  # sshd keeps listening on all addresses after `lockdown`; whether :22 is reachable is ufw's job, checked above
  # ("SSH not open to Anywhere"), so :22 is not an unexpected listener here (review S-L3).
  unexpected=$(awk -v wg=":${WG_PORT}\$" '
    $1=="tcp" && ($2 ~ /:443$/ || $2 ~ /:80$/ || $2 ~ /:22$/) {next}
    $1=="udp" && $2 ~ wg {next}
    {print}' <<<"$public")
  if [ -z "$unexpected" ]; then ok "only 443/80 (TCP) and WireGuard (UDP) listen publicly"; else bad "unexpected public listeners: $(tr '\n' ' ' <<<"$unexpected")"; fi
else
  bad "ss not available"
fi

# --- Intrusion protection -------------------------------------------------------------------------------
check "fail2ban running" "systemctl is-active --quiet fail2ban"
check "fail2ban sshd jail enabled" "fail2ban-client status sshd"
check "WireGuard interface up (wg0)" "ip link show wg0"

# --- Docker daemon --------------------------------------------------------------------------------------
if has docker; then
  daemon=/etc/docker/daemon.json
  check "Docker: live-restore" "grep -Eq '\"live-restore\"[[:space:]]*:[[:space:]]*true' $daemon"
  check "Docker: no-new-privileges by default" "grep -Eq '\"no-new-privileges\"[[:space:]]*:[[:space:]]*true' $daemon"
  check "Docker: default log driver 'local' (rotated)" "grep -Eq '\"log-driver\"[[:space:]]*:[[:space:]]*\"local\"' $daemon"
  if grep -q '"userns-remap"' "$daemon" 2>/dev/null; then ok "Docker: user-namespace remapping"; else note "Docker: no user-namespace remapping (04 §12.2: 'where compatible')"; fi

  # --- Every running container (04 §12.2) --------------------------------------------------------------
  ids=$(docker ps -q 2>/dev/null)
  if [ -z "$ids" ]; then note "no running containers to inspect"; fi
  for id in $ids; do
    name=$(docker inspect -f '{{.Name}}' "$id" | sed 's|^/||')
    user=$(docker inspect -f '{{.Config.User}}' "$id")
    readonly_fs=$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$id")
    privileged=$(docker inspect -f '{{.HostConfig.Privileged}}' "$id")
    capdrop=$(docker inspect -f '{{.HostConfig.CapDrop}}' "$id")
    secopt=$(docker inspect -f '{{.HostConfig.SecurityOpt}}' "$id")
    memory=$(docker inspect -f '{{.HostConfig.Memory}}' "$id")
    health=$(docker inspect -f '{{if .Config.Healthcheck}}yes{{end}}' "$id")
    mounts=$(docker inspect -f '{{range .Mounts}}{{.Source}} {{end}}' "$id")
    case "$name" in
      *mongo*) : ;; # local dev stack only (Atlas in staging/production); the image drops privileges itself
      *)
        if [ -n "$user" ] && [ "$user" != "root" ] && [ "$user" != "0" ] && [ "$user" != "0:0" ]; then ok "$name: non-root user ($user)"; else bad "$name: non-root user"; fi
        if [ "$readonly_fs" = "true" ]; then ok "$name: read-only root filesystem"; else bad "$name: read-only root filesystem"; fi
        ;;
    esac
    if [ "$privileged" = "false" ]; then ok "$name: not privileged"; else bad "$name: not privileged"; fi
    if grep -q 'ALL' <<<"$capdrop"; then ok "$name: cap_drop ALL"; else bad "$name: cap_drop ALL"; fi
    if grep -q 'no-new-privileges' <<<"$secopt"; then ok "$name: no-new-privileges"; else bad "$name: no-new-privileges"; fi
    if [ "$memory" != "0" ]; then ok "$name: memory limit"; else bad "$name: memory limit"; fi
    if [ "$health" = "yes" ]; then ok "$name: healthcheck"; else bad "$name: healthcheck"; fi
    if grep -q 'docker.sock' <<<"$mounts"; then bad "$name: docker.sock mounted"; else ok "$name: no docker.sock mount"; fi
  done
else
  bad "Docker not installed"
fi

# --- Container egress (review S-H2): the Cloudflare-only rule must not block outbound HTTPS from the APIs ----------
if has docker; then
  for env in staging production; do
    api=$(docker ps -q --filter "label=com.docker.compose.project=mc-$env" \
      --filter "label=com.docker.compose.service=api-public" | head -n 1)
    [ -n "$api" ] || continue
    probe="fetch('https://api.cloudflare.com/client/v4/ips',{signal:AbortSignal.timeout(8000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
    check "$env: containers reach the internet over HTTPS (egress not blocked)" "docker exec $api /nodejs/bin/node -e \"$probe\""
  done
fi

# --- Secrets and logs on disk ---------------------------------------------------------------------------
found_env=0
for file in "$ENV_ROOT"/staging/*.env "$ENV_ROOT"/production/*.env; do
  [ -e "$file" ] || continue
  found_env=1
  mode=$(stat -c '%a %U' "$file")
  if [ "$mode" = "600 root" ]; then ok "env file $file is 600 root"; else bad "env file $file is 600 root (is $mode)"; fi
done
[ "$found_env" -eq 1 ] || bad "env files present under $ENV_ROOT/<environment>/"
# --- One Cloudinary cloud per environment (T9.6): web shows the photos that api-admin uploads. Only the name is printed. ---
for env in staging production; do
  [ -s "${MC_STATE_ROOT:-/var/lib/masjid-connect}/$env/releases.log" ] || continue
  [ -s "$ENV_ROOT/$env/web.env" ] && [ -s "$ENV_ROOT/$env/api-admin.env" ] && [ -s "$ENV_ROOT/$env/worker.env" ] || continue
  clouds=$(for file in web api-admin worker; do
    name=$(sed -n 's/^CLOUDINARY_CLOUD_NAME=//p' "$ENV_ROOT/$env/$file.env" | tail -n 1)
    echo "${name:-(empty in $file.env)}"
  done | sort -u)
  if [ "$(wc -l <<<"$clouds")" -eq 1 ] && [[ "$clouds" != "(empty"* ]]; then
    ok "$env: web, api-admin and worker use the same Cloudinary cloud"
  else
    bad "$env: web, api-admin and worker use the same Cloudinary cloud (found: $(tr '\n' ' ' <<<"$clouds"))"
  fi
done
# --- Production's keys (T9.6, review M1): its own, all there. Also before the first release. Only names are printed. --------
env_value() { # <env> <file> <NAME> — the last value that is not empty, as Docker reads it: no comment, outer spaces or quotes
  local value
  value=$(sed -n "s/^$3=//p" "$ENV_ROOT/$1/$2.env" 2>/dev/null | { grep -av '^[[:space:]]*$' || true; } | tail -n 1)
  value=${value%%[[:space:]]#*}
  value=${value#"${value%%[![:space:]]*}"} value=${value%"${value##*[![:space:]]}"}
  case "$value" in \"*\" | \'*\') value=${value:1:${#value}-2} ;; esac
  printf '%s' "$value"
}
secret_part() { # <value> — of an address (scheme://user:password@host…) only the password, %XX decoded; any other value as it is
  if [[ "$1" != *://* ]]; then printf '%s' "$1"; return; fi
  [[ "$1" =~ ://[^:/@]*:([^@]+)@ ]] || return 0
  local part=${BASH_REMATCH[1]//\\/\\\\}
  printf '%b' "${part//%/\\x}"
}
key_files=(api-public api-admin worker migrate)
production_files=0
for file in "${key_files[@]}"; do [ ! -s "$ENV_ROOT/production/$file.env" ] || production_files=1; done
if [ "$production_files" -eq 1 ]; then
  same='' unset_names='' not_compared=''
  # What can't be read can't be compared: said as a warning, never counted as different.
  for file in "${key_files[@]}"; do
    for env in production staging; do
      path=$ENV_ROOT/$env/$file.env
      if ! { [ -f "$path" ] && [ -s "$path" ] && [ -r "$path" ]; }; then not_compared+="${not_compared:+, }$env/$file.env"; continue; fi
      # Docker also reads " NAME=value" and "export NAME=value", this check does not (make-env.sh refuses them): only the line number is said.
      odd=$(LC_ALL=C grep -anvE '^[[:space:]]*(#|$)|^[A-Z0-9_]+=' "$path" | cut -d: -f1 | tr '\n' ' ')
      if [ -n "$odd" ]; then not_compared+="${not_compared:+, }$env/$file.env line ${odd% } (does not begin with NAME=)"; fi
    done
  done
  for entry in api-public:{MONGODB_URI_PUBLIC,REDIS_URL_PUBLIC,TURNSTILE_SECRET,GRIEVANCE_SEAL_PUBLIC_KEY} \
    api-admin:{MONGODB_URI_ADMIN,REDIS_URL_ADMIN,SESSION_PEPPER,FIELD_ENCRYPTION_KEY,TURNSTILE_SECRET,VAPID_PUBLIC_KEY} \
    api-admin:{CLOUDINARY_API_KEY,CLOUDINARY_API_SECRET,GRIEVANCE_SEAL_PRIVATE_KEY,SMTP_PASS,GOOGLE_CLIENT_SECRET} \
    worker:{MONGODB_URI_SYSTEM,REDIS_URL_WORKER,FIELD_ENCRYPTION_KEY,VAPID_PUBLIC_KEY,VAPID_PRIVATE_KEY} \
    worker:{CLOUDINARY_API_KEY,CLOUDINARY_API_SECRET,CF_API_TOKEN_PURGE} migrate:MONGODB_URI_MIGRATOR; do
    label="${entry%%:*}.env ${entry#*:}"
    value=$(env_value production "${entry%%:*}" "${entry#*:}")
    other=$(env_value staging "${entry%%:*}" "${entry#*:}")
    if [ -z "$value" ] || [ -z "$other" ]; then
      # May be left out: e-mail and Google login anywhere, the sealing keys on staging.
      case "${entry#*:}:$other" in SMTP_PASS:* | GOOGLE_CLIENT_SECRET:* | GRIEVANCE_SEAL_*:) continue ;; esac
      if [ -n "$value" ]; then not_compared+="${not_compared:+, }$label (only on production)"; fi
      if [ -n "$other" ]; then not_compared+="${not_compared:+, }$label (only on staging)"; fi
      continue
    fi
    if [ "$value" = "$other" ]; then same+="${same:+, }$label"; continue; fi
    # Two addresses differ by their host already: what must differ is the password.
    value=$(secret_part "$value") other=$(secret_part "$other")
    if [ -z "$value" ] || [ -z "$other" ]; then
      not_compared+="${not_compared:+, }$label (no password found in the address)"
    elif [ "$value" = "$other" ]; then
      same+="${same:+, }$label"
    fi
  done
  if [ -n "$same" ]; then bad "production: no key is the same as on staging (the same: $same)"; fi
  if [ -n "$not_compared" ]; then note "production: keys not fully compared with staging (missing, empty or not readable: $not_compared)"; fi
  if [ -z "$same$not_compared" ]; then ok "production: no key is the same as on staging"; fi
  # The apps start without these, and make-env.sh writes no empty line for them.
  for entry in api-admin:{SMTP_HOST,SMTP_PORT,SMTP_USER,SMTP_PASS,MAIL_FROM,GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET} \
    {api-public,api-admin,worker}:SENTRY_DSN; do
    [ -n "$(env_value production "${entry%%:*}" "${entry#*:}")" ] || unset_names+="${unset_names:+, }${entry%%:*}.env ${entry#*:}"
  done
  if [ -z "$unset_names" ]; then
    ok "production: e-mail login, Google login and error reports are set"
  else
    note "production: not set: $unset_names (e-mail login, Google login or error reports stay off)"
  fi
fi
# The key inside the web apps comes from GitHub, the server's from its own files. Different keys: no phone gets a notification.
if has docker; then
  for env in staging production; do
    web=$(docker ps -q --filter "label=com.docker.compose.project=mc-$env" \
      --filter "label=com.docker.compose.service=web" 2>/dev/null | head -n 1)
    key=$(env_value "$env" worker VAPID_PUBLIC_KEY)
    [ -n "$web" ] && [ -n "$key" ] || continue
    without=''
    for app in app admin; do
      # grep reads to the end (no -q): docker must not see a closed pipe.
      [ "$(docker cp "$web:/srv/$app" - 2>/dev/null | grep -acF -- "$key")" -gt 0 ] || without+=" $app"
    done
    if [ -z "$without" ]; then
      ok "$env: the web apps carry this server's notification key"
    else
      bad "$env: the web apps carry this server's notification key (not in:$without; compare VITE_PUBLIC_VAPID_PUBLIC_KEY in GitHub)"
    fi
  done
fi
# --- Origin TLS files per environment (PROGRESS F34): Caddy refuses to start on a malformed file --------------------
STATE_ROOT=${MC_STATE_ROOT:-/var/lib/masjid-connect}
for env in staging production; do
  ls "$ENV_ROOT/$env"/*.env >/dev/null 2>&1 || continue # environment not set up on this host
  # Only a deployed environment must have its certificates (production's env files exist before it goes live).
  if [ ! -s "$STATE_ROOT/$env/releases.log" ]; then
    note "$env: not deployed yet — origin certificate files not checked"
    continue
  fi
  certs=$ENV_ROOT/$env/certs
  if ! has openssl; then note "$env: openssl missing — origin certificate files not checked"; continue; fi
  check "$env: origin certificate parses (PEM)" "openssl x509 -in $certs/origin.pem -noout"
  check "$env: origin key parses (PEM)" "openssl pkey -in $certs/origin-key.pem -noout"
  check "$env: origin key matches the certificate" \
    "p=\$(openssl x509 -in $certs/origin.pem -noout -pubkey) && k=\$(openssl pkey -in $certs/origin-key.pem -pubout) && [ -n \"\$p\" ] && [ \"\$p\" = \"\$k\" ]"
  check "$env: origin certificate valid for 30+ days" "openssl x509 -in $certs/origin.pem -noout -checkend 2592000"
  check "$env: Cloudflare origin-pull CA parses (PEM)" "openssl x509 -in $certs/cloudflare-origin-pull-ca.pem -noout"
  for file in "$certs"/origin.pem "$certs"/origin-key.pem "$certs"/cloudflare-origin-pull-ca.pem; do
    [ -e "$file" ] || continue
    mode=$(stat -c '%a %u:%g' "$file")
    if [ "$mode" = "640 0:1000" ]; then ok "$file is 640 root:1000"; else bad "$file is 640 root:1000 (is $mode)"; fi
  done
done

if [ -d "$LOG_ARCHIVE" ]; then
  if [ "$(stat -c '%a' "$LOG_ARCHIVE")" = "700" ]; then ok "log archive directory is 700"; else bad "log archive directory is 700"; fi
  # The hourly timer must actually be producing archives (re-review L6): the newest one is less than 2 hours old.
  if [ -n "$(find "$LOG_ARCHIVE" -name '*.log.gz.age' -mmin -120 -print -quit 2>/dev/null)" ]; then
    ok "log archive is fresh (an archive from the last 2 hours)"
  else
    bad "log archive is fresh (an archive from the last 2 hours)"
  fi
  # Retention (02 §6, PHASE_08 T8.7): the 200-day cleanup runs — no day folder older than 201 days is left.
  if [ -z "$(find "$LOG_ARCHIVE" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +201 -print -quit 2>/dev/null)" ]; then
    ok "log archive keeps no day folder past 200 days"
  else
    bad "log archive keeps no day folder past 200 days"
  fi
else
  bad "log archive directory exists ($LOG_ARCHIVE)"
fi

# --- Silent failures, host layer, origin lock (re-review L6) --------------------------------------------------------
FAILURES=${MC_FAILURES_DIR:-$STATE_ROOT/failures}
failed_units=0
for marker in "$FAILURES"/*; do
  [ -e "$marker" ] || continue
  failed_units=$((failed_units + 1))
  bad "unit $(basename "$marker") failed at $(cat "$marker") and has not succeeded since"
done
[ "$failed_units" -gt 0 ] || ok "no recorded deploy / log-archive failures"

# The watch (T9.5, watch.sh every 5 minutes): it runs, and what it currently sees.
WATCH=$STATE_ROOT/watch
if [ -n "$(find "$WATCH/last-run" -mmin -15 -print 2>/dev/null)" ]; then
  ok "the server watch ran in the last 15 minutes"
else
  bad "the server watch ran in the last 15 minutes (systemctl status mc-watch.timer)"
fi
watch_problems=0
for problem in "$WATCH"/*.problem; do
  [ -e "$problem" ] || continue
  while read -r line; do
    watch_problems=$((watch_problems + 1))
    bad "watch: $line"
  done <"$problem"
done
[ "$watch_problems" -gt 0 ] || ok "the server watch sees no problem"

# Background jobs, asked inside api-admin (the reasons behind GET /api/admin/health/jobs — T9.5).
if has docker; then
  for env in staging production; do
    admin=$(docker ps -q --filter "label=com.docker.compose.project=mc-$env" \
      --filter "label=com.docker.compose.service=api-admin" 2>/dev/null | head -n 1)
    [ -n "$admin" ] || continue
    jobs=$(docker exec "$admin" /nodejs/bin/node dist/ops.mjs jobs 2>/dev/null)
    case "$jobs" in
      ok) ok "$env: background jobs run on time" ;;
      '') note "$env: background jobs not checked (release from before T9.5?)" ;;
      *) bad "$env: background jobs: $(tr '\n' ' ' <<<"$jobs")" ;;
    esac
  done
fi

HOST_LAYER=${MC_LIB_DIR:-/usr/local/lib/masjid-connect}
if [ -d "$HOST_LAYER" ]; then
  owner=$(stat -c '%U' "$HOST_LAYER")
  writable=$(find "$HOST_LAYER" \( -perm -g+w -o -perm -o+w \) -print -quit 2>/dev/null)
  if [ "$owner" = root ] && [ -z "$writable" ]; then
    ok "host layer is root-owned and not group/world-writable"
  else
    bad "host layer is root-owned and not group/world-writable (owner $owner${writable:+, writable: $writable})"
  fi
  if [[ "$(cat "$HOST_LAYER/VERSION" 2>/dev/null)" =~ ^[0-9a-f]{40}$ ]]; then
    ok "host layer VERSION $(cut -c1-12 "$HOST_LAYER/VERSION")"
  else
    bad "host layer VERSION records the reviewed commit"
  fi
  # --restart and --rollback need the compose file + redis.conf the release was built for (deploy.sh, DECISIONS #260).
  compose_installed() { # <manifest> — also true for a manifest that names none (before 16 Oct 2026)
    local compose redis dir
    compose=$(jq -r '.hostLayer.compose // empty' "$1") && redis=$(jq -r '.hostLayer.redis // empty' "$1") || return 1
    [ -n "$compose" ] && [ -n "$redis" ] || return 0
    for dir in "$HOST_LAYER/compose/${compose:0:16}-${redis:0:16}" "$HOST_LAYER/compose"; do
      if [ "$(sha256sum <"$dir/docker-compose.vps.yml" | cut -d' ' -f1)" = "$compose" ] &&
        [ "$(sha256sum <"$dir/redis.conf" | cut -d' ' -f1)" = "$redis" ]; then return 0; fi
    done
    return 1
  }
  for env in staging production; do
    releases=$STATE_ROOT/$env/releases.log
    [ -s "$releases" ] || continue
    current=$(tail -n 1 "$releases" | awk '{print $2}')
    previous=$(awk '{print $2}' "$releases" | grep -vxF -f <(cat "$STATE_ROOT/$env/rolled-back" 2>/dev/null; echo "$current") | tail -n 1)
    if ! compose_installed "$STATE_ROOT/$env/releases/$current.json" 2>/dev/null; then
      bad "$env: compose file of the running release installed (--restart refuses; run: provision.sh host $current)"
    elif [ -n "$previous" ] && ! compose_installed "$STATE_ROOT/$env/releases/$previous.json" 2>/dev/null; then
      note "$env: --rollback refuses, the compose file of the release before is not installed (run: provision.sh host $previous)"
    else
      ok "$env: compose files for --restart and --rollback installed"
    fi
  done
else
  bad "host layer installed ($HOST_LAYER)"
fi

# Authenticated Origin Pulls, live (04 §14): without Cloudflare's client certificate the origin must refuse the TLS
# handshake. "Nothing listening" proves nothing, so only a TLS-level refusal passes.
for env in staging production; do
  [ -s "$STATE_ROOT/$env/releases.log" ] || continue
  host=$(sed -n 's/^APP_HOST=//p' "$ENV_ROOT/$env/web.env" 2>/dev/null)
  if [ -z "$host" ] || ! has curl; then
    note "$env: origin lock not probed (APP_HOST or curl missing)"
    continue
  fi
  curl -sk --max-time 10 --resolve "$host:443:127.0.0.1" -o /dev/null "https://$host/"
  code=$?
  case "$code" in
    35 | 56 | 16 | 92) ok "$env: origin refuses TLS without the Cloudflare client certificate" ;;
    0) bad "$env: origin answered without the Cloudflare client certificate" ;;
    *) bad "$env: origin lock probe inconclusive (curl exit $code — is the edge router up?)" ;;
  esac
done

echo "== $pass PASS · $fail FAIL · $warn WARN"
[ "$fail" -eq 0 ]
