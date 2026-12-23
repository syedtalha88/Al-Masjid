# Your own Super Admin login is lost or stolen

> [Index](README.md) · The buttons in the app are tested by the automatic tests; you have not practised this as a drill yet. 🧪 Part C (database) was never tried on the real server. The command
> in "Get a new account" was used once, when staging was set up.

## How you notice it

- An alert, and it was not you: "New passkey on a Super Admin account", "Passkey removed from a Super Admin account", "Your Super Admin login ended", "A Super Admin was locked out".
- My account → **Logged-in devices** or **Logins** shows a phone you don't know.
- A phone with your Super Admin login is lost or stolen.
- The audit log shows actions "By" you that you did not do.

## First question: was more than the phone taken?

Your **PC**, your **e-mail** or your **password manager** too? Or are you not sure?

- **No, only the phone** → next section.
- **Yes, or not sure:** a stranger could undo everything you do below. So first, from a **clean device** (a phone or PC they never had), in this order. At each: new password, log out all other
  sessions, two-step login on.
  1. **E-mail.** With it, all other passwords can be reset.
  2. **Password manager.**
  3. **MongoDB Atlas** (<https://cloud.mongodb.com>). Now do [part C](#part-c--no-other-way-in-lock-it-in-the-database) for your account: this ends the stranger's access to the app.
  4. **Hostinger**, then **Cloudflare**, **GitHub**, **Google**, **Cloudinary**, **Brevo**.
  5. The keys on the server count as seen: [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server). Start [INCIDENT.md](INCIDENT.md) beside it (6-hour clock).

## First 10 minutes: lock the login out

Write down the time. Then take the **first** way that is possible for you:

| You have | Do |
|---|---|
| Another phone on which you are logged in as Super Admin | [Part A](#part-a--from-your-own-second-phone) |
| Another Super Admin you trust | [Part B](#part-b--another-super-admin-locks-you-out) |
| Neither, or the stranger was faster | [Part C](#part-c--no-other-way-in-lock-it-in-the-database) |

Did a stranger **use** the login already? Then don't take part A, take B or C: a new account is cleaner.

### Part A — from your own second phone

1. **My account** → **Logins**. Find the lost phone's login (look at the name and the date). Tap the **bin** next to it → **Remove** ★.
   You should see "Login removed". The lost phone is logged out at once and can't log in again. Your other phones are logged out too, and every open "Add another phone" link stops working.
2. **The app says "This is the login of this phone"?** Then both phones share one login (the phone's Google or Apple account copies it). Don't remove it here: you would lock yourself out. Take part B or C.
3. **The app says "This is your only way to log in"?** The same: part B or C.
4. **My account** → **Logged-in devices**: only your own phones are there.
5. Set up a new second phone: **My account** → **Add another phone**. On the new phone turn on **Alerts on this phone**.

### Part B — another Super Admin locks you out

1. Phone them. They must hear your voice, not read a message.
2. On **their** phone: Super Admin → **Settings** → **Super Admins** → your name → **Lock out** ★ → confirm.
   They should see "… is locked out". All your phones, logins and links are dead at once.
3. This can't be undone in the app. You get a new account: [below](#get-a-new-account).

### Part C — no other way in: lock it in the database

This works in a phone browser. You need your **MongoDB Atlas** login.

1. <https://cloud.mongodb.com> → project **mc-staging** (live app: the production project) → **Clusters** → **Data Explorer** → database **`masjid_connect`** → collection **`admin_users`**.
2. In the filter box type exactly this and tap **Find**:

   ```
   { role: "super_admin" }
   ```

   You see one block for each Super Admin. `display_name` tells you which is which.
3. On the hit account, tap the **pencil** (edit). Change **only** the word after `status` from `active` to `disabled`. Tap **Update**. Change nothing else.
   You should see `status: "disabled"`. From now on this account can't do anything: all its phones, logins and links are dead at the next tap.
   - Several Super Admins and you don't know which one is hit? Disable all of them. You get a new one in the next section.
   - **Can't get into Atlas?** Then close the admin app on the server: [README §5](README.md#5-the-emergency-switches), `service=api-admin`. Start it again only when you can lock the account.

## Get a new account

After part B or C, on the server ([how](README.md#4-reaching-the-server)):

1. Run (write your name):

   ```bash
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --bootstrap-super-admin --name "Your Name" --locale en --force-additional
   ```

   It prints a link, once. **It is a key to everything.** Don't send it by chat or mail. Open it on your phone (type it, or scan it from the
   screen) and set the login there. It works for 72 hours.
2. Log in. **My account** → **Add another phone** → set up the **second phone** now.
3. On both phones: **My account** → **Alerts on this phone** → on.
4. Super Admin → **Settings** → **Super Admins**: the old account shows "Locked out". Somebody you don't know is in the list? **Lock out** ★.

## Look what the stranger did

1. Super Admin → **Audit log** → **From** the last day you are sure about. Look for: masjids activated or unsuspended, new admins, new login links, UPI
   changes approved, UPI IDs shown again, settings changed, exports, phone numbers viewed. Then **Download CSV** ★.
2. Undo it: UPI → [UPI_FRAUD.md](UPI_FRAUD.md) · admins → [ADMIN_COMPROMISED.md](ADMIN_COMPROMISED.md) · **Settings** → look at every field and both switches.
3. **Lock or erase the lost phone:** Google "Find My Device" or Apple "Find My". Then remove it from your Google or Apple account.

## It is over when

The old login is gone from **Logins**, or the old account shows "Locked out". You can log in on two phones. Every action since the theft is checked.

## Write down

When the phone was lost, when and how you locked the login, the name of the new account, and each action you undid. After part C also that you changed the database by hand: the audit log
doesn't show it. Leave the old account in the database: it is evidence.

## Whom to tell

- A stranger was in: **CERT-In within 6 hours**, the lawyer the same day, and [INCIDENT.md, step 8](INCIDENT.md#steps) because a Super Admin can see personal data.
- Only lost, nothing used: write it down. Police report for the stolen phone.

## Do this today, so that you never need part C

Set up a **second phone** (owner task O41), best one with **another** Google or Apple account, so that the two phones don't share one login. Then a lost phone is a small problem.
