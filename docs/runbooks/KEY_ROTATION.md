# Changing passwords and keys

> [Index](README.md) · Where every key lives: [DEPLOY.md §4](DEPLOY.md#4-where-configuration-and-secrets-live)
>
> Tried on a PC with test files on 23 Dec 2026: Redis, session pepper, field key. The database script ran on staging (O59, O60). **Everything else here is 🧪.** Do the
> [practice run](#practice-run-on-staging) before you need it.

## When

- **At once:** somebody could have seen a key (chat, screenshot, public code, stolen PC, break-in).
- **Calmly:** a person with access leaves, or once a year for the ones marked "yearly".

## First 10 minutes, if a key was seen

1. Write down the time and **which** key. Take the public place offline if you can (delete the message or file). That is **not enough**: change the key anyway.
2. Was it used by a stranger? Look for strange logins at that service → [INCIDENT.md](INCIDENT.md), 6-hour clock.
3. Find the key in this table and do only that part.

| Key seen | Part | What users notice |
|---|---|---|
| Database password (`MONGODB_URI…`) | [Database](#database-passwords-atlas) | nothing |
| Redis password | [Redis](#redis-passwords) | nothing |
| `SESSION_PEPPER` | [Session pepper](#session-pepper) | ⚠ all admins must log in again; e-mail / Google login stops |
| `FIELD_ENCRYPTION_KEY` | [Field key](#field-key), with Claude Code | nothing |
| Grievance key | [Grievance key](#grievance-key), with Claude Code | nothing |
| Cloudinary key | [Cloudinary](#cloudinary-key) | nothing |
| Turnstile secret | [Turnstile](#turnstile-secret) | nothing |
| Cloudflare purge token | [Cloudflare](#cloudflare-purge-token) | nothing |
| Mail (Brevo) or Google login secret | [Mail and Google](#mail-and-google-login) | nothing |
| VAPID private key | [VAPID](#vapid-the-notification-key), only with Claude Code | ⚠ **every phone loses notifications** |
| Release signing key, SSH, WireGuard, log key, certificates | [The others](#the-others) | nothing |
| All of them (server or PC was taken) | [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server) | |

## Rules for every part

- Never paste a key into a chat, not even to Claude Code. Never type a key into a line that starts with `sudo`: these lines are stored for 200 days.
- One key at a time. Check that all works, then the next.
- After you finish: **make a new offline copy of the settings** ([SERVER_LOST.md, preparation](SERVER_LOST.md#preparation-today-15-minutes)). The old copy has the old key.

**Start** (on the server, [how](README.md#4-reaching-the-server)):

```bash
sudo -i
E=/etc/masjid-connect/staging
mkdir -m 700 /root/before-rotation && cp -p $E/*.env /root/before-rotation/
```

The line now ends with `#`. `mkdir` says "File exists"? A copy of last time is still there: look at the end of this section, remove it, and start again.

**Finish:**

```bash
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

- It must end with `deployed <long code>`. Open the [three health pages](README.md#2-first-look-2-minutes-works-on-a-phone).
- It says `unhealthy`? The old version keeps running. Put the old files back with `cp -p /root/before-rotation/*.env $E/` and send Claude Code the lines
  (without keys).
- All good? Delete the copy, because old keys are in it: `shred -u /root/before-rotation/* && rmdir /root/before-rotation`, then `exit`.

**To write a value into a file:** `nano $E/api-admin.env` → find the line `NAME=` → replace what stands after `=` → `Ctrl+O`, `Enter`, `Ctrl+X`. No spaces, no quotes.

## Database passwords (Atlas)

Yearly. All four users get new passwords at once.

1. Atlas: make a temporary service account, exactly as in **O59, parts 1 and 2**, of [your task list](../../owner/MY_PENDING_TASKS.md).
2. **Start** (above), then:

   ```bash
   bash /usr/local/lib/masjid-connect/atlas-users.sh staging
   ```

   It asks five things (same as O59, part 5). It must end with `== done — now delete the service account…`.
3. **Finish at once.** Until the restart, the running app still has the old passwords and can lose the database.
4. Check: `/usr/local/lib/masjid-connect/deploy.sh staging --verify-roles` → every line PASS.
5. Atlas → delete the service account (O59, part 7).

In a hurry, and only one user was seen: Atlas → **Security** → **Database Access** (newer name: **Database & Network Access**) → the user → **Edit** → new password. The app loses the database until you did steps 1 to 4.

## Redis passwords

Yearly. **Start**, then copy the whole block:

```bash
sed -i 's/^REDIS_URL_PUBLIC=.*/REDIS_URL_PUBLIC=/' $E/api-public.env
sed -i 's/^REDIS_URL_ADMIN=.*/REDIS_URL_ADMIN=/' $E/api-admin.env
sed -i 's/^REDIS_URL_WORKER=.*/REDIS_URL_WORKER=/' $E/worker.env
sed -i "s|^REDIS_HEALTH_PASSWORD=.*|REDIS_HEALTH_PASSWORD=$(openssl rand -hex 24)|" $E/redis.env
bash /usr/local/lib/masjid-connect/make-env.sh staging --force
diff <(cat /root/before-rotation/*.env | grep -o '^[A-Z0-9_]*=' | sort) <(cat $E/*.env | grep -o '^[A-Z0-9_]*=' | sort)
```

- `Kept as they were (not in the template)` with names like `SENTRY_DSN` is fine: these are lines that were added by hand.
- The last line compares only the **names**, not the keys. It should show nothing.
- It shows lines with `<`, for example `< SENTRY_DSN=`? Then the server still has the scripts from before O83, which lose such lines. Put each one back: find it with
  `grep -l '^SENTRY_DSN=' /root/before-rotation/*.env` (shows the file) and copy it with
  `grep '^SENTRY_DSN=' /root/before-rotation/worker.env >> $E/worker.env` (use the file and the name that you saw).

Then **Finish**. During the restart, logins may fail for a minute.

## Session pepper

⚠ Only if it was seen. It logs out **every** admin and you, and all open login links stop working. **E-mail and Google login stop for every masjid admin** until each gets a new link
(Masjids → the masjid → the admin → **Lost phone: new login**). Logins with the phone's screen lock keep working.

**Start**, then:

```bash
sed -i "s|^SESSION_PEPPER=.*|SESSION_PEPPER=$(openssl rand -base64 32)|" $E/api-admin.env
```

**Finish**, and log in again.

## Field key

It locks phone numbers and other private fields in the database. **Do it only with Claude Code**: the old key must stay in the file, because nothing locks the old values again with
the new key (follow-up F86). So a stranger who has the old key **and** a copy of the database could still read old values. Tell your lawyer if both were seen.

**Start**. Choose a new name in the fourth line that was never used before (`staging2`, then `staging3` …). Copy the whole block:

```bash
OLD_ID=$(sed -n 's/^FIELD_ENCRYPTION_KEY_ID=//p' $E/api-admin.env)
OLD_KEY=$(sed -n 's/^FIELD_ENCRYPTION_KEY=//p' $E/api-admin.env)
OLDER=$(sed -n 's/^FIELD_ENCRYPTION_OLD_KEYS=//p' $E/api-admin.env)
NEW_ID=staging2
NEW_KEY=$(openssl rand -base64 32)
for f in api-admin worker; do
  sed -i -e '/^FIELD_ENCRYPTION_/d' -e '$a\' $E/$f.env
  printf 'FIELD_ENCRYPTION_KEY=%s\nFIELD_ENCRYPTION_KEY_ID=%s\nFIELD_ENCRYPTION_OLD_KEYS=%s\n' "$NEW_KEY" "$NEW_ID" "$OLD_ID:$OLD_KEY${OLDER:+,$OLDER}" >> $E/$f.env
done
unset OLD_KEY OLDER NEW_KEY
grep -c '^FIELD_ENCRYPTION_' $E/api-admin.env $E/worker.env
```

The last line must show `:3` for both files. **Finish.** Check: Super Admin → an admin → **Show phone** ★ still shows the number.
**Never delete `FIELD_ENCRYPTION_OLD_KEYS`.** Without it, old phone numbers can't be read any more.

## Grievance key

With Claude Code. The steps are those of **O53** in [your task list](../../owner/MY_PENDING_TASKS.md), with the new name `g2`, and one line more in `api-admin.env`:
`GRIEVANCE_SEAL_OLD_KEYS=g1:<the old GRIEVANCE_SEAL_PRIVATE_KEY value>`. ⚠ O53's fourth step deletes all `GRIEVANCE_SEAL_` lines: copy the old value first. Keep the old key in the
password manager for 3 years. Check: an old message → **Show contact** ★ still opens.

## Cloudinary key

Yearly. `api-admin` and `worker` have **separate** keys. Change the one that was seen.

1. <https://console.cloudinary.com> → **Settings** → **API Keys** → **Generate New API Key** → confirm with the code from the e-mail. Name it. Give it the same rights as the old one.
2. **Start** → write `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` into `api-admin.env` **or** `worker.env` → **Finish**.
3. Check: upload a photo in the admin app and see it in the musalli app.
4. Cloudinary → the **old** key → switch its status to disabled. Good for a day? Delete it.

## Turnstile secret

1. Cloudflare → **Turnstile** → the widget → **Settings** → **Rotate Secret Key**. The old one works for 2 more hours.
2. **Start** → write `TURNSTILE_SECRET` into `api-public.env` **and** `api-admin.env` → **Finish**, within the 2 hours.
3. Check: log in to Super Admin on a phone.

## Cloudflare purge token

1. Cloudflare → **My Profile** → **API Tokens** → the purge token → **⋯** → **Roll** → **Confirm**. The old one stops **at once**: until you finish, a removed post can stay visible for a short time.
2. **Start** → write `CF_API_TOKEN_PURGE` into `worker.env` → **Finish**.

## Mail and Google login

- **Brevo:** SMTP & API → **Generate a new SMTP key** → **Start** → `SMTP_PASS` in `api-admin.env` → **Finish** → test a login by e-mail → delete the old key at Brevo.
- **Google:** Google Cloud console → the OAuth client → add a second secret → **Start** → `GOOGLE_CLIENT_SECRET` in `api-admin.env` → **Finish** → test → delete the old secret.

## VAPID (the notification key)

**Don't change it as a routine.** Every phone's notifications hang on it. After a change nobody gets notifications until they switch them on again in the app. Was the private key seen? Alone
it is not enough to send messages: a stranger also needs each phone's address from the database. Decide with Claude Code. It needs a new app version too.

## The others

| Key | How |
|---|---|
| Release signing key | With Claude Code: [staging session plan, step B](T0.14_STAGING_SESSION_PLAN.md) |
| Sentry upload token | Sentry → new token → GitHub → Settings → Secrets → `SENTRY_AUTH_TOKEN` |
| SSH key, WireGuard key, server password | With Claude Code. Always keep one open window until the new way in works |
| Log key (`masjid-logs.key`) | With Claude Code. **Keep the old key for 200 days**, or the old logs can't be opened |
| Certificates | [DEPLOY.md §5](DEPLOY.md#5-maintenance) |
| Logins at Hostinger, Cloudflare, Atlas, GitHub, Cloudinary, Google | In that service: new password, log out all other sessions, two-step login on |

## Practice run on staging

Once before the launch (carry-over of T9.1). About 40 minutes, with Claude Code beside you: **Redis**, then **Database**. Write down the time each took and what was unclear.

## It is over when

The new key works, the **old one is switched off**, `check.sh` shows `0 FAIL`, and a new offline copy of the settings exists.

## Write down · whom to tell

Date, name of the key (**never the key**), why, who had seen it. Seen by a stranger: **CERT-In within 6 hours** → [INCIDENT.md, step 7](INCIDENT.md#steps). A routine change: nobody.
