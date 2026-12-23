# Finding the server's logs of certain days

> The server keeps its logs locked for 200 days (the law asks for 180). Only **your** key opens them, on **your** PC.
> [Index](README.md) · Part 1 needs the T9.5 server scripts (owner task O83). 🧪 on the real server until O87 is done; tested on a PC.

## When you need it

CERT-In or the police ask for logs, after a break-in, or Claude Code asks for lines of a certain time.

## Before you start

- The days you need, as `YYYY-MM-DD`, in India time.
- On the PC: Git Bash, the tool `age` (install once in PowerShell: `winget install FiloSottile.age`) and the **USB stick with `masjid-logs.key`**. In Git Bash the stick is usually `/e/`
  (drive E:). Check: `ls /e/` shows the file. Another letter in Windows? Use that one.
- **The stick is not there?** Take the text from the password manager for the moment: type `cat > ~/masjid-logs.key`, `Enter`, paste the text, `Enter`, `Ctrl+D`. Write `~/masjid-logs.key` instead of
  `/e/masjid-logs.key` in the commands. Afterwards: `rm ~/masjid-logs.key`
- **Never copy `masjid-logs.key` to the server or into a chat, and don't keep it on the PC.** It also opens the locked copy of all server passwords
  ([why](SERVER_LOST.md#preparation-today-15-minutes)).

## Steps

**On the server** ([how to get there](README.md#4-reaching-the-server)):

1. See which days are there:

   ```bash
   sudo /usr/local/lib/masjid-connect/log-search.sh days
   ```

   You should see the oldest day, the newest day and `missing days: none`. "At least 180 days: not yet" is normal on a young server.
2. Pack the days (change the two dates):

   ```bash
   sudo /usr/local/lib/masjid-connect/log-search.sh pack 2026-12-21 2026-12-22 /home/talha/logs.tar
   sudo chown talha /home/talha/logs.tar
   ```

   You should see `packed … archive(s) of … (…, still encrypted)`. Later days in this line are normal: lines that were stored late are in there.
   If it says the file "exists already", use another name, for example `logs2.tar`.

   **`WARNING — lines of these days may be missing`?** The lines below it name the part of the system and the time without an archive. "The archive begins at …" means: nothing older of this part is
   stored. That is no gap if the part was first started then, for example the live app on its first day. The file is still made. Copy the warning for Claude Code, and mention the gap if you give the logs to an authority.

**On the PC**, in Git Bash. First `cd "/c/AL Masjid"`:

3. Fetch the file (tunnel active):

   ```bash
   scp talha@10.66.0.1:logs.tar ~/Downloads/
   ```

4. Look for something (same dates as before):

   ```bash
   bash infra/vps/log-search.sh find ~/Downloads/logs.tar --key /e/masjid-logs.key --from 2026-12-21 --to 2026-12-22 --text "error"
   ```

   - Leave out `--text "error"` to see every line.
   - Only one part of the system: add `--container api-admin` (or `api-public`, `worker`, `web`, `redis`).
   - Logins on the server itself: `--container _host-journal`.
   - To keep the result in a file, add `> ~/Documents/result.txt` at the end. This file is **not locked** any more.
   - Only a first look: add `| head -n 5` at the end. It then says "stopped early", which is fine.
5. The last line says `read … archive(s)`. "Could not be opened — is this the right key file?" means it is the wrong key.

## Good to know

- Times in the lines are **UTC**. India time = UTC + 5 h 30 min. The days you type are India days; the script converts them.
- The newest lines may be missing for up to an hour. To store them now: `sudo /usr/local/lib/masjid-connect/log-archive.sh`

## It is over when

You have the lines, the key stick is out of the PC, and the copies are deleted: `rm /home/talha/logs.tar` on the server, `rm ~/Downloads/logs.tar` on the PC.
In a legal case, keep `logs.tar` (locked) as evidence instead.

## Write down · whom to tell

Who asked, which days, what you gave, and when. The lines can contain IP addresses, which are personal data. **Give logs only to an
authority, and only after your lawyer looked at the request** (owner document, D3). If CERT-In gives a deadline, that one counts.

If days are **missing**, or the newest day is not today: tell Claude Code the same day. The law asks for them.
