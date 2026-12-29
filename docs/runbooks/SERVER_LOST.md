# The server is gone, or someone was inside it

> [Index](README.md) · 🧪 **The whole rebuild was never tried.** Owner task O88 is the drill. Single steps come from the real setup in October 2026. Goal: less than one hour.
>
> Staging and the live app share **one** server (DECISIONS #42). If it is lost, both are down. **The data is not lost**: it is in MongoDB Atlas, the photos are in Cloudinary.

## Preparation, today (15 minutes)

Without this copy, you must make every password and key again. Two of them can't be made again: the field key and the grievance key. **Do it again after every key change** (owner task O89).

⚠ **The copy and the key that opens it must never lie together.** Whoever has both has every password of the server.

| | Where it belongs | Where it must not be |
|---|---|---|
| The key `masjid-logs.key` | password manager **and** a USB stick only for this key | not on the PC, not in a cloud drive |
| The locked copy `settings.tar.gz.age` | PC, cloud drive, **another** USB stick | not on the USB stick with the key |

**First time only: move the key off the PC**

1. Plug in the USB stick for the key. Copy `masjid-logs.key` from your `Documents` folder onto it.
2. Open the file with Notepad. Save its whole text (three lines) in the password manager, as a secure note "masjid-logs.key".
3. Delete the copy on the PC **only after the test in step 6 below**.

**Every time**

4. On the server ([how](README.md#4-reaching-the-server)):

   ```bash
   sudo tar --numeric-owner -C /etc -czf - masjid-connect | age -r "$(cat /etc/masjid-connect/log-archive.pub)" -o ~/settings.tar.gz.age
   ls -l ~/settings.tar.gz.age
   ```

   You should see the file with a size of some thousand. "Permission denied"? Do it after `sudo -i`, write `/home/talha/` instead of `~/`, and then `chown talha /home/talha/settings.tar.gz.age`.
5. On the PC, in Git Bash. The USB stick with the key is usually `/e/` there (drive E:). If Windows shows another letter, use that one, also in all other pages:

   ```bash
   scp talha@10.66.0.1:settings.tar.gz.age ~/Documents/
   ```

6. **Test:** can the key on the stick open the copy?

   ```bash
   age -d -i /e/masjid-logs.key ~/Documents/settings.tar.gz.age | tar -tz
   ```

   You should see file names like `masjid-connect/staging/api-admin.env`. Then both are good. Nothing was unlocked onto the disk.
7. First time: now delete the key on the PC: `rm ~/Documents/masjid-logs.key`. Is your `Documents` folder synchronised with OneDrive? Then delete it there and in its recycle bin too.
8. Copy `settings.tar.gz.age` to the cloud drive and the other USB stick. Take the key stick out and put it away.
9. On the server: `rm ~/settings.tar.gz.age`

## First 10 minutes

1. Write down the time.
2. Is it really gone? Hostinger hPanel → **VPS** → **Manage** → **Overview**. Only stopped or frozen → [SERVER_PART_FAILING.md, step 5](SERVER_PART_FAILING.md#steps).
3. **Someone was inside it?** → [part B](#part-b--someone-was-inside-the-server) first.
4. People who installed the app still see saved timings. Tell the masjid admins by phone or message that the app is being repaired.

## Part A1 — go back to Hostinger's copy (easy)

Hostinger makes a copy of the whole server every week.

⚠ Not if someone was inside the server, unless the copy is surely older than the break-in.

1. hPanel → **VPS** → **Manage** → **Backups & Monitoring** → **Snapshots & Backups** → choose the date → **Restore**. It replaces everything on the server and takes from 10 minutes to some hours.
2. The logs since that date are lost, unless you packed them first ([LOG_SEARCH.md](LOG_SEARCH.md)). Write that down: the law asks for 180 days.
3. The server fetches the newest version of the app by itself. Look at the health pages.
4. **Reach it as always:** tunnel on, then `ssh talha@10.66.0.1`. The public way in is closed on a restored server, so its public address does not answer. The tunnel does not
   work? Use the web console: hPanel → **VPS** → **Manage** → **Overview**.
5. **Did you change a password or key after that date?** The server has the old ones again. With old database passwords the health page shows `"db":"down"`.
   - No change since then: nothing to do.
   - You have a settings copy from **after** the change: put it back. On the PC, in Git Bash:

     ```bash
     age -d -i /e/masjid-logs.key ~/Documents/settings.tar.gz.age | ssh talha@10.66.0.1 'umask 077; cat > settings.tar.gz'
     ```

     On the server:

     ```bash
     sudo tar --numeric-owner -C /etc -xzpf /home/talha/settings.tar.gz && sudo shred -u /home/talha/settings.tar.gz
     sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
     ```

     It must end with `deployed <long code>`.
   - No such copy, and the **database** passwords changed: make new ones, [KEY_ROTATION.md, database](KEY_ROTATION.md#database-passwords-atlas). It also works in the web console.
   - No such copy, and **another** key changed: do its part in [KEY_ROTATION.md](KEY_ROTATION.md) again. Field key or grievance key: call Claude Code first.

## Part A2 — build a new server (with Claude Code)

**You need:** the settings copy, the USB stick with `masjid-logs.key` (or its text from the password manager, [how](LOG_SEARCH.md#before-you-start)), the logins of Hostinger, Atlas and Cloudflare, and your PC with WireGuard and your SSH key.

1. **New server:** Hostinger → VPS, **Ubuntu 24.04**, Mumbai, same size. Or hPanel → the old VPS → reinstall the operating system: then the address stays the same and steps 7 and 8 are not
   needed. ⚠ A reinstall deletes everything on it.
2. **Which version?** Open <https://github.com/syedtalha88/Al-Masjid/releases/download/staging-current/release-manifest.json>. The value after `"release"` (40 characters) is called `<commit>` below.
3. **Fingerprint**, on your PC in Git Bash, in the project folder:

   ```bash
   git fetch && git show <commit>:infra/vps/provision.sh | sha256sum
   ```

4. **Basic setup**, on the new server as `root` (Hostinger's web console):

   ```bash
   cd /root
   curl -fsSLO https://raw.githubusercontent.com/syedtalha88/Al-Masjid/<commit>/infra/vps/provision.sh
   sha256sum provision.sh
   bash provision.sh base --ref <commit> --admin talha --admin-key 'ssh-ed25519 …'
   ```

   - The two fingerprints must be the same. If not: **stop**.
   - After `--admin-key` comes your **public** SSH key (the content of `id_ed25519.pub` on your PC) between the two `'`.
   - It asks for a new server password. Save it in the password manager.
5. **Settings back.** On the PC. It unlocks the copy and sends it straight to the server, so nothing unlocked stays on the PC (`<new address>` = in Hostinger's overview):

   ```bash
   age -d -i /e/masjid-logs.key ~/Documents/settings.tar.gz.age | ssh talha@<new address> 'umask 077; cat > settings.tar.gz'
   ```

   No message means it worked.

   On the server:

   ```bash
   sudo tar --numeric-owner -C /etc -xzpf /home/talha/settings.tar.gz && sudo shred -u /home/talha/settings.tar.gz
   sudo ls -l /etc/masjid-connect/staging
   ```

   Every `.env` file must show `-rw-------` (`redis` files can differ).

   **After a break-in:** do steps 6 and 7. Then stop here and do [part B, steps 10 to 15](#part-b--someone-was-inside-the-server): new keys, and a look at the data. Go on to step 8 only when that is done.
6. **Tunnel:** `sudo bash /root/provision.sh wireguard`. It prints the server's public key. In the WireGuard app on the PC → `masjid-server` → **Edit** → replace `PublicKey` and the address in
   `Endpoint`. Then, with the **PC's** public key from the same window:

   ```bash
   sudo bash /root/provision.sh wg-peer talha-pc <PC public key> 10.66.0.2
   ```

   Activate the tunnel and try `ssh talha@10.66.0.1` in a **second** window. "Host identification has changed"? That is expected now: `ssh-keygen -R 10.66.0.1`, then again. Only when it works, inside the
   tunnel: `sudo bash /root/provision.sh lockdown`. From now on the server is closed from outside.
7. **Atlas:** **Security** → **Database & Network Access** → **IP Access List** (older name: **Network Access**) → **Add IP Address** → the new address → **Confirm**. Delete the old one.
   Does the live app run on this server too? Then the same in its project.
8. **Cloudflare** → `almasjids.com` → **DNS** → **Records** → `app-staging`, `admin-staging`, `media-staging` → **Edit** → new address → **Save**. The orange cloud (Proxied) must stay on.
9. **Start everything:**

   ```bash
   sudo docker compose -p mc-edge -f /usr/local/lib/masjid-connect/edge/docker-compose.edge.yml up -d --wait
   sudo systemctl enable --now mc-deploy@staging.timer
   sudo journalctl -u mc-deploy@staging -f
   ```

   Wait for `deployed <commit>` (some minutes), then `Ctrl+C`. If it says "needs the host layer from its own commit", run `sudo bash /usr/local/lib/masjid-connect/provision.sh host <commit>`.
10. **Check:**

    ```bash
    sudo /usr/local/lib/masjid-connect/check.sh | grep -E "^(FAIL|WARN|==)"
    sudo /usr/local/lib/masjid-connect/deploy.sh staging --verify-roles
    ```

    `0 FAIL`, and every role line PASS.
11. The live app on the same server: repeat steps 8 to 10 with `production` and its addresses.

**No settings copy?** Call Claude Code. All keys must be made new (`make-env.sh staging`), all phones lose notifications, and locked phone numbers and complaint contacts can't be read any more.

## Part B — someone was inside the server

**The alert "Somebody logged in to the server"** comes within about 5 minutes after every login, yours too. Was it you, at this time? Then there is nothing to do. Not sure? Look who it was (this login sends
one more alert):

```bash
sudo journalctl -t sshd -t sshd-session --since "3 hours ago" | grep Accepted
```

Every line should show `talha`, an address that begins with `10.66.0.`, and a time at which you logged in. Any other line: go on here.

Signs: a login on the server that was not yours, programs nobody knows, a changed website, a warning by Hostinger or CERT-In, or your PC was taken with the tunnel on it.

**First 10 minutes. The 6-hour clock runs.**

1. Write down the time.
2. **Cut the server off from the data** (phone): <https://cloud.mongodb.com> → the project → **Security** → **Database & Network Access** → **IP Access List** → the server's address → **Delete** →
   **Delete**. Do it in **both** projects, `mc-staging` and the one of the live app, if that one runs on this server too. The list is empty now. New connections stop. Open ones can live on for a while,
   so go on quickly.

**Save the evidence (at most 20 minutes), before anything is stopped.** You can't reach the server, or it takes longer? Go to step 6.

3. On the server ([how](README.md#4-reaching-the-server)): take the website offline first, then store the newest logs, then see which days there are:

   ```bash
   sudo docker stop $(sudo docker ps -q --filter label=com.docker.compose.project=mc-edge)
   sudo /usr/local/lib/masjid-connect/log-archive.sh
   sudo /usr/local/lib/masjid-connect/log-search.sh days
   ```

   The first line prints one short code. From now on nobody sees the website: a stranger could have changed prayer times or UPI IDs on it. The second must say `archived to …`.
4. Pack the days, from some days before the first strange thing until today (when in doubt, from the "oldest day"):

   ```bash
   sudo /usr/local/lib/masjid-connect/log-search.sh pack 2026-12-01 2026-12-23 /home/talha/evidence.tar
   ```

   A `WARNING` about missing lines is fine now. Write it down.
5. On the PC, in Git Bash. The file is locked, so it is safe to keep:

   ```bash
   scp talha@10.66.0.1:evidence.tar ~/Documents/
   ls -l ~/Documents/evidence.tar
   ```

   You should see the file. Don't clean up anything on the server.
6. hPanel → **VPS** → **Manage** → **Backups & Monitoring** → **Snapshots & Backups** → **Create Snapshot**. It is a copy of the whole server. Hostinger deletes it **after 1 day**, and at once when you
   reinstall the server. Ask their support today to keep it.

**Stop everything the stranger can still use.**

7. **Stop the server:** hPanel → **VPS** → **Manage** → **Overview** → the menu beside **Reboot** → **Stop**. The app is down now. That is right.
8. **Cloudflare:** `almasjids.com` → **Caching** → **Configuration** → **Purge Everything** → **Purge Everything**. Otherwise changed files could be shown for up to a year.
9. **Switch off the keys that were on the server**, at each company. They work from anywhere, also while the server is stopped. New ones come later:

   | Where | What to do |
   |---|---|
   | Cloudinary → **Settings** → **API Keys** | **Both** keys of the server: switch off (it asks for a code from the e-mail). Photos stay |
   | Brevo → **Settings** → **SMTP & API** → **SMTP** | Deactivate or delete the key |
   | Google → <https://console.cloud.google.com/auth/clients> → the client | **Add Secret**, save it in the password manager, then **Disable** the old one |
   | Cloudflare → **My Profile** → **API Tokens** → the purge token | **⋯** → **Roll** → **Confirm**. Save the new one in the password manager |
   | Cloudflare → **Turnstile** → the widget → **Settings** | **Rotate Secret Key**. Save the new one. The old one ends after about 2 hours |

   Then [INCIDENT.md](INCIDENT.md), steps 5 to 9: CERT-In, lawyer, data.

**Then build new. Never clean and reuse the old server.** Follow [part A2](#part-a2--build-a-new-server-with-claude-code), best on a **new** server, up to step 7. Two differences:

- The settings copy must be older than the break-in, or checked by Claude Code.
- Could your PC be the way in? Then first a clean PC, a new server password, a new SSH key and new WireGuard keys.

Before you go on to step 8 of part A2:

10. **Change every key**: [KEY_ROTATION.md, "On a new server"](KEY_ROTATION.md#on-a-new-server-before-the-first-start). All of them, also VAPID: the stranger had the key and the phones' addresses.
11. **Who else has a way into the data?** Step 10 gave new passwords to our own four users only. What a stranger added stays. In Atlas look at three lists, in **both** projects. First a screenshot, then
    delete what does not belong there:

    | Where | What belongs there |
    |---|---|
    | **Security** → **Database & Network Access** → **Database Users** (older name: **Database Access**) | only `mc_public`, `mc_admin`, `mc_system`, `mc_migrator` |
    | the same page → **IP Access List** (older name: **Network Access**) | only the address of the new server. Never `0.0.0.0/0` |
    | **Project Identity & Access** (older name: **Access Manager**) → **Applications** → **Service Accounts**, and **API Keys** beside it | nothing. Also **Users** there: only you |

    Something strange in it? Then the stranger was in your **Atlas login** too: new password, log out all other sessions, two-step login on, and look at the same lists of the **organization**.

    Then **look at the data.** The stranger could write into the database **without a line in the audit log**. Atlas → the project → **Clusters** → **Data Explorer** → database **`masjid_connect`**.
    Open the collection, type the filter, tap **Find**. **Make a screenshot of everything strange before you change it.**

    | Collection | Filter | What to do |
    |---|---|---|
    | `admin_users` | `{ role: "super_admin" }` | On **every** one: pencil → `status` → `disabled` → **Update**. Yours too: you get a new account in step 16 |
    | `app_settings` | (empty) | One block. Pencil → `admin_read_only` → `true` and `push_paused` → `true` → **Update**. Now approved UPI changes wait and nothing is sent. Look at the names and texts in it |
    | `payment_live` | (empty) | The UPI IDs for donors. Compare **every** `vpa` and `payee_name` with your paperwork |
    | `payment_profiles` | `{ open: true }` | UPI changes that wait. Write them down |
    | `beneficiaries` | `{ status: "active" }` | Needy people. Compare every `vpa` |
    | `webauthn_credentials` | `{ created_at: { $gte: new Date("2026-12-01") } }` | New logins since that day (use your date). Write down `label` and `admin_id` |
    | `masjid_admins` | the same | New admins of a masjid. Write them down |
    | `admin_users` | the same | New accounts. Write them down |
    | `admin_invites` | `{ open: true }` | Open login links. They are dead since step 10 (new session pepper). Write down strange ones |

    A date in the database can be faked too. That is why step 17 renews **all** admin logins, not only the new ones.
12. **Do donors really see what stands in `payment_live`?** The app reads this list through a window in the database (a "view"). With the stolen passwords a stranger can change the window: then
    the list is right, but donors see another UPI ID. A new server does **not** repair that. This test finds it, and every other change of the same kind.

    On the new server, after step 10. It only reads and starts nothing:

    ```bash
    sudo /usr/local/lib/masjid-connect/deploy.sh staging --check-schema
    ```

    - Good: the last line is `check-schema: the database matches release …`. Go on.
    - It says `the database differs`, with lines above it, for example `v_pub_payment_profiles: view definition differs`? **Don't start the server.** Make a screenshot and call Claude Code: the
      database must be put right first. Then do this step again.
    - `the schema check did not run`, or any other error: nothing is known. Don't start the server. Call Claude Code.

    🧪 Tried on a PC with the real program and a test database (a changed window was found). Never tried on the server or with Atlas. The live app: the same with `production`.
13. **Only the live app, with Claude Code: compare with a copy from before the break-in** 🧪. It works only if the backup is on (O85). Atlas keeps the minutes only for a limited time, so do the first point
    **today**.
    - Atlas → **Backup** → the live cluster → **Point in Time Restore** → a minute **before** the first strange thing → into a **new** cluster. The steps are 1 to 3 of O86 in
      [your task list](../../owner/MY_PENDING_TASKS.md). ⚠ **Never into the live cluster:** a restore deletes everything there.
    - Claude Code compares both clusters: masjids, timings, special dates, posts, needy people, contacts, Ruqyah, library texts, UPI IDs. There is no ready command for it yet (follow-up F96).
    - Go through the differences: was it the committee, or the stranger?
    - Delete the second cluster when you are finished (check the name twice). It costs money.

    Staging has no backup, only test data. Skip this step there.
14. **Something is wrong in steps 11 to 13?** Don't start the server. Call Claude Code: it must be put right first.
15. **Always, also when steps 11 to 14 found nothing: make every phone load everything again.** A phone keeps what it saw during the break-in, also a stranger's UPI ID, and takes it for right as long as the
    masjid has the same version number. A repair in the database does not change that number. This gives every masjid a new, much higher one:

    On the new server, first `sudo -i`, then copy the whole block (`<commit>` = the version that ran last, from part A2, step 2; for the live app from
    <https://github.com/syedtalha88/Al-Masjid/releases/download/production-current/release-manifest.json>). It takes some minutes:

    ```bash
    cd "$(mktemp -d)" && git clone --quiet https://github.com/syedtalha88/Al-Masjid.git . && git checkout --quiet --detach <commit>
    NODE=$(grep -oE 'node:[0-9][^ ]+' infra/docker/server.Dockerfile | head -n 1)
    docker run --rm -v "$PWD:/w" -w /w -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$NODE" sh -c 'corepack enable && pnpm install --frozen-lockfile --ignore-scripts --filter . --filter "@mc/db..."'
    docker run --rm -v "$PWD:/w:ro" -w /w --env-file /etc/masjid-connect/staging/worker.env "$NODE" node scripts/raise-versions.ts
    ```

    - Good: the last line is `raise-versions — masjid_connect: 25 of 25 masjids raised` (both numbers the same, and about as many as you have masjids). Type `exit` and go on. Not sure if it ran? Run it again, that does no harm.
    - It says `NOT FINISHED`, or any error? **Don't start the server.** Make a screenshot and call Claude Code. `its number is too high`: the stranger wrote such a high number that nothing fits above it.
    - Something is changed in the database **after** this step? Do this step again.

    **This step alone is not enough.** The stranger could also tell phones to keep an answer or a file of the app for a year. Only the new version of the app in step 21 ends that. Ask Claude Code for it **now**, so that it is
    ready when the server starts.

    What both do not reach: **photos and voice notes**. A phone keeps them up to 30 days under their name. A stranger changed a picture? Delete that post, or give the masjid **another** picture, not the same file again.

    🧪 Tried on a PC with a test database. Never tried with Atlas. The live app: the same with `production`.

Now steps 8 to 11 of part A2. Then at once:

16. Cloudflare → **Purge Everything** once more (step 8 above). Then make your new Super Admin account:
    [SUPER_ADMIN_COMPROMISED.md, "Get a new account"](SUPER_ADMIN_COMPROMISED.md#get-a-new-account).
17. In Super Admin, for **every** masjid:
    - **Admins**: compare the list with your paperwork. Somebody you don't know → **Remove from masjid** ★.
    - Every other admin: **Remove all logins** ★. Phone them on the number from your paperwork, then **Lost phone: new login** ★.
    - **UPI IDs shown to donors**: compare once more. Then open the same masjid in the **musalli app** and compare the UPI ID there too, also for its needy people. That is what donors really see.
      It is different? **Suspend** ★ the masjid at once and call Claude Code.
18. **Payment approvals:** turn down every change that the committee does not confirm by phone.
19. **Look at everything else that people read.** The stranger could change it without a line in the audit log. Open every masjid in the musalli app. Best while you phone its admin (step 17):

    | Look at | Compare with |
    |---|---|
    | Prayer and jamaat timings, special dates, Ramadan | the admin reads them to you from the masjid's own list |
    | Posts and donation drives | ask for each one since the break-in: "Is this from you?" |
    | Needy people: texts and amounts | the committee's paperwork |
    | Contacts, Ruqyah | the admin |
    | Library texts (once, for all masjids) | Claude Code compares them with the files in `content/library` |

    Something is wrong?
    - A post → [remove it](TAKEDOWN_LEGAL_ORDER.md#part-a--remove-a-post).
    - A library text → Super Admin → **Library** → the entry → **Retire**. It can't be undone.
    - A UPI ID → [UPI_FRAUD.md](UPI_FRAUD.md).
    - Timings, or a text about a needy person: you can't correct them yourself. **Suspend** ★ the masjid and call Claude Code.
20. **Audit log** since the break-in: [SUPER_ADMIN_COMPROMISED.md, "Look what the stranger did"](SUPER_ADMIN_COMPROMISED.md#look-what-the-stranger-did).
21. **Must not be left out: a new version of the app with new file names.** Without it even a phone that asks for the new version can go on using the stranger's files, and with them another UPI ID, for up to a year. Tell Claude Code: "new version after a
    break-in, `ASSET_ROUND` plus 1" (in `packages/ui/src/vite/asset-names.ts`). A normal new version is **not** enough, because most files keep their old names.
    - It is there when the health pages show the new version, and this shows only names that end in `-r2.js` (later `-r3.js` and so on). In Git Bash:

      ```bash
      curl -s https://app-staging.almasjids.com/ | grep -o 'assets/[^"]*\.js'
      curl -s https://admin-staging.almasjids.com/ | grep -o 'assets/[^"]*\.js'
      ```

      The live app: the same with its addresses.
    - A phone that **did not** open the app during the break-in gets the new version by itself. A phone that did **may never get it by itself**: the stranger can have told it to keep the start page for a year, and closing
      and opening the app does not help then. Nothing we do on the server reaches such a phone. So say this to the masjid admins on the phone, and ask them to tell their people:
      1. Remove the app from the phone (hold the icon → uninstall or remove).
      2. Clear what the browser kept. Android: Chrome → ⋮ → Settings → Site settings → All sites → `almasjids.com` → delete the data. iPhone: Settings → Apps → Safari → Advanced → Website Data → `almasjids.com` → delete.
      3. Open the app's address again, or scan the masjid's poster, and install it again.
    - In a hurry, in the browser: open the app's address and **reload** the page once. That fetches the new start page.
    - **Until then nobody should donate through the app.** Ask the masjids to give their UPI ID on paper or by phone for some weeks. 🧪 Only the browser's behaviour was tried (Chromium on a PC), not the taps on a phone.
    - Every person gets notifications again after opening the app once.
22. **Only when steps 12 to 21 are all good:** **Settings** → **Admin read-only mode** off, then **Resume notifications**.
23. Delete the old server only when the lawyer says that the evidence is not needed any more. Make a new offline copy of the settings.

## It is over when

The health pages are good, `check.sh` shows `0 FAIL`, `--verify-roles` shows only PASS, a test post with a notification arrives on your phone, and the uptime monitor is green for a day. In part B also: every old key is
switched off, and every admin has a new login.

## Write down

Time of the loss, time of each step, new address (only in the password manager), which logs are missing and from when, and the total time.

## Whom to tell

| Who | Until when |
|---|---|
| Masjid admins | the same day |
| **CERT-In** | **6 hours**, in part B always; in part A only if an attack was the cause |
| Lawyer, Data Protection Board, people | part B: [INCIDENT.md, step 8](INCIDENT.md#steps) |
