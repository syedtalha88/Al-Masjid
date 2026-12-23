# Photos and voice notes: Cloudinary down, or the free limit is used up

> [Index](README.md) · 🧪 Never needed until now. Limits read on Cloudinary's pages on 23 Dec 2026.

## How you notice it

- The alerts "Media storage 70% used" or "Media storage 90% used".
- E-mails from Cloudinary about your limit.
- New photos can't be uploaded, or pictures are missing.

## What it means

- The free plan has **25 credits, counted over the last 30 days** (storage, traffic and picture changes together).
- Over the limit, Cloudinary first sends e-mails and later **switches the account off**. An account that stays off for long can **lose its files**
  (their pages speak of 30 to 90 days). So don't ignore it.
- Timings, texts, notifications, donations and YouTube videos **don't use** Cloudinary. They keep working.

## First 10 minutes

1. Write down the time.
2. <https://status.cloudinary.com>: is it a problem on their side? Then only wait. Pictures that were opened before are often still shown.
3. Super Admin → **Stats** → **Media storage (Cloudinary) this month**. "Not available" = we can't ask Cloudinary: account off, key wrong, or Cloudinary down.
4. Log in at <https://console.cloudinary.com>. A banner at the top says if the account is limited or off.

## Steps

**A. 70 %:** nothing breaks. Look at Cloudinary → usage: what grows? Tell Claude Code the numbers. Decide within the week: a paid plan, or fewer pictures.

**B. 90 %, or the account is off:**

5. Cloudinary → **Settings** → **Billing** → **Plans** → choose a paid plan. This is the only quick way, and it costs money every month. You can go back later.
   A switched-off account is switched on again here too.
6. You don't want to pay now? Tell the masjids not to upload pictures, and ask Claude Code how to save space. **Don't delete files yourself in Cloudinary**: removed posts
   and legal documents in there must be kept (180 days / 3 years).

**C. Pictures are missing but the account is fine:**

7. Was a Cloudinary key changed? → [KEY_ROTATION.md, Cloudinary](KEY_ROTATION.md#cloudinary-key).
8. Otherwise ask Claude Code, with the link of one missing picture.

⚠ **Removing a bad picture while Cloudinary is down:** the post disappears from the app at once, but the picture file itself may still open for someone who has its direct link. The
app tries again several times. Afterwards open the picture's link yourself. Still there? Tell Claude Code. With a court order, write down that you removed the post in time and the file later.

## It is over when

A new photo can be uploaded in the admin app, it shows in the musalli app, and Stats shows a percentage below 70.

## Write down · whom to tell

Dates, percentage, what you bought. Tell masjids by the **maintenance banner** if uploads fail for more than a few hours. **No legal deadline**, except for an
open takedown ([TAKEDOWN_LEGAL_ORDER.md](TAKEDOWN_LEGAL_ORDER.md)).
