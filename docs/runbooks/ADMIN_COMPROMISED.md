# A masjid admin's phone or login is in wrong hands

> [Index](README.md) · All of it works in the Super Admin app on your phone. The buttons are tested by the automatic tests; you have not practised this
> as a drill yet.

## How you notice it

- The admin or the committee calls: phone lost, stolen or sold.
- Dashboard: "login was blocked … because a phone may have been copied".
- Strange posts, a UPI change nobody asked for, or many reports for one masjid.

## First 10 minutes

1. Write down the time.
2. Super Admin → **Masjids** → the masjid → **Admins** → tap the admin.
3. Tap **Remove all logins** → confirm ★. All phones of this admin are logged out. The e-mail / Google login and the alerts stop too, and an open UPI
   change this admin asked for is closed.
   - An admin of several masjids is locked out of all of them.
   - **Log out everywhere** is weaker: the thief can log in again with the phone's screen lock.
4. **Payment approvals:** is a change of this masjid still waiting or on hold? → **Reject** or **Stop this change**.

## Steps

5. **You don't trust the person any more** (not just a lost phone)? Same place → **Remove from masjid** ★.
6. **See what was done:** the admin → **Their actions in the audit log**. Look at everything since the phone was lost.
7. **Remove bad posts:** [TAKEDOWN_LEGAL_ORDER.md, part A](TAKEDOWN_LEGAL_ORDER.md#part-a--remove-a-post).
8. **Was the UPI ID or a needy person's UPI ID changed?** → [UPI_FRAUD.md](UPI_FRAUD.md) at once.
9. **Wrong prayer times?** You cannot correct them yourself in Super Admin. Ask another admin of the masjid. If there is none and the times are badly wrong:
   the masjid → **Suspend** ★ until a new admin has corrected them.
10. **Give the login back, only to the right person.** Phone the committee on the number from **your paperwork**, not from the message you got.
    Then: the admin → **Lost phone: new login** ★ → send the link. It works once, for 3 days. If you removed the person: **Add admin**.
11. More than one masjid is hit? Settings → **Admin read-only mode** ★, then [INCIDENT.md](INCIDENT.md).

## It is over when

The right person has logged in with the new link, the posts and the UPI ID are checked, and the audit log shows nothing strange for a day.

## Write down

Who called and when, which number you called back, what the thief did, what you removed, when the new link was sent.

## Whom to tell

- The committee: the same day, by phone.
- **CERT-In within 6 hours, if a stranger really used the account** (unauthorised access). A lost phone that nobody used: not needed, only write
  it down. In doubt, report: [INCIDENT.md, step 7](INCIDENT.md#steps).
- If the stranger could see personal data (needy people's private notes, phone numbers): also step 8 there.
