# Runbooks: what is wrong → which page

For the owner. Open this page on your phone when something is wrong. No code knowledge needed.
Never put a password, a key, a phone number or the server's address in these pages.

## 1. Find your problem

| What you see | Open |
|---|---|
| Someone broke in, data leaked, or you are not sure | [INCIDENT.md](INCIDENT.md) **first** (6-hour clock) |
| Very slow, very many visitors, Cloudflare mails about an attack | [ATTACK_DDOS.md](ATTACK_DDOS.md) |
| A masjid admin's phone is stolen, or strange posts from one masjid | [ADMIN_COMPROMISED.md](ADMIN_COMPROMISED.md) |
| **Your own** Super Admin phone or login is lost or stolen | [SUPER_ADMIN_COMPROMISED.md](SUPER_ADMIN_COMPROMISED.md) |
| Court or government order, or a bad post must go | [TAKEDOWN_LEGAL_ORDER.md](TAKEDOWN_LEGAL_ORDER.md) (**3-hour** or 2-hour clock) |
| Wrong or fake UPI ID, "my donation went to someone else" | [UPI_FRAUD.md](UPI_FRAUD.md) |
| Notifications do not arrive, alerts "Background work is late" or "Many notifications are not arriving" | [PUSH_OUTAGE.md](PUSH_OUTAGE.md) |
| Photos or voice notes do not load, "Media storage 70% / 90% used" | [CLOUDINARY.md](CLOUDINARY.md) |
| A password or key was seen by someone, or it is time to change them | [KEY_ROTATION.md](KEY_ROTATION.md) |
| The live app is set up for the first time | [PRODUCTION_SETUP.md](PRODUCTION_SETUP.md) |
| The app is broken since the last update | [DEPLOY.md §3](DEPLOY.md#3-rollback) (go back one version) |
| Someone asks: "delete my data" | [DATA_DELETION.md](DATA_DELETION.md) |
| Alert "A server part keeps failing", "Server memory almost full" or "The server is very busy" | [SERVER_PART_FAILING.md](SERVER_PART_FAILING.md) |
| The server is gone, or someone was inside it | [SERVER_LOST.md](SERVER_LOST.md) |
| Alert "Somebody logged in to the server" | Was it you? Nothing to do. If not: [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server) |
| The health page says `"redis":"down"`, or Redis lost its data | [REDIS_LOSS.md](REDIS_LOSS.md) |
| Alert "Server disk almost full" | [DISK_FULL.md](DISK_FULL.md) |
| The health page says `"db":"down"` | [ATLAS_OUTAGE.md](ATLAS_OUTAGE.md) |
| You need the server's logs of certain days | [LOG_SEARCH.md](LOG_SEARCH.md) |

## 2. First look (2 minutes, works on a phone)

Open these three pages. Write down the time and what you saw.

| Page | Good | Bad means |
|---|---|---|
| <https://app-staging.almasjids.com/api/v1/health> | `"ok":true` | `"db":"down"` → [ATLAS_OUTAGE.md](ATLAS_OUTAGE.md) · `"redis":"down"` → [REDIS_LOSS.md](REDIS_LOSS.md) |
| <https://admin-staging.almasjids.com/api/admin/health> | `"ok":true` | the same |
| <https://admin-staging.almasjids.com/api/admin/health/jobs> | `{"ok":true}` | `{"ok":false}` → [PUSH_OUTAGE.md](PUSH_OUTAGE.md) |

- A Cloudflare error page (521, 522, 525 …) on all three: the server does not answer → [SERVER_PART_FAILING.md](SERVER_PART_FAILING.md).
- All good, but one screen is broken: probably the last update → [DEPLOY.md §3](DEPLOY.md#3-rollback).
- The uptime monitor (owner task O84) opens the same three pages for you every 5 minutes, once it is set up.
- The third page works only after the T9.5 build is on the server.

Is it our fault or theirs? [Cloudflare](https://www.cloudflarestatus.com) · [MongoDB Atlas](https://status.mongodb.com) ·
[Cloudinary](https://status.cloudinary.com) · [Hostinger](https://statuspage.hostinger.com) · [GitHub](https://www.githubstatus.com)

**Then on the server** (section 4), one command shows everything that is wrong:

```bash
sudo /usr/local/lib/masjid-connect/check.sh | grep -E "^(FAIL|WARN|==)"
```

You should see `0 FAIL` in the last line. The words after `background jobs:` mean:

| Word | Meaning |
|---|---|
| `worker_down` | The part that sends notifications is not running |
| `outbox_overdue` | Notifications have waited longer than 15 minutes |
| `push_failing` | In the last 24 hours, more than 1 in 10 notifications could not be delivered → [PUSH_OUTAGE.md](PUSH_OUTAGE.md) |
| `late:<name>` | A planned job did not run in time (all jobs late: see [REDIS_LOSS.md](REDIS_LOSS.md)). `late:counters-reconcile` alone is not urgent: a weekly check, nobody misses anything. Tell Claude Code |
| `backlog:<name>` | Work is piling up |
| `redis_unreachable` | Redis does not answer |

## 3. The legal clocks

The clock starts when **you notice it or are told**, not when you understand it. Your lawyer confirms these (owner document, B7 and D).

| What | Deadline | Page |
|---|---|---|
| Court or government order to remove something | **3 hours** from receipt | [TAKEDOWN_LEGAL_ORDER.md](TAKEDOWN_LEGAL_ORDER.md) |
| Intimate picture, impersonation, faked picture | **2 hours** | [TAKEDOWN_LEGAL_ORDER.md](TAKEDOWN_LEGAL_ORDER.md) |
| Break-in, data leak, attack: report to CERT-In | **6 hours** | [INCIDENT.md](INCIDENT.md) |
| Other complaints about a post | **36 hours** | [TAKEDOWN_LEGAL_ORDER.md](TAKEDOWN_LEGAL_ORDER.md) |
| Any complaint: "we got it" | **24 hours** (solve: 72 hours) | [DATA_DELETION.md](DATA_DELETION.md) |
| Personal data leaked: Data Protection Board and the people | **without delay**, details within **72 hours** (duty in force from May 2027) | [INCIDENT.md](INCIDENT.md) |

## 4. Reaching the server

**From the PC (normal way):** WireGuard app → **Activate** `masjid-server` → PowerShell → `ssh talha@10.66.0.1`.
You should see a line ending in `$`.

**From a phone, or if the tunnel fails:** Hostinger hPanel → **VPS** → **Manage** → **Overview** → the web console button
(called **Web console** or **Terminal**). It opens a black window in the browser.

Rules for commands:

- Copy one whole line at a time. Wait until the `$` comes back.
- `sudo` may ask for your server password. Nothing shows while you type. That is normal.
- **These pages say `staging`. For the live app write `production` instead**, and use `app.almasjids.com` / `admin.almasjids.com`.
- Unsure? Stop. A site that is down for ten more minutes is better than a wrong command.
- **Never** type these, even if a website says so: `docker system prune`, `docker volume prune`, `rm -rf`.

## 5. The emergency switches

| Switch | Where | What it does |
|---|---|---|
| Pause all notifications ★ | Super Admin → **Settings** → **Pause all notifications** | Nothing is sent. Posts still appear. Waiting ones go out when you resume |
| Admin read-only mode ★ | Super Admin → **Settings** → **Admin read-only mode** | Masjid admins can look but not change. You can still work |
| Banner ★ | Super Admin → **Settings** → **Incident banner** (every musalli) or **Maintenance banner** (both apps) | Shown on Home within a minute. **All four languages must be filled** |
| Stop a UPI ID ★ | Super Admin → **Masjids** → the masjid → **UPI IDs shown to donors** → **Stop showing this UPI ID** | Donors no longer see it after about a minute ([UPI_FRAUD.md](UPI_FRAUD.md)) |
| Lock out an admin ★ | Super Admin → **Masjids** → the masjid → **Admins** → the admin → **Remove all logins** | Every phone, login and link of this admin is dead |
| Lock out a Super Admin ★ | Super Admin → **Settings** → **Super Admins** → **Lock out** | The same for another Super Admin. Can't be undone in the app |
| Suspend a masjid ★ | Super Admin → **Masjids** → the masjid → **Suspend** | The masjid with its posts and UPI ID disappears from the app |
| Under Attack Mode | Cloudflare → `almasjids.com` → Overview → **Quick Actions** | See [ATTACK_DDOS.md](ATTACK_DDOS.md) before you use it |

★ = asks for your screen lock again.

**If the Super Admin app itself does not work**, stop a part on the server. First stop automatic updates, or the next
release starts the part again:

```bash
sudo systemctl stop mc-deploy@staging.timer
sudo docker stop $(sudo docker ps -q --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=worker)
```

- `service=worker` stops all notifications and planned jobs. `service=api-admin` closes the admin app for everybody, you too.
  The musalli app keeps working in both cases.
- It prints one short code for each stopped part.
- While `api-admin` is stopped, the server **cannot send you alerts**.

**Start it again:**

```bash
sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
sudo systemctl start mc-deploy@staging.timer
```

The first command must end with a line `… deployed <long code>`. If it stops with `new containers unhealthy`, run it once more.

## 6. Your contact card (fill it in at home, not here)

Keep this list on paper and in your phone. This page is in a public repository, so don't write the answers here.

Lawyer · backup person for complaints · Hostinger login and support · Cloudflare, Atlas, Cloudinary, GitHub, Sentry
logins (all in the password manager) · CERT-In (address in [INCIDENT.md](INCIDENT.md)) · where the settings copy is, and where
the USB stick with `masjid-logs.key` is (never in the same place).

## 7. After every problem

Write one line in your **compliance register** (your spreadsheet): date and time, what happened, what you did, link to the
evidence. Then tell Claude Code what happened and which step of the page was unclear.

## 8. What was tried, and what was not

These pages were written on 23 Dec 2026 from the scripts and screens in this repository and the providers' own help pages.
A step marked 🧪 was **never tried on the real server**. If it shows something else than the page says: stop and don't guess.

Names of buttons at Cloudflare, Atlas, Cloudinary and Hostinger were read in their help pages, not clicked. They change
sometimes. Look for the closest name.
