# Abuse tests (PHASE_09 T9.1)

> The attacks PHASE_09 T9.1 names, what stops each one, and where that is proven. **Automated** = runs in CI on every
> change. **Manual** = run by hand or by a script against a running stack. Done on the **local** stack on 24 Dec 2026
> (results below); on staging only after the owner's go (O107), and by the independent penetration tester (O42). Steps
> assume no knowledge of the code. Written 14 Dec 2026.

| # | Attack | What stops it | Automated proof | Manual check (staging / pen test) | Status |
|---|---|---|---|---|---|
| A1 | **IDOR on every admin route** (another masjid's ids in the URL or body) | Ids re-resolved under the session's scope; policy-layer tenant filter; same 404 as unknown ids | `tenant-isolation.int.test.ts` (24 Dec 2026): all 59 masjid routes from the route definitions, foreign masjid, foreign row id, foreign file in a body, every Super Admin route as a masjid admin; a new route without a case fails. Until then chanda, campaigns, payments and others had no such test on the route level, only below it: db `policy.int` | As admin of masjid A, replay each admin request from the HAR with masjid B's ids → 404 only | ✅ automated |
| A2 | **Replaying passkey responses** | Challenge single-use (`GETDEL`, 5 min), bound to purpose; sign-counter regression revokes the credential and alerts | `admin-passkeys.int`, `auth-units.test.ts`, db `auth-state.int` | Capture a `/login/verify` body, send it twice → second 401 | ✅ automated |
| A3 | **Cookie tampering** (flip bits, other user's cookie, missing flags) | Token hashed with a pepper, compared server-side; `__Host-` prefix, `HttpOnly; Secure; SameSite=Strict` | `admin-auth.int` (flags, unknown token 401), `auth-units.test.ts` | Edit `__Host-mc_sess` in DevTools → 401, the app asks to log in | ✅ automated |
| A4 | **Oversize payloads** | JSON body limit, upload limits (10 MB images, 25 MB audio, 40 MP), string max lengths | `app.test.ts`, `upload.test.ts` (broken bodies), `admin-masjid.int` (413), `media.test.ts` (decompression bomb) | `curl` a 20 MB JSON body → 413 | ✅ automated |
| A5 | **NoSQL operator injection** in bodies, queries, headers (`{"$ne":…}`, `a[$gt]=`, `$where`) | `query parser: 'simple'`; `$`/`.` keys → 400 `UNSAFE_INPUT`; strict schemas; static pipelines | `app.test.ts`, `define-route-mini.test.ts`; Semgrep rules | Send `?code[$ne]=x` and `{"vpa":{"$gt":""}}` → 400 | ✅ automated |
| A6 | **Rate-limit bypass with rotating device ids** | Device buckets paired with IP buckets (IPv6 /64 + /48 wide); Turnstile on registration; **default per-IP, per-route limit on every route (#185)** | `rate-limit.test.ts` (rotation inside a /64, per-route default) | Register 400 devices from one IP in an hour → 429 after 300 | ✅ automated |
| A7 | **QR code injection** (scanning a malicious QR in the app) | Only `https://app.<domain>/m/<code>` or a bare 8-char code accepted; anything else "not a Masjid Connect code", no navigation | `packages/domain/test/follow-code.test.ts`; `e2e/app/scan.scan.spec.ts` | Scan a QR with `javascript:` / another host → refused | ✅ automated |
| A8 | **UPI URI injection** (`pa`/`pn` with `&`, newlines, extra params; QR images in photos) | UPI links built from validated parts only; admin QR scan accepts `upi://pay` and extracts `pa`/`pn`; **photos with any QR refused (#193)** | `packages/domain/test/upi.test.ts` (round-trip, property-based), `media.test.ts`, `admin-masjid.int` | Save payee `A&pa=evil@x` → stored cleaned / refused; upload a photo with a UPI QR → "This photo shows a QR code" | ✅ automated |
| A9 | **Push endpoint SSRF** (subscription endpoint pointing at internal hosts) | https + host allow-list (FCM, APNs, Mozilla, WNS) on subscribe **and** again before every send; no redirects | `packages/shared/src/contracts/push.test.ts`, `push-sender.test.ts` | `PUT /devices/me/push` with `https://169.254.169.254/…` → 400 | ✅ automated |
| A10 | **Webhook replay** | No inbound webhooks in v1 (`hookScope` reserved, unused) | lint rule bans `hookScope` outside `hooks/` | – | ➖ n/a |
| A11 | **CSP bypass attempts** (inline script, foreign script, `javascript:` URLs, framing) | Strict CSP + Trusted Types, no `unsafe-inline`, `frame-ancestors 'none'`, Cloudflare script injection off | e2e fixture fails on any `securitypolicyviolation`; `infra/caddy/test` | Inject `<img onerror>` text in a notice → shown as text; try to frame the app → refused | ✅ automated |
| A12 | **Direct-to-origin requests** bypassing Cloudflare | Firewall admits only Cloudflare ranges on 80/443; Caddy requires Cloudflare's client certificate (Authenticated Origin Pulls) | `infra/vps/check.sh` (from outside: only 443/80 via Cloudflare; no client cert → rejected) | `curl --resolve app-staging…:443:<VPS IP>` → refused | ✅ staging · ⏳ production (T9.6) |
| A13 | **Reaching Redis / MongoDB from outside** | Redis has no published port, password + per-process ACL; Atlas IP list = VPS only; per-process DB users | `check.sh` (ports); db `privileges.int`; api `redis-isolation.int`, db `mongo-isolation.int` | `nc <VPS IP> 6379` → no answer; Atlas from another IP → "bad auth" | ✅ staging · ⏳ production (T9.6) |
| A14 | **Container escape surface** | Non-root, `read_only`, `cap_drop: ALL`, `no-new-privileges`, no `docker.sock`, no `privileged`, limits, digests pinned | `check.sh`; Trivy config scan in CI; hadolint | `docker inspect` each container: user ≠ 0, ReadonlyRootfs true, CapDrop ALL | ✅ staging |
| A15 | **Swapping live UPI details from a compromised api-admin** | Donors read only `payment_live`, which only the worker writes; mc_admin `Unauthorized` (#188) | db `payment.int` "a profile set active by the admin database user … never reaches donors" | – (database-level; covered by `--verify-roles` after O60) | ✅ automated |
| A16 | **Moving an encrypted private field to another record** | AES-GCM associated data names the field and the person (#189) | `beneficiary-routes.int` "copied onto another person, it does not decrypt" | – | ✅ automated |
| A17 | **Push spam / quota abuse** | Quota per masjid per IST day; only the worker holds the VAPID key; queues not reachable over HTTP; kill switch | `notification-routes.int`, `push-pipeline.int` (pause), `kill-switches.int` | Publish 9 notifying notices in a day → the 9th is refused (409); without "Notify followers" it goes out | ✅ automated |

## Manual column: results

**24 Dec 2026, local stack** (shipped server image and Caddyfile, a scratch database with 1,000 test masjids, HTTP requests and a real Chromium). No Cloudflare, no real server, no Atlas.

| # | What was sent | Result |
|---|---|---|
| A1 | 53 recorded requests of a masjid admin on another masjid's path; 34 Super Admin requests as a masjid admin | 53 × 404 `MASJID_NOT_FOUND`; 34 × 403 |
| A2 | A real passkey login in the browser, then the same `/login/verify` body again | first 204, then 401 `PASSKEY_FAILED` |
| A3 | Cookie with one character changed; without `__Host-`; a write without `Origin` and CSRF header; a write from another origin | 401, 401, 403, 403 |
| A4 | 20 MB of JSON to each API; an upload that stops before its end (sent by ZAP) | 413 both times; **the upload ended the admin API (MEDIUM).** 5bda974b fixed it only in part; the security review of 24 Dec found a second way, closed the same day (#247). Not on staging before the next deploy |
| A5 | `[$ne]`, `[$gt]`, `$where` in queries; `{"$gt":""}`, `{"$where":…}` and a key with a dot in bodies | 7 × 400 |
| A6 | 310 device registrations and 35 code look-ups from one address | 429 after 300 and after 30 |
| A7 | – | not repeated by hand: a camera is needed; the browser test covers the refusal |
| A8 | UPI IDs with `&pa=`, a line break, a whole `upi://` link; a payee name `A&pa=evil@x`; a photo with a UPI QR code | IDs: 400. The name is **kept as plain text** and escaped in the link (`upi.test.ts`), and the Super Admin sees it before approving. Photo: 422 `IMAGE_CONTAINS_QR` |
| A9 | Push addresses on internal hosts, look-alike hosts, `http`, another port; the same for map short links | 7 × 400; 5 × "not a short link" |
| A11 | `<img onerror>` and `<script>` in a notice, opened in the app; both apps in a frame | shown as text, no dialog, no image element; framing refused by both |
| A12 – A14 | – | need the server: staging was checked with `check.sh` (Oct 2026), production in T9.6 |
| A15, A16 | – | no manual step |
| A17 | 10 notices with "Notify followers" in a day, quota 8 | 8 queued, the 9th and 10th refused with 409 `NOTIFY_QUOTA_EXCEEDED` |

## OWASP ZAP full scan, logged in: results

**24 Dec 2026, local stack**, ZAP 2.17.0 (the image the nightly run uses). Three scans with real sessions, each started from 22 to 61 recorded requests of that role (nearly all valid) and the API description (`openapi.json`): 146,000 attack requests, all 49 to 50 rules ran to the end.
Reports: [evidence](../reports/evidence/PHASE_09_T9.1_zap_local_2026-12-24/).

| Role | Attack requests | ZAP says | After looking |
|---|---|---|---|
| Phone (400 test devices) | 14,006 | 1 High (low confidence), 1 Medium, 2 Low | High: **false alarm.** "Path traversal" in `privacyVersion`: the value is a short text in the database, no file is ever read with it. Medium: the header of the link previews did not name `base-uri` and `form-action`: **fixed** 5539114a |
| Masjid admin, owner | 84,280 | 3 Low | see below |
| Super Admin, step-up open | 47,668 | 1 High (low confidence), 3 Low | High: **false alarm.** The audit log's CSV holds what was typed. It is a download (`attachment`, `nosniff`), never shown as a page, and formulas are disarmed (`csv.ts`) |

- Low, both apps: `robots.txt` had no HSTS and no `nosniff`: **fixed** 56265756. Low: HTML in JSON answers: harmless, the apps show it as text (A11).
- **What ZAP did not report, but the logs of the APIs showed:** the broken upload (MEDIUM, above; the scan showed one of its two ways, the security review the other), and a search with a NUL character that answered 500 (LOW, **fixed** 5539114a). The logs of the final scans show no other error, and no restart.
- The fixes are covered by tests; the scan itself was not repeated after them.
- **Left out on purpose:** routes that call another company (Turnstile: device registration, complaint, report; map links), and routes that would have ended the scan's own login or stopped the stack (logout, revoke, lock, delete or suspend the masjid, read-only mode, push pause, purge).
  Most of the file and video uploads were refused by our own limit (30 an hour per masjid). Values inside the path were tried only in a first, unfinished run (no alert). The rule for scripts in the page (DOM XSS, needs many browsers) did not fit in this PC's memory.

**To repeat it:** the three ZAP plans are beside the reports (`*.plan.json`, run with `zap.sh -cmd -autorun`). Each needs three files that hold logins and are therefore not in the repository: `<role>.har` (requests recorded with test logins),
`<role>.openapi.json` (the description, only the routes of that role), and `<role>.js` (a ZAP "httpsender" script that puts a fresh test device or session on every request; take many, because the limits count per device and login).

**Open:** the same on staging (O107), and the penetration test (O42). Results and dates are added here.
