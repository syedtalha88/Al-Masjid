# Full Demo & Test Audit — Masjid Connect

> **What this is:** one walkthrough that tests **every module of the whole app**, step by step, using your three logins:
> **Super Admin**, **Masjid Admin** and **Musalli** (normal user).
> **Who it is for:** you (the owner). No coding needed.
> **How long:** Part 1 (the demo story) ≈ 45 minutes. Part 2 (full audit, every module) ≈ 4–5 hours. You can split
> Part 2 over several days. Each module stands on its own.
>
> Prepared 22 Nov 2026, after Phase 08. Phase 09 (production, Play Store, pilot) is not built yet, so nothing here
> tests production.

---

## 0. Before you start

### 0.1 Devices — give each phone one job

| Name in this document | Device | Logged in as | Address |
|---|---|---|---|
| **📱 Musalli phone** | Android A (the cheap one if possible) | No login. Musallis have no account | `https://app-staging.almasjids.com` |
| **📱 Admin phone** | Android B | Masjid Admin (your passkey) | `https://admin-staging.almasjids.com` |
| **💻 Super Admin** | Laptop, Chrome (or your own phone) | Super Admin (your passkey) | `https://admin-staging.almasjids.com/super` |
| **🍎 iPhone** *(optional but recommended)* | iPhone, iOS 16.4+ | Second musalli | same as the Musalli phone |

**Install the musalli app** on the Musalli phone (Chrome → ⋮ → *Install app*) and on the iPhone (Safari → Share →
*Add to Home Screen* → open it **from the Home Screen icon**). Notifications on iPhone only work in the installed app.

### 0.2 Demo masjids already on staging

| Masjid | Follow code | Use it for |
|---|---|---|
| Test Masjid Alpha | `TESTA001` | General content |
| Test Masjid Beta | `TESTB002` | Second follow, carousel |
| Test Masjid Gamma | `TESTC003` | Third follow |
| Test Masjid Delta | `TESTD004` | Donations, chanda, needy people (ready-made demo data) |

Your **own masjid** (the one your Masjid Admin login belongs to) is the one you publish from.

### 0.3 Safety rules while testing

- ⚠️ **Never pay to a UPI ID ending in `@okexample`.** These are fake. Only make **₹1** test payments to **your own**
  UPI ID.
- All hadith, ayah and dua text on staging is **fake on purpose** ("Sample translation… Not a real hadith"). This is
  correct. Real text comes later from your verified library.
- Legal pages show **DRAFT** until your lawyer approves them. This is correct.
- Staging **payment hold is 10 minutes**, not 24 hours (production is 24 h).

### 0.4 Items on your pending list that can block a check

If one of these checks fails, first see whether the item below is still open. If it is, write **"Blocked — Oxx"**
instead of ❌.

| Pending item | Checks it can block |
|---|---|
| **O25** Cloudinary templates | Photos on notices, masjid photo, campaign covers, voice notes |
| **O53** Grievance key pair | Grievance form with contact details, "reveal contact" in Super Admin |
| **O59** Atlas roles for Phase 08 | Reports, moderation and audit actions on staging |

### 0.5 How to mark results

Copy each table into a note (or print this file). For every row write:

- ✅ **Pass**: works as expected
- ❌ **Fail**: take a screen recording and use the bug template in §7
- ⚠️ **Works but feels wrong**: slow, ugly, confusing, wrong translation. Report it too
- **N/A**: could not test (say why)

---

# PART 1 — The 45-minute demo story

Do this first. It walks one real-life flow through all three roles, so you see that the whole system works together.
Every step points to the detailed check in Part 2 if something looks wrong.

| Step | Who | What you do | What should happen | ✅/❌ |
|---|---|---|---|---|
| D1 | 💻 Super Admin | Log in → **Dashboard** | Deadlines, masjids waiting for activation, counts, recent activity | |
| D2 | 💻 Super Admin | **Masjids** → open your masjid → **QR poster** → A4 | Poster with masjid name, big QR and the follow code | |
| D3 | 📱 Musalli | Fresh start: open the app → Welcome → Language → Brother → Privacy → **Scan masjid QR** → scan the poster on the laptop screen | Brackets turn green → preview sheet → **Follow masjid** → masjid page opens | |
| D4 | 📱 Musalli | Accept the notifications question → **Turn on notifications** | Phone permission prompt; allowed | |
| D5 | 📱 Admin | Log in (screen lock) → Admin Home | Your masjid's name, followers count (now ≥ 1), tiles | |
| D6 | 📱 Admin | **Prayer Times** → change Isha jamaat by 15 min → Save timings (Notify ON) | Summary like "Isha jamaat 8:15 → 8:30" | |
| D7 | 📱 Musalli | Wait ≤ 1 min (or pull down on Home) | Notification arrives; Home shows the new Isha time | |
| D8 | 📱 Admin | **Notice** → *Blood donation camp* → date, 10:00 AM – 2:00 PM, place, contact → Preview (switch languages) → Publish | "Published. N people will be notified." | |
| D9 | 📱 Musalli | Tap the notification | App opens **directly on that notice** | |
| D10 | 📱 Musalli | Settings → Language → **తెలుగు**, open the notice again | Same notice now in Telugu automatically | |
| D11 | 📱 Admin | **Dua Request** → Illness → Keep name private ON → pick a dua → Publish | Published | |
| D12 | 📱 Musalli | Open the dua → tap **Ameen** twice | Count goes up by 1 only; button shows "Ameen ✓" | |
| D13 | 📱 Musalli | On the notice → ⋯ → **Report** → Misleading | Thank-you message | |
| D14 | 💻 Super Admin | **Reports** → open the report → **Remove** with a reason | Confirmation: "Hidden for everyone now; preserved privately for 180 days" | |
| D15 | 📱 Musalli + 📱 Admin | Musalli: reopen the notice link. Admin: **My Posts** | Musalli: "This content is no longer available". Admin: post shows **Removed by moderation** + reason | |
| D16 | 📱 Musalli | Settings → **Contact & Grievance** → fill the form → Submit | Reference number like `GR-2026-000001` | |
| D17 | 💻 Super Admin | **Grievances** | The grievance is there with a 24-hour acknowledge timer | |
| D18 | 💻 Super Admin | **Audit log** | Every action you did above is listed with time and who did it | |

If all 18 steps pass, the core system works end to end. Now go module by module in Part 2.

---

# PART 2 — Full module audit

## 2A. SUPER ADMIN (💻 laptop)

### SA-1 Login & account

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-1.1 | Open `/super` → **Login** | Laptop/phone asks for your screen lock / fingerprint → you are in | |
| SA-1.2 | Account → **Add another device** → open the link on a 2nd device | Second passkey works; both listed with labels | |
| SA-1.3 | Open an already-used invite link again | "This link was already used…" | |
| SA-1.4 | Log out, log back in | Works without any password | |

### SA-2 Dashboard

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-2.1 | Open **Dashboard** | Sections: Deadlines (reports, grievances, legal orders), Waiting for activation, Masjids counts, Active donation campaigns, Requested changes, recent audit events | |
| SA-2.2 | Look at Deadlines after making a report (MU-19) | Item appears sorted by due time; turns red when < 20 % time left | |
| SA-2.3 | After an admin sends "Request a change" (AD-8.3) | Appears under **Requested changes** | |

### SA-3 Masjids

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-3.1 | **Masjids** → search and the status filter | List filters correctly (active / pending / suspended) | |
| SA-3.2 | **New** masjid → name (+ Hindi/Urdu/Telugu names), area, city, state, address, paste a Google Maps link | Location pin fills correctly; a follow code like `ABCD-EFGH` is created | |
| SA-3.3 | Try a location outside India (e.g. Dubai) | Error: location must be in India | |
| SA-3.4 | Open a masjid → **Edit**: calculation method, Asr madhab, Hijri offset, daily notification quota | Saves; changes show in the app | |
| SA-3.5 | **Activate** a pending masjid | Status → Active; musallis can now follow it | |
| SA-3.6 | **Suspend** a masjid (with a reason) that the Musalli phone follows | Musalli: disappears from feeds; masjid page says "This masjid is temporarily unavailable" + Unfollow; no more pushes. **Activate it again afterwards** | |
| SA-3.7 | Masjid page shows followers, payment history, **removals in last 90 days** count | Numbers shown | |

### SA-4 Masjid admins (inside a masjid page)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-4.1 | **Invite** a new admin (name, language Urdu or Hindi, role **editor**) → Share on WhatsApp | WhatsApp opens with the message and link (valid 72 h, single use) | |
| SA-4.2 | Open the invite on a spare phone → create login | See AD-1 | |
| SA-4.3 | **Re-invite** | A new link; the old one stops working | |
| SA-4.4 | **Revoke sessions** (asks your screen lock ★) | That admin is logged out on their next action | |
| SA-4.5 | **Revoke passkeys** | That admin can no longer log in; needs a new invite | |
| SA-4.6 | **View phone ★** | Phone shown only after screen lock; the view is written in the audit log | |
| SA-4.7 | **Remove** the test admin | Gone from the list; cannot log in | |

★ = the app asks for your screen lock again ("step-up"). This is correct for every sensitive action.

### SA-5 QR poster

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-5.1 | Masjid → **QR poster** → A4, then A5 | Masjid name in all its scripts, big QR, follow code, 3 steps in 4 languages, "Free · No ads · No account" | |
| SA-5.2 | **Print or save as PDF** (headers/footers off, scale 100 %) | Clean page; Urdu and Telugu letters correct (no □ boxes) | |
| SA-5.3 | Print it, stick it on a wall, scan from 1.5 m | Scans quickly and opens the follow page | |

### SA-6 Content Library (hadith, ayah, duas, dhikr)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-6.1 | **Content Library** → **Import** → upload the sample JSON file | **Dry-run report first**: counts, errors per row, duplicates | |
| SA-6.2 | Import for real | Entries arrive as **draft** | |
| SA-6.3 | Open an entry → check Arabic preview, translations, reference, source & license → **Verify ★** | Status → verified; your name recorded as verifier | |
| SA-6.4 | Admin phone → Hadith / Ayah / Dua → Choose another | The verified entry is selectable; drafts are not | |
| SA-6.5 | **Retire** an entry | No longer offered to admins | |
| SA-6.6 | Filters: kind, category, status | List filters correctly | |

### SA-7 Notice templates

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-7.1 | **Notice templates** → open an existing one | Key, category, icon, important default, parameters, text in 4 languages with live preview | |
| SA-7.2 | **New** template → fill English + other languages → try to activate without "translation reviewed" ticked | Blocked until it is ticked | |
| SA-7.3 | Activate it → Admin phone → Notice | The new template appears in the grid | |

### SA-8 Payment approvals (UPI)

Do AD-9.1 first so there is a request waiting.

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-8.1 | **Payment approvals** → open the request | Old vs new side by side (UPI ID, payee name), requester note, history, 2 checkboxes | |
| SA-8.2 | Tick both checks → **Approve ★** | Shows "Will go live at <time>" (10 min on staging) | |
| SA-8.3 | Second request → **Reject** with a reason | Admin's Profile shows the reason | |
| SA-8.4 | Third request (on hold) → **Stop this change** | Never goes live | |
| SA-8.5 | Shows "Earlier UPI details" for the masjid | Old details listed | |

### SA-9 Reports (moderation)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-9.1 | After a musalli reports a post (MU-19) → **Reports** | Report with countdown (36 h normal) | |
| SA-9.2 | Report with reason **personal or private information** | Marked **urgent**, 2-hour timer, push alert to Super Admin phone | |
| SA-9.3 | Open the report → preview | Exactly as musallis see it; template posts have a 4-language switcher | |
| SA-9.4 | **Remove** (reason + note) | Hidden for musallis within ~1 min; admin gets "A post was removed" | |
| SA-9.5 | **Restore** the removed post | Visible again for musallis | |
| SA-9.6 | **Dismiss** a report | Report closed; post stays | |
| SA-9.7 | From a report: **Suspend masjid** / **Revoke admin** buttons exist (try only on a test masjid; undo after) | Works; undo works | |

### SA-10 Grievances

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-10.1 | After MU-18.9 → **Grievances** | Reference number, category, 24 h acknowledge timer | |
| SA-10.2 | **Acknowledge** | Timer switches to the resolve deadline | |
| SA-10.3 | **Reveal contact ★** (only if the musalli gave one) | Contact shown after screen lock; logged in audit | |
| SA-10.4 | **Resolve** with a note | Status resolved; timeline received → acknowledged → resolved | |

### SA-11 Legal orders

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-11.1 | **Legal orders** → record a fake order received "now" | 3-hour countdown | |
| SA-11.2 | Attach a small PDF → Download it | The same file opens | |
| SA-11.3 | Link it to a removal / close it | Timeline and audit trail updated | |

### SA-12 Settings & kill switches

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-12.1 | Hijri date adjustment for all masjids (±1) → Save | Musalli Hijri date moves by a day. **Set it back after** | |
| SA-12.2 | Default notifications per day | New masjids get this quota | |
| SA-12.3 | Support WhatsApp number | Admin login → "Having trouble?" shows it | |
| SA-12.4 | Grievance officer name / email / address | Musalli Settings → Contact & Grievance shows it | |
| SA-12.5 | Document versions → raise the **Admin undertaking** version | Every masjid admin must accept the undertaking again on next open. **Set it back after** | |
| SA-12.6 | Maintenance banner + incident banner (4 languages) → Show | Within a minute: musalli Home shows both (incident on top); admin Home shows maintenance. **Take down** → gone within a minute | |
| SA-12.7 | **Pause all notifications** (confirm + ★) → admin publishes a notice | No notification; admin sees "Notifications are temporarily paused". **Resume** → the waiting one arrives by itself within ~1 min | |
| SA-12.8 | **Admin read-only mode ★** | Admin Home shows "Changes are paused…"; saving anything shows a polite message; dashboard says read-only is on. **Turn it off after** | |
| SA-12.9 | Send a test alert to your own phone (staging only) | Alert arrives and opens the admin app | |

### SA-13 Audit log

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-13.1 | **Audit log** → filter by actor, masjid, action, dates | Filters work; rows expand to show details | |
| SA-13.2 | **Export CSV ★** | File downloads; contains only ids, actions, dates, field names. **No** phone numbers, emails or secrets | |
| SA-13.3 | Masjid page → its Audit log link | Only that masjid's entries | |

### SA-14 Stats

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| SA-14.1 | **Stats** | Masjids, phones, follows, notifications sent / success, deadlines met; Media storage % | |
| SA-14.2 | Check again the next day | 30-day lines add a new point | |

---

## 2B. MASJID ADMIN (📱 Admin phone)

### AD-1 First login (use a new invite from SA-4.1 on a spare phone)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-1.1 | Open the invite link | Masjid name, "As-salamu alaykum, <name>", language buttons, big **Create my login** | |
| AD-1.2 | Pick Urdu → Create my login → screen lock | Login created; whole screen right-to-left | |
| AD-1.3 | **Undertaking**: try Continue without ticking "I agree" | Cannot continue. Tick → Continue works | |
| AD-1.4 | First Admin Home | Short 3-step tour (skippable) pointing to Prayer Times, Notice, Publish | |
| AD-1.5 | Later logins: open admin app → **Login** | Screen lock → in. No password anywhere | |
| AD-1.6 | *(Optional)* phone with no screen lock | "Your phone needs a screen lock to log in" | |

### AD-2 Admin Home

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-2.1 | Look at the header | Masjid photo + name, followers chip ("N followers") | |
| AD-2.2 | Today strip | Next jamaat + "Edit timings" | |
| AD-2.3 | Tiles (14) | Prayer Times · Notice · Hadith / Ayah / Dua · Dua Request · Donation Drive · Chanda · Bayan Video · Special Dates & Ramadan · Adhkar · Ruqyah · Blood Camp · Help the Needy · My Posts · Masjid Profile. **None** should say "Coming soon" | |
| AD-2.4 | Quota pill "Notifications today: X of 8 used" | Tap → Notification history (AD-18) | |
| AD-2.5 | If your login has 2 masjids | Switcher chevron next to the name; switching changes everything | |
| AD-2.6 | Big buttons in Urdu and Telugu | Nothing cut off; icons everywhere; buttons easy to tap | |

### AD-3 Prayer Times

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-3.1 | Open → one card per prayer + Jumu'ah | Adhan (auto/time) and Jamaat buttons on each | |
| AD-3.2 | Fajr Adhan → Auto ↔ Set time | Both work; auto shows the calculated time | |
| AD-3.3 | Maghrib Jamaat → **Minutes after Adhan** = 10 | Saved; musalli sees Maghrib jamaat move with the adhan on different days | |
| AD-3.4 | Set a jamaat **earlier** than its adhan | Warning in the admin's language; cannot save | |
| AD-3.5 | Jumu'ah → add 3 jamaats + khutbah time → remove one | Works; max 3 | |
| AD-3.6 | Save timings | Summary of changes ("Isha jamaat 8:15 → 8:30"); Notify switch is ON automatically for today's/tomorrow's changes | |
| AD-3.7 | **Preview** | Shows the musalli Prayer Timings screen for a chosen date | |

### AD-4 Special Dates & Ramadan

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-4.1 | Add **Eid ul-Fitr** within the next 3 days, 2 times with labels ("1st Jamaat", "2nd Jamaat"), note | Saved; musalli Home shows an **Eid card**; Prayer Timings → Special Dates lists it | |
| AD-4.2 | Add Taraweeh / Shab-e-Barat / Other | Each shows with its own icon | |
| AD-4.3 | Edit and delete a special date | Works | |
| AD-4.4 | **Ramadan**: start/end dates covering today, Sehri precaution 5, Iftar precaution 3 | Live preview of today's Sehri/Iftar; musalli Home shows the Sehri/Iftar card with countdown + "Follow your masjid's announcement if it differs." | |
| AD-4.5 | Turn Ramadan off | Card disappears for musallis | |

### AD-5 Notice (announcement)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-5.1 | Notice → template grid | Icon tiles in admin's language + "Write your own" last | |
| AD-5.2 | **Blood donation camp** → date, time range with wheels, place, contact → Next | Preview | |
| AD-5.3 | Preview → switch languages | Shows how each language sees it | |
| AD-5.4 | Publish | Check animation + "Published. N people will be notified." + Done / View | |
| AD-5.5 | **Write your own** in Urdu: title + body (watch the counters: 80 / 1000) | Musalli sees it exactly as typed, right-to-left | |
| AD-5.6 | Mark **Important** | Musalli sees a red "Important" tag | |
| AD-5.7 | Category **Event** with a date/time | Musalli sees a date badge + "Add to calendar" | |
| AD-5.8 | Attach a phone camera photo | Uploads; shows on the notice; tap → full-screen zoom *(needs O25)* | |
| AD-5.9 | **Voice note**: Record ~10 s → Stop → play back → Use this (title required) → Publish | Musalli card says "Voice message · 0:10"; plays; leaving the screen pauses *(needs O25)* | |
| AD-5.10 | Publish with Notify **OFF** | No notification; post still appears | |

### AD-6 Hadith / Ayah / Dua

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-6.1 | Toggle Hadith / Ayah / Dua | "Today's suggestion" card | |
| AD-6.2 | **Choose another** → search / topic chips | Only verified library entries; no free typing of hadith allowed | |
| AD-6.3 | Add a short note (≤ 200) → Preview → Publish | Musalli sees the big "Today's Hadith" card + "Note from masjid" | |

### AD-7 Dua Request

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-7.1 | Illness → message template → name typed + **Keep name private ON** → attach dua → Publish | Musalli sees "a brother/sister from our community"; **never the name** | |
| AD-7.2 | Same with Keep name private OFF | Name shown | |
| AD-7.3 | **Inteqal** + Janaza time + place | Musalli card in calm grey/slate with "Janaza: …" row | |
| AD-7.4 | Other category | Works | |

### AD-8 Masjid Profile

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-8.1 | **Change photo** | New photo on musalli masjid page *(needs O25)* | |
| AD-8.2 | Name / Area and address | View only | |
| AD-8.3 | **Request a change** → note → Send | "Sent to the Masjid Connect team"; appears on Super Admin Dashboard | |
| AD-8.4 | **Hijri date** −1/+1 | Shows today's Hijri preview; musalli Hijri date for this masjid changes. **Set back to "Follow the app's date"** | |
| AD-8.5 | **Ilm contacts** → add a sister's name + WhatsApp → For sisters → try Save without the consent tick | Blocked until ticked. Then saved (max 10) | |
| AD-8.6 | Admins list | Owners see the list; editors do not | |
| AD-8.7 | Undertaking | Shows the accepted version | |
| AD-8.8 | **My account** → language | Admin app switches language | |
| AD-8.9 | My account → sessions / passkeys list | Shows devices with labels | |
| AD-8.10 | **Alerts on this phone** ON | Permission prompt → switch stays on | |
| AD-8.11 | **Log out all devices** | Every admin session for you ends | |

### AD-9 UPI payment details (owners only)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-9.1 | Masjid Profile → UPI payment details → Set up UPI → **Scan the masjid's UPI QR** (Android) or type the UPI ID (iPhone) → payee name → Send | Fields filled from QR; status "Requested — waiting for approval"; Super Admin phone gets an alert | |
| AD-9.2 | After SA-8.2 | "Approved — goes live <time>"; alert received | |
| AD-9.3 | After the hold (10 min on staging + up to 10 min) | New UPI active; followers get "Payment details updated"; campaign QR sheet says "Payment details changed on <date>" | |
| AD-9.4 | Log in as an **editor** admin | "Only an owner of the masjid can change the UPI details…"; no Set up / Change button | |
| AD-9.5 | Ask for a change, then sign that phone out (or Super Admin removes that admin) | Request shows "Stopped — the person who asked may no longer change the UPI details" | |

### AD-10 Donation Drive

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-10.1 | Before UPI is active: Donation Drive → New | Blocked: "Set up your masjid's UPI first" | |
| AD-10.2 | With UPI active: Renovation → title (suggestions) → description → target ₹1,00,000 → dates → cover photo (ownership tick) → Preview → Publish | Musalli campaign looks like reference sheet 3 screen 4 | |
| AD-10.3 | Target below ₹1,000 | Not allowed | |
| AD-10.4 | **Update amount** → ₹72,000 (Notify off) | Shows the new % live; musalli bar animates to 72 % + "Received (reported by masjid)" + "Last updated … by masjid admin" | |
| AD-10.5 | Update amount with **Notify ON** | Notification reads the campaign title and "₹… raised of ₹…" | |
| AD-10.6 | **Mark completed** | Status Completed on musalli side | |
| AD-10.7 | Create a 4th active campaign | Blocked (max 3 active) | |

### AD-11 Chanda

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-11.1 | Current week → amount → note → Save | History list updated | |
| AD-11.2 | **Show chanda to followers** ON | Musalli masjid page shows "Weekly Chanda" with bar chart (last 8 weeks) | |
| AD-11.3 | Switch OFF | Row disappears for musallis | |

### AD-12 Bayan Video (YouTube links only)

Upload a short test video to **your own** YouTube channel as **Unlisted** first.

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-12.1 | **Paste link** | Thumbnail + title appear; title editable | |
| AD-12.2 | Paste: a non-YouTube link · a channel link · a **Private** video | Friendly error each time; nothing published | |
| AD-12.3 | Shorts link; link with `?t=90` | Both accepted; the second starts at 1:30 | |
| AD-12.4 | Audience must be chosen (no default) → **Everyone** → ownership tick → Publish | Followers notified | |
| AD-12.5 | Another video as **Sisters only** | Warning about Unlisted links shown; Sister phone sees it, Brother phone does not (no list item, no notification) | |
| AD-12.6 | Video list → Edit (within 24 h) / Delete | Works | |

### AD-13 Adhkar after salah

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-13.1 | Turn on → add 2 dhikr from the library → reorder → Save | Preview of the Home card | |
| AD-13.2 | Musalli, within 30 min after any jamaat | Home shows "Adhkar after salah · <prayer>"; tap counter works | |

### AD-14 Ruqyah

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-14.1 | Add → **From library** | Entry shows with its source | |
| AD-14.2 | Add → **Type text** (any test words, not real ayat) | Musalli sees "Added by <masjid>", never a source | |
| AD-14.3 | Add → **Record / upload audio** (ownership tick) | Plays on musalli side *(needs O25)* | |
| AD-14.4 | Instruction text, reorder, delete with confirm | Works | |

### AD-15 Blood Camp

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-15.1 | Blood Camp → date, time range, place, contact number → Preview → Publish | Musalli Home + masjid page show the camp card | |
| AD-15.2 | Musalli taps **Contact on WhatsApp** | WhatsApp opens to the organiser | |
| AD-15.3 | After the camp's end time | Card disappears | |

### AD-16 Help the Needy

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-16.1 | Add person: initials, category, reason, the person's UPI ID (scan or type), cap, optional phone/note | Save stays disabled until the **consent tick** | |
| AD-16.2 | Save | Listed under **Active**, ₹0 of cap | |
| AD-16.3 | Edit details | Phone / note shown only after "Show private details" | |
| AD-16.4 | **Update received** = full cap | "Fulfilled — hidden from the app"; moves to Fulfilled; musalli no longer sees them | |
| AD-16.5 | Enter a smaller amount again | Listed again | |
| AD-16.6 | Close / delete with confirm | Gone | |

### AD-17 My Posts

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-17.1 | Filter chips by type | Filters work; status shown (Published / Removed by moderation / Deleted) | |
| AD-17.2 | **Edit** a post < 24 h old | Saved; musalli sees "edited"; **no** new notification | |
| AD-17.3 | Post older than 24 h | Edit not offered | |
| AD-17.4 | **Delete** (confirm) | Disappears for musallis immediately | |
| AD-17.5 | A removed post | Shows the reason category + link to the content policy | |

### AD-18 Notifications quota & history

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-18.1 | Tap the quota pill | History: post, time, audience, phones reached (sent · failed) | |
| AD-18.2 | Publish with Notify ON until the quota (8) is used | "8 of 8 used"; publishing still allowed, but without notification | |

### AD-19 Two admins at once *(needs a second admin login)*

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| AD-19.1 | Both admins open the same post / timings → both save | Second one gets "Someone else changed this — reload" | |

### AD-20 The 5-task usability test (give the Admin phone to a non-technical imam / committee member)

Start each on Admin Home. Don't help; note where they hesitate.

| Task | Say to them | Fewest taps | Result |
|---|---|---|---|
| 1 | "Make Maghrib jamaat 10 minutes after the adhan." | 6 | |
| 2 | "Tell everyone there is no water from 10 to 2 today." | 6 | |
| 3 | "Share today's hadith." | 4 | |
| 4 | "Ask for dua for someone who is ill, without giving the name." | 5 | |
| 5 | "Delete the water notice." | 3 | |

---

## 2C. MUSALLI APP (📱 Musalli phone + 🍎 iPhone)

### MU-1 First run (onboarding)

Start from Settings → My data → Clear all data, or a fresh install.

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-1.1 | Welcome | "Assalamu Alaikum" + Get started; line drawing animates | |
| MU-1.2 | Language → pick each one | UI switches instantly; **Urdu flips everything right-to-left** | |
| MU-1.3 | Brother / Sister | Explanation: used only to show bayans meant for you; saved on this phone | |
| MU-1.4 | Privacy at a glance | 3 rows: no account; location never leaves the phone; what is stored. Links to Privacy Policy and Grievance Officer | |
| MU-1.5 | Add your first masjid | Scan / Enter code / Later | |
| MU-1.6 | Install (if not installed) | Android: Install button; iPhone Safari: Add to Home Screen guide | |
| MU-1.7 | Notifications (only after following a masjid) | Asks only when you tap | |

### MU-2 Following masjids

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-2.1 | Green **Scan** button → scan a masjid QR | Brackets turn green, vibration, preview sheet → Follow → masjid page | |
| MU-2.2 | Scan a non-masjid QR (any product) | Shake + "This is not a Masjid Connect QR code" | |
| MU-2.3 | Scan a masjid you already follow | "You already follow this masjid" + Open | |
| MU-2.4 | **Enter code** → type `testb002` in lowercase, or with a space / dash | Accepted (also O→0, I/L→1) | |
| MU-2.5 | Enter a wrong code | Friendly not-found | |
| MU-2.6 | Camera permission denied | Instructions + "Enter code" | |
| MU-2.7 | Torch button (if phone supports it) | Light turns on | |
| MU-2.8 | iPhone: scan a poster with the **normal Camera app** | Safari page shows the code large and explains to open the installed app → Scan / Enter code | |
| MU-2.9 | Android: tap a `/m/<code>` link in WhatsApp (app closed, then app open on another tab) | Opens **inside the installed app** on that masjid | |
| MU-2.10 | *(Optional)* follow 20 masjids, try a 21st | "You can follow up to 20 masjids." | |

### MU-3 Home

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-3.1 | Follow 2–3 masjids → Home | Greeting; Gregorian · Hijri date; Qibla + bell icons; swipeable masjid cards with dots | |
| MU-3.2 | Masjid card | Next **jamaat** + live countdown; 5-prayer strip with next one highlighted | |
| MU-3.3 | Watch the countdown when the minute changes | Numbers roll smoothly; < 10 min → "Starts in 8 min"; at time → "Jamaat now" | |
| MU-3.4 | On a Friday | Dhuhr slot shows "Jumu'ah" | |
| MU-3.5 | Ramadan / Eid / Blood camp / Adhkar cards (from AD-4, AD-15, AD-13) | Show when active | |
| MU-3.6 | Recent Updates (latest 5) + See All | Opens Updates tab | |
| MU-3.7 | Pull down | Refreshes | |
| MU-3.8 | Unfollow everything | Empty state: illustration + "Add your first masjid" + Scan + Enter code | |

### MU-4 My Masjids

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-4.1 | Open tab | List with photo, area, next prayer countdown, "N new updates" badge | |
| MU-4.2 | **+ Add Masjid** | Sheet: Scan / Enter code | |
| MU-4.3 | Edit (or long-press) → drag to reorder → close and reopen app | Order kept; Home carousel follows the same order | |
| MU-4.4 | Unfollow one | Disappears everywhere | |

### MU-5 Masjid page

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-5.1 | Open a masjid | Big photo header, white sheet, name + Verified badge, location | |
| MU-5.2 | Scroll | Header moves (parallax); nav bar shows the name when the photo is gone | |
| MU-5.3 | 3 round buttons: **Notifications** (mute), **Share**, **Directions** | Mute shows bell-slash; Share opens share sheet / WhatsApp; Directions opens Google Maps | |
| MU-5.4 | Tabs: Overview · Prayer Timings · Announcements | Slide between tabs | |
| MU-5.5 | Overview rows | Only rows with content: Announcements · Hadith & Quran · Dua Requests · Donation Campaigns · Weekly Chanda · Bayans · Adhkar · Ruqyah · Ask questions · Help the needy | |
| MU-5.6 | ⋯ menu | Share, Mute/Unmute, Report masjid, Unfollow | |

### MU-6 Prayer Timings

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-6.1 | Daily Timings | Fajr, Sunrise (grey), Dhuhr, Asr, Maghrib, Isha with Adhan + Jamaat; next prayer tinted | |
| MU-6.2 | Next/previous day arrows; date pill → pick a date | Table slides; range is today −7 … +60 days; Hijri date under the pill | |
| MU-6.3 | "Calculated" dot next to auto adhan times | Tooltip "Calculated for this masjid's location" | |
| MU-6.4 | Jumu'ah tab | All jamaats + khutbah | |
| MU-6.5 | Special Dates tab | Eid / Taraweeh with icons and time chips | |

### MU-7 Announcements

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-7.1 | Chips: All · General · Events · Facilities · Timing | Filter works | |
| MU-7.2 | Open one | Full text, photo (pinch zoom), event date + **Add to calendar** (.ics), Share, ⋯ Report, "edited" if edited | |
| MU-7.3 | Voice note | Play/pause, scrub, 1× / 1.5× / 2×, time left | |

### MU-8 Hadith & Quran + Saved

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-8.1 | Hadith | Quran switch | Today's big card + older cards | |
| MU-8.2 | **Read Full** | Larger Arabic, A− / A+ (remembered), transliteration toggle, reference, source & license, copy, share | |
| MU-8.3 | **Bookmark** → Settings → Saved | Item is there | |
| MU-8.4 | Language without a translation | English shown with a small "English" tag | |

### MU-9 Dua Requests

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-9.1 | Chips All · Illness · Inteqal · Other | Filter works | |
| MU-9.2 | Card | Tag, "Request for Dua", message, mint dua box (Arabic, transliteration, translation) | |
| MU-9.3 | **Ameen** | Bounce, count +1 once; "Ameen ✓"; cannot add twice | |
| MU-9.4 | Older than 30 days | Under "Older" | |

### MU-10 Donation Campaigns

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-10.1 | Follow `TESTD004` → Donation Campaigns | 2 active, 1 completed (124 %), 1 closed ("This campaign has ended…"). **Do not pay these** | |
| MU-10.2 | Your own campaign page | Photo, status pill, amount pair, progress bar + %, last updated, start/end/purpose, about | |
| MU-10.3 | **Donate Now** (Android, then iPhone) | UPI app opens with masjid name and UPI ID; **no amount**. Pay **₹1 only to your own UPI** | |
| MU-10.4 | **Show UPI QR Code** | Payee name, UPI ID + copy ("UPI ID copied"), QR | |
| MU-10.5 | Scan that QR from another phone's UPI app | Opens with the right payee | |
| MU-10.6 | **Save QR to gallery** → in UPI app "scan from gallery" | Saved picture has QR + payee + UPI ID; scan works | |
| MU-10.7 | Footer in all 4 languages | "Payments go directly to the masjid's verified UPI account…" | |
| MU-10.8 | Note if a UPI app warns/blocks a personal UPI ID | Expected for some personal IDs. Note it | |

### MU-11 Weekly Chanda

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-11.1 | Open (TESTD004 or your masjid with chanda ON) | This week amount, week range, note, 8-week bar chart (tap a bar → amount), "Reported by masjid admin." | |

### MU-12 Bayans

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-12.1 | List | Thumbnail, title, speaker · date, "YouTube" tag | |
| MU-12.2 | Open → nothing loads from YouTube until **Play** | "Plays from YouTube"; after tap the player plays; full screen works | |
| MU-12.3 | Brother vs Sister phone | Sisters-only bayan visible only on Sister phone | |

### MU-13 Adhkar · Ruqyah · Ask questions · Blood camp

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-13.1 | Adhkar list | Ordered dhikr, repeat count, tap counter with a vibration tick | |
| MU-13.2 | Ruqyah | Sections in order (Nazar, black magic, Shifa, Daily, General); "Added by <masjid>" for masjid text | |
| MU-13.3 | **Ask questions** on a Sister phone, then a Brother phone | Sister sees the sister contact; Brother does not; **Message** opens WhatsApp with "Assalamu alaikum"; number never printed | |
| MU-13.4 | Blood camp card | Date, time, place, Contact on WhatsApp | |

### MU-14 Help the needy & My zakat

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-14.1 | TESTD004 → Help the needy | 4 fake people, least-funded first ("Test B. ₹0 of ₹25,000" on top). **Do not pay** | |
| MU-14.2 | Tap a person → Pay with UPI / Show UPI QR | UPI opens to the **person**, no amount; phone number and private note **nowhere** | |
| MU-14.3 | **Zakat-eligible** chip | Filters | |
| MU-14.4 | Pay a zakat-eligible person (₹1 to your own UPI on your own test person) → come back | "Log this in My zakat?" → Log it → amount → Save. Non-zakat person: no question | |
| MU-14.5 | Settings → **My zakat** → Set amount owed → Add 2 payments (one bigger than what is left) → remove one | Remaining goes down, never below ₹0; note says saved only on this phone and the app does not calculate zakat | |

### MU-15 Updates tab

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-15.1 | Open | Timeline across all masjids, newest first, "Today / Yesterday / date" headers; unseen dots clear after 1.5 s | |
| MU-15.2 | Chips: All · Announcements · Dua · Donations · Hadith & Quran · Bayans · Timings · Chanda | Each filters; Donations rows show "₹… raised of ₹…"; Chanda rows "₹… collected in the week of …" | |
| MU-15.3 | Scroll far | More items load | |
| MU-15.4 | Bell on Home | Red dot when there are unseen updates | |

### MU-16 Notifications

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-16.1 | Android: Settings → Notifications → Turn on | Status "On" | |
| MU-16.2 | iPhone in Safari (not installed), then installed app | Safari: told to install first; installed: prompt works | |
| MU-16.3 | Admin publishes | Both phones get it within ~1 min, title = masjid name, in each phone's language | |
| MU-16.4 | Tap with app closed | Opens that exact item | |
| MU-16.5 | Mute a masjid (bell on masjid page, or Settings → Notifications list) | No more pushes from it; content still shows | |
| MU-16.6 | Restart the phone, publish again | Still arrives | |
| MU-16.7 | Block notifications in phone settings → open app Settings → Notifications | Shows "Blocked in phone settings" with fix-it help | |

### MU-17 Qibla

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-17.1 | Home → compass icon | Explanation before asking location (iPhone: motion too) | |
| MU-17.2 | Allow location, hold flat in a masjid | Arrow matches the mihrab within a few degrees; "Qibla is N° from North"; distance to Makkah | |
| MU-17.3 | Turn until aligned | Turns green, gentle pulse, one vibration (Android), "You are facing the Qibla" | |
| MU-17.4 | Turn fast, pass North | Smooth, no jumps | |
| MU-17.5 | Deny location | "Using: <first followed masjid>" | |
| MU-17.6 | Laptop | Dial North-up, degrees shown + short hint | |
| MU-17.7 | Urdu | N/E/S/W letters not mirrored | |

### MU-18 Settings

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-18.1 | Language | Sheet with 4 languages; switches instantly | |
| MU-18.2 | Brother / Sister | Changes which bayans and Ilm contacts show | |
| MU-18.3 | Notifications | Status + per-masjid mute switches | |
| MU-18.4 | Saved | Bookmarked items | |
| MU-18.5 | Vibration (Android) | Off → no vibrations (Ameen, Qibla, counters) | |
| MU-18.6 | Install app | Platform guide; says installed when it is | |
| MU-18.7 | **My data** | Lists exactly what is on the server (random app ID, language, brother/sister, follows, notification token) and what is on the phone. **No name, phone or location** | |
| MU-18.8 | Privacy Policy · Terms · Content Policy · Licenses | All open in 4 languages; marked DRAFT for now | |
| MU-18.9 | **Contact & Grievance** | Grievance Officer card + form (category, description, optional email/phone) → reference number `GR-…` *(contact needs O53)* | |
| MU-18.10 | About | Version, "Free forever. No ads, ever. No account. No tracking." | |
| MU-18.11 | **Clear all data** | Warning dialog → back to onboarding; My zakat empty again; masjids gone | |

### MU-19 Reporting

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-19.1 | ⋯ → Report on a notice, a dua, a campaign, a bayan, a masjid | Reasons list: misleading · hateful · not community related · fraud · personal info · copyright · other (+ details ≤ 500) | |
| MU-19.2 | Submit | Thank-you message; shows in Super Admin → Reports | |

### MU-20 Sharing & links

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-20.1 | Share a masjid | "Follow <Masjid> on Masjid Connect" + `/m/<code>` link; WhatsApp + Copy link | |
| MU-20.2 | Share a post → open the link in a private browser window | Read-only item + "Follow <masjid>" + "Open app" | |
| MU-20.3 | Open a removed post's link | "This content is no longer available" | |
| MU-20.4 | Open `/m/WRONG123` | Friendly not-found + "Scan again" | |

### MU-21 Offline

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| MU-21.1 | Airplane mode → close app → reopen | Opens; timings, Home, Updates show; "You're offline — showing saved timings." | |
| MU-21.2 | Wi-Fi without internet → wait 15 s | Same; banner goes away when internet returns | |
| MU-21.3 | Offline → tap Ameen → back online | Count is sent later (Android: by itself; iPhone: next open) | |
| MU-21.4 | Offline → open a bayan | "Connect to the internet to watch" | |
| MU-21.5 | Offline → a voice note you played before / never played | Played one plays; other says "Available when online" | |

---

## 3. Across the whole app (do once at the end)

| # | Check | How | Expected | ✅/❌ |
|---|---|---|---|---|
| X-1 | **All 4 languages** | Go through Home, a masjid, Settings, Admin Home, one Super Admin page in हिन्दी, اردو, తెలుగు | No English left over, no cut-off text, no □ boxes | |
| X-2 | **Urdu right-to-left** | Same screens in Urdu | Whole layout mirrored; back-swipe from the right edge; Arabic still correct; numbers readable | |
| X-3 | **Smoothness on cheap phone** | 5 min on Android A: switch tabs, open/close masjids, scroll fast, open sheets | No stutter, no white flashes; screens slide like iPhone apps | |
| X-4 | **Android back button** | On a sheet, then a screen | Closes the sheet first, then goes back one screen; doesn't exit the app | |
| X-5 | **Reduced motion** | Phone Accessibility → Remove animations ON | Screens fade instead of slide. Turn it off after | |
| X-6 | **Update message** | Ask Claude Code to deploy a tiny change → reopen app | "Update available" → tap → refreshes | |
| X-7 | **Privacy** | Look through every musalli screen | Never asks for name, phone, email or account | |
| X-8 | **Security headers** | securityheaders.com → both staging URLs | A+ | |
| X-9 | **Speed** | Laptop Chrome → Lighthouse → Mobile → staging app | Performance ≥ 90, Accessibility ≥ 95 | |
| X-10 | **Errors are friendly** | Turn internet off mid-action in admin (e.g. Publish) | Friendly message + retry, never raw error text or a blank screen | |

---

## 4. Score sheet (fill in when done)

| Area | Checks | ✅ | ❌ | ⚠️ | Blocked |
|---|---|---|---|---|---|
| Part 1 demo story | 18 | | | | |
| Super Admin (SA-1 … SA-14) | 66 | | | | |
| Masjid Admin (AD-1 … AD-20) | 101 | | | | |
| Musalli (MU-1 … MU-21) | 112 | | | | |
| Whole app (X-1 … X-10) | 10 | | | | |

When finished, send Claude Code the list of ❌ and ⚠️ items (with their IDs, e.g. "AD-5.8"). The fixes become the start
of Phase 09.

---

## 5. Reset after testing

- Super Admin → Settings: Hijri adjustment back, undertaking version back, notifications **resumed**, read-only
  **off**, banners **taken down**.
- Re-activate any masjid you suspended; remove test admins and test templates you don't need.
- Admin: turn Ramadan off, delete test notices/videos/needy people if you want a clean demo.

---

## 6. What is NOT ready yet (don't report these as bugs)

- Hadith / ayah / dua text is fake placeholder text until you import your verified library.
- Legal pages say **DRAFT** until your lawyer signs them off.
- Production site, Play Store app and pilot masjids: Phase 09.
- Payment hold is 10 minutes on staging (24 h in production).
- Some small Phase 09 items (automatic print-layout screenshots, extra moderation filters, illustrated empty states on
  Super Admin Reports / Grievances / Legal pages) are deferred on purpose (DECISIONS #182).

---

## 7. Bug report template (copy-paste to Claude Code)

```
BUG (Audit check #AD-5.8)
Phone: <model>, <Android / iOS version>, <Chrome / Safari>, installed: yes/no
Role: Musalli / Masjid Admin / Super Admin
Language: <en/hi/ur/te>   Brother/Sister: <..>
Steps:
1. ...
2. ...
Expected: ...
What happened: ...
How often: always / sometimes / once
Screen recording / screenshot: attached
```
