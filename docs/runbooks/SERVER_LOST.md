# The server is gone, or someone was inside it

> [Index](README.md) · 🧪 **The whole rebuild was never tried.** Owner task O88 is the drill. Single steps come from the real setup in October 2026. Goal: less than one hour.
>
> Staging and the live app share **one** server (DECISIONS #42). If it is lost, both are down. **The data is not lost**: it is in MongoDB Atlas, the photos are in Cloudinary.

## Preparation, today (15 minutes)

Without this copy, you must make every password and key again. Two of them can't be made again: the field key and the grievance key. **Do it again after every key change** (owner task O89).

1. On the server ([how](README.md#4-reaching-the-server)). The copy is locked with the same key as the logs:

   ```bash
   sudo tar --numeric-owner -C /etc -czf - masjid-connect | age -r "$(cat /etc/masjid-connect/log-archive.pub)" -o ~/settings.tar.gz.age
   ls -l ~/settings.tar.gz.age
   ```

   You should see the file with a size of some thousand. "Permission denied"? Do it after `sudo -i`, write `/home/talha/` instead of `~/`, and then `chown talha /home/talha/settings.tar.gz.age`.
2. On the PC, in Git Bash:

   ```bash
   scp talha@10.66.0.1:settings.tar.gz.age ~/Documents/
   age -d -i ~/Documents/masjid-logs.key ~/Documents/settings.tar.gz.age | tar -tz | head
   ```

   You should see file names like `masjid-connect/staging/api-admin.env`. Then the copy is good.
3. Put `settings.tar.gz.age` on the USB drive **and** in your cloud drive. It is locked. The key `masjid-logs.key` must be kept in **another** place (password manager).
4. On the server: `rm ~/settings.tar.gz.age`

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
4. Keys that you changed after that date are the old ones again. Put your newest settings copy back: part A2, step 5, then `--restart`.

## Part A2 — build a new server (with Claude Code)

**You need:** the settings copy, `masjid-logs.key`, the logins of Hostinger, Atlas and Cloudflare, and your PC with WireGuard and your SSH key.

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
5. **Settings back.** On the PC, unlock the copy and send it (`<new address>` = in Hostinger's overview):

   ```bash
   age -d -i ~/Documents/masjid-logs.key -o ~/Documents/settings.tar.gz ~/Documents/settings.tar.gz.age
   scp ~/Documents/settings.tar.gz talha@<new address>:
   rm ~/Documents/settings.tar.gz
   ```

   On the server:

   ```bash
   sudo tar --numeric-owner -C /etc -xzpf /home/talha/settings.tar.gz && sudo shred -u /home/talha/settings.tar.gz
   sudo ls -l /etc/masjid-connect/staging
   ```

   Every `.env` file must show `-rw-------` (`redis` files can differ).
6. **Tunnel:** `sudo bash /root/provision.sh wireguard`. It prints the server's public key. In the WireGuard app on the PC → `masjid-server` → **Edit** → replace `PublicKey` and the address in
   `Endpoint`. Then, with the **PC's** public key from the same window:

   ```bash
   sudo bash /root/provision.sh wg-peer talha-pc <PC public key> 10.66.0.2
   ```

   Activate the tunnel and try `ssh talha@10.66.0.1` in a **second** window. "Host identification has changed"? That is expected now: `ssh-keygen -R 10.66.0.1`, then again. Only when it works, inside the
   tunnel: `sudo bash /root/provision.sh lockdown`. From now on the server is closed from outside.
7. **Atlas:** **Security** → **Network Access** (or **Database & Network Access** → **IP Access List**) → **Add IP Address** → the new address → **Confirm**. Delete the old one.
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

Signs: a login on the server that was not yours, programs nobody knows, a changed website, a warning by Hostinger or CERT-In, or your PC was taken with the tunnel on it.

**First 10 minutes. The 6-hour clock runs.**

1. **Cut the server off from the data** (phone): Atlas → **Security** → **Network Access** → delete the server's address. New connections stop. Open ones can live on for a while, so do step 3 soon.
2. **Save the logs** ([LOG_SEARCH.md](LOG_SEARCH.md), `pack` of all days). Don't log out, don't clean up. Then hPanel → **Snapshots & Backups** → make a **snapshot** as evidence. Hostinger keeps it only for a short time
   (their page says one day) and deletes it when you reinstall: ask their support to keep it.
3. **Stop the server:** hPanel → **VPS** → **Manage** → **Overview** → **Stop**. The app is down now. That is right: a stranger could change prayer times or UPI IDs.
4. [INCIDENT.md](INCIDENT.md), steps 5 to 9: CERT-In, lawyer, data.

**Then:**

5. **Never clean and reuse it.** Build new: part A2, best on a new server, with these differences:
   - Step 5: put the settings copy back, **then change every key** before step 9: [KEY_ROTATION.md](KEY_ROTATION.md), every part. Until then they count as seen.
   - The settings copy must be older than the break-in or checked by Claude Code.
   - New server password, new SSH key and new WireGuard keys, if your PC could be the way in.
6. VAPID: decide with Claude Code ([why](KEY_ROTATION.md#vapid-the-notification-key)).
7. Check UPI IDs, admins and settings in the audit log since the break-in: [SUPER_ADMIN_COMPROMISED.md, steps 8 and 9](SUPER_ADMIN_COMPROMISED.md#part-b--break-glass).
8. Delete the old server only when the lawyer says that the evidence is not needed any more.

## It is over when

The health pages are good, `check.sh` shows `0 FAIL`, `--verify-roles` shows only PASS, a test post with a notification arrives on your phone, and the uptime monitor is green for a day. In part B also: every old key is
switched off.

## Write down

Time of the loss, time of each step, new address (only in the password manager), which logs are missing and from when, and the total time.

## Whom to tell

| Who | Until when |
|---|---|
| Masjid admins | the same day |
| **CERT-In** | **6 hours**, in part B always; in part A only if an attack was the cause |
| Lawyer, Data Protection Board, people | part B: [INCIDENT.md, step 8](INCIDENT.md#steps) |
