# Client demo script: Masjid Connect (19 Dec 2026)

> **For:** you (the owner), presenting to the client. One phone shows the musalli app, one shows the admin app, and the
> laptop shows the Super Admin.
> **How long:** about 25 minutes, then questions.
> **Where:** staging, `https://app-staging.almasjids.com` (musalli) and `https://admin-staging.almasjids.com` (admin +
> Super Admin). The demo build reaches staging only after **O60** (see "Before the demo").
> Each step has **Tap** (what you do), **They see** (what the client sees) and **If it goes wrong** (what to do).

---

## Before the demo (the morning of, 30 minutes)

| # | Check | Why |
|---|---|---|
| B1 | Staging runs the demo build. Open `https://admin-staging.almasjids.com/api/admin/health`: you should see `"ok":true` and, under `version`, the release Claude Code gave you | Without **O60** (Atlas roles) staging keeps the old build: no e-mail login, no Masjid-e-Noor |
| B2 | Musalli phone: Chrome → `app-staging.almasjids.com` → ⋮ → **Install app** → open it **from the home-screen icon** | Push notifications and the full-screen look need the installed app |
| B3 | Admin phone: Chrome → `admin-staging.almasjids.com` → ⋮ → **Install app** → log in once (screen lock, or e-mail if **O62** is done) | So the login during the demo takes one tap |
| B4 | Laptop: log in to the Super Admin. Open **Masjids → Masjid-e-Noor (Demo) → QR poster → A4** and leave it full screen | The musalli phone scans this poster in step 1 |
| B5 | Your admin login must be an admin of **Masjid-e-Noor (Demo)**. If it isn't: Super Admin → that masjid → **Admins → Add admin** → open the invite link on the Admin phone | The admin steps publish from the demo masjid |
| B6 | Musalli phone: if the masjid is already followed from a practice run, go to **My Masjids → Masjid-e-Noor → Unfollow** | So the client sees the scan → follow moment |
| B7 | Both phones: volume on, Do Not Disturb **off**, battery > 50 %, mobile data or good Wi-Fi | Push sound, no surprises |

**What depends on your pending items:**
- **O62 (e-mail account):** without it, admins log in with the **screen lock**, and the self-registration step (step 12)
  cannot send its code. Skip step 12, or show the Super Admin's "Masjids asking to join" screen instead.
- **O61 (Google sign-in):** without it, the "Continue with Google" button is hidden. Don't mention Google.
- **Voice notes:** none in the demo masjid yet (you add them during final testing). Don't promise one on screen.
- Legal pages show a "DRAFT, requires legal review" badge until **O55**. If asked, say the lawyer's review is in progress.
- Hadith, ayah and dua text come from QuranEnc / HadeethEnc. On staging they are switched on for the demo, marked
  "scholar review pending" (DECISIONS #203). If asked, say a scholar reviews every entry before launch.

---

## The demo

| # | Who | Tap | They see | If it goes wrong |
|---|---|---|---|---|
| 1 | 📱 Musalli | Open the app → Welcome → language **English** → Brother → Privacy → **Scan masjid QR** → point at the laptop poster | Corners turn green → "Masjid-e-Noor (Demo)" preview with its photo → **Follow masjid** → the masjid's page opens | Camera blocked: tap **Enter code instead** and type `N00R2026` (N, zero, zero, R, 2026). Say: "the poster also prints the code for phones without a camera." |
| 2 | 📱 Musalli | Accept **Turn on notifications** → Allow | The phone's own permission prompt | Prompt never appears: Settings → Notifications → turn on. Say it once; don't dwell on it. |
| 3 | 📱 Musalli | **Home** | Today's five prayers with jamaat times, the next prayer counting down, Hijri date, Jumu'ah times | Times blank: pull down to refresh. Still blank: go to step 4 and come back. |
| 4 | 📱 Musalli | Scroll the feed: notices, blood camp, dua requests, donation drive with its photo and progress bar | A live masjid's week, all in one place. Point out: no account, no phone number, no ads | Feed empty: check B1 (the old build has no Masjid-e-Noor). |
| 4b | 📱 Musalli | Masjid page → **Bayans** → tap **Special bayan at Kartarpur** → Play | The bayan plays inside the app. Point out: the musalli chose *Brother* in step 1, so the sisters-only bayan is not listed for him | Doesn't play: check the phone's data; YouTube itself serves the video. Skip to step 5. |
| 5 | 📱 Musalli | **Settings → Language → اردو**, then **తెలుగు**, then back to English | The whole app switches. Urdu mirrors right-to-left | – |
| 6 | 📱 Musalli | Home → **Qibla direction** → **Turn on compass** if asked → hold the phone flat and turn | The arrow turns with the phone; "You are facing the Qibla" when it points up; distance to Makkah | Arrow jumps around: move the phone in a figure of 8, away from metal. Location refused: it uses the masjid's location instead. Say: your location stays on the phone. |
| 7 | 📱 Musalli | Donation drive **Roof repair before the monsoon** → **Donate Now** → **Pay with UPI** | The phone's UPI apps open with the masjid's UPI ID filled in. **Close it, don't pay**: the UPI ID is a fake `…@okexample` | No UPI app opens (laptop / iPhone): tap **Show UPI QR Code** instead. Say: "money goes straight to the masjid's own UPI. We never touch it." |
| 8 | 📱 Admin | Open the admin app → **Log in** (screen lock, or e-mail code if O62 is done) | Admin Home: masjid name, follower count (now one more), grouped tiles and quick actions | "Login didn't work": tap Log in again. Still failing: use the laptop's Super Admin to show the screens instead. |
| 9 | 📱 Admin | **Notice** → **Write your own** → title and message → **Preview** (switch the preview language) → **Publish** | "Published. N people will be notified." | Publish button disabled: a required time is missing. The screen points to it. |
| 10 | 📱 Musalli | Wait up to a minute | The notification arrives. Tap it: the app opens **on that notice** | No push in 2 minutes: pull down on Home; the notice is there. Say push depends on the phone's battery saver. |
| 11 | 📱 Admin | **Prayer Times** → move Isha jamaat by 15 min → **Save** (Notify on) | Summary "Isha jamaat 8:15 → 8:30"; the musalli phone gets a push and Home shows the new time | Same as step 10. |
| 12 | 📱 Admin (logged out) or 💻 | `admin-staging.almasjids.com` → **Register your masjid** → confirm an e-mail → fill in the masjid → send | "Request sent. We will check your masjid" | Needs **O62**. Without it, skip to step 13 and show an existing request. |
| 13 | 💻 Super Admin | **Dashboard** → **Masjids asking to join** → open the request → **Approve** | The masjid is created; the applicant becomes its admin and can log in with their e-mail | Nothing in the list: skip. Show **Masjids** and the masjid page instead. |
| 14 | 💻 Super Admin | **Masjids → Masjid-e-Noor → QR poster** (A4 / A5, four languages) | The printable poster every masjid gets | – |
| 15 | 💻 Super Admin | **Reports**, **Grievances**, **Audit log** (one minute) | Moderation, the 24-hour grievance clock, every action logged | – |

**Closing line:** free, no ads, no accounts for musallis, four languages, and the money goes straight to the masjid.

---

## After the demo

- Tell Claude Code how it went and anything the client asked for. Phase 9 resumes after the demo (DECISIONS #202).
- **O67:** set `STAGING_SEED=test` on the staging server so the test masjids come back for testing.
- Unfollow / delete nothing else: the worker refreshes Masjid-e-Noor every day by itself.
