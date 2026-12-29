# Notifications do not arrive

> [Index](README.md) · The checks and the restart were tried on a PC, not on the real server 🧪. Posts are **not** affected: people see them when they open
> the app.

## How you notice it

- Masjids say: "we published, but nobody got a notification".
- The alerts "Notification delivery stuck" or "Background work is late". Each new problem sends its own alert; the same one comes again after 6 hours.
- The alert "Many notifications are not arriving": in the last 24 hours more than 1 in 10 could not be delivered. It comes once a day. Phones that removed the app or switched
  notifications off don't count. Do steps 3 to 6 below.
- <https://admin-staging.almasjids.com/api/admin/health/jobs> shows `{"ok":false}`.
- ⚠ If the background worker is **dead, it can't send you an alert** either. Then the uptime monitor (O84) and Sentry's e-mails (O6, O52) tell you, once a day while it lasts. If staging and the live app
  both run on the server, the other one's worker may still send you "A server part keeps failing".

## First 10 minutes (phone)

1. Write down the time.
2. **One phone or everybody?** One phone only: that person opens the musalli app → Settings and checks notifications there, and in the phone's own settings.
   On an iPhone the app must be on the Home Screen. Nothing is broken on our side.
3. Super Admin → **Settings** → **Notifications (all masjids)**. Are they paused? Then tap **Resume notifications** ★. This is the most common reason.
4. Super Admin → **Stats** → **Notifications, last 24 hours** and **Background jobs**. Are the numbers moving?
5. The problem may be at Google or Apple: <https://status.firebase.google.com> (Cloud Messaging, for Android) ·
   <https://developer.apple.com/system-status/> (APNs, for iPhone). If so, wait.

## Steps

6. On the server ([how](README.md#4-reaching-the-server)), ask what is late:

   ```bash
   sudo docker exec $(sudo docker ps -q --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=api-admin | head -n 1) /nodejs/bin/node dist/ops.mjs jobs
   ```

   `ok` = nothing is late. The other words are explained in the [README](README.md#2-first-look-2-minutes-works-on-a-phone).
   Only `late:counters-reconcile`? Then notifications are fine, and the page above still shows `{"ok":true}`. Tell Claude Code, no hurry.
   Only `push_failing`? The background work runs, but Google or Apple refuse many notifications. Nothing at their status pages (step 5)? Copy the lines of step 9 for Claude Code.
   The word stays up to a day after the repair, because it counts the last 24 hours.
7. `worker_down`, `outbox_overdue` or many `late:…`? Restart:

   ```bash
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
   ```

   It must end with `deployed <long code>`. Wait 5 minutes and repeat step 6. You should see `ok`.
8. `redis_unreachable` → [REDIS_LOSS.md](REDIS_LOSS.md).
9. Still not good? Copy the last lines for Claude Code (no secrets are in them):

   ```bash
   sudo docker logs --tail 40 $(sudo docker ps -aq --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=worker | head -n 1)
   ```

**What happens to the waiting notifications?** They are stored in the database and go out by themselves within a few minutes after the repair. A
notification that was already half sent is **not** sent again, so nobody gets it twice. You get an alert about it.

**Old notifications would now confuse people** (for example a time change of yesterday)? Before step 7, pause notifications ★ and ask Claude Code. The app has
no button to throw waiting ones away.

## It is over when

Step 6 says `ok`, the numbers in Stats move, and a test post of your own test masjid arrives on your phone.

## Write down · whom to tell

From when until when, the reason, and what helped. Tell masjids only if something important did not go out (Eid times, a death notice): they should call people.
**No legal deadline**, unless the cause was an attack ([INCIDENT.md](INCIDENT.md)).
