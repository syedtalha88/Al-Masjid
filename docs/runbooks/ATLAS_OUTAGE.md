# The database (MongoDB Atlas) does not answer

> [Index](README.md) · 🧪 Never needed until now. Restore: only for the live app with a paid cluster, practised in owner task O86.

## How you notice it

- A health page shows `"db":"down"`. The uptime monitor says "down".
- Nobody can log in or publish.

**What people see:** the musalli app shows its saved timings and posts, but nothing new. The admin app shows errors. There is **no automatic message** to the admins, and you
**can't switch on a banner or a pause**, because these are stored in the same database (follow-up F88).

## First 10 minutes (phone)

1. Write down the time.
2. <https://status.mongodb.com>: is there a problem in **Mumbai (AWS ap-south-1)**? Then **wait**. Restarting our server doesn't help.
3. <https://cloud.mongodb.com> → the project (`mc-staging`, or the production one) → **Clusters**:
   - "Paused" → **Resume**. Free clusters are paused by Atlas when nobody uses them for long.
   - Red message about space or connections → step 5.
   - A payment problem → pay.
4. **Security** → **Network Access** (newer name: **Database & Network Access** → **IP Access List**). The server's address must stand there. You find the address in Hostinger → VPS →
   Overview. Is it missing? → **Add IP Address** → **Confirm**. After a minute the health page should be good.
   **Never add `0.0.0.0/0`** ("allow access from anywhere").

## Steps

5. The free cluster has 512 MB. If it is full, tell Claude Code. For the live app, make the cluster bigger in Atlas (costs money).
6. Somebody changed the database passwords? → [KEY_ROTATION.md, database](KEY_ROTATION.md#database-passwords-atlas).
7. Longer than an hour: tell the masjid admins by phone or message, because the banner doesn't work now.
8. Don't start an update now. It would fail and try again by itself.

**When Atlas is back,** you have nothing to do. Waiting notifications go out within some minutes. If `"db"` stays `down` for 10 minutes after Atlas is green, restart:
`sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart`

## Data was deleted or destroyed: going back in time

⚠ **Only with Claude Code beside you.** A restore **deletes everything** on the cluster you restore **into**, and nobody can save anything meanwhile.

- Staging (free cluster) has **no** backup. The test data is made again.
- The live app can go back to a chosen minute (after O85): Atlas → **Backup** → the cluster → **Point in Time Restore** → **Date & Time**.
- First turn on **Admin read-only mode** ★ and **Pause all notifications** ★.
- Best way: restore into a **new** cluster, compare, and only then decide. The steps are in O86 of [your task list](../../owner/MY_PENDING_TASKS.md).
- Whether the database users come along is not known yet. O86 will show it. If not: [KEY_ROTATION.md, database](KEY_ROTATION.md#database-passwords-atlas).
- **Before anybody uses the app again:** [SERVER_LOST.md, part B, step 15](SERVER_LOST.md#part-b--someone-was-inside-the-server) (before it `sudo -i` and the first three lines of the block in its step 12). The old version numbers are back too, and the app would use them a
  second time. Phones would then show old details, also an old UPI ID, and take them for new.
- After a restore, everything since that minute is gone, also **takedowns and deletions**. Do these again from your compliance register.

## It is over when

Both health pages show `"db":"ok"`, the jobs page shows `{"ok":true}`, and you can log in and publish a test post.

## Write down · whom to tell

From when until when, the reason, and the chosen minute if you restored. Atlas's own outage: **no legal deadline**. Data deleted or seen by a stranger: **CERT-In within 6 hours**
→ [INCIDENT.md](INCIDENT.md).
