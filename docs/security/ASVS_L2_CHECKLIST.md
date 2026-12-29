# OWASP ASVS 5.0 — Level 2 checklist (Masjid Connect)

> PHASE_09 T9.1. Baseline from `docs/04_SECURITY.md`: ASVS 5.0 **Level 2** for the whole system, Level 3 controls for
> authentication, sessions and the UPI change-lock. Walked by Claude Code on 14 Dec 2026 (branch `feat/phase-09`).
> Grouped per ASVS chapter and requirement area. The requirement-by-requirement pass happens together with the
> independent penetration test (owner task **O42**). Its findings are added here.
>
> **Status key:** ✅ met (evidence linked) · ⏳ met in code, the proof needs production or the owner (see §18) ·
> ➖ not applicable (reason given) · ❗ open (tracked).

## Summary

| Chapter | Status | Open items |
|---|---|---|
| V1 Encoding & sanitization | ✅ | – |
| V2 Validation & business logic | ✅ | – |
| V3 Web frontend security | ✅ / ⏳ | Header grades on production origins (§18), F72 iframe sandbox (owner device check) |
| V4 API & web service | ✅ | – |
| V5 File handling | ✅ | – |
| V6 Authentication | ✅ | Second Super Admin passkey (O41) |
| V7 Session management | ✅ | – |
| V8 Authorization | ✅ / ⏳ | `--verify-roles` on production Atlas (T9.6), O60 on staging |
| V9 Self-contained tokens | ➖ | No JWT/self-contained tokens issued (VAPID JWTs are outbound only) |
| V10 OAuth & OIDC | ✅ | Google sign-in for masjid admins since #199 (17 Dec 2026); Super Admin passkey only |
| V11 Cryptography | ✅ | – |
| V12 Secure communication | ✅ / ⏳ | Full (strict) + origin pulls on production (T9.6) |
| V13 Configuration | ✅ / ⏳ | `check.sh` on production, secrets-rotation dry run (§18) |
| V14 Data protection | ✅ | – |
| V15 Secure coding & architecture | ✅ | Moderate build-time advisories accepted (#190) |
| V16 Logging & error handling | ✅ / ⏳ | Sentry project + alert rule (O6, O52) |
| V17 WebRTC | ➖ | No WebRTC |

---

## V1 Encoding and sanitization
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Output encoding / no injection into HTML | ✅ | No user HTML anywhere: React escaping, `white-space: pre-line`, and ESLint/Semgrep ban `dangerouslySetInnerHTML`, so no path renders HTML strings | 04 §6; `packages/config` lint rules; the e2e CSP listener |
| Injection into queries (NoSQL) | ✅ | Express `query parser: 'simple'`; `$`/`.` keys refused anywhere in input (`UNSAFE_INPUT`); strict Zod objects into primitives; static pipelines; no `$where`/`$function` (Semgrep) | `packages/api/test/app.test.ts`, `define-route-mini.test.ts`, `packages/api/src/http/unsafe-keys.ts` |
| URL building (UPI, YouTube, push, share) | ✅ | Every outbound URL is rebuilt from validated parts (UPI `pa`/`pn`, YouTube id + seconds), never echoed | `packages/domain/test/upi.test.ts`, `youtube.test.ts` (property-based) |
| Linkify / external links | ✅ / ❗ | Post text is shown as plain text (no auto-linking found in the code). The only external links are ones the app builds itself (WhatsApp, YouTube, UPI), with `noopener`. The "You are leaving the app" interstitial of 04 §6 is needed only if auto-linking is ever added; the pen test (O42) confirms no other link path exists | `packages/ui/test/ilm-contact-card.test.tsx` |

## V2 Validation and business logic
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Input validation on every route | ✅ | `defineRoute()` only (lint `mc/no-raw-routes`), strict schemas from `packages/shared`, NFC + control-character rules, response schemas strip undeclared fields | `packages/api/src/http/define-route.ts`, contracts tests in `packages/shared` |
| Business limits | ✅ | Follow cap 20, push quota per IST day, 100 needy people, one open UPI request per masjid (partial unique index), upload limits | db `payment.int`, `beneficiaries.int`, `push.int`; api `notification-routes.int` |
| Anti-automation | ✅ | Rate limits per device/session/credential plus coarse IP buckets. **Default per-IP, per-route limit on every route (#185)**. Turnstile on device registration, reports, grievances | `packages/api/test/rate-limit.test.ts`, `turnstile.test.ts`, `report-routes.int`, `grievance-routes.int` |
| Business-logic flows (UPI change-lock R1) | ✅ L3 | Request (owners only) → step-up approval → ≥ 24 h hold → worker activation. **Live details only the worker writes (#188)**. Every owner alerted. Removal or revocation closes the request | db `payment.int` (forged active profile never shown, mc_admin `Unauthorized`), api `payment-routes.int` |

## V3 Web frontend security
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| CSP, Trusted Types, no inline script | ✅ | 04 §7 policy from Caddy + `helmet`. e2e fails on any `securitypolicyviolation` | `packages/config/src/playwright/fixtures.ts`, Caddyfile tests `infra/caddy/test` |
| Other headers (HSTS, XFO, CORP/COOP, Permissions-Policy, nosniff) | ⏳ | Set on every origin. Checked in CI on the built stack; checked every night on staging too (red from 23 Oct to 24 Dec 2026, F104; green since 26 Dec). A+ grades on **production** origins and HSTS `preload` wait for T9.6 (#29) | `.github/workflows` nightly; §18 |
| Cookies | ✅ | `__Host-mc_sess`, `Secure; HttpOnly; SameSite=Strict; Path=/` | `packages/api/test/admin-auth.int.test.ts`, `auth-units.test.ts` |
| CSRF | ✅ | SameSite=Strict + `Origin` check + `X-MC-CSRF` on every unsafe admin request; preflight → 403; no CORS | `admin-auth.int`, `app.test.ts` |
| Third-party content | ✅ / ❗ | Turnstile (app only), YouTube iframe after tap (facade). `sandbox` on the bayan iframe waits for a real-device playback check (**F72**, owner device pass #183) | `e2e/app/bayans.spec.ts` |
| Service worker / push payload | ✅ | Same-origin rules; push payload Zod-validated; notification URL same-origin relative | `packages/shared/src/contracts/push.test.ts`, app SW tests |

## V4 API and web service
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Content types, methods, sizes | ✅ | JSON only (multipart only on declared upload routes → else 415), body limits, strict routing | `app.test.ts`, `admin-masjid.int` (413/415) |
| Errors | ✅ | RFC 9457 problem+json, no stack traces or database errors, uniform 404s | `packages/api/test/app.test.ts`, every `*-routes.int` 404 check |
| GraphQL / WebSocket | ➖ | Not used | – |

## V5 File handling
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Upload validation | ✅ | Magic bytes (never name or type), 10 MB / 25 MB, 40 MP checked before decoding, one re-encoded master, metadata stripped, polyglots neutralised | `packages/api/test/media.test.ts`, `audio.test.ts` |
| **QR codes in photos (R1)** | ✅ | Every admin photo and bayan thumbnail is checked with zxing-wasm. Any QR → 422 `IMAGE_CONTAINS_QR` (#193) | `media.test.ts` (QR in JPEG/PNG refused), `admin-masjid.int` |
| Serving | ✅ | User files only from `media.<domain>` via Cloudinary named transformations. Legal documents encrypted (AES-GCM, bound to the order) as `authenticated` raw files | `private-files.test.ts`, `legal-order-routes.int`; staging check O54 |

## V6 Authentication (Level 3 controls)
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Passkeys (WebAuthn) | ✅ L3 | `userVerification: required`, discoverable, exact origin + RP ID, ES256/RS256, attestation none | `packages/api/test/webauthn.test.ts`, `admin-passkeys.int` |
| Challenges & replay | ✅ | 32 random bytes, Redis 5 min TTL, `GETDEL` single use, bound to purpose; sign-counter regression → credential revoked + Super Admin alert | `admin-passkeys.int`, `auth-units.test.ts`, db `auth-state.int` |
| E-mail codes (#199, masjid admins only) | ✅ | 6 digits, 10 min, 5 tries, single use, stored hashed and bound to purpose; limits per address, IP and session; a new-login mail; the Super Admin is refused | `packages/api/test/admin-email.int.test.ts`, db `email-auth.int` |
| Enumeration | ✅ | Login endpoints never reveal whether an admin exists | `admin-auth.int` |
| Recovery & invites | ✅ | Single-use invites, 72 h, hashed with a pepper, purpose-bound, one open invite per admin, recovery by the Super Admin only | db `auth-state.int`, api `super-routes.int` |
| Super Admin hardening | ✅ / ⏳ | Step-up for ★ actions, idle 30 min / absolute 12 h, alerts on new passkeys. **Second passkey on another device: O41** | `super-routes.int`; owner O41 |

## V7 Session management
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Token & storage | ✅ | 32 random bytes; DB stores `SHA-256(token‖pepper)`; rotation on login and step-up | `auth-units.test.ts`, db `auth-state.int` |
| Lifetimes & revocation | ✅ | Admin idle 7 d / absolute 30 d; Super Admin 30 min / 12 h; logout and passkey revocation end sessions **and their alert subscriptions** (F65) | `admin-auth.int`, `notification-routes.int` |
| Devices (musallis) | ✅ | Bearer secret in IndexedDB (never localStorage), low privilege, deletable | app device tests |

## V8 Authorization
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Four layers (#20) | ✅ | API service checks → policy layer (tenant filters, hidden fields, write allow-lists) → MongoDB users with least-privilege custom roles + views → matrix and privilege tests | db `policy.int` (49 namespaces × 6 scopes × 4 operations), `privileges.int`, `tenant isolation` |
| IDOR | ✅ | Ids from the URL re-resolved under the caller's scope. Other tenants get the same 404 as unknown ids | every `*-routes.int` "another masjid's admin gets 404" |
| Field-level | ✅ | Admins can't change quotas, status, verification, counters, versions (allow-lists). Private fields (`private_enc`, `phone_enc`) are hidden from every generic read. Repositories read only through `scoped()` (**lint `mc/db-repos`, #189**) | `policy.int`, `packages/config/test/lint-rules.test.ts` |
| Credential split per process | ⏳ | Boot assertions refuse forbidden env per process. Staging `--verify-roles` all PASS after the last role change (O68, 19 Dec 2026). Left: production (O105) | `docs/reports/evidence/PHASE_08_O59_verify-roles_2026-12-14.txt` |

## V9 Self-contained tokens — ➖
No JWT or other self-contained token is issued or accepted. The only JWT is the outbound VAPID `Authorization` the
worker signs for push services.

## V10 OAuth and OIDC
Corrected 24 Dec 2026: written before masjid admins could sign in with Google (#199). We are an OAuth client only, never a server.

| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Flow | ✅ | Authorization code with PKCE S256, `state` and `nonce`, kept in Redis for 10 min and used once; bound to the browser by a `Secure; HttpOnly; SameSite=Lax` cookie; fixed redirect address; `iss` checked | `packages/api/test/admin-google.int.test.ts` |
| ID token | ✅ | Comes straight from Google's token endpoint over TLS; `iss`, `aud`, `exp`, `nonce` and `email_verified` checked; an address Google is not in charge of is refused. The signature is not checked (allowed for a token from that endpoint, #199) | the same, "a forged or broken callback signs nobody in" |
| Who may use it | ✅ | Only active masjid admins with that verified address; never the Super Admin | the same |

## V11 Cryptography
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Algorithms & randomness | ✅ | AES-256-GCM, random 96-bit IV per value, key ids for rotation, `crypto.randomBytes` only | `packages/api/test/field-crypto.test.ts` (fast-check) |
| Binding (AAD) | ✅ | Field ciphertexts bound to field **and record** (needy person — #189); files bound to purpose and owner; grievance contacts sealed with RSA-OAEP 4096-bit (private key only in api-admin, O53) | `field-crypto.test.ts`, `beneficiary-routes.int` (swap refused), `seal.test.ts` |
| Keys | ✅ | Only in per-process env files (600 root). VAPID backed up (O37). Grievance private key in the owner's password manager (O53) | 04 §10; `check.sh` |

## V12 Secure communication
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| TLS everywhere | ✅ / ⏳ | Cloudflare edge TLS ≥ 1.2 + HSTS; origin Full (strict) + Authenticated Origin Pulls (staging verified); Atlas TLS required. Production setup and HSTS preload in T9.6 | `infra/vps/check.sh` output (staging) |
| Outbound requests | ✅ | Fixed hosts only; push endpoints allow-listed; no redirects followed; 5–10 s timeouts | `push.test.ts` (shared), `push-sender.test.ts` |

## V13 Configuration
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Secrets | ✅ | Never in repo, images or logs. gitleaks in pre-commit and CI. CI greps built bundles | lefthook config, CI `secrets` job |
| Hardening | ⏳ | `check.sh` (106+ checks) PASS on staging. Production run in T9.6 | `docs/reports/evidence/PHASE_01_T1.12_check-sh_2026-10-22.txt` |
| Containers | ✅ | Non-root, `read_only`, `cap_drop: ALL`, `no-new-privileges`, no `docker.sock`, digests pinned, Trivy fails on high/critical | `infra/compose/docker-compose.vps.yml`, `check.sh`, CI Trivy |
| Secret rotation | ⏳ | Rotation of DB user passwords exercised for real on staging (O36 / O43 / O59 — `atlas-users.sh` rotates all four with zero data loss). The runbook is written ([KEY_ROTATION](../runbooks/KEY_ROTATION.md)). Left: the Redis dry run on staging | O91 |

## V14 Data protection
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Minimisation | ✅ | Musallis have no accounts, no IP storage, location stays on the device | `packages/api/test/no-device-location.test.ts`, 05 §1 |
| Sensitive data in logs | ✅ | Allow-listed log fields, redaction, no bodies of auth/device/grievance routes, keys hashed in Redis | `log-hygiene.int`, `rate-limit.ts` (hashed keys) |
| Retention | ✅ | `retention` job covers every row of 02 §6 | `retention-job.int` |

## V15 Secure coding and architecture
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Dependencies | ✅ | Exact pins, 3-day release age, `trustPolicy: no-downgrade`, install-script allow-list, Renovate. `pnpm audit --prod` 0 critical / 0 high (14 Dec 2026, #190). 5 moderates are build-time only and accepted | DECISIONS #190 |
| Architecture boundaries | ✅ | `mongodb` only in `packages/db`; `systemScope` only in jobs/scripts; lint + Semgrep enforce | `packages/config/test/lint-rules.test.ts` |
| Concurrency / jobs | ✅ | Job deadlines abort their runs (#186). Retries honour `Retry-After` (#187). Idempotent ledgers | `job-runtime.test.ts`, `push-pipeline.int` |

## V16 Security logging and error handling
| Area | Status | How it is met | Evidence |
|---|---|---|---|
| Audit log | ✅ | Append-only for the admin API; every ★ action, payment step, moderation, legal order and private-data view audited | db `audit-allowlist.test.ts`, api `audit-actions.test.ts` |
| Retention of logs (CERT-In) | ✅ | Encrypted daily archive kept 200 days (log-archive key O3) | `check.sh`, DECISIONS #40 |
| Error monitoring & alerting | ⏳ | Sentry scrubbers in code. **Sentry project + e-mail rule: O6, O52.** Uptime and resource alerts in T9.5 | owner O6/O52; T9.5 |

## V17 WebRTC — ➖
Not used.

---

## 18. What still needs production or the owner (T9.1 rows that cannot be closed on staging today)

| Item (from PHASE_09 T9.1) | Who / when | Tracked |
|---|---|---|
| ZAP **full** scan and the abuse tests on staging, logged in. Both ran on the **local** stack on 24 Dec 2026 ([results](ABUSE_TESTS.md)) | Claude Code, after O83 and the owner's go (O107) | T9.1, O107 |
| securityheaders.com + Mozilla Observatory **A+ on all production origins** | owner with Claude Code (O105); staging has A+ in both (Observatory 135 on 20 Oct 2026; it is on developer.mozilla.org now) | T9.6 |
| `infra/vps/check.sh` all PASS on **production** | owner runs, Claude Code reviews (T9.6) | T9.6 |
| `db:verify-roles` green on **production** Atlas; Atlas IP access list = production VPS only | owner (T9.6) | T9.6 |
| Secrets-rotation dry run incl. one Redis ACL password with zero downtime (documented) | Claude Code writes the runbook (T9.5); owner runs it on staging | T9.5 |
| MFA on every owner account (email, GitHub, VPS provider, Atlas, Cloudinary, Cloudflare, Sentry, registrar, Play) | owner — O109 (and `owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md` A3) | O109 |
| Independent penetration test, findings fixed | owner hires (O42), Claude Code fixes | O42 |
| F72 — `sandbox` on the bayan iframe | owner real-device playback check with it switched on (O108) | F72, O108 |
| F76 — automated staging takedown purge check | needs a staging-only Super Admin check account | F76 |

**Sign-off (T9.1 acceptance, still open — #247):** every finding above is fixed or accepted in DECISIONS (#184 – #193, #247). The owner signs off
the accepted ones (#190 moderates, the §18 production items) in the T9.9 launch checklist.
