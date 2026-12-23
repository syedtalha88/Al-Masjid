# Someone broke in, or data leaked

> Use it also when you are **not sure**. [Index](README.md) · Law and background:
> [owner document, D1](../../owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md) · Whole page 🧪: never used in a real case.

## How you notice it

- The alert "New passkey on a Super Admin account" or "A Super Admin was locked out", and it was not you.
- The dashboard says logins were blocked "because a phone may have been copied".
- Posts, UPI changes or admins that nobody knows about.
- Hostinger, GitHub, MongoDB, Cloudflare or a stranger writes that something is wrong or a key is public.
- Your PC, e-mail or password manager was stolen or hacked.

## First 10 minutes

1. **Write down the time now.** This is the moment you noticed it. **The 6-hour clock runs from here.**
2. Choose what is hit and do the first steps of that page:

   | Hit | Page |
   |---|---|
   | One masjid admin | [ADMIN_COMPROMISED.md](ADMIN_COMPROMISED.md) |
   | Your Super Admin login | [SUPER_ADMIN_COMPROMISED.md](SUPER_ADMIN_COMPROMISED.md) |
   | The server | [SERVER_LOST.md, part B](SERVER_LOST.md#part-b--someone-was-inside-the-server) |
   | A password or key | [KEY_ROTATION.md](KEY_ROTATION.md) |
   | A UPI ID | [UPI_FRAUD.md](UPI_FRAUD.md) |

3. You don't know yet? Super Admin → **Settings** → turn on **Pause all notifications** ★ and **Admin read-only mode** ★.
   You should see "Notifications paused" and "Admin read-only mode is on". While read-only mode is on, UPI changes you already approved wait as well.

   **Could money go to the wrong person?** Then also:
   - **Payment approvals:** a change you don't trust → **Reject** or **Stop this change**.
   - A wrong UPI ID is already shown: **Masjids** → the masjid → **UPI IDs shown to donors** → **Stop showing this UPI ID** ★. More in [UPI_FRAUD.md](UPI_FRAUD.md).
4. **Delete nothing.** No logs, no posts, no accounts. They are evidence.

## Steps

**5. Save the evidence (15 minutes).**

- Super Admin → **Audit log** → set **From** and **Until** → **Download CSV** ★. At most 10,000 lines, so choose a short time.
- Screenshots of everything strange, with the time visible.
- The server's logs of these days: [LOG_SEARCH.md](LOG_SEARCH.md). Do the `pack` step now. You can read them later.

**6. Call your lawyer.** Today, before you write to anyone else, but **don't let the 6 hours pass** because of it.

**7. Report to CERT-In within 6 hours.** When in doubt, report.

- E-mail **incident@cert-in.org.in** · phone **1800-11-4949** (free) · fax 1800-11-6969 · form and news: <https://www.cert-in.org.in>
- (From CERT-In's Directions of 28 April 2022, read on 23 Dec 2026. Check the website for changes.)
- Break-ins, data leaks, changed websites, stolen logins, fake apps and DDoS attacks are on their list.
- You don't need all answers. Write what you know, and send more later. You can copy this:

  > Subject: Cyber security incident report: Masjid Connect (almasjids.com)
  >
  > 1. Reporter and contact: [name, role, phone, e-mail]
  > 2. Noticed at: [date, time IST]. Started at: [time, or "not known yet"]
  > 3. What happened: [two or three sentences]
  > 4. Systems: web application on a virtual server in Mumbai (Hostinger); database MongoDB Atlas, Mumbai
  > 5. Effect: [what does not work, whose data, how many people, or "being checked"]
  > 6. Done so far: [for example: logins blocked, notifications paused, keys changed]
  > 7. Server logs are kept since [oldest day] and can be given on request. Server clocks are set by NTP.

- `[oldest day]`: the server shows it with `sudo /usr/local/lib/masjid-connect/log-search.sh days` ([how](LOG_SEARCH.md)). Don't write "180 days" before the server is that old: it started in October 2026.
  Write missing days down too.

- Keep their answer and the reference number.

**8. Was personal data seen or taken?** What we hold: owner document, Appendix 2. If yes, or probably yes:

- **From May 2027 this is a duty by law (DPDP Rules, Rule 7); the owner document says 14 May 2027. Before that, ask the lawyer.**
- **Data Protection Board, without delay:** what, how much, when, where, and the likely effect.
- **Data Protection Board, within 72 hours of noticing:** the details: what led to it, what you did, who caused it (if known), how you
  prevent it, and how you told the people. Your lawyer knows the current way to file.
- **The people, without delay**, in simple words: what happened, what it can mean for them, what you did, what they can do,
  and whom to contact.
  - **Masjid admins:** Masjids → the masjid → the admin → **Show phone** ★, then call. Not every admin has saved a phone.
    There is **no button that sends a message to all admins**. Admins see the maintenance banner, not the incident banner.
  - **Musallis** have no accounts. Use Settings → **Incident banner**. All four languages must be filled. If you have no
    translation, put the English text in all four boxes and replace it later. You can copy this:

    > We found a security problem on [date]. Your name, phone and location are not stored by this app. [What to do, or: You
    > don't need to do anything.] Questions: Settings → Contact & Grievance.

**9. Find out how it happened.** Give Claude Code the time and what you saw. Never send keys or whole log files.

**10. Close the hole**, change the keys that could have been seen ([KEY_ROTATION.md](KEY_ROTATION.md)), and only then turn the switches off.

## It is over when

- The hole is closed and you know how it happened.
- For 24 hours the audit log shows only actions you can explain.
- `check.sh` shows `0 FAIL`, and both switches are off again.

## Write down

Time noticed · time of every step · what was reached · who was told and when · CERT-In reference · evidence files and where they are.

## Whom to tell

| Who | Until when |
|---|---|
| CERT-In | **6 hours** after noticing |
| Lawyer | same day |
| Data Protection Board, affected people | without delay; details to the Board within **72 hours** (see step 8) |
| Masjid committees that are affected | same day, by phone |
| Police / <https://cybercrime.gov.in> | if money, threats or identity theft are involved |

## For the report: the clocks

Our server gets its time by NTP (`check.sh` tests it: "clock synchronised by NTP"). MongoDB Atlas, Cloudflare and Cloudinary keep their own
clocks. Log lines on our server are in **UTC: add 5 h 30 min for India time**.
