# My pending tasks (owner)

> Things only I can do. Tick them as I go and tell Claude Code "O<n> done".
> The same list is kept in `docs/PROGRESS.md` → "Waiting for the owner".
> Last updated: 29 Dec 2026. Setup tasks I do now, one by one. Checks, testing and reviews come in one pass after Phase 9 (my rule, DECISIONS #183).
>
> **What first:**
> 1. **Now** (staging runs the new version since 25 Dec, about 14:10): the last command of O83 (`--check-schema`), then **O74**.
> 2. **Start early, others need days or weeks:** O55 (lawyer), O31 and O32 (translators, scholar), O97 (Google checks your ID).
> 3. **Decide, a few minutes each:** O79, O40, O94, O107, O111 (with the lawyer). For O104: one e-mail to Cloudinary.
> 4. **Setup:** O109 (two-step login on your accounts), O6 and O52, O8, O84, O89, O87, O90, O91, O41.
> 5. **The live app:** O105, when O55, O6 and O104 are done. What is still missing for the pilot: [launch checklist](../docs/LAUNCH_CHECKLIST.md).
>
> **Safety rules for every step:** never paste a private key or password into chat or send one to anyone.
> Public keys (they start with `ssh-ed25519`, `age1…` or a WireGuard *public* key) are fine to share.

## Done

- [x] **O1** — Release-signing key + GitHub `staging` environment (15 Oct 2026)
- [x] **O4** — Showcase on staging: **yes** (15 Oct 2026)
- [x] **O5** — Web font: **keep as is** (15 Oct 2026). I'll judge the opening smoothness on the Poco F7 during O7.
- [x] **Server scripts** installed from the tested commit `9f664d3` (`provision.sh host`, fingerprint checked) (16 Oct 2026)
- [x] **O2** — WireGuard tunnel (`masjid-server` on my PC) + public SSH closed. To reach the server: activate the tunnel, then `ssh talha@10.66.0.1` (16 Oct 2026)
- [x] **First staging deploy**, reboot test, Cloudflare analytics off (16 Oct 2026)
- [x] **Phase 00 accepted** by me (16 Oct 2026) — the remaining review items are finished alongside Phase 01 (DECISIONS #62)
- [x] **F10 / DECISIONS #60** — MongoDB for staging: **Atlas M0 Free** (Mumbai); production M10 is decided in Phase 9
- [x] **Staging only from `main`** — GitHub → Environments → staging → deployment branch `main` (16 Oct 2026)
- [x] **Cloudflare Web Analytics** auto-injection disabled (16 Oct 2026)
- [x] **Atlas** — project `mc-staging`, free cluster in Mumbai, network access = server IP only; `atlas-users.sh staging` created the 4 database users; temporary service account and the wizard's user deleted (16 Oct 2026)
- [x] **Server scripts** updated to `a33610e` (16 Oct 2026)
- [x] **O7 (most of it)** — phone checks passed on iPhone + Poco F7, incl. the update prompt (0.12) and rollback (0.14) (16 Oct 2026)
- [x] **O3** — Log-archive key: created on my PC (`Documents\masjid-logs.key`, backed up), public key on the server; hourly archive runs (16 Oct 2026)
- [x] **A7 — Push**: standing permission to commit + push given to Claude Code (19 Oct 2026); 38 commits pushed to `main`
- [x] **O14 — DECISIONS #70**: "do the best one" → option A (Super Admin created by a one-off api-admin container) (19 Oct 2026)
- [x] **O13** — passkey library `@simplewebauthn/server` 14.0.3 installed (20 Oct 2026)
- [x] **O6 part 0.17** — production: "Allow administrators to bypass" unticked (20 Oct 2026)
- [x] **O11** — GitHub variables `STAGING_APP_URL` / `STAGING_ADMIN_URL` (20 Oct 2026)
- [x] **O10** — Cloudflare Browser Cache TTL → Respect Existing Headers (20 Oct 2026)
- [x] **O15** — Cloudflare Network Error Logging checked (20 Oct 2026)
- [x] **O8 (Turnstile part)** — widget created; site key `0x4AAAAAAFch5ViHreqwA9Mu` given to Claude Code, secret in my password manager (20 Oct 2026)
- [x] **O9** — latency test sent (20 Oct 2026)
- [x] **O18** — Hostinger automatic backups: weekly, on (20 Oct 2026)
- [x] **O19 + F17** — screen readers and iPhone swipe-back checked: working fine (20 Oct 2026)
- [x] **O12** — Super Admin passkey on staging created with my phone (22 Oct 2026)
- [x] **O20** — database privilege check on staging: 17/17 PASS (20 Oct 2026)
- [x] **O36** — Atlas roles updated for Ruqyah + Ilm contacts, server scripts updated to `aea4aba`, database passwords rotated, staging restarted; privilege check shows only the expected "extra" lines until Phase 03 is deployed (6 Nov 2026)
- [x] **O25 (keys part)** — two Cloudinary API keys made and put into the staging env files; media settings added with `make-env.sh --force` (6 Nov 2026)
- [x] **O23** — Cloudflare cache rules fixed: leading space removed from the app rule's path; admin rule → Bypass cache; app API now MISS → HIT (15 Dec 2026)
- [x] **O53** — Grievance sealing key pair `g1` on staging: public key only in `api-public.env`, private key only in `api-admin.env`, backup in my password manager; staging restarted, `/health` ok on both APIs (15 Dec 2026). Production: same steps later
- [x] **O17** — server scripts updated to `2719f01`, edge networks recreated, `check.sh` 106 PASS · 0 FAIL; staging back with the database connected (20 Oct 2026)

---

## Still to do

> **Owner rule (13 Dec 2026, DECISIONS #183):** two lists.
> **A — Setup** = accounts, keys, server env files, GitHub, Cloudflare, Cloudinary, Sentry, Atlas. I do these **now**,
> one by one, in this order. **B — Checks, testing and reviews** = "does each module work", real-phone checks, usability,
> translations, legal review, pen test. They move to **one verification pass after Phase 9 / post-launch**; Claude Code
> doesn't ask for them before then. Tell Claude Code "O<n> done" and it checks.

### ★ 0 — Right after the next staging update

| # | What | Time |
|---|---|---|
| O83 | **Server scripts update: ✅ done 25 Dec 2026** (120 PASS, 0 FAIL). **Left, can be done now:** on the server `sudo /usr/local/lib/masjid-connect/deploy.sh staging --check-schema`, and send the last lines | 2 min |
| O74 | **Quick look on staging after the deploy (about 10 min, on your phone):** ① a masjid photo and a notice photo look sharp in the musalli app; ② a voice note plays: record a short one in the admin app first (this was O71); ③ Super Admin → Add masjid → paste a `maps.app.goo.gl` link → the location is read; ④ open a notification → the unread number goes down; ⑤ admin → Hadith/Ayah → **Only a voice note** → publish without a title; ⑥ the library is small now (40 ayat, 50 hadith — your 20 Dec request): search "2:255", "surah 112", a word in Urdu. Nothing to set up: migration 0032 and the search-text refresh run by themselves, with no new Atlas role. | 10 min |
| O73 | **Decide the adhkar source** (DECISIONS #215): get written permission for *Hisn al-Muslim* from binwahaf.com, IslamHouse / Rowwad, or the hisnmuslim.com operator (recommended); **or** send a scholar-checked adhkar spreadsheet; **or** tell Claude Code to move the paragraph-long "adhkar" into hadith for now (the Adhkar screen would then be empty). Claude Code may not write adhkar itself. | your call |
| O114 | **Server scripts update for F102, F87 + F89** ([step by step](#o114--step-by-step-server-scripts-update-about-10-min)): the live app's emergency commands no longer depend on what staging has, and old versions no longer fill the disk. New alerts: the server is too busy, and somebody logged in to it. Staging also updates without it, so there is no hurry; it must be done **before the public launch** | 10 min |
| O115 | **Look for UPI IDs in old texts, once** (after the next staging update; on the live app once more before the launch): copy one block on the server and send the last lines. Steps: [UPI_FRAUD.md, last part](../docs/runbooks/UPI_FRAUD.md#once-before-the-launch-look-for-upi-ids-in-old-texts) | 10 min |

### ★ 1 — Left over from the demo, on staging

| # | What | Time |
|---|---|---|
| O72 | **Clear the red banner before the demo**: Super Admin → Settings → **Incident banner** — it says "Assalamualaikum" in all 4 languages and shows as a red warning on every musalli Home. Empty all 4 fields → Save. (Only for outages.) | 1 min |
| O33 | **Not done yet (staging still shows "NOT SET", checked 19 Dec 15:40)** — **Grievance Officer details**: name, email and address in Super Admin → Settings (the app hides the contact link while the "NOT SET" placeholders are there) | 5 min |
| O45 | **Open the admin app once on each phone that should get alerts.** This links the phone to the new alert setup (F65) | 1 min |
| O113 | **Help number for the masjid admins** (possible now): Super Admin → Settings → "Support WhatsApp number" → Save; the app may ask for your screen lock. It then shows on the login screen and in the quick-start guide (DECISIONS #257). **Everybody who opens the login page can read it**, so take a number for this purpose, not a private one. If a number is already saved there, check that you want it to be public, and look once on staging whether it shows on the login screen (a number without a correct country code is only left out there: then type it again). For the live app: the same later | 2 min |

**Done 19 Dec 2026:** ✅ O70 (strict transformations ON — ad-hoc sizes 401, named sizes 200, checked 20:50) · ✅ O62 · O61 · O48 Part 2 (SMTP + Google in api-admin.env, Cloudflare purge in worker.env; login shows e-mail + "Continue with Google") · ✅ O68 (Atlas roles from `27ed54f`, #208; `--verify-roles` all PASS on the new build) · ✅ O69 (`provision.sh host 7d10851`, #209 — `web` joins `egress`; all 6 photo sizes 200 through media-staging) · ✅ Cloudinary: new worker key; both keys given upload (create) rights; the demo masjid with its photo exists · ✅ O30 (starter notice templates added, translations reviewed, activated — Claude Code checks the 4 languages incl. "No water supply" in the D9 dry run) · ✅ O25 (Cloudinary `g0ytozsb`: the 7 named transformations, all allowed for strict; strict transformations ON; `media-staging` DNS proxied, same IP as `app-staging` — Claude Code saw the same Cloudflare addresses. **Still to tell Claude Code: the Cloudinary data region** (for O55). After the deploy Claude Code checks the 6 photo variants of the demo masjid through `media-staging` and that an ad-hoc transformation is refused) · ✅ O66 (#204 accepted: option A, staging runs the demo profile) · ✅ O60 (Atlas roles from `cb5c11d`, health db + redis ok, `o60-temp` deleted; the old staging
build's `--verify-roles` listed only the expected *extra* privileges — `masjid_registrations` and `payment_live` for
mc_system / mc_migrator, `payment_profiles` find for mc_migrator; re-verified after the merge) · ✅ O65 (#201 accepted as built) · ✅ O64 bayans (3 links, loaded into the demo masjid with the
demo build; the voice notes and the Quran recording you add yourself during final testing) · ✅ Part 1 of O62
(Brevo, almasjids.com DNS green, sender `no-reply@almasjids.com`), O61 (Google project + published consent screen + web
client `admin-staging`), O48 (purge-only token on almasjids.com + zone id).

> Not needed before the demo (DECISIONS #202, owner 17 Dec 2026): the library review **O63** — the demo shows the
> imported library entries on staging while they wait for the scholar; production still needs O63 before launch.

### 2 — After the demo: setup (in this order)

| # | What | Time |
|---|---|---|
| ~~O59~~ | ✅ **Done 14 Dec 2026 — 17/17 PASS** (evidence `docs/reports/evidence/PHASE_08_O59_verify-roles_2026-12-14.txt`). Atlas roles for Phase 08 re-applied, staging restarted on `69094fd`. Production: the same steps later | – |
| ~~O53~~ | ✅ **Done 15 Dec 2026** — key `g1` on staging, both APIs healthy. Production: the same steps later (with `production` instead of `staging`) | – |
| O8 | **Turnstile switch-over**: set the GitHub `staging` environment variable `VITE_PUBLIC_TURNSTILE_SITE_KEY` = `0x4AAAAAAFch5ViHreqwA9Mu`, **and** put the secret into `TURNSTILE_SECRET` of the staging API env files. Do both together, never via chat | 10 min |
| ~~O23~~ | ✅ **Done 15 Dec 2026** — the app rule's path had a hidden leading space (`" /api/v1/"`); fixed. Admin rule changed to **Bypass cache**. Test: app `GET /api/v1/config` MISS → HIT, `/health` BYPASS, admin DYNAMIC, POST DYNAMIC. Production: same two rules with the production hostnames | – |
| O6 | **Sentry error reporting (0.18)** — steps in the "O6" section below. Required before the pilot. Also note Sentry's data **region** (part of O55) | 15 min |
| O52 | **Sentry e-mail alert**: Sentry → Settings → your project → Alerts. Keep (or add) the rule that e-mails you about **new issues**. A report past its deadline is sent there as "SLA deadline passed" (DECISIONS #172) | 5 min |
| O84 | **Uptime monitor**: an outside service that tells you when the app is down. Needs a free account, your choice. Steps in "O84" below. O6 and O52 matter here too: without Sentry, a dead background worker can only reach you through this monitor | 20 min |
| O104 | **Live app, one question left:** (1) photos (DECISIONS #243): ask Cloudinary's support by e-mail: "May we open a second free account that is used only for testing?" Tell Claude Code the answer. (2) ✅ One server for staging and the live app during the pilot: yes (25 Dec 2026, #245), decide again before the public launch | 5 min |
| O105 | **Set up the live app**: [the guide](../docs/runbooks/PRODUCTION_SETUP.md), step by step with Claude Code. O85 is part of it. **It costs money from the first part on** (database, from about 57 US dollars a month, backup extra). After O55, O6 and O104 | an afternoon |
| O85 | **Production database backups + Atlas alerts**: inside O105. Steps in "O85" below | 15 min |
| O86 | **Restore drill on Atlas**: practise getting the database back to a chosen minute. After O85. Costs a little, because a second cluster runs for an hour or two. Steps in "O86" below | 1–2 h |
| O87 | **Test the log key**: prove that both copies of `masjid-logs.key` (USB stick, password manager) open the server's logs, then delete the one on the PC. Can be done now. Steps in "O87" below | 15 min |
| O88 | **Rebuild drill on an empty server**: practise losing the server. Needs a **second server rented for one day**, because staging and production share your only one (DECISIONS #42). After O89. Steps in "O88" below | about 2 h |
| O89 | **Offline copy of the server's settings** (all passwords and keys, locked with your log key). Without it, a lost server means making every key again, and some private data can never be read again. Its key moves from the PC to a USB stick of its own (the first time). Steps in [the runbook, "Preparation, today"](../docs/runbooks/SERVER_LOST.md#preparation-today-15-minutes). Repeat it after every key change. Before O88 | 15 min |
| O90 | **Be ready for a bad day:** (1) save [the runbook index](../docs/runbooks/README.md) as a bookmark on your phone and read it once; (2) write the contact card (its section 6) on paper; (3) ask a translator for the incident banner text in Hindi, Urdu and Telugu, because the app refuses a banner without all four languages (English text: [INCIDENT.md, step 8](../docs/runbooks/INCIDENT.md#steps)) | 30 min |
| O91 | **Practise changing keys on staging** (Redis, then the database), with Claude Code beside you: [KEY_ROTATION.md, "Practice run"](../docs/runbooks/KEY_ROTATION.md#practice-run-on-staging). After O89, before the launch | 40 min |
| O97 | **Google Play developer account** (25 US dollars, once; Google checks your ID, that can take days). First decide: personal account (then 12 testers for 14 days before the public launch) or organisation. Steps: [GOOGLE_PLAY.md, step 1](GOOGLE_PLAY.md) | 30 min |
| ~~O98~~ | ✅ **Done 25 Dec 2026:** the Android app's package name is `com.almasjids.app` (DECISIONS #238). Claude Code puts it into the project | – |
| O99 | **Make the upload key, then the first upload to "internal testing"** (private, only for people you choose). After O97 and the next staging update. [Steps 3 and 4](GOOGLE_PLAY.md) | 40 min |
| O100 | **Copy the fingerprints** from the Play Console into the chat (public, not secret; Google may show three: all of them). Right after O99. [Step 5](GOOGLE_PLAY.md) | 5 min |
| O102 | **Store page and Data safety form.** Only with production (T9.6), after the lawyer (O55) and the native speakers (O31). The answers are drafted. [Step 7](GOOGLE_PLAY.md) | 1–2 h |
| O103 | **Closed test with 12 people for 14 days** (personal account only), then ask Google for production. After O102. [Step 8](GOOGLE_PLAY.md) | 14 days |
| O106 | **HSTS preload: yes or no.** After the public launch, not needed for it, **hard to undo**. [Part 9 of the guide](../docs/runbooks/PRODUCTION_SETUP.md#part-9--last-and-not-in-a-hurry-hsts-preload-) says what must be true first | 10 min |
| O40 | **GitHub repository is public**: decide whether to make it private, or keep it public and let Claude Code move the `owner/` notes (host names, SSH user name) out. **Going private on the free plan would switch off your approval step for the live app** and the protected settings (GitHub's pages, 24 Dec 2026). Recommended: stay public, move the notes out | 10 min |
| O79 | **Decide: urgent complaints sent through the contact form** (DECISIONS #222). A complaint about an intimate picture or impersonation must be handled in 2 hours, but the contact form gives every message 24 h / 72 h, and you get the first alert only after 12 hours. Recommended: a separate choice in the form that starts the 2-hour clock and alerts you at once, plus a "treat as content report" button in Super Admin → Grievances. Tell Claude Code "O79: 1, 2, 3 or 3 + 1", and ask your lawyer whether the 2 hours run from filing. **Until then:** open Grievances several times a day and handle such complaints first; to remove the post, report it yourself in the musalli app, then remove it in Super Admin → Reports. Needed before the pilot | 10 min |
| O41 | **Second Super Admin passkey** on another phone (My account → Add another phone), and **a backup person for grievances** | 15 min |
| O109 | **Two-step login (MFA) on every account that could harm the app**, with an authenticator app or security key, not SMS: e-mail, GitHub, the server's provider, MongoDB Atlas, Cloudinary, Cloudflare, Sentry, Brevo, Google (sign-in project), domain registrar, later Google Play. Save the recovery codes on paper. Somebody with your GitHub or Cloudflare login needs no hole in our code. Before the pilot. Tell Claude Code "O109 done" (never a code) | 45 min |
| O111 | **Decide with your lawyer: when do name, phone number and e-mail go for an admin who asked for the deletion of their account?** (DECISIONS #249). A: one year after you removed them (so it is today, and recommended until the lawyer has answered). B: after 180 days. C: at once. The e-mail address goes at the same time; until then that person can't use it for a new account. Ask the lawyer: "May we delete earlier than one year, or does the law ask us to keep it?" Take it to them together with O55. Then tell Claude Code "O111: A, B or C" | 5 min |
| O67 | **Staging seed back (DECISIONS #204)**: after the demo, add `STAGING_SEED=test` to `/etc/masjid-connect/staging/worker.env` and restart the worker if you want the Test masjids back for testing (or leave it out to keep staging demo-only) | 2 min |
| O82 | *Optional, low urgency.* **New passwords for the test Redis on this PC.** On 23 Dec 2026 a broad file search by a Claude Code helper printed two of them (users `rl_public` and `admin`) into its working log on this PC. They work only for the local test database, not for staging or production. To replace them: ① `pnpm stack:down` ② Docker Desktop → Volumes → delete `mc-dev_mongo-data` (the local test database keeps its old password otherwise; its test data is made again in ④) ③ `pnpm setup:local -- --force` ④ `pnpm db:start`, then `pnpm db:reset`. This makes new local passwords for everything. The steps come from reading the script; nobody has tried them yet, so do it when no session is running | 10 min |
| O63 | **Library review (demo plan D2) — after the demo**: give the review pack (Super Admin → Library → Export for review) to a scholar; then tell Claude Code, which resets the demo-only switch (DECISIONS #203), and "Verify batch" with the reviewer's name. Needed before production, not for the demo | your reviewer's time |

### 3 — After the demo: checks, testing and reviews (one pass after Phase 9 / post-launch — DECISIONS #183)

> ⚠ Two of these still gate a real launch by design: **O55** (production builds refuse draft legal texts) and the
> launch-legal items in **O34**. They are listed here because they are reviews, but they must be finished before
> production goes live.

**Staging checks (does each module work)** — steps in `owner/PHASE_TESTING_GUIDE.md`

| # | What | Time |
|---|---|---|
| O51 | Phase 08 takedown: report a test post, then remove it in Super Admin → Reports. Within a minute the old link says "no longer available" (also in a private window) and the photo stops loading (#171, F76) | 15 min |
| O54 | Legal order document: Record an order → Attach a PDF → Download it, and the same file opens. In Cloudinary, the `legal/` file is *authenticated* / raw, and its public link shows an error (#174) | 10 min |
| O56 | QR poster: print A4 + A5 (headers/footers off, scale 100%). Scan from 1.5 m with an Android phone and an iPhone, and check the Hindi, Urdu and Telugu lines on paper (#177) | 20 min |
| O76 | **Quick-start guide for masjid admins (T9.8):** admin app → Home → last row "Quick-start guide". Read it in all four languages, then print it on A4 from your phone and from a computer (headers/footers off). Is it one page, is the Urdu bold and complete on an iPhone, are the steps right, and would an imam understand it? Is the help number on it (O113)? Without one there is a blank line to write it on (DECISIONS #217) | 15 min |
| O92 | **Remove a login, lock out a Super Admin (F81, #232):** on staging, admin app → My account → add your second phone, then tap the bin next to it: it asks, wants your screen lock, and the second phone is logged out. Then Settings → "Super Admins": you see yourself and any other one. Tap "Lock out" only for a test account: there is no undo in the app | 10 min |
| O77 | **"What's new" sheet (T9.8):** musalli app on a phone that already had the app: after the update, open it on Home. The sheet shows once and not again; Settings → About → "What's new" opens it. Admin app: My account → "What's new" (there it shows by itself only from the next release on). Are the three notes in each app clear in all four languages? (DECISIONS #218) | 5 min |
| O78 | **Mark your pilot masjids (T9.8):** when the pilot starts, Super Admin → Masjids → open each pilot masjid → turn on "Pilot masjid". Then Dashboard → "Pilot masjids" shows the figures of only those masjids. Followers and masjid admins see nothing (DECISIONS #220). Pilot feedback arrives in Super Admin → Grievances with the label "Feedback" (#219) | 5 min |
| O80 | **Large letters on a real phone (T9.4), then decide #226:** (1) Android: in Chrome → Settings → Accessibility, set the largest text size or zoom, then open both apps on staging. iPhone: Safari → "Aa" → 200 %. Can you read every line on Home, Prayer Timings, a donation, and in the admin app Prayer Times and Notice? (2) Set large letters in the phone's own settings and open the installed app: today the letters stay normal. Decide whether the app should follow the phone (DECISIONS #226, recommended: yes, after this look) | 15 min |
| O81 | **Screen reader test (T9.4):** follow `owner/SCREEN_READER_TEST.md` with TalkBack on an Android phone and VoiceOver on an iPhone: 10 short flows on staging, each with what to do and what you should hear. The automatic checks passed, but only a phone can tell you how it sounds. Most important: flow 7 (do you hear "You are facing the Qibla"?) and flow 9 (does a swipe change the time wheel?). Send your list of problems, or "O81 done, none" (DECISIONS #227) | 75 min |
| O93 | **Switch off a UPI ID (F82, after the next staging update):** Super Admin → Masjids → a test masjid → "UPI IDs shown to donors" → **Stop showing this UPI ID**. On another phone: the UPI ID and the pay button are gone after about a minute, and the masjid's owner gets an alert. Then **Show this UPI ID again**. Also: open a donation drive, switch on flight mode: the UPI ID must disappear and a line asks you to connect to the internet (DECISIONS #233) | 10 min |
| O94 | **Load test on staging: say yes or no (T9.2, #228).** The tests on this PC passed, but only the real server shows how fast the database answers over the network and how much Cloudflare takes off it. It needs your go, a quiet hour, and an exception in Cloudflare and the firewall for one address for that hour. Can be done now (O83 is done). Tell Claude Code "O94: yes" with a time | 15 min + 1 h waiting |
| O107 | **Security scan and attack tests on staging: say yes or no (T9.1).** Claude Code did both against the copy on this PC (results: [abuse tests](../docs/security/ABUSE_TESTS.md)). The same on staging also covers Cloudflare and the real server. It needs your go, a quiet hour, a test admin that exists only on staging, and Cloudflare may block the scan for a while. It sends many strange requests, but only to staging; test data there may get messy. **After O83.** Tell Claude Code "O107: yes" with a time | 10 min + 1 h waiting |
| O116 | **Automatic check that removed posts are gone (F76), together with O107:** say yes or no to one extra Super Admin account that exists only on staging, for Claude Code's nightly check. If no, O51 stays the check, by hand | 10 min |
| O117 | **Sign off the security results (T9.1),** after O107 and O109: read the summary of [the checklist](../docs/security/ASVS_L2_CHECKLIST.md) and [the attack tests](../docs/security/ABUSE_TESTS.md) with Claude Code, then say "O117 done" | 30 min |
| O108 | **Extra protection for the bayan player (F72), together with O49.** Tell Claude Code when you have both phones at hand: it switches the protection on, on staging. Then on Android and iPhone: a bayan plays, full screen works, "Watch on YouTube" opens. Tell it "O108: all works" or what doesn't; then it is switched off again | 10 min |
| ~~O95~~ | ✅ **Done 25 Dec 2026:** A, the public API may use all 20 of its database connections at peak times (#235) | – |
| O96 | **Speed test on a cheap Android phone (T9.3), after the next staging update.** Needs a phone of about ₹8,000, its USB cable and your PC with Chrome. **Phone:** (1) Settings → About phone → tap "Build number" 7 times. (2) Settings → search "USB debugging" → turn it on. (3) Connect the cable, unlock the phone. **PC:** (4) In Chrome open `chrome://inspect#devices`, tick "Discover USB devices". The phone asks "Allow USB debugging?": tap Allow. (5) On the phone open the staging musalli app in Chrome, with 3 masjids followed. On the PC click **Inspect** under its name. (6) Tab **Console**: type `[navigator.hardwareConcurrency, navigator.deviceMemory]`, press Enter, note the two numbers. (7) Tab **Performance** → the round **Record** button. On the phone, slowly: open a masjid, swipe back, tap all tabs, scroll Updates, open Add Masjid and pull it down, open Qibla. Press **Stop**. (8) Click **Download** (arrow down) → **Save trace**; leave "Include resource content" off. (9) Tell Claude Code "O96 done", the phone's model, the two numbers, where the file is, and whether anything stuttered. (10) Turn USB debugging off again. If the phone does not appear: another cable, or the phone maker's USB driver for Windows | 25 min |
| O101 | **Android app from Google Play on a phone (T9.7):** 8 short checks, the first is "no address bar on top". After O100 and the staging update that follows it. [Step 6](GOOGLE_PLAY.md) | 20 min |
| O57 | Kill switches: turn admin read-only mode on and off. Show maintenance + incident banners and check them on musalli/admin Home, then take them down (#178) | 10 min |
| O58 | Super Admin → Stats: numbers, Cloudinary % ("Not available" = tell Claude Code), and job counts (#179) | 5 min |
| O50 + O28 | Phase 05 checks 5.1–5.22, plus a ₹1 UPI test to **your own** UPI ID on Android and iPhone | 70 min |
| O49 | Phase 06 bayans: one Unlisted video for Sisters only and one Public video for Everyone. A brothers phone sees only the Public one. Also play on a weak network | 20 min |
| O29 | Qibla arrow compared with a mihrab, on one Android phone and one iPhone | 10 min |
| O38 | Real-phone notifications (Phase 04 4.1–4.4, 4.12) on the Poco F7 and the installed iPhone app | 20 min |
| O110 | **Five notifications after flight mode (F109), together with O38, after the next staging update.** On the Android phone, with notifications on: (1) close the app and switch on flight mode. (2) On another device publish 5 notices with different titles for a masjid that phone follows, each with "Notify followers" on. (3) Wait a minute, then switch flight mode off. All 5 notifications must arrive within a few seconds of each other, and each must open its own notice when you tap it. If you like, the same on the iPhone. Tell Claude Code "O110: all 5" or what was missing | 5 min |
| O112 | **Try the changes of 25 Dec: possible now, staging has them.** All nine were tried on the computer; only this needs a real phone. (1) Super Admin → add a masjid → paste a link copied from Google Maps (Share → Copy link). If it isn't accepted, send Claude Code that link. (2) On the iPhone and on Android, refuse each of these once: the camera in the scanner, notifications in Settings, and in the admin app the microphone at a voice note. The app must show numbered steps. Follow them: do the words match your phone's menus, and does it go on when you come back (notifications "On", the scanner starts, you can record)? Do it in the installed app; if you have time, also in the browser. Tell Claude Code "O112 OK" or what was different | 15 min |
| O26 | Usability check (T3.12): a real imam or mutawalli does the 5-task script without help | 30 min |
| – | Photos (3.7) and voice notes (3.14) on staging, after O25 | 10 min |

**Reviews and content**

| # | What |
|---|---|
| O55 | Lawyer review of the five drafts in `packages/i18n/legal/en/`, plus human Hindi, Urdu and Telugu translations. **Production can't be built until this is done**, and since 24 Dec 2026 that holds for the three translations too: tell Claude Code which texts the lawyer approved and which translations a person checked, it marks both. New for the reviewer (DECISIONS #199): masjid admins may now sign in with an e-mail code or Google — the admin privacy notice needs a line on the sign-in e-mail (stored encrypted) and on Google sign-in (we receive only the verified e-mail address). **Added on 24 Dec 2026** to the privacy notice (#240): the admins' sign-in e-mail, and requests to add a masjid (kept 30 or 90 days after the decision). Still missing there, for the lawyer: Brevo (sends the admins' e-mails) and Google sign-in in the list of service providers |
| O34 | Legal checklist `owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md` |
| O31 | Translators review `packages/i18n/review/{hi,ur,te}.csv` (≈ 1,758 strings each; Claude Code first runs a consistency check at the start of Phase 09 — DECISIONS #150) |
| O32 | Verified Content Library file (licensed, scholar-checked; `docs/content-library-format.md`) |
| O42 | Independent penetration test, by a person or firm that didn't build the app |
| O35 | Hadith/Ayah topic chips: show the tags as written, or translate them (F51) — optional |
| O7 | Design notes (minor improvements) — optional |
| O16 | Low-end phone measured check — optional (you said it looks good, 27 Oct 2026) |

## O114 — step by step (server scripts update, about 10 min)

One step for the whole server. It is for staging now; the live app doesn't exist yet and **needs nothing extra later**: it waits for the launch. The commit is on GitHub after Claude Code's next push; before that, `curl` says 404. The two values:

- **commit:** `7162759beab07b7759c8c31fe330b36a2c955340`
- **fingerprint** of `provision.sh`: `12179a761575d3fe11e939fa47eb7e802feb51ea5152dd976021b01fa86de031`

1. Through the WireGuard tunnel, on the server:

   ```bash
   cd /tmp
   curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/7162759beab07b7759c8c31fe330b36a2c955340/infra/vps/provision.sh
   sha256sum provision.sh        # must print exactly the fingerprint; if not: stop and tell Claude Code
   sudo bash provision.sh host 7162759beab07b7759c8c31fe330b36a2c955340
   ```

   ✅ The last lines begin with `Installed /usr/local/lib/masjid-connect at 7162759b…`. "a deploy is still running": wait 5 minutes, then the last command again. Was it cut off? Also the last command again.
2. Look:

   ```bash
   sudo /usr/local/lib/masjid-connect/check.sh | grep -E "^(FAIL|WARN|==)|compose files"
   ```

   ✅ `PASS  staging: compose files for --restart and --rollback installed` and `0 FAIL`. Two WARN are expected, as before (user-namespace; the live app is not deployed yet).
3. Try it once (staging stays reachable):

   ```bash
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
   ```

   ✅ The last line ends with `deployed` and the version's code.
4. After the **next** staging update (Claude Code tells you):

   ```bash
   sudo journalctl -u mc-deploy@staging -n 60 --no-pager | grep -E "deployed|image"
   df -h /
   ```

   ✅ `removed … image(s) of old releases`. The first time it can be many, and it may need two updates.
5. Also after that update: log out of the server and in again. ✅ Within about 6 minutes your phone shows "Somebody logged in to the server" (alerts must be on: O45). From now on this comes after every login; if it was you, there is
   nothing to do.

Send Claude Code the lines of steps 2 and 4. There are no secrets in them.

## O83 — step by step (server scripts update for T9.5, about 10 min)

✅ **Done 25 Dec 2026**, `check.sh`: 120 PASS, 0 FAIL, 2 WARN (both expected: no user-namespace remapping; the live app is not deployed yet). **Left: only the last command below**; staging runs the new version, so it can be done now. The two values:

- **commit:** `360860946d2bfcd13944c26dccd70893386523a2`
- **fingerprint** of `provision.sh`: `97c1ac3eef0e80ad4956dfc4d3c9b0aa5ee4bd1d571c057b0ce2784fd5bebe96`

Through the WireGuard tunnel, on the server:

```bash
cd /tmp
curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/360860946d2bfcd13944c26dccd70893386523a2/infra/vps/provision.sh
sha256sum provision.sh        # must print exactly the fingerprint; if not: stop and tell Claude Code
sudo bash provision.sh host 360860946d2bfcd13944c26dccd70893386523a2
```

Wait 10 minutes, then run `sudo /usr/local/lib/masjid-connect/check.sh` and send Claude Code the summary line and any
FAIL / WARN lines. Staging runs the new version now, so also run this and send the last lines (it only reads the database, #242):

```bash
sudo /usr/local/lib/masjid-connect/deploy.sh staging --check-schema
```

From now on the server looks at itself every 5 minutes. A full disk, low memory or a stopped container
sends an alert to the phones linked for Super Admin alerts (O45).

If you stop staging on purpose, you get one such alert a day. That is normal. Another problem, for example in the live app, still sends its own
alert, with the same text: look with `check.sh` when one comes that you don't expect.

## O84 — step by step (uptime monitor, about 20 min)

**1. Choose the service** (what I found on 22 and 23 Dec 2026; check it on their pages):

| | Free plan | Note |
|---|---|---|
| **UptimeRobot** (recommended) | 50 addresses, a check every 5 minutes, e-mail | Their terms say "any use, including commercial" |
| Better Stack | 10 addresses, e-mail and Slack | Free plan is described as for personal use |

**2.** Create the account with your own e-mail and turn on two-step login.

**3.** Add three monitors of type **HTTP(s)**, every 5 minutes:

| Name | Address | Down means |
|---|---|---|
| App (staging) | `https://app-staging.almasjids.com/api/v1/health` | The public app's server does not answer |
| Admin (staging) | `https://admin-staging.almasjids.com/api/admin/health` | The admin app's server does not answer |
| Background jobs (staging) | `https://admin-staging.almasjids.com/api/admin/health/jobs` | Notifications, reminders or clean-up are not running |

The third address works only after the T9.5 build is on staging. Open it in your browser first: it must show `{"ok":true}`.

**4.** Alert contacts: your e-mail, and the service's phone app if your plan offers it. If there is a setting "alert after … minutes", choose
**5 minutes or more**: during a release the background jobs may be away for a few minutes.

**5.** Test it: use the service's "send test notification" button and check that it reaches your phone.

**6.** At the production launch (T9.6) add the same three with `app.almasjids.com` and `admin.almasjids.com`.

Tell Claude Code "O84 done" and which service you chose. Never send the password.

## O85 — step by step (production backups + Atlas alerts, about 15 min)

1. Atlas → the **production** project (`mc-prod`) → the **M10** cluster from [part 1 of the guide](../docs/runbooks/PRODUCTION_SETUP.md).
2. In the cluster's create / edit page turn on **Cloud Backup** and **Continuous Cloud Backup**.
3. **Backup** (left menu, under Database) → your cluster → the backup policy: note how many days you can go back to any minute.
   Recommended: 7 days. It can't be longer than the hourly snapshots are kept.
4. Project → **Alerts**: switch on alerts for connections, disk space, oplog window and slow queries (query targeting), sent to
   your e-mail. Menu names may differ a little; if you can't find one, send Claude Code a screenshot.

Staging uses the free cluster. It has **no** such backup. That is accepted for test data.

## O86 — step by step (restore drill on Atlas, 1–2 h)

⚠ **A restore deletes everything on the cluster you restore INTO.** Never choose the production cluster as the target in this drill.

1. In the production project create a second cluster: name **`restore-drill`**, **M10**, same region, same MongoDB version, backup off.
   It costs money while it exists.
2. **Backup** → the **production** cluster → **Point in Time Restore** → **Date & Time**: choose a minute about one hour ago. Write it down.
3. **Next: Select Cluster** → choose **`restore-drill`**. Read the name twice → **Restore**. Write down the start time.
4. When Atlas says it is finished, write down the end time. Tell Claude Code: it prepares the check of the copy (migrations,
   number of documents, counters) and writes the evidence.
5. **Delete the cluster `restore-drill`** (check the name twice) so that it stops costing money.

## O87 — step by step (test of the log key, about 15 min)

1. On the server (tunnel), look at what is there, then pack two days that are listed as held:

   ```bash
   sudo /usr/local/lib/masjid-connect/log-search.sh days
   sudo /usr/local/lib/masjid-connect/log-search.sh pack 2026-12-21 2026-12-22 /home/talha/logs.tar
   sudo chown talha /home/talha/logs.tar
   ```

   `WARNING — lines of these days may be missing`: go on with the test, and send Claude Code the lines below the warning.

2. On your PC, open **Git Bash** in the project folder:

   ```bash
   scp talha@10.66.0.1:logs.tar ~/Downloads/
   bash infra/vps/log-search.sh find ~/Downloads/logs.tar --key /e/masjid-logs.key --from 2026-12-21 --to 2026-12-22 | head -n 5
   ```

3. **Five log lines appear: the key works.** "Stopped early, the output was closed" below them is normal. Don't send the lines to anyone. An error: send Claude Code only the error text, never the key.
4. The command above reads the key from the **USB stick** (`/e/` = drive E:; no key on the stick yet? Do steps 1 and 2 of [the runbook, "Preparation, today"](../docs/runbooks/SERVER_LOST.md#preparation-today-15-minutes)
   first). Do the same once with the copy in the **password manager**: how to make a file from it for a moment is in [LOG_SEARCH.md, "Before you start"](../docs/runbooks/LOG_SEARCH.md#before-you-start).
5. Both work? Then delete the key on the PC: `rm ~/Documents/masjid-logs.key`. It must not lie next to the locked copy of the server's settings (O89), which it also opens.
6. Delete `logs.tar` on the PC and on the server (`rm /home/talha/logs.tar`).

"At least 180 days: not yet" is normal until the server has run that long.

## O88 — step by step (rebuild drill on an empty server, about 2 h)

1. Open the runbook [Server lost, part A2](../docs/runbooks/SERVER_LOST.md#part-a2--build-a-new-server-with-claude-code). It has the commands. Skip its
   steps 7, 8 and 11 as written: **add** the rented server's address in Atlas (don't delete the old one), and don't change Cloudflare.
2. Have ready: your **offline copy of the server's settings files** (`/etc/masjid-connect`). If you have no such copy, do
   O89 first: without it a lost server means making every password and key again.
3. Rent a second small server for one day (paid; same provider, Ubuntu version and size as now). Don't touch the current server.
4. Follow the runbook with a clock. Goal: less than one hour. The live addresses stay on the current server during the drill.
   Also try **part B, step 12** there (the test of the database's windows). It only reads. It must say `the database matches release`; if not, send Claude Code the lines.
5. Delete the rented server at the end. The settings files were on it, so choose "delete" and not only "stop".

## O62 — step by step (e-mail sending with Brevo's free plan, staging, about 20 min)

Any SMTP service works; Brevo's free plan (a few hundred mails a day) is plenty for the demo. If Brevo's screens look
different from these words, follow the same idea: verify the sending domain, then create an SMTP key.

**Part 1 — Brevo + Cloudflare (today, ~15 min)**

1. Sign up at brevo.com with the project e-mail. Skip every marketing / contacts step.
2. **Senders, Domains & Dedicated IPs → Domains → Add a domain** → `almasjids.com` → choose to add the records
   yourself. Brevo shows 3–4 DNS records (a `brevo-code` TXT, DKIM, DMARC).
3. Cloudflare → `almasjids.com` → DNS → **Add record** for each one exactly as Brevo shows it (type, name, value).
   CNAME records: **DNS only** (grey cloud). If a `_dmarc` TXT record already exists, keep yours and skip Brevo's.
4. Back in Brevo → **Authenticate this domain** → all ticks green (DNS can take a few minutes).
5. **Senders → Add a sender:** name `Masjid Connect`, e-mail `no-reply@almasjids.com`.
6. **SMTP & API → SMTP tab → Generate a new SMTP key** (name it `staging`). Keep this tab open: you need the
   **SMTP server**, **port** (587), **login** and the **key** in Part 2. Do not paste the key into chat.

**Part 2 — Put them on the server (5 min, only when Claude Code says the demo build is on staging)**

1. WireGuard → `masjid-server` → `ssh talha@10.66.0.1` → `sudo -i`.
2. One line at a time (the `read` lines wait for you to paste; nothing shows while you paste the key):

```bash
E=/etc/masjid-connect/staging
cp -p $E/api-admin.env $E/api-admin.env.bak-o62
sed -i -e '/^SMTP_/d' -e '/^MAIL_FROM=/d' -e '$a\' $E/api-admin.env
read -rp 'SMTP server: ' SH; read -rp 'SMTP login: ' SU; read -rsp 'SMTP key: ' SP; echo
printf 'SMTP_HOST=%s\nSMTP_PORT=587\nSMTP_USER=%s\nSMTP_PASS=%s\nMAIL_FROM=Masjid Connect <no-reply@almasjids.com>\n' "$SH" "$SU" "$SP" >> $E/api-admin.env; unset SH SU SP
grep -o '^SMTP_[A-Z]*\|^MAIL_FROM' $E/api-admin.env; ls -l $E/api-admin.env
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

3. `grep` must show `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (names only); `ls -l` `-rw-------`
   `root root`.
4. Wait for **`deployed …`**. If it says `unhealthy`: copy those lines (no secrets) to Claude Code and put the backup
   back: `cp -p $E/api-admin.env.bak-o62 $E/api-admin.env`.
5. `rm $E/api-admin.env.bak-o62` → `exit` → tell Claude Code **"O62 done"**. If you do O61 Part 2 at the same time, one
   `deploy.sh … --restart` at the end is enough.

## O61 — step by step (Google sign-in for masjid admins, staging, about 15 min)

Masjid admins get a **"Continue with Google"** button. Google only tells us the e-mail address the person proved; it
matches an admin who has that address as their e-mail login (or accepts their invite). Nothing is paid.

**Part 1 — Google Cloud (10 min, any time)** — in a browser signed in to the Google account that should own this:

1. Open **console.cloud.google.com** → top bar project picker → **New project** → name **`masjid-connect`** → Create →
   select it.
2. Menu → **Google Auth Platform** (or "APIs & Services → OAuth consent screen") → **Get started**:
   - App name: the app's name as admins should see it (e.g. **Masjid Connect Admin**); support e-mail: yours.
   - Audience: **External**. Contact e-mail: yours. Agree → **Create**.
3. **Data access** (scopes): you need only **openid** and **…/auth/userinfo.email** (they are basic scopes — no Google
   review needed). Save.
4. **Audience** → Publishing status → **Publish app** ("In production"). While it says "Testing", only test users you
   list can sign in.
5. **Clients** → **Create client** → Application type **Web application** → name **`admin-staging`**:
   - Authorized JavaScript origins: leave **empty** (our server talks to Google, not the page).
   - Authorized redirect URIs → Add: **`https://admin-staging.almasjids.com/api/admin/auth/google/callback`**
     (exactly this — https, no slash at the end).
   - **Create**.
6. A box shows the **Client ID** (ends in `.apps.googleusercontent.com`) and the **Client secret**. Save both in your
   password manager as **"Google sign-in — staging"**. **Never paste the secret into chat.**
7. Tell Claude Code **"O61 Part 1 done"** (no values).

**Part 2 — Put them on the server (5 min, only when Claude Code says the D5 release is on staging)**

1. WireGuard → `masjid-server` → `ssh talha@10.66.0.1` → `sudo -i`.
2. One line at a time (the two `read` lines wait for you to paste; nothing shows while you paste the secret):

```bash
E=/etc/masjid-connect/staging
cp -p $E/api-admin.env $E/api-admin.env.bak-o61
sed -i -e '/^GOOGLE_CLIENT_/d' -e '$a\' $E/api-admin.env
read -rp 'Client ID: ' GID; read -rsp 'Client secret: ' GSECRET; echo
printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n' "$GID" "$GSECRET" >> $E/api-admin.env; unset GID GSECRET
grep -o '^GOOGLE_CLIENT_[A-Z]*' $E/api-admin.env; ls -l $E/api-admin.env
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

3. `grep` must show exactly `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (names only); `ls -l` `-rw-------` `root root`.
4. Wait for the line ending with **`deployed …`**. If it says `unhealthy`: the old containers keep running — copy those
   lines (no secrets) to Claude Code, then put the backup back: `cp -p $E/api-admin.env.bak-o61 $E/api-admin.env`.
5. `rm $E/api-admin.env.bak-o61` → `exit` → tell Claude Code **"O61 done"**. The check (sign in with Google on a phone)
   waits for the later testing pass.

## O60 — step by step (Atlas roles for the demo build, about 20 min)

Exactly the **O59 steps below**, with three changes:

- **Step 6:** name the service account `o60-temp`.
- **Part 4:** use this commit (the demo build, 19 Dec 2026):

  ```bash
  cd /tmp
  curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/cb5c11dec7a554c4c649b0da495e2a6817d1308b/infra/vps/provision.sh
  sha256sum provision.sh
  ```

  The output must be exactly `805c175c64055f69fc2c74b10b63619734a04068df7ac2ef3e035aa992a76b96  provision.sh` (the same
  as O59: the script did not change, the Atlas roles it installs did). Then
  `sudo bash provision.sh host cb5c11dec7a554c4c649b0da495e2a6817d1308b`.
- **Part 8:** tell Claude Code **"O60 done"** and paste the `--verify-roles` output. Staging keeps running the old build
  until Claude Code merges the demo build into `main` right after; the new roles only add permissions, so the old build
  keeps working in between.

## O59 — step by step (Atlas roles for Phase 08, about 20 min)

Before you start, open: your password manager, the WireGuard app, Notepad, and <https://cloud.mongodb.com>.

**Part 1 — Copy 3 things from Atlas into Notepad (5 min)**

1. Log in to Atlas and choose project **`mc-staging`** (top left).
2. **Project ID:** ⚙ **Project Settings** → copy **Project ID** (24 characters: digits and a–f).
3. **Cluster host:** **Database → Clusters** → `mc-staging` → **Connect** → **Drivers**. From the connection string
   `mongodb+srv://<user>:<password>@mc-staging.xxxxx.mongodb.net/?…` copy only `mc-staging.xxxxx.mongodb.net` (after
   `@`, before `/`). Close the dialog and don't create anything there.
4. **Server IP:** **Security → Network Access** → copy the one IP listed (without `/32`).

**Part 2 — Temporary service account (5 min)**

5. **Project Identity & Access** (older name: *Access Manager*) → **Applications** → **Service Accounts** →
   **Create Service Account**. (If it isn't there, use Organization → Access Manager → Applications → Service Accounts →
   Create, and give it access to project `mc-staging`.)
6. Name `o59-temp`, description `temporary — delete today`, the shortest secret expiry offered.
7. Permission: **Project Owner** on `mc-staging` only → **Create**.
8. Atlas shows the **Client ID** and **Client Secret** only once. Copy both into your **password manager** (not
   Notepad, never chat).
9. On the same page → **Add Access List Entry** → paste the server IP from step 4 → **Save**.

**Part 3 — Connect to the server (2 min)**

10. WireGuard → activate **`masjid-server`**.
11. PowerShell → `ssh talha@10.66.0.1`

**Part 4 — Update the server scripts (3 min)** — one line at a time:

```bash
cd /tmp
curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/69094fdf78203291eabf1ae0200b557a3f561401/infra/vps/provision.sh
sha256sum provision.sh
```

12. The output must be exactly
    `805c175c64055f69fc2c74b10b63619734a04068df7ac2ef3e035aa992a76b96  provision.sh`. Different? **Stop** and tell
    Claude Code.
13. `sudo bash provision.sh host 69094fdf78203291eabf1ae0200b557a3f561401` → wait until it ends without an error.

**Part 5 — Apply the roles (3 min)**

14. `sudo bash /usr/local/lib/masjid-connect/atlas-users.sh staging` — it asks 5 things:
    - *Atlas project id* → step 2 · *Cluster name* → `mc-staging` · *Cluster host* → step 3
    - *Service account client id* → from the password manager
    - *client secret (not shown)* → paste (right-click in PowerShell) and press Enter. **Nothing appears on screen.
      That's normal.**
15. You see lines `== role …`, `== user …`, `connection string written to … (not shown)` and finally `== done — now delete
    the service account…`. If it says `Atlas API error` or `could not get an Atlas token`: stop and send Claude Code
    that line (it contains no secret).

**Part 6 — Restart and verify (3 min)**

16. `sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart` → wait until it ends.
17. `sudo /usr/local/lib/masjid-connect/deploy.sh staging --verify-roles` → **copy the whole output**.
18. `exit`, then turn the tunnel off.

**Part 7 — Clean up (2 min)**

19. Atlas → Project Identity & Access → Applications → Service Accounts → `o59-temp` → **Delete**.
20. Delete the client secret from your password manager (it's useless now).
21. Open <https://app-staging.almasjids.com/api/v1/health> → must show `"db":"ok"` and `"redis":"ok"`.

**Part 8 —** tell Claude Code **"O59 done"** and paste the `--verify-roles` output.

## O8 — step by step (Turnstile switch-over, staging, about 15 min + one CI run)

**Order matters:** first the apps get the real *site key* (Parts 1–3), only then the servers get the real *secret*
(Part 4). The other way round, every phone on staging is refused ("could not check that this is a real phone").

**Part 1 — Cloudflare: check the widget's hostnames (2 min)**

1. dash.cloudflare.com → **Turnstile** (left menu) → your widget (site key `0x4AAAAAAFch5ViHreqwA9Mu`) → **Settings**.
2. **Hostnames** must include `app-staging.almasjids.com` (only the musalli app uses Turnstile; the admin app doesn't).
   **Widget Mode** stays **Managed** (the app renders it "interaction-only": invisible unless Cloudflare needs a tap).
   Checked 15 Dec 2026: both already right — nothing to save.

**Part 2 — GitHub: the site key (2 min)** — the site key is public; it's fine in chat

3. github.com/syedtalha88/Al-Masjid → **Settings** → **Environments** → **`staging`**.
4. **Environment variables** → `VITE_PUBLIC_TURNSTILE_SITE_KEY` → ✏ (edit). It shows the test key
   `1x00000000000000000000AA` now. If it's missing: **Add environment variable** with that name.
5. Value: `0x4AAAAAAFch5ViHreqwA9Mu` → **Update** (or **Add**). It must be the **staging environment's** variable, not a
   repository variable.
6. Tell Claude Code **"O8 part 2 done"**.

**Part 3 — Claude Code rebuilds the apps (wait 30–45 min)**

7. Claude Code pushes a small commit to `main`. CI runs, builds the apps with the real site key, and staging installs
   it by itself. Claude Code checks the live apps carry the new key and gives you the **new commit id**. Wait for its
   "go" — don't do Part 4 before.

**Part 4 — Server: the secret (5 min)** — never paste the secret into chat

8. WireGuard → activate **`masjid-server`** → PowerShell → `ssh talha@10.66.0.1` → `sudo -i` → your server password.
9. One line at a time:

```bash
E=/etc/masjid-connect/staging
cp -p $E/api-public.env $E/api-public.env.bak-o8 && cp -p $E/api-admin.env $E/api-admin.env.bak-o8
read -rsp 'Turnstile secret: ' TS; echo
```

10. At `Turnstile secret:` paste the **secret key** from your password manager (Ctrl+V or right-click) → Enter.
    **Nothing appears while you paste — that's normal.**
11. Check it:

```bash
case "$TS" in 0x*) echo "OK - ${#TS} characters";; *) echo "WRONG - stop";; esac
```

    `OK - 35 characters` (or close to it) → go on. `WRONG` → run `unset TS`, then `read -rsp 'Turnstile secret: ' TS; echo`
    again and paste again.
12. One line at a time:

```bash
sed -i -e '/^TURNSTILE_SECRET=/d' -e '$a\' $E/api-public.env $E/api-admin.env
printf 'TURNSTILE_SECRET=%s\n' "$TS" >> $E/api-public.env
printf 'TURNSTILE_SECRET=%s\n' "$TS" >> $E/api-admin.env
unset TS
grep -c '^TURNSTILE_SECRET=0x' $E/api-public.env $E/api-admin.env
ls -l $E/api-public.env $E/api-admin.env
```

13. `grep` must show `…/api-public.env:1` and `…/api-admin.env:1` (a count, never the secret). `ls -l` must show
    `-rw-------` and `root root` for both.
14. Restart:

```bash
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

    **Press no keys** until a line ends with `deployed <the commit id Claude Code gave you>` and the `#` prompt returns.
    If it says `unhealthy` or `failed`: put the old files back and restart again, then tell Claude Code:

```bash
cp -p $E/api-public.env.bak-o8 $E/api-public.env && cp -p $E/api-admin.env.bak-o8 $E/api-admin.env
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

**Part 5 — Clean up (1 min)** — only after the restart worked

```bash
rm $E/api-public.env.bak-o8 $E/api-admin.env.bak-o8
exit
```

15. `exit` again, tunnel off. Tell Claude Code **"O8 done"** and paste the 2 `grep` lines and the last restart lines.
    Claude Code then checks from outside that a fake token is now refused.

## O53 — step by step (grievance sealing key pair, staging, about 15 min)

The key pair is made **on the server**, so the private key never travels from your PC. Grievance contact details are
locked with the public key (musalli app) and can only be opened with the private key (Super Admin ★ "Show contact").

**Part 1 — Connect (2 min)**

1. WireGuard → activate **`masjid-server`** → PowerShell → `ssh talha@10.66.0.1`
2. `sudo -i` → type your server password. The prompt ends with `#` now (root). Type `exit` at the end.

**Part 2 — Make the key pair (2 min)** — one line at a time:

```bash
umask 077
mkdir -p /root/o53 && cd /root/o53
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out grievance.key
openssl pkey -in grievance.key -pubout -out grievance.pub
head -n 1 grievance.key grievance.pub
```

3. The last line must show the words `BEGIN PRIVATE KEY` and `BEGIN PUBLIC KEY` (between dashes). Anything else → stop and
   tell Claude Code.

**Part 3 — Back up the private key (3 min)**

4. `cat grievance.key` → select **all** the lines, from the `BEGIN PRIVATE KEY` line to the `END PRIVATE KEY` line (dashes included).
5. Save them in your password manager as a secure note named **"Grievance seal key g1 — staging"**. **Never paste it into
   chat**, and never send it to anyone. If it is lost, contacts sent before can never be opened again.
6. `clear` (removes the key from the screen).

**Part 4 — Put the keys into the env files (3 min)** — one line at a time:

```bash
E=/etc/masjid-connect/staging
cp -p $E/api-public.env $E/api-public.env.bak-o53 && cp -p $E/api-admin.env $E/api-admin.env.bak-o53
sed -i -e '/^GRIEVANCE_SEAL_/d' -e '$a\' $E/api-public.env $E/api-admin.env
printf 'GRIEVANCE_SEAL_PUBLIC_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$(base64 -w0 grievance.pub)" >> $E/api-public.env
printf 'GRIEVANCE_SEAL_PRIVATE_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$(base64 -w0 grievance.key)" >> $E/api-admin.env
grep -o '^GRIEVANCE_SEAL_[A-Z_]*' $E/api-public.env $E/api-admin.env
ls -l $E/api-public.env $E/api-admin.env
```

7. The `grep` line must show exactly 4 lines: `api-public.env:GRIEVANCE_SEAL_PUBLIC_KEY`,
   `api-public.env:GRIEVANCE_SEAL_KEY_ID`, `api-admin.env:GRIEVANCE_SEAL_PRIVATE_KEY`, `api-admin.env:GRIEVANCE_SEAL_KEY_ID`
   (only names, no keys). **No** `PRIVATE_KEY` under `api-public.env`.
8. `ls -l` must show `-rw-------` and `root root` for both files.

**Part 5 — Restart (3 min)**

```bash
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

9. **Press no keys** (no Ctrl+Z, no Ctrl+C) until a line ends with **`deployed 69094fdf…`** and the `#` prompt returns.
   If it says `unhealthy` or `failed`: the old containers keep running. Copy those lines (no secrets in them) to Claude
   Code.

**Part 6 — Clean up (1 min)**

```bash
shred -u /root/o53/grievance.key /root/o53/grievance.pub && cd / && rmdir /root/o53
rm $E/api-public.env.bak-o53 $E/api-admin.env.bak-o53
exit
```

10. Tell Claude Code **"O53 done"** and paste the last lines of the restart and the 4 `grep` lines from step 7.

## Done since the last update

- **9–13 Nov 2026:** ~~O37~~ VAPID keys match · ~~O39~~ PASS · ~~O27~~ Phase 03 OK · ~~O43~~ Atlas roles (Phase 05) ·
  ~~O44, O46, O47~~ answered · ~~O6 0.15/0.16~~ skipped (#150)
- ~~O21, O22~~ (22 Oct 2026) · ~~O24 bundle sizes~~ (24 Oct: a few kB is fine) · ~~Cloudinary keys on this PC~~ (1 Nov 2026)
- **T3.0 accepted with a small tolerance** (3 Nov 2026, DECISIONS #116) · **Simple Qibla page** (3 Nov 2026, DECISIONS #118)
- **10 Nov 2026:** #79 re-confirmed (≈ 9 ms is fine) · **Phase 00 DONE** (0.15/0.16 skipped) · O39 PASS · O27 OK · O28 later (#150)

---

## O2 — WireGuard tunnel + close public SSH (about 20 min)

**Why:** today anyone on the internet can *try* to SSH into the server. It's key-only and fail2ban blocks
repeated failures, but after this step the server only accepts SSH through a private tunnel from my PC.
**Needed before:** T0.14 can be ticked.
**Do it:** after the first staging deploy, with Claude Code in the session (it installs the scripts used below).

**A. On the server, start WireGuard**
1. Log in as usual: `ssh talha@<server IP>`
2. Run:
   ```
   sudo bash /usr/local/lib/masjid-connect/provision.sh wireguard
   ```
3. It prints `Server public key (put it in each device's WireGuard config): …`. **Copy that key** (it's public).

**B. On my Windows PC, create the tunnel**
1. Install the **WireGuard** app from **wireguard.com/install** (Windows installer).
2. Open it → arrow next to **Add Tunnel** → **Add empty tunnel…**
3. The app fills in a `PrivateKey` line itself and shows a **Public key** at the top. **Copy that public key**.
   (Never copy or share the `PrivateKey` line.)
4. Name: `masjid-server`. Below the `PrivateKey` line, the text box should end up looking like this:
   ```
   [Interface]
   PrivateKey = (already filled in by the app — leave it)
   Address = 10.66.0.2/32

   [Peer]
   PublicKey = <server public key from A.3>
   AllowedIPs = 10.66.0.1/32
   Endpoint = <server IP>:51820
   PersistentKeepalive = 25
   ```
5. Click **Save**. Don't activate it yet.

**C. On the server, allow my PC into the tunnel**
1. In the server terminal (replace with the public key from B.3):
   ```
   sudo bash /usr/local/lib/masjid-connect/provision.sh wg-peer talha-pc <PC public key> 10.66.0.2
   ```
   It prints `peer talha-pc (10.66.0.2) added`.

**D. Test the tunnel (keep the old terminal open!)**
1. In the WireGuard app, click **Activate**. It should show *Active*, with "Latest handshake" a few seconds ago.
   - No handshake? In the Hostinger panel check whether a VPS firewall is on. If it is, allow **UDP 51820**.
2. Open a **second** PowerShell window and run: `ssh talha@10.66.0.1`
3. On the server in that second window, run: `echo $SSH_CONNECTION`. It must **start with `10.66.0.2`**.
   If it doesn't, stop and tell Claude Code.

**E. Close public SSH**
1. Only in the **second** window (the tunnel one), run:
   ```
   sudo SSH_CONNECTION="$SSH_CONNECTION" bash /usr/local/lib/masjid-connect/provision.sh lockdown
   ```
   It prints the firewall rules. Port 22 should be allowed only on `wg0`.
2. Test in a **third** window: `ssh talha@<server IP>`. This must now **fail / time out**. That's correct.
3. `ssh talha@10.66.0.1` (with the tunnel active) must still work.
4. Now it's safe to close the old windows.

**From now on:** to reach the server, first **activate the tunnel** in the WireGuard app, then `ssh talha@10.66.0.1`.
**If I'm ever locked out:** the Hostinger panel has a **browser terminal / VNC console** that always works.

*(Optional)* My phone as a second way in: same steps B–C with the WireGuard phone app, Address `10.66.0.3/32`,
and name `talha-phone` in C.1.

Tell Claude Code "**O2 done**". It runs `check.sh`, and the 2 SSH/WireGuard FAILs should turn into PASS.

---

## O3 — Log-archive key (about 5 min)

**Why:** Indian law (CERT-In) needs the server's logs kept for 180 days. They are stored **encrypted** so that
only I can read them, using a key that never leaves my PC.

1. On my PC, open **PowerShell** and install the tool:
   ```
   winget install FiloSottile.age
   ```
   Then **close and reopen** PowerShell.
2. Go to a safe folder (for example `cd $HOME\Documents`) and create the key:
   ```
   age-keygen -o masjid-logs.key
   ```
   It prints `Public key: age1…`. **Copy the `age1…` text** (it's public).
3. **`masjid-logs.key` is my private key.** Copy it to a USB stick **and** the password manager, and delete it on the PC once both copies are tested (O87; it also opens the locked copy of the server's settings, O89).
   If it's lost, the archived logs can never be read. Never send it to anyone.
4. On the server (through the tunnel), with my own `age1…` key pasted in:
   ```
   echo 'age1...' | sudo tee /etc/masjid-connect/log-archive.pub
   ```
5. Tell Claude Code "**O3 done**". It checks that the hourly archive now runs.

---

## O6 — GitHub checks 0.15–0.17 (about 15 min)

Do these **after** Claude Code has merged the T0.14 work into `main`.

**0.15 — Branch protection**
1. Go to github.com/syedtalha88/Al-Masjid → **Settings** → **Rules** → **Rulesets** → **New ruleset** → **New branch ruleset**.
2. **Ruleset name:** `main` · **Enforcement status:** **Active**.
3. **Target branches** → **Add target** → **Include default branch**.
4. Tick:
   - **Restrict deletions**
   - **Block force pushes**
   - **Require a pull request before merging** → required approvals **0** (fine while I work alone)
   - **Require status checks to pass** → **Add checks** → add these 6, typing each name:
     - `Typecheck · lint · format · i18n`
     - `Unit + component tests (coverage gates)`
     - `Security scans`
     - `Integration tests (MongoDB + Redis)`
     - `Build · budgets · images · e2e · Lighthouse`
     - `CodeQL (javascript-typescript)`
5. **Create**. ✅ The ruleset shows **Active**.

**0.16 — A failing change is blocked**
1. Tell Claude Code: "make the 0.16 test PR". It pushes a branch with one deliberately failing test.
2. On GitHub → **Pull requests** → open the PR it names.
3. ✅ CI shows a red ✗ and the **Merge** button is blocked.
4. Click **Close pull request**, then **Delete branch**.

**0.17 — Production needs my approval**
1. **Settings** → **Environments** → `production` (if it's missing: **New environment** → `production` → **Configure environment**).
2. Tick **Required reviewers** → add **syedtalha88** → **Save protection rules**.
3. **Deployment branches and tags** → **Selected branches and tags** → **Add deployment branch or tag rule** → `main` → **Add rule**.
4. ✅ Any production release will wait for my click.

**0.18 — Error reporting (Sentry, free) — step by step (checked against Sentry's docs 15 Dec 2026)**

*Part A — Account (5 min)*
1. sentry.io → **Get started** → sign up (email + strong password from your password manager, or "Sign in with
   Google").
2. **Create a New Organization**: name `Masjid Connect` (any). **Data Storage Location** → **EU (Frankfurt,
   Germany)**. ⚠ This can never be changed later. Note it for the privacy notice (O55). Sentry keeps a little account
   data (logins, DSN keys, tokens, project names) in the US whatever you choose.
3. 2-factor login: your name/org (top left) → **User settings** → **Security** (or open
   sentry.io/settings/account/security/) → set up an **authenticator app** → save the **recovery codes** in your
   password manager.

*Part B — Two projects (4 min)*
4. **Projects** → **Create Project** → platform **Browser JavaScript** → alert frequency: **Alert me on every new
   issue** (if it isn't offered, take any — O52 adds it) → project name **`mc-web`** → **Create Project**. Skip the
   setup / install instructions it shows (Claude Code has done that part).
5. Again: **Create Project** → **Node.js** → same alert choice → name **`mc-server`** → **Create Project**.

*Part C — Privacy (2 min)*
6. **Settings** (left menu) → **Organization** → **Security & Privacy** → scroll to **Data Scrubbing**. Turn ON the
   data scrubber, the **default scrubbers**, and **prevent storing of IP addresses** (the switch names may differ
   slightly) → they save by themselves. Also here: **Require Two-Factor Authentication** → on (after step 3).

*Part D — Values for Claude Code (2 min)* — these are **not secret**, paste them in chat
7. The **organization slug**: in the address bar, `https://<slug>.sentry.io/…` (or `sentry.io/organizations/<slug>/`).
8. Each project's **DSN**: open the project → **Settings** → **SDK Setup** → **Client Keys (DSN)** → copy the `https://…`
   line. One for `mc-web`, one for `mc-server`.

*Part E — CI token (3 min)* — **secret**, never in chat
9. **Settings** → **Developer Settings** → **Organization Tokens** → **Create New Token** → name `github-ci` → create.
   It is shown **only once** → copy it.
10. GitHub → Al-Masjid → **Settings** → **Secrets and variables** → **Actions** → tab **Secrets** → **New repository
    secret** → name `SENTRY_AUTH_TOKEN`, value = the token → **Add secret**. Then delete it from your clipboard.
11. Same page, tab **Variables** → **New repository variable**, three times:
    `SENTRY_ORG` = your org slug · `SENTRY_PROJECT_WEB` = `mc-web` · `SENTRY_PROJECT_SERVER` = `mc-server`.
12. **Don't** set `VITE_PUBLIC_SENTRY_DSN` or the server's `SENTRY_DSN` yet — Claude Code first opens the browser's
    security policy (CSP) for Sentry and keeps the DSN safe in the server env files, then gives you those steps.

Tell Claude Code "**O6 done**" and paste the org slug and the two DSNs.

---

## O7 — Phone checks 0.1–0.14 (30–45 min)

**Needs:** the staging links from Claude Code (app, admin, and `/_dev/showcase` on both).
**Phones:** iPhone + Poco F7. **Mark each ✅ / ❌.** For every ❌, take a screen recording.

| # | Check | How | ✅ when |
|---|---|---|---|
| 0.1 | App opens | Open the staging app link on both phones | Opens fast, warm off-white background, no errors |
| 0.2 | Security grade | On the laptop, paste the app URL and then the admin URL into **securityheaders.com** | **A+** for both |
| 0.3 | Looks premium | Open `/_dev/showcase`, scroll everything | Same green, mint panels, rounded cards, clean fonts as the reference images |
| 0.4 | Languages | In the showcase switch English → हिन्दी → اردو → తెలుగు | All text changes; **Urdu flips the layout right-to-left**; no "□" boxes |
| 0.5 | Navigation | Open the demo screens; go forward and back; swipe from the left edge (from the right in Urdu) | iPhone-like slide; follows the finger; stopping halfway returns smoothly |
| 0.6 | Android back | Poco F7: system back button on a demo screen | Goes back one screen with animation; doesn't exit |
| 0.7 | Bottom sheets | Open the demo sheet; drag up/down; flick down | Moves with the finger, snaps, flick closes it |
| 0.8 | Tab bar | Tap each tab and the green centre Scan button | Active tab turns green; centre button presses and bounces back |
| 0.9 | Reduced motion | Poco: Settings → Accessibility → *Remove animations* ON. iPhone: Accessibility → Motion → *Reduce Motion*. Reopen the app | Screens **fade** instead of slide. Turn it **OFF** again afterwards |
| 0.10 | Install | Poco: Chrome menu ⋮ → *Install app*. iPhone: **Safari** → Share → *Add to Home Screen* | Icon on the home screen; opens full screen without the browser bar |
| 0.11 | Offline | Open the installed app → Airplane mode ON → close it fully → reopen | App opens with an offline message, not the browser's "no internet" page |
| 0.12 | Update | Tell Claude Code "ready for 0.12"; it deploys a tiny change; reopen the app | "Update available" appears; tapping it refreshes |
| 0.13 | Server locked | Read the `check.sh` result Claude Code gives me. Then on the laptop open `https://<server IP>` | All **PASS**; the IP address does **not** open the app |
| 0.14 | Rollback | Tell Claude Code "show me a rollback" | The previous version is back within minutes, then the latest is redeployed |

**Extra for the iPhone (F17):**
- In **Safari** and in the **installed app**, swipe back from the left edge on a demo screen.
  It must slide back **once**, smoothly, with no double animation.
- In the showcase, check that **bold text looks bold**, and that dragging a sheet and then scrolling inside it feels natural.

**Opening smoothness (O5):** open the installed app a few times on the Poco F7. If the text visibly jumps or
flickers as it opens, tell Claude Code.

Tell Claude Code "**O7 done**", with the ❌ list if there is one.

---

## O22 — server scripts update (22 Oct 2026)

Through the WireGuard tunnel, as `talha` on the server. Server scripts version `aa2d1ac` (22 Oct 2026). Any time —
staging keeps working before and after.

```bash
cd /tmp
curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/aa2d1ac13fd0a1ca78e965d3a773367cddc04fa8/infra/vps/provision.sh
sha256sum provision.sh
#   must print: 805c175c64055f69fc2c74b10b63619734a04068df7ac2ef3e035aa992a76b96  provision.sh
#   if it prints anything else: stop and tell Claude Code
sudo bash provision.sh host aa2d1ac13fd0a1ca78e965d3a773367cddc04fa8
sudo /usr/local/lib/masjid-connect/make-env.sh staging --force        # keeps every password and key; rewrites the Redis access list
sudo docker restart $(sudo docker ps -q --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=redis)
sudo systemctl start mc-deploy@staging.service                         # deploys the newest release now instead of waiting for the timer
sudo /usr/local/lib/masjid-connect/deploy.sh staging --verify-roles   # send Claude Code the whole output (no secrets in it)
sudo /usr/local/lib/masjid-connect/check.sh                           # send Claude Code the summary line + any FAIL/WARN lines
```

Then check from your PC: <https://app-staging.almasjids.com/api/v1/health> shows the newest release (`aa2d1ac` or later), `"db":"ok"`, `"redis":"ok"`.

---

## F10 — MongoDB for staging (decide before Phase 01)

The free MongoDB Atlas tier probably can't do the custom roles and views the security design needs.
1. Ask Claude Code: "**give me the F10 comparison**". It checks current Atlas tiers and prices.
2. Choose one:
   - **Paid Atlas tier for staging** (monthly cost, matches production exactly), or
   - **MongoDB on our own VPS for staging** (free, more setup and maintenance work for Claude Code).

---

## O8 — Accounts for later phases (when Claude Code asks)

| When | What | Steps |
|---|---|---|
| Phase 01 | **MongoDB Atlas** project `mc-staging` (only if F10 = Atlas) | Claude Code gives click-by-click steps: region **Mumbai (ap-south-1)**, DB users, IP access |
| Phase 01 | **Cloudflare Turnstile** widget (the "I'm not a robot" check) | Cloudflare dashboard → Turnstile → Add widget → domains `admin-staging.almasjids.com`. Site key → Claude Code; secret key → server env file only |
| Phase 03 | **Cloudinary API keys** (2 keys: api-admin + worker) | Cloudinary → Settings → API Keys → Generate. They go only into the server env files |
| Phase 03/08 | **Cloudflare purge token** | Cloudflare → My Profile → API Tokens → Create → *Cache Purge* for almasjids.com only |
| Before Phase 04 | **Back up the VAPID private key** | Claude Code gives the command. Store it with the log key. It must never change once push goes live |
