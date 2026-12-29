# The app is down · a server part keeps failing · memory almost full · server very busy

> [Index](README.md) · The commands were tried on a PC. On the real server only `--restart`, `--rollback` and `check.sh` were used before; the rest is 🧪.

## How you notice it

- The alerts "A server part keeps failing", "Server memory almost full" or "The server is very busy".
- The uptime monitor says "down", or the app shows a Cloudflare error (521, 522, 525).

**Planned?** If you stopped staging yourself, this alert comes once a day. That is normal. **Look anyway when another one comes** (step 6): a new problem,
for example in the live app, or one that got worse (first one copy of a part, then all of them), sends its own alert, and the text on the phone is the same.

## First 10 minutes

1. Write down the time.
2. Look at the three pages of the [first look](README.md#2-first-look-2-minutes-works-on-a-phone).
   - `"db":"down"` → [ATLAS_OUTAGE.md](ATLAS_OUTAGE.md) · `"redis":"down"` → [REDIS_LOSS.md](REDIS_LOSS.md)
3. Look at <https://www.cloudflarestatus.com> and <https://statuspage.hostinger.com>.
4. People who installed the app still see their saved timings. You have time to do it calmly.

## Steps

**5. Can you reach the server?** ([how](README.md#4-reaching-the-server)) If neither the tunnel nor Hostinger's web console works: hPanel → **VPS** → **Manage** → **Overview**. Is it
running?

- Stopped → start it. After a start, everything comes up by itself in a few minutes.
- Running but dead → **Restart** (reboot) there. Wait 5 minutes.
- Gone, or Hostinger says it is broken → [SERVER_LOST.md](SERVER_LOST.md).

**6. Which part?**

```bash
sudo docker ps -a --format '{{.Names}} | {{.Status}}'
sudo /usr/local/lib/masjid-connect/check.sh | grep -E "^(FAIL|WARN|==)"
```

Every line should say `Up … (healthy)`. A line with `migrate` and `Exited (0)` is normal. Look for `Restarting`, `unhealthy` or `Exited`.

**7. Did it start with the last update?**

```bash
sudo tail -n 3 /var/lib/masjid-connect/staging/releases.log
```

If the last line is from just before the problem: go back one version → [DEPLOY.md §3](DEPLOY.md#3-rollback).

**8. Otherwise restart** (no downtime for the parts that work):

```bash
sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
```

It must end with `deployed <long code>`. If it says `unhealthy`: the reason stands a few lines above. Copy these lines for Claude Code. The old version keeps running.

**9. Memory almost full?** `free -h` shows it (column `available`).

- Step 8 frees memory. If the alert comes back within days, something needs more and more memory: tell Claude Code, with the output of
  `sudo docker stats --no-stream`.
- Staging and the live app share this server. If both run, you can stop staging to help the live app ([how](README.md#5-the-emergency-switches)).

**The server is very busy?** The alert means: for 15 minutes there was clearly more work than the processors can do. See which part it is (column `CPU %`):

```bash
uptime; nproc
sudo docker stats --no-stream
```

- The last number of `uptime` is below the number of `nproc` again: it is over. It came once, for example during an update? Nothing to do.
- A part of **staging** is on top: stop staging to help the live app ([how](README.md#5-the-emergency-switches)).
- `api-public` or the router is on top and many people are using the app at once: is it an attack? [ATTACK_DDOS.md](ATTACK_DDOS.md).
- Otherwise step 8. It comes back within days? Tell Claude Code, with the output of both commands.

**10. All parts are healthy but the app still shows a Cloudflare error?** The router in front of them:

```bash
sudo docker compose -p mc-edge -f /usr/local/lib/masjid-connect/edge/docker-compose.edge.yml up -d --wait
```

Error 525 or 526 means a certificate problem: [DEPLOY.md §5](DEPLOY.md#5-maintenance).

## It is over when

The three health pages are good for 30 minutes and `check.sh` shows `0 FAIL`.

## Write down · whom to tell

From when until when, which part, what helped. Longer than an hour: tell the masjid admins (maintenance banner, or by phone if the app is down). **No legal deadline**, unless
someone caused it on purpose → [INCIDENT.md](INCIDENT.md).
