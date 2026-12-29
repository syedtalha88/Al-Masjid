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
| **A.** The change is only waiting or on hold | **Payment approvals** → **Reject** or **Stop this change**. It never goes live. Done: go to step 5. (Read-only mode in **Settings** also holds back every approved change while it is on) |
| **B.** The wrong UPI ID is **live** for the masjid | **Masjids** → the masjid → **UPI IDs shown to donors** → **Stop showing this UPI ID** ★, with a short reason (the masjid reads it) |
| **C.** One donation drive is fake | Remove the post: [TAKEDOWN_LEGAL_ORDER.md, part A](TAKEDOWN_LEGAL_ORDER.md#part-a--remove-a-post), reason **Fraud or fake donation** |
| **D.** A **needy person's** UPI ID is wrong | The same page and list: the person → **Stop showing this UPI ID** ★. The person is hidden with it |

**Look at two more things on that page (B and D):**

- **Donors also see this UPI ID here:** the same ID is still shown for these masjids or people. Switch it off there too: each entry has its own button.
- A message that **the public cache was not cleared**: press **Clear the cache again** until it is gone. A message that **the alerts could not be sent**: press **Try again**, and phone the
  masjid if it stays. The UPI ID is off in both cases.

**What happens next (B and D):**

- Donors with internet no longer see the UPI ID after about 1 minute, on a bad connection after 5 minutes at most. A phone without internet shows no UPI ID at all. A QR picture somebody saved, or a
  UPI app that remembers the ID, still works: tell the committee to warn people.
- The masjid's owners and all Super Admins get an alert. Followers are not told by the app: the committee should post a notice.
- **B:** an owner can ask for a new UPI ID at once (Masjid Profile → UPI payment details). It goes live 24 hours after your approval, as always. A change you had
  already approved goes back to **Waiting for review**: check it again before you approve it.
- **D:** the masjid corrects the UPI ID under Needy people → **Edit details**. Only you can list the person again: check the new ID by phone, then **Show this UPI ID again** ★.
- The masjid can't enter the switched-off ID for a needy person again, also not after removing the person. You see such IDs under **Also switched off**. Press **Allow this UPI ID again** ★ only
  after a phone call. The block ends by itself 90 days after the person was closed or removed, because the record is deleted then: note the ID on paper.
- In **Payment approvals**, a request with the note "This UPI ID was switched off in this masjid before" needs a good reason. Phone the committee first.
- Switched off by mistake? **Show this UPI ID again** ★ on the same page. No waiting time, because it is the same ID as before.

**Suspend** ★ the whole masjid only if its admins themselves can't be trusted. Switch the UPI ID off first: then it does not come back when you unsuspend.

## Steps

3. **Phone the committee** on the number from **your paperwork**. Ask them to read out their UPI ID and payee name.
4. **Tell the people who paid:** call **1930** (national cybercrime helpline) at once and their bank, and file at <https://cybercrime.gov.in>. The first hours matter most.
5. **Who did it?** Super Admin → **Audit log**. Actions to look for: `payment.request`, `payment.approve`, `payment.activate`, `payment.stop`, `payment.restore`, `beneficiary.update`, `beneficiary.upi_stop`, `beneficiary.upi_restore`, `beneficiary.upi_allow`, `campaign.create`. Open **Details**.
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

## Once before the launch: look for UPI IDs in old texts

A text with a UPI ID, an IFSC code or a payment link is refused when somebody saves it. Texts saved before December 2026 were never checked (F121). This lists them. It only reads, and it prints the place, never the text.

On the server, first `sudo -i`, then copy the whole block (`<commit>` = the version that is running; for the live app write `production` instead of `staging`):

```bash
cd "$(mktemp -d)" && git clone --quiet https://github.com/syedtalha88/Al-Masjid.git . && git checkout --quiet --detach <commit>
NODE=$(grep -oE 'node:[0-9][^ ]+' infra/docker/server.Dockerfile | head -n 1)
docker run --rm -v "$PWD:/w" -w /w -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$NODE" sh -c 'corepack enable && pnpm install --frozen-lockfile --ignore-scripts --filter . --filter "@mc/db..."'
docker run --rm -v "$PWD:/w:ro" -w /w --env-file /etc/masjid-connect/staging/worker.env "$NODE" node scripts/find-payment-texts.ts
```

- Good: the last line says `0 of … documents name a payee`. Type `exit`.
- Lines above it, for example `v_pub_items … (masjid …): body`? Send them to Claude Code: it says which post of which masjid that is. The masjid takes the UPI ID out, or you remove the post. Then run the last line again.
- `did not finish`: nothing is known. Call Claude Code.

🧪 Tried on a PC with the test database. Never tried on the server.
