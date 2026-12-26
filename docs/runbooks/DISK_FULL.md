# The server's disk is almost full

> [Index](README.md) · 🧪 Never needed on the real server until now.

## How you notice it

The alert "Server disk almost full" (it comes at 85 %, and once more at 95 %), or `check.sh` shows it. At 100 % the app stops saving things and new versions can't be installed.

## First 10 minutes

1. Write down the time. At 85 % you have time: days, not minutes. A second alert may mean 95 %: do it today. **Don't delete anything in a hurry.**
2. On the server ([how](README.md#4-reaching-the-server)):

   ```bash
   df -h /
   sudo docker system df
   sudo du -xh --max-depth=2 /var 2>/dev/null | sort -h | tail -n 12
   ```

   The first command shows the percentage under `Use%`. The last lines show the biggest folders. This only looks. It changes nothing.

## Never delete these

| What | Why |
|---|---|
| `/var/log/masjid-connect/archive` | Logs that the law wants for 180 days |
| `/var/lib/docker/volumes` | Data of the running app |
| `/etc/masjid-connect` | All passwords and keys |

And never type `docker system prune` or `docker volume prune`.

## Steps

3. **Old app versions.** Since O114 every update removes them itself and keeps the last five. Before O114, or when the journal says `old images not cleaned up`, they are the most likely reason. By hand:

   ```bash
   sudo docker image prune -a --filter "until=240h"
   ```

   It asks `Are you sure you want to continue? [y/N]` → `y`. It removes only versions older than 10 days that are **not running**. At the end you see
   `Total reclaimed space`. Going back one version still works: the server downloads it again.
4. **Old installation files:** `sudo apt-get clean` (shows nothing).
5. **The system journal**, only if it is big (`sudo journalctl --disk-usage`) and **only if the log archive works**: `check.sh` shows no FAIL or WARN about the log archive. Then:

   ```bash
   sudo journalctl --vacuum-size=500M
   ```

6. Look again: `df -h /`. Below 80 %? Good.
7. Still above 85 %? Send Claude Code the output of step 2. If the log archive itself is the big one, that is normal growth: the server needs a bigger disk (Hostinger →
   VPS → upgrade the plan). Costs money, your decision.
8. Was the disk at 100 %? Then restart, because some parts may have stopped: `sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart`

## It is over when

`df -h /` shows less than 80 %, `check.sh` shows `0 FAIL`, and the three health pages are good.

## Write down · whom to tell

Percentage before and after, and what you removed. Nobody to tell. **No legal deadline.** But if logs were lost, tell Claude Code and your lawyer: 180 days are required.
