# Your own Super Admin login is lost or stolen (break-glass)

> [Index](README.md) · 🧪 The database step and the whole page were never tried on the real server. The command in step 5 was used once,
> when staging was set up.
>
> ⚠ The app has **no button** to remove one of your own logins or another Super Admin, although one alert says "remove it in Account". This page is the way
> around it (follow-up F81).

## How you notice it

- The alert "New passkey on a Super Admin account", and it was not you.
- Account → **Logged-in devices** or **Logins** shows a phone you don't know.
- A phone with your Super Admin login is lost or stolen.
- The audit log shows actions "By" you that you did not do.

## Which case is it?

| Case | Do |
|---|---|
| **A.** Phone lost, but it has a good screen lock, nothing strange happened, and you have a second phone | Part A |
| **B.** Somebody else could use it, or did use it, or you can't log in at all | Part B, now |

## Part A — lost phone, no sign of misuse

1. On your second phone: Account → **Log out all devices**. The lost phone is logged out. You must log in again.
2. The lost phone's login still exists, protected only by its screen lock. So do Part B today as well, in peace. It gives you a clean new account.
3. Lock or erase the lost phone: Google "Find My Device" or Apple "Find My".

## Part B — break-glass

**First 10 minutes: lock the account in the database.** This works in a phone browser. You need your **MongoDB Atlas** login.

1. Write down the time. The 6-hour clock runs if a stranger was in ([INCIDENT.md](INCIDENT.md)).
2. <https://cloud.mongodb.com> → project **mc-staging** (live app: the production project) → left menu **Data Explorer** → database **`masjid_connect`** →
   collection **`admin_users`**.
3. In the filter box type exactly this and search:

   ```
   { role: "super_admin" }
   ```

   You see one block for each Super Admin. `display_name` tells you which is which.
4. On the hit account, tap the **pencil** (edit). Change **only** the word after `status` from `active` to `disabled`. Tap **Update**. Change nothing else.
   You should see `status: "disabled"`. From now on this account can't do anything: all its phones, logins and links are dead at the next tap.
   - Several Super Admins and you don't know which one is hit? Disable all of them. Step 5 gives you a new one.
   - **Can't get into Atlas?** Then close the admin app on the server: [README §5](README.md#5-the-emergency-switches), `service=api-admin`. Start it again
     before step 5 only when you can lock the account.

**Get a new account.** On the server ([how](README.md#4-reaching-the-server)):

5. Run (write your name):

   ```bash
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --bootstrap-super-admin --name "Your Name" --locale en --force-additional
   ```

   It prints a link, once. **It is a key to everything.** Don't send it by chat or mail. Open it on your phone (type it, or scan it from the
   screen) and set the login there. It works for 72 hours.
6. Log in. Account → **Add another phone** → set up the **second phone** now.
7. On both phones: Account → **Alerts on this phone** → on.

**Look what the stranger did.**

8. Super Admin → **Audit log** → **From** the last day you are sure about. Look for: masjids activated or unsuspended, new admins, new login links, UPI
   changes approved, settings changed, exports, phone numbers viewed. Then **Download CSV** ★.
9. Undo it: UPI → [UPI_FRAUD.md](UPI_FRAUD.md) · admins → [ADMIN_COMPROMISED.md](ADMIN_COMPROMISED.md) · Settings → look at every field and both switches.
10. Was your **PC, e-mail or password manager** taken as well? Then the server and all keys count as seen: change those account passwords from a clean
    device, log out all sessions there, then [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server).

## It is over when

The old account shows `disabled` in Atlas, you log in with the new one on two phones, and every action since the theft is checked.

## Write down

When the phone was lost, when you disabled the account, the name of the new account, and each action you undid. Leave the old account in the database: it is
evidence.

## Whom to tell

- A stranger was in: **CERT-In within 6 hours**, the lawyer the same day, and [INCIDENT.md, step 8](INCIDENT.md#steps) because a Super Admin can see personal data.
- Only lost, nothing used: write it down. Police report for the stolen phone.

## Do this today, so that you never need Part B

Set up a **second phone** (owner task O41). Then a lost phone is a small problem.
