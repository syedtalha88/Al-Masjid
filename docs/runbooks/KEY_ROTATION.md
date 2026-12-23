# Changing passwords and keys

> [Index](README.md) · Where every key lives: [DEPLOY.md §4](DEPLOY.md#4-where-configuration-and-secrets-live)
>
> Tried on a PC with test files on 23 Dec 2026: Redis, session pepper, field key, going back, the block for a new server, the certificate commands. The database script ran on staging (O59, O60).
> **Everything else here is 🧪.** Do the [practice run](#practice-run-on-staging) before you need it.
>
> You are building a new server after a break-in? Do only [this part](#on-a-new-server-before-the-first-start).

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
| VAPID private key | [VAPID](#vapid-the-notification-key), only with Claude Code | ⚠ **no notifications until each person opens the app again** |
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
mkdir -m 700 /root/before-rotation && cp -p $E/*.env $E/redis-users.acl /root/before-rotation/
```

The line now ends with `#`. `mkdir` says "File exists"? A copy of last time is still there: look at the end of this section, remove it, and start again.

**Finish:**

```bash
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

- It must end with `deployed <long code>`. Open the [three health pages](README.md#2-first-look-2-minutes-works-on-a-phone).
- It ends with `ERROR` or says `unhealthy`? Don't try things out. Look at [Going back](#going-back-if-the-restart-fails).
- All good? Delete the copy, because old keys are in it: `shred -u /root/before-rotation/* && rmdir /root/before-rotation`, then `exit`.

### Going back, if the restart fails

First run **Finish** once more. Still an error? Until it is solved, logins may fail. What to do depends on the key:

| Key | Put the old files back? |
|---|---|
| Redis, session pepper, Cloudinary, mail, Google | **Yes**, as long as the old key still works at that service |
| Turnstile | Only within 2 hours of the change |
| **Database** | **Never.** Atlas has already dropped the old passwords, and the files hold the only copy of the new ones. Do the [Database](#database-passwords-atlas) part again from step 1: it makes new ones |
| **Field key, grievance key** | **Never.** Something may already be locked with the new key, and it could not be read any more. Leave the files as they are and call Claude Code |
| **Cloudflare purge token** | **Never.** The old one no longer works. Correct the new value |
| **VAPID** | Ask Claude Code first |

To put the old files back, then restart (as root; the first line is there again because a new window has forgotten it):

```bash
E=/etc/masjid-connect/staging
cp -p /root/before-rotation/* $E/
/usr/local/lib/masjid-connect/deploy.sh staging --restart
```

You should see `deployed <long code>`. The old key works again, **so it still has to be changed**. Send Claude Code the error lines (they hold no keys).

**To write a value into a file:** `nano $E/api-admin.env` → find the line `NAME=` → replace what stands after `=` → `Ctrl+O`, `Enter`, `Ctrl+X`. No spaces, no quotes.

## Database passwords (Atlas)

Yearly. All four users get new passwords at once.

1. Atlas: make a temporary service account, exactly as in **O59, parts 1 and 2**, of [your task list](../../owner/MY_PENDING_TASKS.md).
2. **Start** (above), then:

   ```bash
   bash /usr/local/lib/masjid-connect/atlas-users.sh staging
   ```

   It asks five things (same as O59, part 5). It must end with `== done — now delete the service account…`. It stopped earlier? Run it again until it ends like this: some users may have
   new passwords already.
3. **Finish at once.** Until the restart, the running app still has the old passwords and can lose the database.
4. Check: `/usr/local/lib/masjid-connect/deploy.sh staging --verify-roles` → every line PASS.
5. Atlas → delete the service account (O59, part 7).
6. **A stranger may have used one of the passwords?** Also do [SERVER_LOST.md, part B, steps 11, 12 and 15](SERVER_LOST.md#part-b--someone-was-inside-the-server): changes in the database stay there after new passwords, and phones keep what they saw. Step 15 also works while the app is running, but only after everything is put right.

In a hurry, and only one user was seen: Atlas → **Security** → **Database Access** (newer name: **Database & Network Access**) → the user → **Edit** → new password. The app loses the database until you did steps 1 to 4.

## Redis passwords

Yearly. **Start**, then copy the whole block:

```bash
sed -i 's/^REDIS_URL_PUBLIC=.*/REDIS_URL_PUBLIC=/' $E/api-public.env
sed -i 's/^REDIS_URL_ADMIN=.*/REDIS_URL_ADMIN=/' $E/api-admin.env
sed -i 's/^REDIS_URL_WORKER=.*/REDIS_URL_WORKER=/' $E/worker.env
sed -i -e '/^REDIS_HEALTH_PASSWORD=/d' -e '$a\' $E/redis.env
printf 'REDIS_HEALTH_PASSWORD=%s\n' "$(openssl rand -hex 24)" >> $E/redis.env
bash /usr/local/lib/masjid-connect/make-env.sh staging --force
diff <(cat /root/before-rotation/*.env | grep -o '^[A-Z0-9_]*=' | sort) <(cat $E/*.env | grep -o '^[A-Z0-9_]*=' | sort)
```

- `Kept as they were (not in the template)` with names like `SENTRY_DSN` is fine: these are lines that were added by hand.
- `Set back to the template` names settings that somebody had changed by hand, for example `LOG_LEVEL`. No key is lost. Ask Claude Code if you don't know why it was changed.
- `every line must begin with NAME=`? It changed nothing. Open the file, remove the space or the word `export` at the start of the line with that number, and copy the block again.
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
sed -i -e '/^SESSION_PEPPER=/d' -e '$a\' $E/api-admin.env
printf 'SESSION_PEPPER=%s\n' "$(openssl rand -base64 32)" >> $E/api-admin.env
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

1. Cloudflare → **Turnstile** → the widget → **Settings** → **Rotate Secret Key**. The old one works for about 2 more hours.
2. **Start** → write `TURNSTILE_SECRET` into `api-public.env` **and** `api-admin.env` → **Finish**, within the 2 hours.
3. Check: log in to Super Admin on a phone.

## Cloudflare purge token

1. Cloudflare → **My Profile** → **API Tokens** → the purge token → **⋯** → **Roll** → **Confirm**. The old one stops **at once**: until you finish, a removed post can stay visible for a short time.
2. **Start** → write `CF_API_TOKEN_PURGE` into `worker.env` → **Finish**.

## Mail and Google login

- **Brevo:** **Settings** (bottom left) → **SMTP & API** → **SMTP** → **Generate a new SMTP key** → **Start** → `SMTP_PASS` in `api-admin.env` → **Finish** → test a login by e-mail → delete the old key at Brevo.
- **Google:** <https://console.cloud.google.com/auth/clients> → the client → **Add Secret** → **Start** → `GOOGLE_CLIENT_SECRET` in `api-admin.env` → **Finish** → test → the old secret →
  **Disable**, then delete it.

## VAPID (the notification key)

**Don't change it as a routine.** Every phone's notifications hang on it. After a change nobody gets notifications until they open the app once with the new version; then it repairs itself.
In the admin app it does **not**: every admin turns My account → **Alerts on this phone** off and on again.

- **Only the key was seen:** alone it is not enough to send messages. A stranger also needs each phone's address from the database. Decide with Claude Code.
- **Someone was inside the server:** then they had the key **and** the addresses, and could send messages in our name. It **must** be changed.

With Claude Code:

1. **Start**, then make a new pair:

   ```bash
   sed -i -E 's/^(VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY)=.*/\1=/' $E/api-admin.env $E/worker.env
   bash /usr/local/lib/masjid-connect/make-env.sh staging --force
   ```

   It prints a line `VITE_PUBLIC_VAPID_PUBLIC_KEY=…`. This one is public, you may copy it.
2. GitHub → the project → **Settings** → **Environments** → `staging` → **Variables** → `VITE_PUBLIC_VAPID_PUBLIC_KEY` → the new value.
3. **Finish.** Then Claude Code makes a new release, because the key is also part of the app.
4. Check: open the app, wait a minute, and publish a test post. The notification must arrive.

## On a new server, before the first start

Only for [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server): the settings copy is back on the **new** server, and nothing runs there yet. Every key in it counts as seen.

⚠ Here you don't do **Start** and **Finish** of the other parts. `--restart` and `--verify-roles` would only say `nothing deployed yet`. Change everything first, start once at the end.

1. On the new server:

   ```bash
   sudo -i
   E=/etc/masjid-connect/staging
   ```

2. **Redis, session pepper, VAPID**, all in one go:

   ```bash
   sed -i -E 's/^(REDIS_URL_[A-Z]+|REDIS_HEALTH_PASSWORD|SESSION_PEPPER|VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY)=.*/\1=/' $E/*.env
   bash /usr/local/lib/masjid-connect/make-env.sh staging --force
   ```

   You should see `make-env: wrote …`. All admin sessions, open login links and e-mail / Google logins are dead now.
3. Copy the printed `VITE_PUBLIC_VAPID_PUBLIC_KEY` to GitHub, as in [VAPID, step 2](#vapid-the-notification-key). Claude Code makes a new release **before** you start the server.
4. **Field key:** copy the block of [Field key](#field-key).
5. **Grievance key:** [Grievance key](#grievance-key), with Claude Code.
6. **The keys of the other companies** (you switched the old ones off): make a new one at each, and write it into the file with `nano`. The file and the names stand in
   [Cloudinary](#cloudinary-key) (**two** keys), [Turnstile](#turnstile-secret), [Cloudflare](#cloudflare-purge-token), [Mail and Google](#mail-and-google-login).
7. **Certificates**, with Claude Code: [all new ones](#certificates-after-a-break-in). Not only the renewal in DEPLOY.md: the stranger had the key that signs them.
8. **Database, last:** the new server's address must stand in Atlas first (part A2, step 7). Then steps 1 and 2 of [Database](#database-passwords-atlas), without **Start**, and its step 5.
9. The live app on the same server: the same again with `E=/etc/masjid-connect/production` and `production` in the commands.
10. `exit`. Go on in [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server).

## Certificates after a break-in

With Claude Code. 🧪 The commands were tried on a PC in a test system, the Cloudflare screens never. Two things must be new:

- **The pass that Cloudflare shows our server.** The key that signs these passes (`ca.key`) was on the server. Whoever has it can sign a pass and talk to our server without
  Cloudflare. A new pass signed with the **old** key does not help: the signing key must be new too.
- **The server's own certificate** (`origin.pem`) and its key.

Do it on the new server, before the first start. The website must be off: between steps 1 and 3 it does not work.

1. First `sudo -i`. Then copy the whole block:

   ```bash
   install -d -m 700 /etc/masjid-connect/aop && cd /etc/masjid-connect/aop && rm -f ca.* leaf.*
   openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=masjid-connect origin pull CA' -keyout ca.key -out ca.crt
   openssl req -newkey rsa:2048 -nodes -subj '/CN=masjid-connect origin pull client' -keyout leaf.key -out leaf.csr
   openssl x509 -req -in leaf.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 730 -out leaf.crt -extfile <(printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\n')
   for env in staging production; do install -m 640 -o root -g 1000 ca.crt /etc/masjid-connect/$env/certs/cloudflare-origin-pull-ca.pem; done
   openssl verify -purpose sslclient -CAfile ca.crt leaf.crt
   ```

   The last line must be `leaf.crt: OK`. Staging and the live app share this pass, so both get the new file.
2. Show the pass and its key: `cat leaf.crt leaf.key`. Cloudflare → `almasjids.com` → **SSL/TLS** → **Origin Server** → **Authenticated Origin Pulls** → **Zone-level** →
   **Upload certificate**. Paste the first block (`CERTIFICATE`) and the second block (`PRIVATE KEY`), each **with** its `-----BEGIN` and `-----END` lines → **Continue** → **Done**.
3. In the same list delete the **old** certificate (look at the date). The switch **Zone-level** must stay on.
4. Delete the pass's key from the server: `shred -u leaf.key leaf.csr`
5. **The server's own certificate:** Cloudflare → **SSL/TLS** → **Origin Server** → **Origin Certificates** → **Create Certificate** → leave everything as it is → **Create**. You see
   two texts. Leave this page open: the key is shown only once.
6. Put them into the files, each time the whole text with its `BEGIN` and `END` lines. In `nano`: paste, `Ctrl+O`, `Enter`, `Ctrl+X`.

   ```bash
   E=/etc/masjid-connect/staging
   : > $E/certs/origin.pem && nano $E/certs/origin.pem
   ```

   ```bash
   : > $E/certs/origin-key.pem && nano $E/certs/origin-key.pem
   ```

   Then check that both belong together:

   ```bash
   diff <(openssl x509 -in $E/certs/origin.pem -noout -pubkey) <(openssl pkey -in $E/certs/origin-key.pem -pubout) && echo "they match"
   ls -l $E/certs
   ```

   You must see `they match`, and three files that begin with `-rw-r-----`.
7. The live app on the same server: steps 5 and 6 again with `E=/etc/masjid-connect/production` and a certificate of its own.
8. Now switch **every old one** off: **Origin Certificates** → each certificate that you did not make today → **Revoke**. Staging and the live app have one of their own each, so there can be two old
   ones or more. It can't be undone, so check each date twice. In the end only the new ones are in the list.
9. After the start, open the website. Cloudflare shows an error 520, 525 or 526? Then Cloudflare still shows the old pass, or a file is wrong: look at steps 3 and 6 again, or call Claude Code.
   `check.sh` tests these files too.

## The others

| Key | How |
|---|---|
| Release signing key | With Claude Code: [staging session plan, step B](T0.14_STAGING_SESSION_PLAN.md) |
| Sentry upload token | Sentry → new token → GitHub → Settings → Secrets → `SENTRY_AUTH_TOKEN` |
| SSH key, WireGuard key, server password | With Claude Code. Always keep one open window until the new way in works |
| Log key (`masjid-logs.key`) | With Claude Code. **Keep the old key for 200 days**, or the old logs can't be opened. The old settings copy opens with it too: make a new copy and delete the old one everywhere |
| Certificates | They only run out: [DEPLOY.md §5](DEPLOY.md#5-maintenance). A stranger could have seen them: [all new ones](#certificates-after-a-break-in) |
| Logins at Hostinger, Cloudflare, Atlas, GitHub, Cloudinary, Google | In that service: new password, log out all other sessions, two-step login on |

## Practice run on staging

Once before the launch (carry-over of T9.1). About 40 minutes, with Claude Code beside you: **Redis**, then **Database**. Write down the time each took and what was unclear.

## It is over when

The new key works, the **old one is switched off**, `check.sh` shows `0 FAIL`, and a new offline copy of the settings exists.

## Write down · whom to tell

Date, name of the key (**never the key**), why, who had seen it. Seen by a stranger: **CERT-In within 6 hours** → [INCIDENT.md, step 7](INCIDENT.md#steps). A routine change: nobody.
