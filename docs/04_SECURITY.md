# 04 — Security

> Baseline: **OWASP ASVS 5.0 Level 2** for the whole system, Level 3 controls for authentication, session management and the payment-profile workflow. Also covers OWASP Top 10 (web), the OWASP Top 10 for APIs, and (new with the VPS) CIS-style host and Docker hardening.
> Every control below has an owner phase and a test. "We'll add it later" is not allowed.

## 1. What we protect (assets) and from whom

| Asset | Why it matters | Worst case |
|---|---|---|
| Masjid **UPI payment profile** | People send money to it | Attacker swaps VPA → donations stolen, community trust destroyed |
| Admin accounts (esp. Super Admin) | Can publish to thousands and change payment details | Mass misinformation, communal content, fraud |
| Published content integrity | Religious + community information | Fake hadith, hateful posts → legal exposure, real-world harm |
| Push channel | Reaches lakhs of phones | Spam / phishing notifications |
| Device records & follow graph | Pseudonymous religious-affiliation data | Profiling of people who follow certain masjids |
| Admin phone numbers, grievance contacts | Personal data | DPDP breach |
| The VPS and its secrets | Holds every credential for MongoDB, Cloudinary, VAPID | Full compromise of data and push channel |
| Availability | Jumu'ah/Ramadan spikes | Outage at the moment people need timings |

Threat actors: opportunistic bots/scrapers, fraudsters targeting donations, communal trolls, a disgruntled ex-committee member, compromised admin phone, insider mistakes, supply-chain compromise, internet-wide scanners hitting the VPS.

## 2. Highest-risk scenarios and mandatory mitigations

| # | Scenario | Mitigations (all required) |
|---|---|---|
| R1 | VPA swap to steal donations | VPA change only via request → Super Admin step-up approval → **24h hold** → activation job; all followers get a "Payment details updated" notice when it goes live; payee name always shown; admin-uploaded QR images not accepted; history retained; audit log; Super Admin push alert on every request; requests by masjid **owners** only, and every owner is alerted on the request, the decision and activation; removing an admin, taking the owner role from them (F119) or revoking their sessions / passkeys closes their open request in the same transaction (DECISIONS #161); `payment_profiles` writable only through the state-machine functions (02 §3) and partial unique indexes prevent two active/pending profiles; the Super Admin can switch live details off at once (★, reason), which also sends an approved change on hold back to pending; activation waits while read-only mode is on; the app shows a UPI ID only after a fresh server check (DECISIONS #233); a UPI ID or `upi:` link in any text a masjid writes and followers read, and in the masjid's own names and address, is refused, on adding and on changing (DECISIONS #160) |
| R2 | Admin phone stolen/unlocked | Passkey requires user verification (screen lock); sessions idle-expire; Super Admin can revoke sessions + passkeys instantly (both also end e-mail / Google sign-in, DECISIONS #205, and close every open login link, #232); admins remove a lost phone's passkey themselves, which also ends the sign-in e-mail unless it is their only way in or the login removed is the one of the phone in hand (the logins that are left may be on phones long gone; for a synced login, which a lost phone may share, the dialog says so and offers to end the e-mail login too); whoever loses a login or a phone, or gets a new one added, is told on their other phones and by mail to the address from before (#232); such mails and the new-login mails to one address are merged per kind of news when many come in a row (first one at once, about eight of a kind on a day at most, a changed address always at once: `mail/mail-hold.ts`), and codes to a signed-in admin count per session and per admin, those to a new address also per address, so that one stolen login can't use up the day's sending allowance; login codes, which anyone may ask for, have a count of their own, so neither uses up the other (#232, AQ1); push quota per masjid limits blast radius; edits limited to 24h |
| R3 | Invite link intercepted | Single-use, 72h expiry, hashed at rest, purpose-bound, shows masjid + admin name before use, Super Admin sees "used at" and can revoke; one unused invite per admin and purpose; every lock-out closes the open links in the same transaction, so a stolen session can't leave itself a way back, and an admin's own actions never close a `recovery` link, so it can't cut off the real admin's either (#232); no link for a Super Admin through the masjid-admin routes |
| R4 | Super Admin compromise | Multiple passkeys on separate devices registered, step-up for ★ actions, Super Admin sessions idle 30 min / absolute 12 h, alert phones tied to their session (one each, so a stolen session can't push the real phones out with made-up ones; a phone that loses its place is told, #232), alerts on new and removed passkeys to every Super Admin and to the phones that lose their login with it (so also with one account), another Super Admin can lock the account out (★, F81, #232; the locked person's phones are told), audit everything, break-glass procedure documented (owner) |
| R5 | Hateful / fake content | Library-only hadith/ayah; templates for notices; report button; moderation queue with SLAs; instant removal propagates via version bump + CDN purge; masjid suspension; admin undertaking |
| R6 | Scraping follow graph / enumerating masjids | No public "list all masjids" endpoint; follow codes 40-bit random; UUID v4 ids; uniform 404s; rate limits; the public DB user can read only views (no `devices` access beyond its own device through the policy layer); admins see only audience counts via a view without device ids; follower counts only to admins |
| R7 | Push spam | Only the `worker` holds the VAPID private key; jobs are not reachable over HTTP (internal BullMQ queues on a private network); quotas; Redis protected by password + ACL users |
| R8 | DoS at peak times | Cloudflare CDN serves immutable content; tiny versions endpoint; Cloudflare WAF rate rules + DDoS protection + documented "Under Attack" mode; origin firewall accepts only Cloudflare; per-container CPU/memory limits; graceful offline mode (app still shows cached + computed times) |
| R9 | Supply-chain | Lockfile, pinned versions, Renovate with review, `pnpm audit`/osv-scanner in CI, no install scripts from unknown packages (`pnpm` `onlyBuiltDependencies` allow-list), Docker base images pinned by digest and scanned with Trivy (fail on high/critical), images signed/pulled by digest, SRI not needed (no third-party script CDNs) |
| R10 | XSS → session theft in admin | No user HTML anywhere; React escaping; strict CSP + Trusted Types; HttpOnly cookies; admin app on separate origin |
| R11 | NoSQL injection / mass assignment | Express `query parser: 'simple'`; every input Zod-parsed with `.strict()` objects into primitives; repositories accept typed args only; `$`/`.`-key guard; policy-layer field allow-lists for every update; MongoDB `$jsonSchema` validators with `additionalProperties: false`; no `$where`/`$function`/`$accumulator`/server-side JS (Semgrep rule; Atlas server-side JS disabled where configurable) |
| R12 | VPS compromise | Hardened host (§12.2), SSH keys only + restricted source, no public ports except 80/443 from Cloudflare, containers non-root/read-only/cap-dropped, per-process credentials (a compromised `api-public` container still can't use admin/system credentials — DECISIONS #7), Atlas IP access list = VPS IP only, secrets files mode 600, automatic security updates, provider snapshots |
| R13 | Needy person's UPI ID swapped (DECISIONS #104 — no change-lock, owner's choice) | Admin-only write through `state/beneficiary.ts`; every create/change of `vpa`/`payee_name` recorded old → new in the person's append-only history (`beneficiary_amount_history`, purged with them) and audited as `upi_changed` without the values (#160); Super Admin can list recent beneficiary UPI changes and switch one person's UPI ID off (★, #233 — the masjid can't lift it, also not by removing the person, adding another one or writing the ID differently; the page shows where else donors see the same ID); musalli sheet shows payee name next to the VPA; UPI apps show the payee name before paying |
| R14 | Abusive or unlawful audio (voice notes, Ruqyah audio) | A post: report → moderation → removal. A Ruqyah entry (or an Ilm contact): ★ removal on the masjid's page → "Ruqyah and contacts" (F83, DECISIONS #270). Both: the file is no longer delivered at once (`media-access`: restricted at Cloudinary + CDN purge) and deleted with its record after 180 days; ownership checkbox; length ≤ 10 min, size ≤ 25 MB, magic-byte allow-list, re-encoded by Cloudinary to one AAC rendition (no original served) |

## 3. Authentication (admins)

- WebAuthn via SimpleWebAuthn. RP ID = `admin.<domain>`; expected origin exact match.
- Registration: `residentKey: 'required'`, `userVerification: 'required'`, `attestation: 'none'`, `pubKeyCredParams` ES256 (-7) + RS256 (-257), `excludeCredentials` = admin's existing creds.
- Authentication: discoverable (empty `allowCredentials`), `userVerification: 'required'`; verify `uv` flag is set; verify `rpIdHash`, origin, challenge.
- Challenges: 32 random bytes, stored in Redis with 5-minute TTL, **deleted on first use** (`GETDEL`), bound to purpose + invite/session.
- Sign counter: if stored > 0 and received ≤ stored → reject, mark credential `revoked_at`, end all sessions, alert phones, "add another phone" links and (while another passkey is left) the sign-in e-mail, alert the Super Admins and the admin concerned (#232), audit (possible clone). Counter 0 (synced passkeys) is accepted.
- No username enumeration: login endpoints never reveal whether an admin exists.
- Recovery = new invite with purpose `recovery` (Super Admin only) → making the link closes all other open links; using it ends everything older: passkeys, sessions, alert phones (#232). Never for a Super Admin: they use a second passkey, or the server bootstrap below.
- While a masjid admin is removed from their last masjid (`removed_at`), no link is made for them or by them, and an open one is invalid, with a passkey as with an e-mail address. Being added to a masjid again lifts it (#232).
- Bootstrap (DECISIONS #70): run once by the owner on the VPS via `deploy.sh <env> --bootstrap-super-admin --name "…"`, which starts a one-off **api-admin** container (`dist/bootstrap-super-admin.mjs`, the api-admin's own `mc_admin` user — it may insert `admin_users`, `admin_invites` and `audit_log` — and its `SESSION_PEPPER`, which the login needs to recognise the invite hash; the worker never holds the pepper). The code acts with `systemScope()` (audit actor `system`). Locally: `pnpm bootstrap:super-admin` (system DB user). It creates the Super Admin and prints a one-time invite URL in the owner's terminal only. Refuses to run if a super admin already exists unless `--force-additional`.

## 4. Sessions

- Token: 32 random bytes (base64url) → cookie `__Host-mc_sess`; DB stores `SHA-256(token || SESSION_PEPPER)`.
- Cookie attributes: `Secure; HttpOnly; SameSite=Strict; Path=/` (no `Domain`).
- Lifetimes: masjid admin idle 7 days / absolute 30 days; super admin idle 30 min / absolute 12 h; step-up window 5 min.
- Rotate on login and step-up; revoke all on passkey revocation (an own passkey removed: all others, and the current one if it used that passkey — #232); `last_seen_at` updated at most every 5 min.
- Logout clears cookie + revokes server document.
- Musalli devices: bearer token stored in IndexedDB (not localStorage). Rotation not required (low privilege); deletable.

## 5. Authorization (DECISIONS #20)

- **Four layers, always**: (1) API service checks (membership, role, ownership, state); (2) the **policy layer** in `packages/db` that injects tenant filters/projections/field allow-lists on every query (02 §4.1); (3) **MongoDB users with least-privilege custom roles** + public **views** (02 §4.2–4.3); (4) matrix + privilege tests. A test must show that bypassing the API check (calling the repository directly with another masjid's scope or a crafted id) still fails at the policy layer, and that the DB user itself cannot perform operations outside its role.
- **Community members** (DECISIONS #253): deny by default at three levels — a `/masjids/:masjidId/…` route refuses them with 403 unless it is declared `members: true`; `requireOwnMasjid` refuses them (`requireMasjidMember` is the exception, for posting); the policy filters give them no rows but their own posts. `tenant-isolation.int` lists their routes by hand and sends every other one as a member.
- Resource ids from the URL are always re-resolved under the caller's scope (the policy layer adds `masjid_id ∈ scope.masjidIds` to every admin query); never trust ids in bodies.
- Sensitive state changes only via the state functions in `packages/db/src/state/**` with explicit scope checks (02 §3) — no generic update method exists for `payment_profiles`, masjid `status`, item `removed` status, or invites.
- Field allow-lists (replacing Postgres column grants) prevent admins from changing quotas, status, verification, follow code, counters, `content_version`, `masjid_visible` — tested with crafted payloads.
- Super admin endpoints mounted on a separate Express router with a role guard at the router level + per-route step-up guard. Everything that gives, changes or takes an admin's access is ★: adding an admin with any role (`POST /admins`), approving a registration, login links, another role, removing, revoking logins, locking out a Super Admin. What everybody reads as coming from us is ★ too: putting up a banner (#180), setting the support number, naming another grievance officer and putting another version of a legal text in force (#257); taking a banner or the number away is not. The words followers read are ★ as well (#266): verifying a library entry or changing what it says, activating a notice template, and changing the title, body or status of one that is not a draft; editing a draft template is not. The state functions check the step-up again.
- `systemScope()` and the system DB user exist only in the `worker` container and one-off scripts; `hookScope(name)` is reserved for future webhooks (none in v1); ESLint + Semgrep enforce the import bans; the forbidden-env boot assertion (01 §7) enforces the credential split.

## 6. Input validation & output encoding

- Zod schemas: strict objects (`.strict()`), max lengths matching DB validators, enums, trimmed strings, Unicode NFC normalization, reject control characters except `\n`, collapse >2 consecutive newlines.
- **NoSQL safety** (R11): only primitives reach filters; ids validated as UUID strings then converted to BSON UUID; no user-controlled field names, sort keys or operators (sort/filter options are enums mapped to fixed fields); `$`/`.`-prefixed keys rejected anywhere in parsed input; Express `query parser: 'simple'`; aggregation pipelines are static code with parameter values only.
- Text rendering: React only; line breaks via CSS `white-space: pre-line`. Linkify only `https://` URLs with `rel="noopener noreferrer nofollow ugc"` and an interstitial "You are leaving the app" for non-allow-listed hosts.
- Legal markdown rendered at build/server time with a sanitizer (allow-list tags) — content is ours, still sanitized.
- Files: see 01 §5.4–5.5. Never serve user uploads from the app or admin origin; only from `media.<domain>` (Caddy → Cloudinary named transformations, cached by Cloudflare — DECISIONS #40), with `Content-Type` set by Cloudinary for our re-encoded images and `X-Content-Type-Options: nosniff`; upload parsing via `@fastify/busboy` (DECISIONS #107) after auth, with hard limits (one file, size, field count, field size) — never written to disk. The body is read only after login, rate limits and the check that the masjid is the admin's own; time limits and places: 03 §0, DECISIONS #247.
- QR scan results: parsed as URL; only `https://app.<domain>/m/<code>` (or a bare 8-char code) is accepted; anything else → "This QR is not a Masjid Connect code" (no navigation). Admin UPI-QR scan accepts only `upi://pay` URIs and extracts `pa`/`pn` through `packages/domain/upi`.
- YouTube (DECISIONS #39): parse with the WHATWG `URL` parser, require `https:`, host exactly one of `youtube.com`, `www.youtube.com`, `m.youtube.com`, `youtu.be`, `www.youtube-nocookie.com` (no suffix matching — `youtube.com.evil.example` fails), paths `/watch?v=`, `youtu.be/<id>`, `/shorts/<id>`, `/live/<id>`, `/embed/<id>` → id must match `^[A-Za-z0-9_-]{11}$`; optional `t`/`start` → integer seconds 0..86400. Store only id + seconds; build every YouTube URL ourselves. Property-based tests (fast-check) for the parser.
- Push subscription endpoint: https + host allow-list (`fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`) to prevent SSRF via push sending.
- Outbound requests (Cloudinary API, YouTube oEmbed + `i.ytimg.com` thumbnails, Turnstile, push, Cloudflare API, Sentry) go only to fixed hosts; no user-controlled URLs are fetched server-side (YouTube URLs are rebuilt from the validated id; responses size- and type-limited, 5 s timeout, no redirects followed to other hosts). Container egress is otherwise unrestricted only to the internet (not to the VPS host/metadata IPs — block `169.254.169.254` and the Docker host gateway from app containers via firewall rules).

## 7. HTTP security headers (all origins; set in Caddy for static files and `helmet` + custom middleware for API responses)

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com;   # app origin; 'wasm-unsafe-eval' only for the self-hosted QR reader (DECISIONS #94) — admin: 'self' only
  style-src 'self';
  img-src 'self' data: blob: https://media.<domain>;
  media-src 'self' blob:;
  font-src 'self';
  connect-src 'self' https://<sentry-ingest-host> https://challenges.cloudflare.com;
  frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com;
  worker-src 'self' blob:;
  manifest-src 'self';
  object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
  upgrade-insecure-requests;
  require-trusted-types-for 'script'; trusted-types default dompurify;
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(self), geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=(), payment=(), usb=(), bluetooth=(), interest-cohort=()
  (admin app: microphone=(self) — the voice-note recorder B14, DECISIONS #128; geolocation=(), accelerometer=(), gyroscope=(), magnetometer=() — only the musalli app's Qibla page uses them, PHASE_07 T7.4)
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-site
X-Frame-Options: DENY
```
- HSTS is sent **without `preload`** until the owner has decided and every subdomain is checked: hard to undo (DECISIONS #29; `docs/runbooks/PRODUCTION_SETUP.md` part 9). The media origin sends HSTS too.
- Search engines: `X-Robots-Tag` decides, `robots.txt` allows everything on purpose. Shared posts `/p/*` are `noindex, nofollow` in production too, because dua requests name ill and deceased people (DECISIONS #244).
- Admin origin: same, minus YouTube/Turnstile entries where unused, plus `X-Robots-Tag: noindex, nofollow`.
- API JSON responses additionally: `Cache-Control` per 01 §5.2 (default `no-store`), `Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
- Caddy removes the `Server` header; Express `x-powered-by` disabled.
- No inline scripts/styles in `index.html` (Vite build config ensures this; theme-color via meta tag). If a hash is unavoidable, use a build-time computed hash, never `'unsafe-inline'`.
- Cloudflare must not inject scripts (Rocket Loader, Email Obfuscation, Web Analytics auto-inject, etc. **off**) — they would break CSP.
- Verify Motion/Tailwind and the YouTube facade/iframe work under this CSP in Phase 0/6 (style attributes set via CSSOM are allowed; `style=""` in HTML strings is not).
- Target: securityheaders.com A+, Mozilla Observatory A+.

## 8. CSRF, CORS, clickjacking
- Admin: SameSite=Strict + `Origin` check + `X-MC-CSRF` header on all mutating requests.
- No CORS headers anywhere (same-origin APIs; no `cors` middleware installed). Preflight requests to API → 403.
- Framing denied everywhere.

## 9. Abuse controls
- Rate limits per 03 §2. Prefer device/session keys over IP (Indian carrier CGNAT).
- Turnstile on device registration, reports and grievances; server verifies with `remoteip` omitted (we don't store IPs).
- Push quota per masjid per IST day; Super Admin override.
- Upload rate limits per masjid (03 §3); Cloudinary credit usage monitored with alerts (DECISIONS #40).
- Follow cap 20/device; Ameen idempotent.
- Cloudflare: WAF managed rules on, rate-limit rule on `/api/*` (coarse), Bot Fight Mode evaluated for compatibility with the PWA, a documented "Under Attack" toggle in the runbook.

## 10. Data protection
- In transit: TLS 1.2+ everywhere — Cloudflare edge (TLS 1.2 minimum, HSTS), Cloudflare → origin **Full (strict)** with Origin CA certificate + Authenticated Origin Pulls, Atlas (TLS required), Cloudinary/YouTube/push (HTTPS). Redis traffic stays on the private Docker network (no published port).
- At rest: provider encryption (Atlas encryption at rest, Cloudinary storage encryption, VPS disk encryption where the provider offers it) + app-level AES-256-GCM for `admin_users.phone_enc`, `grievances.contact_enc` and legal-order documents before upload (DECISIONS #40); the VPS log archive is encrypted to an owner-held public key (random 96-bit IV per value, key id stored for rotation, key from env, never in DB).
- Secrets: only in per-process env files on the VPS (`/etc/masjid-connect/<env>/*.env`, root-owned, mode 600) and in GitHub **environment** secrets used by deploy jobs (SSH deploy key, registry token) — never in the repo, images, or logs; separate per environment; rotate VAPID? (no — rotating breaks subscriptions; protect it and back it up instead), rotate others yearly or on suspicion. `.env*` git-ignored; gitleaks in CI and pre-commit.
- Logging: allow-listed fields only; pino redaction; an error is logged only as name, scrubbed message, code and stack (`packages/api/src/log-error.ts`, inside the shared logger), because libraries hang data on their errors (ioredis: the refused command with its arguments, also the Redis password; MongoDB: the refused document), and uncaught errors and refused promises go through the same logger, also with Sentry on, whose own handler would print them raw (#232); no request/response bodies for auth/device/grievance routes; Sentry `beforeSend` scrubber (the same `scrubString` as the log, UPI IDs and quoted MongoDB documents included) + server-side data scrubbing enabled.
- Backups: Atlas Continuous Cloud Backup (point-in-time restore) in production; monthly restore drill into a scratch cluster (Phase 9 runbook). VPS: provider snapshots weekly (config only — no DB data lives on the VPS except Redis, which is reconstructible; the alert that tells a locked-out phone carries that phone's deleted push address and keys, #232: the job is removed once it is sent or has failed for good (5 tries, minutes) and dropped unsent if it waited more than 3 days for the worker; the append-only file keeps removed jobs until Redis rewrites it, from 4 MB on whenever it has doubled, a few hours; a weekly VPS snapshot or a saved broken Redis folder can hold one for as long as it exists; `docs/DECISIONS.md` #232, AN6).
- Least privilege for humans: only the owner has production access; MFA on email, GitHub, VPS provider, MongoDB Atlas, Cloudinary, Cloudflare, Sentry, domain registrar, Google Play.

## 11. Frontend security
- No secrets in bundles (CI scans `dist/` for key patterns and for env names that must not appear).
- Service worker: only same-origin, versioned caching rules; never caches admin API; validates push payload with Zod before showing; notification `data.url` must be a same-origin relative path.
- IndexedDB data validated on read (schemas versioned; migration or reset on mismatch).
- Third-party script inventory: Turnstile (app only), YouTube iframe after tap. Nothing else.
- Dependencies for the browser kept minimal (01 §4).

## 12. Infrastructure & CI/CD

### 12.1 Repository & pipeline
- `main` protected: required checks (CI), no force push, signed commits recommended.
- GitHub Actions: pinned action SHAs, `permissions: contents: read` default, `packages: write` only in the image job, secrets only in deployment **environments** (`staging`, `production`) with required reviewers for production.
- CodeQL (JS/TS), Semgrep (OWASP + custom rules: no `dangerouslySetInnerHTML`, no `systemScope` outside jobs/scripts, no `hookScope` outside hooks, no `mongodb` imports outside `packages/db`, no `$where`/`$function`, no `router.<verb>` outside `defineRoute`, no `console.log`), gitleaks, osv-scanner, `pnpm audit --prod` (fail on high/critical), **Trivy** image + config scan (fail on high/critical), `hadolint` for Dockerfiles.
- Nightly: OWASP ZAP baseline scan against staging (both origins), Lighthouse, dependency report, Trivy re-scan of deployed digests.
- Deploys (DECISIONS #27, #49): build once → push to GHCR → write a release manifest of image digests. **CI never connects to the VPS**: a systemd timer on the VPS (restricted `deploy` user) pulls and verifies new manifests and deploys by digest. A release brings no configuration: compose file and `redis.conf` come from the reviewed host layer, which keeps every version, and must match the hashes in the signed manifest (#61, #260). Owner SSH only through the self-hosted WireGuard tunnel. Production releases and DB migrations require manual approval (GitHub `production` environment).

### 12.2 VPS hardening (script in `infra/vps/`, idempotent; verified by a checklist test in Phase 0/9)
- Ubuntu LTS minimal; automatic security updates (`unattended-upgrades`) with reboot window; NTP (`chrony`/`timesyncd`) on (CERT-In).
- SSH: keys only (ed25519), `PermitRootLogin no`, `PasswordAuthentication no`, non-default admin user with sudo, `AllowUsers`, SSH reachable only from the owner's IP(s) or a WireGuard/Tailscale tunnel; `fail2ban` for sshd.
- Firewall (`ufw`/nftables): default deny incoming; 443 (and 80 for redirect) **only from Cloudflare IP ranges** (refreshed by a weekly systemd timer); SSH as above; Docker-published ports covered by the same rules (`DOCKER-USER` chain), because Docker otherwise bypasses ufw.
- Docker: daemon `live-restore`, `no-new-privileges` default, log rotation, user-namespace remapping or rootless mode where compatible; no `docker.sock` mounted into any container; no `privileged`; containers `read_only`, `cap_drop: ALL`, non-root `USER`, healthchecks, resource limits; images from GHCR pinned by digest.
- Redis: no published port, `requirepass` + ACL users per process (`rl_public` limited to `rl:pub:*`; `admin` limited to `rl:adm:*`, `chal:*`, `bull:*`; `worker` to `bull:*`, `push:*`, `alert:*`), dangerous commands disabled (`FLUSHALL`, `CONFIG`, `KEYS`, `DEBUG`), AOF on.
- Atlas: IP access list = VPS static IPs (+ CI runner only for the migrate step via a temporary entry, or run migrations from the VPS); database users per process (02 §4.3); Atlas alerts on; database auditing on (M10+) for auth failures and user/role changes.
- Origin certificate & Authenticated Origin Pulls: Caddy requires Cloudflare's client certificate on 443.
- File permissions: secrets env files 600 root; app directories owned by root, read-only to containers.
- Monitoring: disk, memory, CPU, container restart-loop, failed-task and SSH login alerts by `infra/vps/watch.sh` (T9.5, DECISIONS #229, #269). A login alert names nobody and no address; the journal does.

## 13. Incident response (implementation hooks; procedure in owner docs)
- Kill switches (Super Admin): suspend masjid, stop showing one UPI ID (★, #233), revoke admin, global "pause all push" flag, maintenance banner, global read-only mode flag (admin writes return 503 with friendly message; approved UPI changes wait — #233).
- Infrastructure switches (runbook): Cloudflare "Under Attack" mode, scale API replicas, stop `worker` (halts all pushes), rotate a process's DB password in Atlas (cuts that process off instantly).
- The live database can be compared with the release's schema without changing anything: `deploy.sh <env> --check-schema` (a changed view could show donors another UPI ID).
- Alerting → Super Admin push + email (via Sentry/uptime tool): errors and 5xx (Sentry), job failures (job monitor, #229), push success < 90 % of a day's sends (job monitor, #269), SLA timers, Atlas alerts, VPS resources and SSH logins (`watch.sh`, #229, #269).
- Forensics: audit log + request ids + 180-day logs (encrypted VPS archive, DECISIONS #40; search by date with `infra/vps/log-search.sh`) + Atlas audit/access logs.
- Data repaired in the database itself, or restored: `scripts/raise-versions.ts` before anybody uses the app again, or phones keep what they loaded meanwhile (UPI IDs too; DECISIONS #231).
- Breach → owner follows `owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md §Incident` (CERT-In 6h, DPDP Board/principals).

## 14. Security test requirements (see 10_TESTING)
- **Policy matrix tests**: every (collection × scope × operation) cell allowed + denied; state functions reject unauthorized scopes; field allow-lists reject non-allowed fields; audit/history append-only.
- **DB privilege tests** (`pnpm db:test`, local MongoDB with auth; `db:verify-roles` against staging Atlas): each MongoDB user can do exactly what 02 §4.3 allows and gets `Unauthorized` for everything else; views expose only the listed fields.
- API integration: authz matrix (each admin endpoint × {no session, other masjid admin, editor, owner, super}); IDOR attempts; CSRF (missing header/origin); NoSQL-injection payloads (`{"$ne":…}`, `a[$gt]=`, `$where`) on every endpoint via fast-check; rate limits; invite reuse/expiry; challenge reuse; counter regression; step-up enforcement; payment state machine incl. hold period; quota enforcement; validation fuzzing (fast-check) on all schemas; forbidden-env boot assertion per process.
- E2E: CSP violations = test failure (listen to `securitypolicyviolation`); no mixed content; cookies flags asserted.
- Infra: VPS hardening checklist script output attached to Phase 0 and Phase 9 reports (open ports from outside = only 443/80 via Cloudflare; direct-to-origin request without Cloudflare client cert rejected); Trivy clean.
- Scans: ZAP baseline clean of medium+; headers A+.
