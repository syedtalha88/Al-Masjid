# Attack: far too many visitors

> [Index](README.md) · 🧪 Never needed until now. Cloudflare's steps were read in its help pages on 23 Dec 2026.

## How you notice it

- The app is very slow or shows Cloudflare errors, and the [first look](README.md#2-first-look-2-minutes-works-on-a-phone) is good one minute and bad the next.
- Cloudflare → `almasjids.com` → **Analytics**: a sudden wall of visitors.
- A message with a threat or a demand for money.

**First ask: is it a good crowd?** Friday noon, the first nights of Ramadan and Eid bring many real people. Then do nothing in Cloudflare and tell Claude Code.

## First 10 minutes (works on a phone)

1. Write down the time.
2. Cloudflare stops most attacks alone, and people who already have the app still see their saved timings. **Don't panic.**
3. Cloudflare → `almasjids.com` → **Analytics** → tab **Events**. Look at **Sampled logs**: is it one country, one address (IP) or one network (ASN)
   again and again?

## Steps

**4. Block only the attacker, if you can see who it is.** This is the best way, because nobody else notices it.

1. Cloudflare → **Security rules** → **Create rule** → **Custom rules**.
2. Rule name: `attack` and today's date.
3. **When incoming requests match:** Field = IP address, ASN or Country · Operator = equals · Value = what you saw.
4. **Then take action:** **Block** → **Deploy**.
5. Never block **India**, and be careful with Indian mobile networks: thousands of people share one address there.

**5. Last resort: Under Attack Mode.** Cloudflare → `almasjids.com` → Overview → **Quick Actions** → **Under Attack Mode** on.

⚠ What it does to us:

- It asks every visitor to prove they are human, with a page. **Our apps talk to the server in the background, where that page cannot be shown.**
- So people who have the app see their **saved** timings and posts, but nothing new. New followers, reports and the contact form may fail.
  The Super Admin app may fail too: **do everything you need there first.**
- The uptime monitor will say "down". That is expected.
- It covers the whole address, staging and live together. Turn it **off as soon as possible**. Try once every hour.

**6. If the server suffers although Cloudflare works:** [SERVER_PART_FAILING.md](SERVER_PART_FAILING.md). The live app is more important
than staging. If both run on the server, you can stop staging ([how](README.md#5-the-emergency-switches)).

**7. Never pay** and never answer a blackmail message. Keep it as evidence.

## It is over when

Analytics is back to normal for 2 hours with Under Attack Mode **off**, and the three health pages are good. Then delete the rule from step 4, or keep it if it
blocks only the attacker.

## Write down

Start, end, screenshots of Analytics and Events, rules you made, when Under Attack Mode was on and off.

## Whom to tell

- **CERT-In within 6 hours.** DDoS attacks are on their list. How: [INCIDENT.md, step 7](INCIDENT.md#steps).
- Lawyer and police if there was a threat or a demand for money.
- Masjid admins, only if it lasts longer than an hour. The banner may not reach them while Under Attack Mode is on: call or write.
