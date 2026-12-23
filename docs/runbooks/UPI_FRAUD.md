# Wrong or fake UPI ID

> [Index](README.md) · Background: [owner document, D4](../../owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md) · 🧪 Never needed until now. We never hold money and
> can't pay anything back.

## How you notice it

- Someone says: "I donated, but the masjid did not get it", or "the name in my UPI app is different".
- The alert "UPI change requested" that the committee does not know about.
- A report with the reason **Fraud or fake donation**.

## First 10 minutes

1. Write down the time, the UPI ID **and the payee name** the person saw. Ask for a screenshot.
2. Super Admin → **Masjids** → the masjid → its page, and **Payment approvals** → **Earlier UPI details**. Then choose:

| Case | Do now |
|---|---|
| **A.** The change is only waiting or on hold | **Payment approvals** → **Reject** or **Stop this change**. It never goes live. Done: go to step 5 |
| **B.** The wrong UPI ID is **live** for the masjid | **Masjids** → the masjid → **Suspend** ★. The UPI ID disappears with the masjid |
| **C.** One donation drive is fake | Remove the post: [TAKEDOWN_LEGAL_ORDER.md, part A](TAKEDOWN_LEGAL_ORDER.md#part-a--remove-a-post), reason **Fraud or fake donation** |
| **D.** A **needy person's** UPI ID is wrong | Phone the masjid: Needy people → the person → **Remove**. Nobody answers? **Suspend** ★ the masjid |

⚠ Case B: **don't unsuspend to "quickly correct" it.** A suspended masjid can't ask for a new UPI ID, and an unsuspended one shows the wrong ID again until
the new one is live (24 hours after your approval). The app has no switch for "hide only the UPI ID" (follow-up F82). Keep the masjid suspended and ask Claude Code.

A phone that is offline can still show old details for a while.

## Steps

3. **Phone the committee** on the number from **your paperwork**. Ask them to read out their UPI ID and payee name.
4. **Tell the people who paid:** call **1930** (national cybercrime helpline) at once and their bank, and file at <https://cybercrime.gov.in>. The first hours matter most.
5. **Who did it?** Super Admin → **Audit log**. Actions to look for: `payment.request`, `payment.approve`, `payment.activate`, `beneficiary.update`, `campaign.create`. Open **Details**.
   **Download CSV** ★ as evidence.
6. The admin's login was misused, or the admin did it: [ADMIN_COMPROMISED.md](ADMIN_COMPROMISED.md).
7. You approved a wrong change yourself? Write it down honestly. The two ticks before **Approve** ("I phoned the committee…", "The payee name matches…") are there for this.

## It is over when

The right UPI ID is live, the committee confirmed it by phone, and a ₹1 test payment shows the right name.

## Write down

Both UPI IDs, payee names, who asked, who approved, when it was live from and until, who paid (only what they tell you), numbers of the 1930 / portal complaints.

## Whom to tell

- Payers → **1930** and the bank: **at once**.
- Committee: at once, by phone. Lawyer: the same day.
- **CERT-In within 6 hours** if a stranger got into an account or a system to do it: [INCIDENT.md, step 7](INCIDENT.md#steps). A dispute inside the committee is
  not a cyber incident; see the owner document, D6.
