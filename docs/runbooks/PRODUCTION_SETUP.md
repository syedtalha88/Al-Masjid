# Set up the live app (production)

> For the owner, once. About one long afternoon, plus the waiting times in part 0. **Who:** 👤 = you alone · 👥 = you, with Claude Code beside you in the chat.
> Written on 24 Dec 2026 from the scripts and the staging setup. 🧪 Never done for production yet: where a page looks different, stop and ask Claude Code.
> Never paste a password or private key into the chat. Everything below that is marked "public" may be sent.

**How to read a step:** what to do, then ✅ how you see that it worked. Do the parts in this order; later parts need the earlier ones.
Reaching the server: [index, section 4](README.md#4-reaching-the-server). On the server start with `sudo -i`, at the end type `exit`.

## Part 0 — before you start

| Must be ready | Why | Task |
| --- | --- | --- |
| Reviewed legal texts in four languages | The live app **can't be built** with drafts | O55 |
| Your decisions: Cloudinary, server, GitHub private or not | They change steps below | O104, O40 |
| Staging runs the newest version, checks there are good | Production gets exactly this version | O83, your test pass |
| Sentry works on staging | Errors in the live app must reach you | O6, O52 |
| The database costs money from part 1 on | See below | – |

**What it costs** (read on the companies' own pages on 24 Dec 2026; look again before you buy, taxes were not mentioned):

| What | Price | Note |
| --- | --- | --- |
| MongoDB Atlas M10 | "starts at $56.94 a month" (price page), "$60 a month" (their manual) | Depends on the region; Mumbai's own price shows when you create it. **Backup is extra**, by size; Atlas shows it there |
| Cloudinary | Free: $0, 25 credits. Plus: $99 a month, or $89 a month paid yearly, 225 credits, two accounts | Decision [#243](../DECISIONS.md) |
| Cloudflare, GitHub, Sentry, Brevo | The free plans we use now | GitHub: free only while the repository stays public, see O40 |

## Part 1 — database 👤 (20 min + waiting)

1. Atlas → **New Project** → name `mc-prod`. ✅ You see an empty project.
2. **Create a cluster**: **M10**, provider **AWS**, region **Mumbai (ap-south-1)**, the same MongoDB version as staging, name `mc-prod`. Create no database user when it asks: a script does that in part 3.
3. Backup and alerts: [O85, step by step](../../owner/MY_PENDING_TASKS.md#o85--step-by-step-production-backups--atlas-alerts-about-15-min). ✅ The **Backup** page shows the cluster with "Point in time".
4. **Network Access** → **Add IP Address** → the server's address, nothing else. ✅ Exactly one line, never `0.0.0.0/0`.

## Part 2 — the server's own files 👥 (30 min)

Staging and production share one server but nothing else: own folder, own passwords, own keys (DECISIONS #42).

1. **Server scripts of the version you will release** (`<commit>` and the fingerprint come from Claude Code): the block in [O83](../../owner/MY_PENDING_TASKS.md#o83--step-by-step-server-scripts-update-for-t95-about-10-min).
2. **Make all passwords and keys:** `/usr/local/lib/masjid-connect/make-env.sh production`
   ✅ It ends with `make-env: wrote …`, three public values for GitHub (note them for part 4) and a list "Still EMPTY". Production does not start while one is missing.
3. **Certificate** 👤 Cloudflare → `almasjids.com` → **SSL/TLS** → **Origin Server** → **Create certificate**. Delete the names it suggests and enter only `app.almasjids.com`, `admin.almasjids.com`, `media.almasjids.com`
   (not `*`: then a mistake on staging can never answer for the live app, DECISIONS #61). Keep the page open and paste both texts on the server, with their `-----BEGIN` and `-----END` lines:

   ```bash
   C=/etc/masjid-connect/production/certs
   nano $C/origin.pem        # the certificate
   nano $C/origin-key.pem    # the private key
   cp /etc/masjid-connect/staging/certs/cloudflare-origin-pull-ca.pem $C/   # Cloudflare's pass, the same for both
   chown root:1000 $C/*.pem && chmod 640 $C/*.pem
   ```

   ✅ `ls -l $C` shows three files with `-rw-r-----` and `root`.
4. **Signing key** (the server accepts only versions signed with it, DECISIONS #55):

   ```bash
   ssh-keygen -t ed25519 -N '' -C masjid-connect-production -f /root/production-release-key
   echo "masjid-connect-production namespaces=\"masjid-connect-release\" $(cut -d' ' -f1,2 /root/production-release-key.pub)" > /etc/masjid-connect/production/allowed_signers
   chmod 644 /etc/masjid-connect/production/allowed_signers
   cat /root/production-release-key     # goes into GitHub in part 4, nowhere else
   ```

   ✅ `cat /etc/masjid-connect/production/allowed_signers` shows one line that starts with `masjid-connect-production`.

## Part 3 — keys of the other companies 👤 (45 min)

New ones for production, never staging's. Write them with `nano` into the file named here (folder `/etc/masjid-connect/production/`), directly behind the `=`.
⚠ **Copy commands only from this page.** The blocks in O53, O59, O61 and O62 write into **staging's** files and restart staging; use those pages only for the clicks in the browser.

| From | What to make | Goes into |
| --- | --- | --- |
| **Atlas** | [O59](../../owner/MY_PENDING_TASKS.md#o59--step-by-step-atlas-roles-for-phase-08-about-20-min), **only parts 1 and 2**, in project `mc-prod` (cluster `mc-prod`). Then block A below, then part 7, steps 19 and 20. Not part 4 (it installs old server scripts), not part 6 (it restarts staging) | The script writes them itself |
| **Turnstile** | A second widget, name `production`, only `app.almasjids.com` | Secret: `TURNSTILE_SECRET` in `api-public.env` **and** `api-admin.env`. Site key (public): part 4 |
| **Cloudinary** | As decided in #243: two keys, one for `api-admin`, one for `worker`. "Strict transformations" on, the same named transformations as on staging, two-step login on | `CLOUDINARY_CLOUD_NAME` in `api-admin.env`, `worker.env` **and** `web.env`; key and secret in the first two |
| **Cloudflare** | API token "Cache Purge", only for `almasjids.com` ([how](KEY_ROTATION.md#cloudflare-purge-token)) | `CF_API_TOKEN_PURGE`, `CF_ZONE_ID` in `worker.env` |
| **Grievance key** | Nothing to click: block B below makes the pair on the server | The block writes them |
| **Mail** (Brevo) | Only [O62](../../owner/MY_PENDING_TASKS.md#o62--step-by-step-e-mail-sending-with-brevos-free-plan-staging-about-20-min) part 1, step 6, with the name `production`. The domain is already known there | Block C below |
| **Google** | [O61](../../owner/MY_PENDING_TASKS.md#o61--step-by-step-google-sign-in-for-masjid-admins-staging-about-15-min) part 1, only steps 5 and 6: client `admin-production`, redirect address `https://admin.almasjids.com/api/admin/auth/google/callback`. Password manager: "Google sign-in — production" | Block D below |
| **Sentry** | May be the same value as on staging; Claude Code names it | A new last line `SENTRY_DSN=…` in `api-public.env`, `api-admin.env` and `worker.env` |

The blocks: on the server, after `sudo -i`, one line at a time. Lines with `read` wait for you to paste; a secret doesn't show while you paste it. Nothing is restarted, because nothing runs yet.

**Block A, database.** It asks for the project ID, cluster name (`mc-prod`), cluster host, client ID and client secret from O59, parts 1 and 2:

```bash
/usr/local/lib/masjid-connect/atlas-users.sh production
```

**Block B, grievance key.** After the first `cat`, save all lines in your password manager as "Grievance seal key g1 — production". If this key is lost, contacts can never be opened again:

```bash
E=/etc/masjid-connect/production; umask 077; mkdir -p /root/seal-production && cd /root/seal-production
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out grievance.key
openssl pkey -in grievance.key -pubout -out grievance.pub
cat grievance.key
clear
sed -i -e '/^GRIEVANCE_SEAL_/d' -e '$a\' $E/api-public.env $E/api-admin.env
printf 'GRIEVANCE_SEAL_PUBLIC_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$(base64 -w0 grievance.pub)" >> $E/api-public.env
printf 'GRIEVANCE_SEAL_PRIVATE_KEY=%s\nGRIEVANCE_SEAL_KEY_ID=g1\n' "$(base64 -w0 grievance.key)" >> $E/api-admin.env
shred -u grievance.key grievance.pub && cd / && rmdir /root/seal-production
grep -o '^GRIEVANCE_SEAL_[A-Z_]*' $E/api-public.env $E/api-admin.env
```

✅ Four lines; `PRIVATE_KEY` only behind `api-admin.env`.

**Block C, mail:**

```bash
E=/etc/masjid-connect/production
sed -i -e '/^SMTP_/d' -e '/^MAIL_FROM=/d' -e '$a\' $E/api-admin.env
read -rp 'SMTP server: ' SH; read -rp 'SMTP login: ' SU; read -rsp 'SMTP key: ' SP; echo
printf 'SMTP_HOST=%s\nSMTP_PORT=587\nSMTP_USER=%s\nSMTP_PASS=%s\nMAIL_FROM=Masjid Connect <no-reply@almasjids.com>\n' "$SH" "$SU" "$SP" >> $E/api-admin.env; unset SH SU SP
```

**Block D, Google:**

```bash
E=/etc/masjid-connect/production
sed -i -e '/^GOOGLE_CLIENT_/d' -e '$a\' $E/api-admin.env
read -rp 'Client ID: ' GID; read -rsp 'Client secret: ' GSECRET; echo
printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n' "$GID" "$GSECRET" >> $E/api-admin.env; unset GID GSECRET
```

✅ **Is everything there?** Both commands print only names, never a value:

```bash
grep -HoE '^[A-Z0-9_]+=$' /etc/masjid-connect/production/*.env
/usr/local/lib/masjid-connect/check.sh | grep -E '^[A-Z]+ +production: (no key|keys|not set|e-mail)'
```

- The first shows names that are still empty. Only `CSP_CONNECT_EXTRA` may be in the list.
- The second shows exactly two lines, both `PASS`. "the same: …" names a key that was copied from staging (or written into staging's file): make a new one. "not set: …" names what is missing: without the `SMTP_…` lines nobody can log in
  by e-mail, without `SENTRY_DSN` errors on the server don't reach you.
  "keys not fully compared with staging …" names a file that is missing, empty or not readable: that part was **not** checked. If staging is on another server, this line is normal.

## Part 4 — GitHub 👤 (10 min)

**Settings** → **Environments** → **production**:

1. **Variables**: `VITE_PUBLIC_APP_ORIGIN`, `VITE_PUBLIC_MEDIA_ORIGIN`, `VITE_PUBLIC_VAPID_PUBLIC_KEY` (from part 2, step 2), `VITE_PUBLIC_TURNSTILE_SITE_KEY` (part 3), `VITE_PUBLIC_SENTRY_DSN`.
   Copied from staging by mistake? **The build stops** only for the two addresses and for Cloudflare's Turnstile **test** key. It can't know the other three:
   - `VITE_PUBLIC_VAPID_PUBLIC_KEY`: with staging's value **no phone gets a notification**. `check.sh` in part 6 compares it with the server's own (line "carry this server's notification key").
   - `VITE_PUBLIC_TURNSTILE_SITE_KEY`: with staging's real key the contact form can't be sent. Compare it with the widget `production` at Cloudflare; the smoke test in part 8 sends the form once.
   - `VITE_PUBLIC_SENTRY_DSN`: may be the same as on staging.
2. **Secrets** → `RELEASE_SIGNING_KEY` = the private key from part 2, step 4, with its first and last line. Then on the server: `shred -u /root/production-release-key`
3. ✅ **Required reviewers** shows you, **Deployment branches** shows only `main` (done in O6; look once more).

## Part 5 — Cloudflare 👤 (15 min)

The settings of the whole domain are already right, because staging uses them ([list](../../infra/cloudflare/README.md)). New are:

1. **DNS**: `A` records `app`, `admin`, `media` → the server's address, orange cloud **on**.
2. **Cache rules**: the same three as staging, with `app.`, `admin.`, `media.almasjids.com`, in the same order.
3. ✅ `https://app.almasjids.com` shows a Cloudflare error page. That is right: nothing runs there yet.

## Part 6 — first release 👥 (30 min)

1. GitHub → **Actions** → **Deploy production** → **Run workflow** → the commit that runs on staging → **Approve**. ✅ The run is green.
2. On the server, look before anything starts:

   ```bash
   cd /usr/local/lib/masjid-connect
   ./deploy.sh production --check-only     # ✅ "verified release <commit>"
   systemctl enable --now mc-deploy@production.timer
   journalctl -u mc-deploy@production -f   # ✅ "deployed <commit>", some minutes; then Ctrl+C
   ```

   The database is set up by this first start itself, never from a PC.
3. Then the server's own checks:

   ```bash
   ./deploy.sh production --verify-roles   # ✅ every line PASS
   ./deploy.sh production --check-schema   # ✅ "the database matches release …"
   ./check.sh | grep -E '^(FAIL|WARN|==)'  # ✅ 0 FAIL
   ```

"needs the host layer from its own commit": run the command it prints, then again. **From now on this holds for every update of the server scripts:** they serve both environments, so release the same version to production soon
after staging got it. Until then a restart or rollback of production refuses and names the command to run ([F102](../PROGRESS.md)).

## Part 7 — your account and the content 👤

1. Your account: [DEPLOY.md, section 7](DEPLOY.md#7-first-super-admin-once-per-environment) with `production`. Open the link on your phone, then add a **second passkey on another device** at once (My account → Add another phone).
   ✅ Both devices can log in. Never give the live app to anyone before this is done.
2. Super Admin → **Settings**: Grievance Officer (O33), your alerts on this phone (O45), a test alert. ✅ It arrives.
3. **Library**: import the reviewed file (O32, O63), then **Notice templates** (O30).
4. Add your first pilot masjid and mark it as pilot (O78).

## Part 8 — is it really good? 👥 (30 min)

1. On your PC, in the project folder. It only reads, it can't change anything:

   ```bash
   pnpm smoke:production --app https://app.almasjids.com --admin https://admin.almasjids.com --media https://media.almasjids.com --release <commit>
   ```

   ✅ `== 0 failure(s)`, no line with SKIP.
2. <https://securityheaders.com> for the app and the admin address. ✅ Grade **A+** for both. Then <https://developer.mozilla.org/en-US/observatory>, the same two addresses: also **A+**. Staging got A+ in both tests, so anything less is a fault: tell Claude Code.
3. The list "Production smoke test" in the [phase report](../phases/_REPORT_TEMPLATE.md), by hand on two phones.
4. **Uptime monitor:** the three production addresses ([O84, step 6](../../owner/MY_PENDING_TASKS.md#o84--step-by-step-uptime-monitor-about-20-min)).
5. **New offline copy of the settings** ([how](SERVER_LOST.md#preparation-today-15-minutes)): the old one doesn't have production's keys.
6. Restore drill (O86), as long as there is little data in it.

**It goes wrong?** Before any masjid uses it nothing is lost: `systemctl disable --now mc-deploy@production.timer`, then ask Claude Code. Later: [DEPLOY.md, section 3](DEPLOY.md#3-rollback).

## Part 9 — last, and not in a hurry: HSTS preload 👥

This puts `almasjids.com` on a list inside every browser: "only ever open with HTTPS". Our apps already say the same to every visitor for two years, so the gain is small: only the very first visit.

⚠ **Hard to undo.** The list's own page says that a removal takes months to reach people. If a subdomain cannot do HTTPS one day, nobody can open it. So only when all of this is true (read on <https://hstspreload.org> on 24 Dec 2026):

- [ ] The live app has run for at least a month without a certificate problem.
- [ ] **Every** address under `almasjids.com` works with HTTPS, also ones you made for something else (Cloudflare → DNS, go through all lines).
- [ ] `https://almasjids.com` itself answers. Today it doesn't. It needs a proxied DNS record, a redirect to `app.almasjids.com`, and the HSTS header on that redirect. Whether Cloudflare adds the header there must be tried (`curl -I`).
- [ ] You really want it for all future subdomains too.

Then tell Claude Code: it adds the word `preload` (web server, API, tests) in one release. After that you enter the domain on <https://hstspreload.org>. My recommendation: after the public launch, not before the pilot.
