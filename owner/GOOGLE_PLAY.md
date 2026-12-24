# Google Play, step by step

For the owner. Prepared 24 Dec 2026 (PHASE_09 T9.7, DECISIONS #237, #238). Google's rules and menu names were read in the
Play Console help on that day; Google changes them often, so a button may have moved.

**What is ready:** the Android project, the store texts in four languages (drafts), icon and feature graphics, the
script for screenshots, the draft of the Data safety form below.
**What only you can do:** everything on this page. The order matters.

> Never send a password, the file `masjid-upload.jks` or a photo of your ID in this chat.

| Step | Owner task | When | Time |
|---|---|---|---|
| 1 | O97 Developer account | now (Google checks your identity, that can take days) | 30 min |
| 2 | O98 Package name | now, one word | 2 min |
| 3 | O99 Upload key | after step 2 | 10 min |
| 4 | O99 First upload, internal testing | after the next staging update | 30 min |
| 5 | O100 Copy the fingerprints | right after step 4 | 5 min |
| 6 | O101 Phone checks | after the staging update that follows step 5 | 20 min |
| 7 | O102 Store page and Data safety form | with production (T9.6), after the lawyer's review | 1–2 h |
| 8 | O103 Closed test, then ask for production | after step 7, only for a personal account | 14 days or more |

## Step 1: developer account (O97)

Fee: **25 US dollars, once** (Visa or Mastercard; no prepaid card). If the identity check fails, the fee is not paid back.

First decide the kind of account ([legal page, B8](LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md)):

- **Personal:** in your name. Before the app can be public, **12 people must have the app from a closed test for 14 days
  in a row**. You also confirm that you have an Android phone, with the Play Console app.
- **Organisation:** for a registered Trust or Section 8 company. It needs a D-U-N-S number (free, takes weeks). The rule
  of the 12 people does not apply.

1. Open <https://play.google.com/console/signup> with the Google account that shall own the app for good. Not a private
   account that somebody else also uses.
2. Turn on 2-step verification for this Google account first (authenticator app, not SMS).
3. Choose the kind of account, fill in your legal name exactly as on your ID, pay the fee.
4. Upload the ID when Google asks, and wait for the mail that says you are verified.
5. Tell Claude Code: "O97 done, personal" or "O97 done, organisation".

## Step 2: package name (O98)

The package name is the app's hidden id on Google Play. **It can never be changed after the first upload.** People see it
only in the web address of the store page.

Recommended: **`com.almasjids.app`**. It is your own domain backwards, and stays right if the app gets another name.

Tell Claude Code: "O98: yes" or your own wish.

## Step 3: make the upload key (O99, part 1)

The upload key proves to Google that a new version comes from you. If it is lost, Google can replace it. If it is stolen,
tell Google at once.

1. Open PowerShell (Windows key, type `powershell`, Enter).
2. Paste this and press Enter. It asks for a new password (make a long one in your password manager), then for your name:
   you may leave those questions empty, and type `yes` at the end.

   ```powershell
   & "C:\Program Files\Java\jdk-17\bin\keytool.exe" -genkeypair -keystore "$HOME\Documents\masjid-upload.jks" -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```

3. Put a copy of `Documents\masjid-upload.jks` on your USB stick and into the password manager, next to its password.

## Step 4: first upload to internal testing (O99, part 2)

"Internal testing" is a private test for up to 100 people you choose. Nothing is public. Until production exists, this
test app opens the **staging** site and is called "Masjid Connect (staging)".

1. Ask Claude Code: "build the bundle for internal testing". It makes `android\out\masjid-connect-staging-1-unsigned.aab`.
2. Sign it. In PowerShell (it asks for your key's password):

   ```powershell
   cd "C:\AL Masjid\android\out"
   & "C:\Program Files\Java\jdk-17\bin\jarsigner.exe" -keystore "$HOME\Documents\masjid-upload.jks" -sigalg SHA256withRSA -digestalg SHA-256 -signedjar masjid-connect-staging-1.aab masjid-connect-staging-1-unsigned.aab upload
   ```

   The last lines must say `jar signed.` A warning about a self-signed certificate is normal.
3. Play Console → **Create app**. Name: Masjid Connect. Package name: the one of step 2, **check every letter**. Language:
   English (India). App, not game. Free. Your contact e-mail. Tick the declarations → **Create app**.
4. Left menu → **Test and release → Testing → Internal testing**. Tab **Testers** → **Create email list** → your own Gmail
   address and those of your helpers → **Save changes**.
5. **Create new release**. Leave Google's app signing as it is. Upload `masjid-connect-staging-1.aab` (the file **without**
   "unsigned"). **Next → Save and publish**.
6. Tab **Testers** → copy the link for testers.

## Step 5: copy the fingerprints (O100)

They tell Android that app and website belong together. Until this is done the app shows an address bar on top. That is
expected.

1. Play Console → your app → **Protected with Play → Play Store protection → Manage Play app signing**. If you can't find
   it, type "app signing" into the search field of the Play Console.
2. Under **App signing key**, copy every **SHA-256** fingerprint. Google may show **three**: copy all of them. Not the one
   under "Upload key".
3. Paste them into this chat. They are public, not secret. Claude Code puts them into the app and updates staging.

## Step 6: phone checks (O101)

On an Android phone with one of the testers' Google accounts. Remove the old installed web app from the phone first.

| # | Do | You should see |
|---|---|---|
| 1 | Open the testers' link on the phone, accept, install from Google Play | "Masjid" with the green icon |
| 2 | Open the app | Green mark on a light page, then the app. **No address bar on top** |
| 3 | Follow a masjid, turn on notifications | Android asks "Allow **Masjid Connect** to send notifications?" |
| 4 | Send a notice from the admin app, phone locked | A notification with our icon, from the app and not from Chrome. A tap opens the notice |
| 5 | Send yourself a masjid's share link on WhatsApp (`…/m/…`), tap it | The app opens at this masjid, not the browser |
| 6 | The same with a shared post (`…/p/…`) | The app opens at the post |
| 7 | Donate → pay button, scan the QR code, Qibla | Your UPI app opens; the camera and the compass work |
| 8 | Hold the app icon | "Updates" and "Qibla" |

Tell Claude Code what differs. If the address bar is still there an hour after the staging update, say so.

## Step 7: store page and forms (O102)

Only when production is live (T9.6) and the privacy policy has been reviewed (O55): today the public page says DRAFT.
Claude Code then builds the production file with the next version number; sign and upload it as in step 4.

**Store page** (Play Console → **Grow users → Store presence → Main store listing**; other languages with "Manage
translations"):

| Field | Where it is |
|---|---|
| App name | Masjid Connect |
| Short and full description | `android\store\listing\en.json`, `hi.json`, `ur.json`, `te.json`. **Hindi, Urdu and Telugu are drafts: a native speaker must read them first** (with O31). Claude Code prints them ready to copy when you ask |
| App icon, feature graphic | `android\store\graphics\` |
| Phone screenshots | **Not ready on purpose.** See below |

**Screenshots:** the pictures made today show "Test Masjid" and marked sample texts. They are not fit for a public store.
Once two or three real masjids are on production with approved content, and they agree to be shown, Claude Code makes the
final set in four languages with one command. Look at each one before you upload it.

**Privacy policy address:** `https://app.almasjids.com/legal/privacy.html`

**Tell the lawyer (O55):** Google wants the policy to name who is behind the app and how to reach them. The draft only
points to a page in the app. The final text needs a name and an e-mail address.

**App content** (Play Console → **Monitor and improve → Policy and programs → App content**):

| Question | Answer | Why |
|---|---|---|
| Ads | No | There are none |
| App access | "All functionality is available without special access". Add: "To see content, tap Enter code and type `<code of a masjid that agreed>`" | Without a masjid the app is almost empty, and Google's testers would think it is broken |
| Content rating | Fill in truthfully: people can see posts written by others; no violence, gambling, sex, drugs | Masjids write the posts |
| Target audience | 18 and over is simplest. A lower age brings Google's extra rules for families. Ask the lawyer | The app asks no age |
| Financial features | None of the listed ones. The app opens the person's own UPI app and never handles money | If Google asks: donations go directly to the masjid |
| Health, news, government | No | |

**Points Google may ask about:** (1) Donations: Google's payment system must not be used for tax-exempt donations or for
money between people. Drives for a person in need are the second kind; not every masjid is tax-exempt. Ask the lawyer
together with O55. (2) Posts by others: the app has terms, "Report" on every post, and you remove posts within fixed times.

### Data safety form (draft)

Drafted on 24 Dec 2026 from what the app really stores (`docs/02_DATA_MODEL.md` §2 and §6, the public API, the privacy
notice). It covers the **musalli app**; the masjids' admin app is not on Google Play. If the app changes, this must change.

**First page:** collects or shares data: **Yes** · all data encrypted on the way: **Yes** · ways to create an account:
**none** · people can ask for deletion: **Yes** (in the app: Settings → Clear all data).

**Shared with third parties: No**, for every type. The companies that work for us (server host, MongoDB Atlas,
Cloudflare, Cloudinary for photos and voice notes, Sentry, and the phone's push service by Google, Apple or Mozilla if
notifications are on) are "service providers" in Google's words, which is not sharing.

| Google's data type | Collected | Required or optional | Purpose to tick | What it is here |
|---|---|---|---|---|
| Personal info → **Other info** | Yes | Required | App functionality | The brother / sister choice. The language is stored too |
| Personal info → **Political or religious beliefs** | Yes (recommended) | Required | App functionality | The list of followed masjids lets one guess a religion. Nothing asks for it directly. **Your decision with the lawyer**; saying it is the safe side |
| Personal info → **Email address** and **Phone number** | Yes | Optional | App functionality; Fraud prevention, security and compliance | Only if somebody writes a contact into the grievance form. Stored encrypted |
| App activity → **App interactions** | Yes | Required | App functionality | Followed and muted masjids, "Ameen" on a post, the day of the last use |
| App activity → **Other user-generated content** | Yes | Optional | App functionality; Fraud prevention, security and compliance | Text of a report or a grievance |
| App info and performance → **Crash logs**, **Diagnostics** | Yes, once error reports are switched on (O6) | Required | App functionality | Technical error reports. Phone numbers, e-mail, UPI and internet addresses and ids are removed before they are sent. There is no filter for people's names; the app does not know the name of a musalli |
| Device or other IDs → **Device or other IDs** | Yes | Required | App functionality; Fraud prevention, security and compliance | The random app id with the kind of device (Android, iPhone, computer or other); the notification address if notifications are on |

"Processed ephemerally": **No** for all of these. They are stored.

**Not collected, answer No:** name, address, race, sexual orientation; exact and approximate location (Qibla and prayer
times are worked out on the phone); payment info and purchase history (the UPI app does the payment); health and
fitness; messages; photos and videos (the camera only reads the QR code, on the phone); voice; files; calendar;
contacts; search history; installed apps; web history. The zakat list stays on the phone.

**Three things to know if Google or the lawyer asks:**

- Internet addresses (IP) are not stored in the app's records or in the server's request log. The limits against misuse
  remember an address for a minute up to one day. (Until 24 Dec 2026 the web server wrote a full line, with the address and
  the browser's name, when an answer broke off. The locked log archive of the **test site** can still hold a few such lines;
  they are deleted by themselves after 200 days. The live site has never had them.) Cloudflare, our network provider, sees it. Cloudinary does not: our
  server fetches photos and voice notes there without address, browser or page (DECISIONS #246). Google has no field for it.
- Cloudflare's robot check runs when a phone is registered, and when a report or a grievance is sent.
- A bayan video loads from YouTube only after a tap on Play. From then on YouTube's own rules apply.

**Deletion:** "Clear all data" deletes the app's record at once. Without use it goes after 180 days. Reports stay 1 year
after they are closed, grievances 3 years after they are resolved.

## Step 8: closed test (O103, personal account only)

1. **Test and release → Testing → Closed testing**: create a track and a list with **at least 12 people**. Invite about
   20, for example from the pilot masjids, because somebody always leaves.
2. All must accept and stay in the test for **14 days in a row**. Somebody who leaves and comes back starts again.
3. Then Dashboard → **Apply for production** and answer the questions truthfully: what the testers said, what was changed.
   Google usually answers within 7 days.

## Later updates

The web app updates itself; Google Play needs nothing. A new upload is needed only when Google asks for a newer Android
version (each year in August), or when the app's name, icon or colours change.
