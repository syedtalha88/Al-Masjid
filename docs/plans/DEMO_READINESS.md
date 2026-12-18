# Demo readiness plan (owner request, 16 Dec 2026)

> Owner asked (16 Dec 2026) for six changes before the final client demo, to be done **before T9.8** and without
> asking for permission. Quality rules (CLAUDE.md §4, §9) are unchanged. Decisions are recorded as DECISIONS #195 –
> #200; anything that needs the owner goes to `owner/MY_PENDING_TASKS.md` group A.

## What exists today (research, 16 Dec 2026)

- **Sign-in:** passkeys only (DECISIONS #4). An admin account exists only through a Super Admin invite link. There is
  no self-registration, no e-mail and no Google sign-in, and the server has no e-mail capability.
- **Voice notes:** offered on four screens: notice, hadith/ayah note, dua request, Ruqyah audio. The Record and
  "Choose audio file" buttons stay **disabled until a small "this masjid recorded this" tick is checked**, which is
  easy to miss and looks exactly like "can't attach". Some recorder failures are silent (`MediaRecorder` missing,
  `AudioContext` errors), every microphone error shows "not allowed", and files the browser can't decode (Android
  AMR, `.opus` on iPhone) are refused. On staging, playback also needs O25 (the `audio_m4a` Cloudinary
  transformation).
- **Admin home:** one flat grid of 14 tiles. Spec 07 §B3 had 10; Adhkar, Ruqyah, Blood camp and Needy were added
  later.
- **Super Admin:** C1 is missing "pending payment approvals", "recent audit events" and the health summary. The
  empty states on C1 and C4–C7 are plain, C5 has no filters, C8 has no edit screen and no category/tag filters, and
  the Super Admin can't upload a masjid photo.
- **Content Library:** the importer, verify and retire flows exist, but production has **no content** (only the dev
  placeholders). Only `verified` entries can be picked. There is no review export.
- **Demo data:** the staging seed has 4 placeholder masjids. No single masjid uses every module, and there are no
  voice notes, no blood camp and no real photo.

## Work items, in order

Each item: tests first where there is logic, 4 locales (hi / ur / te drafts go to the review CSVs), RTL,
reduced motion, then `verify:quick` + the relevant e2e. Commit after each step and tick it in PROGRESS.

### D1 — Voice notes work for everyone (#195)
- No disabled buttons. Tapping Record / Choose file without the tick opens a short confirm sheet ("Did this masjid
  record this? / Yes, it's ours"), which sets the tick and continues. The tick moves above the buttons.
- Every recorder step is inside try/catch, so nothing fails silently. Separate messages for: no microphone, microphone
  busy, permission denied, browser can't record (with "Choose a file instead"). The microphone is released on every
  error.
- Files the browser can't decode but the server recognises (AMR / 3GP, Opus in Ogg on iPhone) are uploaded with a flat
  waveform instead of being refused. The server allow-list gets AMR + more MP4 audio brands (M4A, mp42, iso5/6), and
  delivery stays m4a through Cloudinary.
- Guard: no upload without a selected masjid.
- Tests: recorder error paths, confirm sheet, flat-waveform path, byte checks for the new formats, e2e on fake mic.
- Owner (already listed): O25 named transformation, needed for playback on staging.

### D2 — Library filled from trusted free sources + review pack (#196)
- Sources (terms checked 16 Dec 2026; no key needed; free; text kept verbatim; credit + version shown; no ads):
  - **Quran:** QuranEnc.com (Rowwad / King Fahd Complex). Arabic (Uthmani) + `english_saheeh`, `hindi_omari`,
    `urdu_junagarhi`, `telugu_muhammad`.
  - **Hadith:** HadeethEnc.com (same publisher). Arabic, translation, grade and attribution in en / hi / ur / te.
  - **Duas / adhkar:** HadeethEnc supplication and remembrance categories (268, 301, 313; Ruqyah 211). Hisn al-Muslim
    is left out: no usable terms, and no hi / ur / te data.
- `scripts/library-fetch.ts` fetches from the APIs and writes import files in the existing format (≤ 500 entries
  each), with `source_name` (publisher + translation key + version) and `source_license` (terms URL). **Nothing is
  typed by hand.** Selection is by reference only:
  - Quran: Al-Fatiha, 2:255, 2:285–286 and Juz 30.
  - Hadith: entries that have at least en + one Indian language.
  - Duas / adhkar: the categories above.
  - Fields the source doesn't give (dhikr repeat count, dua category) are left empty / "other" for the reviewer.
- Everything is imported as **draft**. New in C8:
  - **Export for review:** a CSV and a printable page (Arabic, 4 translations, reference, source, version, a
    "correct? / note" column) for the owner's scholar.
  - **Verify batch:** with the reviewer's name, ★ step-up, audited.
  - **Edit screen:** `PATCH` already exists.
  - Category / tag filters.
- Version sync: a weekly worker job compares the sources' versions and lists updates in C8 (QuranEnc's terms ask to
  stay on the latest version).
- Owner: give the review pack to a scholar; verify the batch(es) in C8 (or verify it yourself for the demo and record
  your name, so it is honest about who checked).

### D3 — Admin home: fewer cards, grouped, with hints (#197)
Six cards on the home screen (2 × 3). Each shows its contents as a one-line hint. Tapping opens a sheet listing the
features, each with an icon, name and one-line "what it's for":

| Card | Inside |
|---|---|
| **Prayer & calendar** | Prayer times · Special dates & Ramadan |
| **Announcements** | Notice · Bayan video · Blood camp |
| **Daily deen** | Hadith / Ayah · Adhkar · Ruqyah |
| **Community care** | Dua request · Help the needy |
| **Donations** | Donation drive · Chanda · Payment details (UPI) |
| **My masjid** | My posts · Masjid profile · Contacts · Account |

- A card with one feature opens it directly.
- A "Recently used" row (up to 3 shortcuts, stored on the device) keeps everyday actions to one tap.
- Spec 07 §B3 is updated. The admin home visual + e2e baselines are redone, and the hub sheets get the motion presets.

### D4 — Super Admin finished (#198)
- C1:
  - "Pending payment approvals" card.
  - "Recent audit events" (last 10).
  - Health summary (devices, follows, storage, job lag) from the stats endpoint.
  - "Masjid registration requests" card (D5).
- Illustrated empty states on C1 and C4–C7, and C5 filters (urgent / reports / legal).
- The Super Admin can upload or replace a masjid photo on C3 (same sanitising + QR refusal, audited).
- Visual pass of the super screens against the design system (cards, spacing, tokens) and new screenshots.

### D5 — Sign in with e-mail or Google; passkey optional (#199, supersedes #4 for masjid admins)
- **Masjid admins** can sign in with:
  - **Google:** OAuth 2.0 authorization code + PKCE done on the server. There is no Google script in the app, so the
    CSP is unchanged apart from the redirect. The ID token is checked against Google's keys: issuer, audience,
    `email_verified`.
  - **E-mail code:** 6 digits, valid 10 min, 5 tries, stored hashed, rate-limited per e-mail and IP, Turnstile on the
    request. A code instead of a magic link, because links open in another browser on phones.
  - **Passkey:** still offered as an optional faster sign-in ("Add a passkey").
- **Self-registration:** "Register your masjid" → sign in with e-mail or Google → short form (masjid name, area /
  address, map link, your role, phone) → a request in the Super Admin queue → approve creates the masjid and links the
  admin. Masjids stay **verified by the Super Admin** (principle unchanged). Existing invite links keep working, and an
  invite can now also be accepted with e-mail / Google.
- **Security:**
  - The Super Admin stays **passkey-only**.
  - Masjid sensitive actions (UPI change request, adding a sign-in method, removing a passkey) need a fresh step-up:
    a passkey if there is one, otherwise a new e-mail code.
  - E-mail "new sign-in" alerts.
  - Admin e-mail stored encrypted, plus a peppered hash for lookup. Never logged.
  - Same sessions and policy layer. New collections get policy cells, DB-privilege tests and Atlas role grants. The
    security-reviewer runs on this diff.
- **Infrastructure:**
  - Outgoing e-mail through any SMTP provider (`nodemailer`; free tiers such as Brevo or Resend). Local dev uses a
    Mailpit container to read the codes.
  - Google sign-in needs a free OAuth client in Google Cloud.
  - Both are switched on by env vars; their buttons are hidden while not configured.
- Owner (group A):
  - create the Google OAuth client;
  - create the SMTP account and put the keys on the server (steps written when D5 is built);
  - the admin privacy notice gets an e-mail line (O55 lawyer review).

### D6 — A complete demo masjid (#200)
- A **"Masjid-e-Noor (Demo)"** seed for **local + staging only** (same guards as the staging seed; never production).
- Photo: a freely licensed masjid photo from Wikimedia Commons, with its licence and author credited in
  `assets/demo/CREDITS.md`, uploaded through the normal image pipeline.
- Every module, with realistic Indian content:
  - timings and Jumu'ah;
  - special dates (Eid ul-Fitr, Eid ul-Adha, Shab-e-Barat, Shab-e-Qadr, Taraweeh);
  - Ramadan Sehri / Iftar;
  - notices (template + free text, photo, audiences, important, event);
  - blood camp;
  - daily hadith / ayah from the **verified** library;
  - dua requests (illness, inteqal + janaza);
  - adhkar set and Ruqyah;
  - a donation drive with progress, chanda weeks and UPI details (an obviously fake VPA);
  - needy, Ilm contacts, bayan videos;
  - voice notes.
- Religious content comes **only from the verified library**, so the demo seed runs after the owner verifies the batch.
- Bayan videos: from a list of public YouTube lectures that the owner confirms (O49).
- Voice notes: the owner records two short ones on the phone (2 min), or the seed uses the owner's files from
  `assets/demo/`.
- A demo admin for the masjid (e-mail sign-in once D5 is live; invite link until then).

### D8 — Nothing looks unfinished (owner, 17 Dec 2026 — DECISIONS #202)
- ✅ **DONE 18 Dec 2026** — demo profile `cf4a5c9` (staging drops the dev seed, `STAGING_SEED`, DECISIONS #204 OPEN →
  O66); screen sweep + fixes `a40d812` (`e2e/demo/sweep.spec.ts`, 8/8 green, 0 findings in en/hi/ur/te); photo
  covers for both demo donation drives `77c2597` (books photo CC0, credited). Left on purpose: "DRAFT — requires
  legal review" badges on the legal pages (O55), bayans empty until the owner's links (O64); notices / needy show no
  photo slot in the demo data, so none was needed. Next: D7 → D9.
- Walk every screen of the musalli app, the masjid admin and the Super Admin in all four languages and list every
  placeholder: an empty image box, a grey square, "coming soon" tiles, lorem / "Test" names, fake-looking numbers,
  dead buttons, empty sections. Fix each one or hide the entry point; no screen in the demo path is empty.
- **Images:** every masjid on staging gets a real, freely licensed photo (credited in `assets/demo/CREDITS.md`);
  notices / blood camp / donation drive / needy entries in the demo masjid get a photo where the screen shows one;
  empty states use the design-system illustrations. No image slot is left blank.
- Seed names and numbers read like a real masjid (still marked "(Demo)").
- Religious text stays as CLAUDE.md §2.3 says: only from the owner-verified library (**O63**). Until O63 is done
  those sections are hidden, never shown with placeholder text.

### D9 — The demo itself (owner, 17 Dec 2026 — demo on 19 Dec 2026)
- Staging carries the demo build (merge → "Release to staging"; needs **O60** first).
- The app is installed on a phone from staging (musalli app and admin app) — install steps checked on Android Chrome.
- `owner/DEMO_SCRIPT.md`: the walk-through in order (scan the poster QR → follow → timings / feed / push → Qibla →
  donate via UPI → admin logs in by e-mail → publishes a notice → the phone gets the push → Super Admin approves a
  self-registered masjid …), with what to tap and what the client sees, and a "if something goes wrong" line each.
- A dry run on staging with Playwright (mobile) of the whole script, screenshots attached to the report.

### D7 — Close
- `verify:quick`, `db:test`, `test:int`, e2e (admin + app) and visual baselines.
- The security-reviewer runs on D1 – D6, D8 and every HIGH / MEDIUM is fixed.
- PROGRESS and MY_PENDING_TASKS updated. Then merge to `main` → staging (needs **O60** + the new Atlas grants first).
- Then D9 (demo), and only after the demo back to Phase 9 (T9.8) — DECISIONS #202.
- **Status 19 Dec ~02:40 IST:** done locally (`d83d4ae`, `cb5c11d` #205, `691f038`, `a81c149`); pixel-7 e2e + visual
  green; local iPhone/WebKit run blocked by a local-only module-loading hang (see PROGRESS). Waiting for O60 → merge.

## Owner items this adds (group A, setup only)

| Id | What | When |
|---|---|---|
| O61 | Google Cloud OAuth client (Web) for `admin-staging.almasjids.com` → client id + secret | before the D5 staging test |
| O62 | SMTP account (Brevo or Resend free tier), sender domain DNS (SPF / DKIM) → keys in `api-admin.env` | before the D5 staging test |
| O63 | Scholar review of the library review pack, then "Verify batch" in C8 with the reviewer's name | before the demo |
| O64 | Confirm the demo bayan videos (O49 list) and record 2 short voice notes | before the demo |
| O60+ | Atlas roles re-apply (now also the D5 collections) | before Phase 9 / D-work reaches staging |
