# Redis is down or lost its data

> [Index](README.md) · Redis is the short-term memory on our own server. Everything important is in the database, not here. The repair was tried on a PC, not on
> the real server 🧪.

## How you notice it

- A health page shows `"redis":"down"`.
- Nobody can log in to the admin app, although people who are logged in can still work.
- "Background work is late", with **all** jobs (`late:…`) in the list.

## What is lost, what is not

| Not lost | Lost |
|---|---|
| Posts, timings, followers, donations | Logins that are just happening (people try again) |
| Admin logins that are already open | The list of planned jobs, **until you restart** |
| Notifications that wait (they go out later) | Counters against too many tries (they start at zero) |

## First 10 minutes

1. Write down the time. Nothing important can be lost now, so work calmly.
2. On the server ([how](README.md#4-reaching-the-server)), restart:

   ```bash
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
   ```

   It must end with `deployed <long code>`. **This also brings back the planned jobs.** Without it they stay away.
3. Look at the three health pages. All good after 5 to 10 minutes? Done.

## Steps, if the restart fails

4. Read what Redis says:

   ```bash
   sudo docker logs --tail 20 $(sudo docker ps -aq --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=redis | head -n 1)
   ```

   - `No space left on device` → [DISK_FULL.md](DISK_FULL.md), then step 2 again.
   - `Bad file format reading the append only file` → its file is damaged. Do step 5.
   - Something else → copy the lines for Claude Code. Don't do step 5.
5. Put the damaged file aside (it is moved, not deleted). One line at a time:

   ```bash
   sudo systemctl stop mc-deploy@staging.timer
   sudo docker stop $(sudo docker ps -q --filter label=com.docker.compose.project=mc-staging --filter label=com.docker.compose.service=redis)
   sudo mv /var/lib/docker/volumes/mc-staging_redis-data/_data/appendonlydir /root/redis-broken-$(date +%F)
   sudo /usr/local/lib/masjid-connect/deploy.sh staging --restart
   sudo systemctl start mc-deploy@staging.timer
   ```

   - The second line may say `requires at least 1 argument`: Redis was not running. That is fine.
   - Check the folder name in the third line: it must end with `appendonlydir`. For the live app it starts with `mc-production_`.
6. Good again for a week? Remove the old file: `sudo ls /root`, then ask Claude Code for the exact command.

## It is over when

`"redis":"ok"` on both health pages, `{"ok":true}` on the jobs page 10 minutes later, and you can log in to Super Admin.

## Write down · whom to tell

Time, the message from step 4, whether you did step 5. Notifications that were just being sent may have reached only some people: you get an alert for each. Tell that masjid. **No legal
deadline**, unless someone was inside the server → [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server).
