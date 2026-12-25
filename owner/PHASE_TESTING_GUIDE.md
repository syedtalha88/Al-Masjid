# Phase Testing Guide (for the owner)

> Claude Code runs hundreds of automated tests in every phase. **This guide is the human check on real phones** — the things automated tests can't fully judge: does it feel smooth, look like the designs, work on your actual phones and networks, and make sense to a masjid admin.
> After each phase, Claude Code gives you a **staging link** and a **phase report** (`docs/reports/PHASE_XX_REPORT.md`). Do the checks for that phase below, then tell Claude Code "Phase XX verified" — or report problems using the template at the end.

---

## Before you start (one-time setup)

**Phones you need**
- **Android A** — a cheap/low-end phone if possible (₹8–12k range). This is the most important test device.
- **Android B** — any second Android (for admin vs. musalli at the same time).
- **iPhone** — iOS 16.4 or newer (needed for push testing).
- A laptop with Google Chrome.

**Useful tools (all free)**
- **securityheaders.com** — paste a URL, shows the security grade.
- **Chrome DevTools** (laptop) → right-click → Inspect → toggle device toolbar (phone icon) to simulate phones; **Network** tab → throttling "Slow 4G"; **Lighthouse** tab → run a "Mobile" report.
- **Android "Developer options"** (Settings → About phone → tap "Build number" 7 times) → you can set "Animator duration scale" etc. Not required, but useful.
- A QR scanner (the phone camera is enough).

**How to "install" the app**
- **Android (Chrome):** open the link → menu (⋮) → "Install app" / "Add to Home screen", or use the app's own Install button.
- **iPhone (Safari only):** open the link in **Safari** → Share button → "Add to Home Screen" → open it **from the Home Screen icon**.

**How to judge "smooth"**
Screen changes should glide like iPhone apps — no flashes of white, no jumping text, no stutter. Anything that feels "webby" or janky → report it with a screen recording.

**How to mark results**
Copy the table for the phase into a note and mark ✅ or ❌. For every ❌, record a screen recording (Android: quick settings "Screen record"; iPhone: Control Centre "Screen Recording").

---

## Phase 00 — Foundation & design system

Links from Claude Code: staging app, staging admin, and `/_dev/showcase` on both.

| # | Check | How | Expected |
|---|---|---|---|
| 0.1 | App opens | Open staging app link on Android A and iPhone | Opens fast; warm off-white background; no errors |
| 0.2 | Security grade | Paste staging app URL and admin URL into securityheaders.com | **A+** for both |
| 0.3 | Showcase looks premium | Open `/_dev/showcase`; scroll all components | Matches the style of your 3 reference images: same green, mint panels, rounded cards, clean fonts |
| 0.4 | Languages | In showcase, switch English → हिन्दी → اردو → తెలుగు | All text changes; **Urdu flips the whole layout right-to-left**; no empty boxes "□" instead of letters |
| 0.5 | Navigation feel | In showcase, open the demo screens, go forward/back, swipe from the left edge to go back (from right edge in Urdu) | iPhone-like sliding; swipe follows your finger; can stop halfway and it returns smoothly |
| 0.6 | Android back button | On Android, press the system back button on a demo screen | Goes back one screen with animation (doesn't exit the app) |
| 0.7 | Bottom sheets | Open the demo sheet; drag it up/down; flick it down | Moves with finger; snaps; flick closes it |
| 0.8 | Tab bar | Tap each tab; tap the green center Scan button | Active tab turns green and filled; center button "presses" and bounces back |
| 0.9 | Reduced motion | Android: Settings → Accessibility → "Remove animations" ON (iPhone: Accessibility → Motion → Reduce Motion) → reopen | Screens fade instead of slide. Turn it back OFF after |
| 0.10 | Install | Install on Android A and iPhone | Icon appears on home screen; opens full-screen without browser bar |
| 0.11 | Offline | Open the installed app, turn on Airplane mode, close and reopen | App still opens (shows offline message), doesn't show the browser's "no internet" dinosaur page |
| 0.12 | Update | Tell Claude Code you're ready; it deploys a tiny change; reopen the app | "Update available" message appears; tapping it refreshes |
| 0.13 | Server locked down | Read the `check.sh` result in the report. Then on your laptop open `https://<your VPS IP address>` in a browser | Report shows all **PASS**. The IP address does **not** open the app (connection refused / error) — only the real domain works |
| 0.14 | Rollback | Ask Claude Code to demonstrate a rollback on staging | Previous version is back within a few minutes; then the latest is redeployed |
| 0.15 | Branch protection on | GitHub → your repo → **Settings → Rules → Rulesets → New branch ruleset**. Name `main`, Enforcement **Active**, Target **Default branch**. Tick **Restrict deletions**, **Block force pushes**, **Require a pull request before merging** (0 approvals is fine while you work alone), **Require status checks to pass** → add these 6 checks: `Typecheck · lint · format · i18n`, `Unit + component tests (coverage gates)`, `Security scans`, `Integration tests (MongoDB + Redis)`, `Build · budgets · images · e2e · Lighthouse`, `CodeQL (javascript-typescript)`. Save | The ruleset shows **Active** |
| 0.16 | A failing test is blocked *(T0.3 acceptance — you chose to test this yourself, 14 Oct 2026)* | Ask Claude Code for a throw-away branch with one deliberately failing test, open a pull request for it on GitHub | The PR shows a red ✗ from CI and the **Merge** button is blocked. Then close the PR and delete the branch |
| 0.18 | Error reporting *(optional, free)* | Create a free account at sentry.io (MFA on). Create two projects: `mc-web` (platform: Browser JavaScript) and `mc-server` (Node.js). In **each** project → Settings → **Security & Privacy**: turn ON *Prevent Storing of IP Addresses*, *Data Scrubber* and *Use Default Scrubbers*. Then give Claude Code: the org slug, the two DSNs (not secret — they go into the staging variables / VPS env files) and create an **auth token** (Settings → Auth Tokens, scope *project:releases*) which you paste only into GitHub → Settings → Secrets → `SENTRY_AUTH_TOKEN` | Claude Code sends a test error from staging; it appears in Sentry with no personal data, readable stack trace |
| 0.17 | Production needs your approval | GitHub → Settings → **Environments** → `production` (create it if missing) → **Required reviewers** → add yourself | Any production release waits for your click |

---

## Phase 01 — Database, passkey login, Super Admin

Claude Code gives you a **private Super Admin invite link** (never share it).

| # | Check | How | Expected |
|---|---|---|---|
| 1.1 | Super Admin passkey | Open the invite link on your phone → "Create my login" | Phone asks for your screen lock (PIN/pattern/face/fingerprint); then you're logged in |
| 1.2 | Second device | Account → "Add another device" → open that link on your 2nd phone/laptop | Second passkey works; both are listed with labels |
| 1.3 | Invite reuse blocked | Open the same original invite link again | "This link was already used" message |
| 1.4 | Create masjid | Super Admin → Masjids → New. Paste a Google Maps link of a real masjid for location | Location filled correctly; follow code like `ABCD-EFGH` generated |
| 1.5 | Location outside India rejected | Try coordinates of Dubai | Error: location must be in India |
| 1.6 | Create admin | Add an admin to that masjid (language: Hindi or Urdu) → "Share on WhatsApp" | WhatsApp opens with a message + link |
| 1.7 | Admin onboarding | On Android B open the admin invite → create login → read undertaking → accept | All screens in chosen language; undertaking must be accepted to continue |
| 1.8 | Activate | Back in Super Admin → activate the masjid | Status changes to Active |
| 1.9 | Revoke | Super Admin → that admin → "Revoke sessions" (it will ask your screen lock again) | Android B gets logged out on its next action |
| 1.10 | Audit log | Super Admin → Audit log | Every action above is listed with time and who did it |
| 1.11 | No screen lock | (Optional) On a phone without a screen lock, try an invite | Clear message: "Your phone needs a screen lock to log in" |
| 1.12 | Big buttons | Look at admin screens in Urdu and Telugu | Big, readable buttons; icons everywhere; nothing cut off |

---

## Phase 02 — Musalli app core

Claude Code seeds 3 test masjids ("Test Masjid Alpha/Beta/Gamma") on staging and gives you their QR codes/links. **Religious text in test data is fake on purpose** ("Sample translation… Not a real hadith").

| # | Check | How | Expected |
|---|---|---|---|
| 2.1 | First run | Fresh install on Android A → go through onboarding | Language → Brother/Sister → Privacy → Add masjid → Install. Smooth page swipes |
| 2.2 | Scan QR | Tap the green Scan button → point at a test QR on your laptop screen | Brackets snap green, preview sheet, "Follow" → opens masjid page |
| 2.3 | Scan wrong QR | Scan any other QR (e.g., a product QR) | "This is not a Masjid Connect QR code"; nothing opens |
| 2.4 | Enter code | Add Masjid → Enter code → type the code in lowercase with a space | Accepted |
| 2.5 | iPhone camera path | On iPhone, scan a test QR with the **normal Camera app** | Safari page explains to open the installed app and tap Scan (shows the code) |
| 2.6 | Home screen | Follow 2–3 masjids → Home | Looks like reference sheet 1, screen 1: greeting, Hijri date, masjid cards you can swipe, next prayer + countdown, 5 prayer times, recent updates |
| 2.7 | Countdown | Watch the countdown when a minute changes | Numbers roll smoothly; times are correct for the masjid |
| 2.8 | Masjid page | Tap a masjid card | The page slides in with a big header image (the picture "morphing" from the card comes later — DECISIONS #103); white sheet with Verified badge, 3 round buttons, tabs, sections (like reference 1, screen 3) |
| 2.9 | Directions & Share | Tap Directions; tap Share | Google Maps opens to the masjid; share sheet/WhatsApp with link |
| 2.10 | Prayer Timings | Masjid → Prayer Timings; tap next/previous day arrows | Adhan & Jamaat columns; table slides left/right when changing day; Friday shows Jumu'ah |
| 2.11 | Updates tab | Open Updates; tap filter chips | Timeline with colored icons and line (reference 2, screen 4); filters animate |
| 2.12 | Announcements / Hadith / Dua | Open each from the masjid page | Match references 2 and 3 styles; Arabic text looks beautiful and is right-to-left |
| 2.13 | Ameen | On a dua request tap **Ameen** | Bounce + count goes up by 1; tapping again doesn't add more |
| 2.14 | Offline | (a) Airplane mode ON → close app → reopen. (b) Airplane mode OFF, connect to a Wi-Fi that has no internet (e.g. a phone hotspot whose mobile data is off) → reopen the app, wait ~15 seconds. (c) On Android, airplane mode ON → tap Ameen on a dua → close the app → airplane mode OFF → after a minute open the dua on another phone | (a) and (b): Home, timings and updates still show; small "You're offline" banner, which goes away by itself when the internet is back. (c) the count went up without opening the app again (Android only; on iPhone it is sent the next time the app opens) |
| 2.15 | Urdu | Settings → Language → اردو | Whole app right-to-left; back-swipe from the right edge; Arabic still correct; times/amounts readable |
| 2.16 | Telugu & Hindi | Switch languages and browse every screen | No cut-off text, no "□" boxes |
| 2.17 | Low-end phone feel | Use Android A for 5 minutes: switch tabs, open/close masjids, scroll fast | Smooth; no stutter; no white flashes |
| 2.18 | Unfollow & reorder | My Masjids → Edit → drag to reorder; unfollow one | Order is kept after closing app; unfollowed masjid disappears |
| 2.19 | Clear all data | Settings → My data → Clear all data | Confirmation; app returns to onboarding |
| 2.19a | Back closes sheets (Android) | Open any sheet (My Masjids → Add Masjid; Settings → Language) → press Android back (button or swipe) | The sheet slides away and you stay on the same screen; a second back goes to the previous screen |
| 2.20 | Android link opening | With the app installed on Android (from Chrome), send yourself a masjid link (Masjid page → Share) on WhatsApp. (a) Close the app fully, tap the link. (b) Open the app on the Updates tab, switch to WhatsApp, tap the link again | (a) and (b): opens inside the installed app (no browser address bar) **showing that masjid** (its follow page, or "already following" with Open) — in (b) not just the screen you left. Also long-press the app icon → "Updates" opens the Updates tab. Note the result either way (some phones ask "Open with" the first time) |
| 2.21 | Speed check | Laptop Chrome → Lighthouse → Mobile report on staging app | Performance ≥ 90, Accessibility ≥ 95 |

---

## Phase 03 — Masjid Admin content tools

Use Android B as admin and Android A / iPhone as musalli.

| # | Check | How | Expected |
|---|---|---|---|
| 3.1 | Change timings | Admin → Prayer Times → change Isha jamaat → Save | Confirmation shows "Isha jamaat 8:15 → 8:30"; musalli phone shows new time within ~1 minute (pull down to refresh to speed up) |
| 3.2 | Maghrib offset | Set Maghrib jamaat = "5 minutes after Adhan" | Musalli sees Maghrib jamaat move correctly on different days |
| 3.3 | Wrong time blocked | Set a jamaat earlier than its adhan | Friendly warning in admin's language; can't save |
| 3.4 | Notice from template | Notice → "Blood donation camp" → date, 10:00 AM–2:00 PM, place, contact → Preview → Publish | Preview shows each language; success animation; musalli sees it |
| 3.5 | Template in other language | Set musalli phone to Telugu | The same notice appears in Telugu automatically |
| 3.6 | Own text notice | Write your own short notice in Urdu | Appears as typed, right-to-left |
| 3.7 | Photo privacy | Attach a photo taken with your phone camera | Uploads fine; (Claude Code's report confirms location data was removed from the photo) |
| 3.8 | Hadith | Hadith/Ayah → use today's suggestion → Publish | Musalli sees it as "Today's Hadith" big card (text will be fake placeholder until you import the real library) |
| 3.9 | Dua request | Illness → keep name private ON → attach dua → Publish | Musalli sees "a brother from our community", never the name |
| 3.10 | Edit / delete | My Posts → edit the notice; delete another post | Edit shows "edited"; deleted post disappears for musalli |
| 3.11 | Special dates & Ramadan | Add an Eid salah with 2 times; turn on Ramadan mode | Musalli Home shows Eid card and Sehri/Iftar card |
| 3.12 | Super Admin: library import | Super Admin → Content Library → import the sample file Claude Code gives you → verify one entry | Dry-run report first; verified entry becomes selectable by admins |
| 3.13 | **Real-person usability test** | Give Android B to an imam/committee member who isn't technical. Ask them to do the 5 tasks below **without help** | They succeed. Note where they hesitated — tell Claude Code |
| 3.14 | Voice note | Notice → Write your own → tick "This masjid recorded this…" → Record ~10 seconds → Stop → Use this → Publish | The musalli's Announcements card says "Voice message · 0:10"; the notice plays it; going to another screen pauses it. Try once on an iPhone and once on Android (O25 must be done for staging) |
| 3.15 | Adhkar after salah | Adhkar → turn on → add two → Save | The musalli Home shows the "Adhkar after salah" card for 30 minutes after a jamaat |
| 3.16 | Ruqyah | Ruqyah → Add → "Type text" (any test words) → Save; add one from the library | Masjid Detail shows "Ruqyah"; your text says "Added by <masjid>", never a source |
| 3.17 | Ilm contacts | Masjid Profile → Ilm contacts → Add contact → a sister's name and number → For sisters → tick that she agreed → Save | A phone set to "Sister" shows "Ask the masjid" with her; a "Brother" phone does not; "Message" opens WhatsApp with "Assalamu alaikum" — the number is never shown in the app |
| 3.18 | Blood donation camp | Blood Camp tile → date, hours, place, contact number → Preview → Publish | Musalli Home and Masjid Detail show the camp card until the camp's last hour; "Contact on WhatsApp" opens WhatsApp |

### The 5-task usability script (check 3.13)

Start each task on Admin Home. Do not help; just watch and note where they hesitate. Claude Code measured each task with
an automatic test (`e2e/admin/usability.spec.ts`) — the tap counts below are the fewest taps needed; none needs typing.

| Task | Say to them | Taps |
|---|---|---|
| 1 | "Make Maghrib jamaat 10 minutes after the adhan." (Prayer Times → Maghrib Jamaat → 10 → Done → Save timings → Save) | 6 |
| 2 | "Tell everyone there is no water from 10 to 2 today." (Notice → Write your own → title → message → Next → Publish) | 6 |
| 3 | "Share today's hadith." (Hadith / Ayah / Dua → Use this → Next → Publish) | 4 |
| 4 | "Ask for dua for someone who is ill, without giving the name." (Dua Request → Illness → Next → pick a dua → Publish) | 5 |
| 5 | "Delete the water notice." (My Posts → Delete → Delete) | 3 |

---

## Phase 04 — Push notifications

Before you start: **O37** must be done (the notification keys on staging match). Use Android A + iPhone as musallis
(the iPhone only as the installed Home Screen app) and Android B as admin.

| # | Check | How | Expected |
|---|---|---|---|
| 4.1 | Turn on (Android) | Musalli Android → follow masjid → "Turn on notifications" | Phone permission prompt; Settings → Notifications shows "On" |
| 4.2 | Turn on (iPhone) | iPhone: first try in Safari (not installed), then in the installed Home Screen app | Safari: told to install first. Installed app: permission prompt works |
| 4.3 | Receive | Admin publishes a notice | Both phones get a notification within ~1 minute, with masjid name; in each phone's language |
| 4.4 | Tap opens item | Tap the notification (app closed) | App opens directly on that notice |
| 4.5 | Mute | Musalli: Masjid page → bell button (mute) → admin publishes | No notification from that masjid; content still visible in app |
| 4.6 | Brothers/Sisters | Set iPhone as Sister, Android as Brother; admin publishes a dua (everyone) and (Phase 6) a sisters-only bayan | Everyone gets the dua; only Sister phone gets the sisters-only bayan |
| 4.7 | Quota | Admin publishes with notify ON until quota ends | Admin sees "x of 8 used"; when finished, can still publish without notification |
| 4.8 | Pause all | Super Admin → Settings → Pause all notifications → confirm → publish a notice | No notification; the admin sees "Notifications are temporarily paused". Resume → the waiting notification arrives by itself within about a minute |
| 4.9 | Phone restart | Restart musalli phones; publish again | Notifications still arrive |
| 4.10 | Load test result | Read the Phase 04 report table | 50,000 notifications dispatched in under 3 minutes (measured: 57 s) |
| 4.11 | Notification history | Admin Home → tap the "Notifications today" pill | Each notified post with when, for whom, and how many phones it reached |
| 4.12 | Admin alerts | Admin (Android B) → Masjid Profile → My account → "Alerts on this phone" on. Super Admin → Settings → send a test alert (staging only) to your own Super Admin phone | The switch turns on after the permission prompt; the test alert arrives and opens the admin app |

---

## Phase 05 — Donations & chanda

**You will make a real ₹1 payment to your own UPI ID on staging.**

| # | Check | How | Expected |
|---|---|---|---|
| 5.1 | Set up UPI | Admin → Masjid Profile → UPI payment details → Set up UPI → on Android "Scan the masjid's UPI QR" with the camera (on iPhone type the UPI ID — DECISIONS #147) → payee name → Send for approval | UPI ID and name filled from the QR; Profile shows "Requested — waiting for approval"; your Super Admin phone gets an alert |
| 5.2 | Approve | Super Admin → Payment approvals → tick both checks → Approve ★ (screen lock asked). Also try "Reject" on a second request, and "Stop this change" on one that is on hold | Admin sees "Approved — goes live <time>" and gets an alert; a rejected request shows its reason on the admin's Profile |
| 5.3 | 24-hour hold | On staging the hold is 10 minutes (`PAYMENT_HOLD_MINUTES`, set by `make-env.sh`; production is always ≥ 24 h); check just before and after it ends — the worker checks every 10 minutes, so allow up to 10 minutes more | Old details stay until the hold ends (24 h in production); then new ones go live, followers get a "Payment details updated" notice, and a campaign's QR sheet says "Payment details changed on <date>" (for 30 days) |
| 5.4 | Create campaign | Admin → Donation Drive → Renovation → target ₹1,00,000 → photo → Publish | Musalli screen looks like reference 3, screen 4 (big image, progress bar, Donate Now, Show UPI QR) |
| 5.5 | Donate Now (Android) | Tap Donate Now | Your UPI app opens with the masjid name/UPI filled; pay **₹1** to complete the test |
| 5.6 | Donate Now (iPhone) | Same on iPhone | UPI app opens (or app chooser); pay ₹1 |
| 5.7 | QR sheet | Show UPI QR Code → scan it with **another** phone's UPI app; also "Save QR to gallery" (iPhone: the share sheet opens → **Save Image**; Android: saved to Downloads) → in the UPI app use "scan from gallery"; tap the copy button next to the UPI ID | Both payments open with the right payee name; the saved picture shows the QR with the payee name and UPI ID under it; "UPI ID copied" |
| 5.8 | Update amount | Admin → Update amount → ₹72,000 | Musalli progress bar animates to 72%; "Received (reported by masjid)" + "Last updated … by masjid admin" |
| 5.9 | Disclaimer | Read the bottom of the campaign page in all 4 languages | "Payments go directly to the masjid's verified UPI account…" |
| 5.10 | Chanda | Admin → Chanda → enter week amount, turn "Show to followers" ON | Musalli masjid page shows Weekly Chanda with bar chart; turning OFF hides it |
| 5.12 | Demo masjid | Musalli → Enter code **TESTD004** (Test Masjid Delta) → Donation Campaigns | Two active, one completed (124 %), one closed with "This campaign has ended…"; its UPI ID is fake (`testmasjid@okexample`) — **never pay to it** |
| 5.13 | Updates and notifications | Musalli (following TESTD004) → Updates → chips **Donations**, **Chanda**. Then as a masjid admin: Update amount with "Notify followers" ON | Rows show "₹… raised of ₹…" and "₹… collected in the week of …"; the notification reads the campaign title and "₹… raised of ₹…" |
| 5.14 | Needy people (admin) | Admin → **Help the Needy** → Add person → first name or initials, kind of need, reason, the person's UPI ID (Android: "Scan the person's UPI QR"), amount needed, optional phone / note → try Save **without** the tick, then tick "The person — or a guardian for a child — agreed…" → Save | Save stays off until the tick; the person appears under **Active** with ₹0 of the amount. "Edit details" shows the phone / note only after "Show private details" |
| 5.15 | Needy people (musalli) | Musalli masjid page → **Help the needy** → tap the person → "Pay with UPI" (pay **₹1 only to a UPI ID of your own**) and "Show UPI QR"; try the "Zakat-eligible" chip | Your UPI app opens with the person's name and UPI ID, no amount; the phone number and note are nowhere; the page says payments go directly to the person |
| 5.16 | Fulfilled → gone | Admin → Update received → enter the full amount → Save. Then on the musalli phone wait about a minute | Admin: "Fulfilled — hidden from the app", the person moves under **Fulfilled**; musalli: the person disappears (and the "Help the needy" row when nobody is left). Entering a smaller amount again lists them again |
| 5.17 | Demo people | Musalli following **TESTD004** → Help the needy | Four fake people, least-funded first (Test B. ₹0 of ₹25,000 on top); UPI IDs end in `@okexample` — **never pay to them** |
| 5.18 | My zakat | Musalli → Settings → **My zakat** → "Set amount owed" (type an amount; the year can be changed) → "Add payment" twice (one larger than what is left) → remove one with the ✕ | "Remaining" goes down and never below ₹0; the note at the top says it is saved only on this phone and that the app does not calculate zakat; Settings → My data shows "My zakat payments" under **On this phone** |
| 5.19 | "Log this in My zakat?" | Musalli → Help the needy → a person marked **Zakat-eligible** → "Pay with UPI" → come back from the UPI app | The sheet asks "Log this in My zakat?" → "Log it" → type what you gave → Save → it is in Settings → My zakat with the person's name. For a person without the tag the question does not appear |
| 5.20 | My zakat is gone with the data | Settings → My data → **Clear all data**, set the app up again → Settings → My zakat | Empty again (₹0, no payments) |
| 5.21 | Owners only, every owner told (DECISIONS #161) | Add a second admin to the masjid as **editor** (Super Admin → Masjid → Admins) and sign in as them → Masjid Profile → UPI payment details. Then, as the owner, ask for a change while a second **owner** has the admin app on another phone | The editor sees "Only an owner of the masjid can change the UPI details…" and no Set up / Change button; the other owner's phone gets "UPI change asked for your masjid"; on approval and when it goes live every owner is alerted |
| 5.22 | A change stops with its admin | As an owner ask for a change, then on another device (Account → sessions) sign that phone out — or as Super Admin remove that admin from the masjid | The request shows "Stopped — the person who asked may no longer change the UPI details"; it never goes live; C4 shows the masjid's earlier UPI details under "Earlier UPI details" |
| 5.11 | Personal vs business UPI | If the UPI app shows a warning or blocks the payment from Donate Now, note it | (Expected for some personal UPI IDs — the QR path still works; use business UPI for real masjids) |

---

## Phase 06 — Bayan videos

| # | Check | How | Expected |
|---|---|---|---|
| 6.1 | Paste a link | Upload a short test video to YouTube as **Unlisted**, copy its link → Admin → Bayan Video → Paste link | Thumbnail and title appear; you can edit the title |
| 6.2 | Wrong links | Paste a non-YouTube link, a YouTube channel link, and the link of a **Private** video | Each shows a clear, friendly error; nothing is published |
| 6.3 | Publish | Audience: Everyone → Publish | Followers get a notification right away |
| 6.4 | Playback on weak network | Musalli: Masjid → Bayans → tap the video → tap Play; try on weak signal | YouTube player opens and plays; before you tap Play nothing loads from YouTube |
| 6.5 | Sisters-only | Publish another link as "Sisters only" | You see the warning about Unlisted links; Sister phone sees it; Brother phone does not (not in list, no notification) |
| 6.6 | Short & timestamp links | Paste a YouTube Shorts link and a link with a start time (`?t=90`) | Both work; the second starts at 1:30 |
| 6.7 | Offline | Musalli phone in Airplane mode → open a bayan | Friendly "Connect to the internet to watch" message, no broken player |

---

## Phase 07 — Qibla

| # | Check | How | Expected |
|---|---|---|---|
| 7.1 | Permissions | Home → compass icon → allow location (iPhone: also allow motion) | Clear explanation screens before each permission |
| 7.2 | Accuracy | Stand in a masjid, hold phone flat, compare the arrow with the mihrab/qibla direction | Matches within a few degrees |
| 7.3 | Alignment | Turn slowly until aligned | Turns green, gentle pulse, phone vibrates once (Android) |
| 7.5 | Smoothness | Rotate slowly and quickly on Android A | Dial moves smoothly, no jitter or jumps at North |
| 7.6 | No GPS | Deny location | Uses your first followed masjid's location ("Using: …") |
| 7.7 | Laptop | Open Qibla on the laptop (no compass) | The dial stays North-up and shows the Qibla degrees from North with a short hint |
| 7.8 | Urdu | Switch to Urdu | Compass letters N/E/S/W are not mirrored |

---

## Phase 08 — Moderation, grievance, legal, posters

| # | Check | How | Expected |
|---|---|---|---|
| 8.1 | Report | Musalli → any notice → ⋯ → Report → "Misleading" | Thank-you message |
| 8.2 | Moderation timer | Super Admin dashboard | Report appears with a countdown (36 h) |
| 8.3 | Remove | Super Admin → Remove (reason) | Disappears for musallis within ~1 min; admin gets "A post was removed" message |
| 8.4 | Old notification | Tap an old notification for the removed post | "This content is no longer available" |
| 8.5 | Urgent report | Report with reason "personal or private information" (impersonation/intimate) | Appears as **urgent** with 2 h timer; Super Admin push alert |
| 8.6 | Legal order drill | Super Admin → Legal Orders → add a fake order received "now" | 3-hour countdown; alerts at 50%/80% |
| 8.7 | Grievance | Musalli → Settings → Contact & Grievance → submit with your email | Reference number like GR-2026-000001; appears in Super Admin with 24 h acknowledgement timer |
| 8.8 | Legal pages | Read Privacy, Terms, Content Policy in all 4 languages | All present; still marked DRAFT until your lawyer approves |
| 8.9 | Poster | Super Admin → masjid → Generate poster → A4 → print (or save PDF and print at a shop) | Clean poster, Urdu and Telugu text correct, big QR + code |
| 8.10 | Scan printed poster | Stick it on a wall; scan from 1.5 m in normal light | Scans quickly |
| 8.11 | Kill switches | Super Admin → Settings: write a maintenance banner and an incident banner (all 4 languages) → Show banner; turn on **Admin read-only mode ★** (confirm + screen lock) | Within a minute: musalli Home shows both banners (incident on top), admin Home shows the maintenance one; a masjid admin sees "Changes are paused…" and saving anything shows a polite message; the Super Admin dashboard says read-only is on. Turn read-only off and **Take down** both banners — they go within a minute |
| 8.12 | Audit export | Audit log → pick an action and dates → Export CSV ★; also open a masjid → **Audit log** | File downloads with only ids, actions, dates and field names (no phone numbers, emails or secrets); the masjid's link shows only its entries |
| 8.13 | Stats | Super Admin → **Stats** (a few hours after deploy) | Numbers for masjids, phones, notifications, deadlines met; Media storage shows a %; the 30-day lines fill in day by day |

---

## Phase 09 — Hardening, production, Play Store, pilot

| # | Check | How | Expected |
|---|---|---|---|
| 9.1 | Security sign-off | Read `docs/security/ASVS_L2_CHECKLIST.md` summary and abuse-test results in the report | No open high/medium issues; you agree with any accepted risks |
| 9.2 | Load test | Read load-test section of the report | Targets met (CDN ≥ 95%, errors < 0.1%) |
| 9.3 | Restore drills | Read the database restore drill and the "rebuild the server from scratch" drill evidence | Data restored successfully; server rebuilt; time taken noted (server rebuild under 1 hour) |
| 9.3b | Your backups | Confirm you have an offline copy (password manager) of: the VAPID private key, every server env file, the Cloudflare/Atlas/Cloudinary recovery codes, the log-archive private key | All saved somewhere only you control |
| 9.4 | Runbooks | Read every runbook in `docs/runbooks/` | You understand each step without coding knowledge; ask Claude Code to simplify any you don't |
| 9.5 | Production smoke test | On production URLs: onboarding, follow, admin login (your prod passkeys), publish, notification, donation QR | All work |
| 9.6 | Legal blockers | `owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md` Stage B | All ticked (lawyer review, translations, library, grievance officer, paperwork) |
| 9.7 | Play Store | Install from the internal/closed testing link on Android A; the 8 checks of `owner/GOOGLE_PLAY.md`, step 6 | Installs; opens without any browser bar; masjid links open in the app; notifications work |
| 9.8 | Pilot | Onboard 2–3 masjids with paperwork; print posters; train admins with the quick-start sheet | Admins can publish alone after 15 minutes of training |
| 9.9 | Pilot week | Use daily for 7 days; collect feedback from admins and 10+ musallis | Feedback list given to Claude Code; fixes done before wider launch |
| 9.10 | Launch checklist | `docs/LAUNCH_CHECKLIST.md` | Every box ticked |

---

## How to report a problem to Claude Code

Paste this into Claude Code, one problem per message if possible:

```
BUG (Phase XX, check #X.Y)
Phone: <model>, <Android version / iOS version>, <Chrome/Safari>, installed: yes/no
Language: <en/hi/ur/te>   Brother/Sister: <..>
Steps:
1. ...
2. ...
Expected: ...
What happened: ...
How often: always / sometimes / once
Screen recording / screenshot: attached
```

For design issues, attach your screenshot next to the matching reference image and say what's different (spacing, size, color, animation).

**Rule:** don't tell Claude Code "Phase XX verified" until every ❌ for that phase is fixed and re-checked.
