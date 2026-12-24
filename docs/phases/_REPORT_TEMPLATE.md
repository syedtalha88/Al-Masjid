# PHASE XX REPORT — <title>

**Date:** · **Commit range:** `<from>..<to>` · **Staging URLs:** app: … · admin: … · **Deployed image digests:** api/worker: …

## 1. Summary
2–5 sentences: what now works end-to-end.

## 2. Tasks
| Task | Status | Key files | Tests |
|---|---|---|---|

## 3. Verification results
| Gate | Result | Numbers |
|---|---|---|
| Typecheck / lint / format | ✅/❌ | warnings: 0 |
| Unit + component | | N tests, coverage per package |
| DB policy matrix | | N tests, matrix cells covered N/N |
| DB privileges (local / staging Atlas) | | N checks, all forbidden ops → Unauthorized |
| Infra (Trivy / `infra/vps/check.sh`) | | high/critical: 0 · checklist PASS N/N |
| API integration | | N tests |
| E2E (Pixel 7 / iPhone 14) | | N specs, flaky: 0 |
| Accessibility (axe) | | serious/critical: 0 |
| Visual regression | | screens × locales |
| Bundle budgets | | app initial JS __ KB gz (≤170), largest lazy chunk __ KB |
| Lighthouse (mobile) | | Perf __ / A11y __ / BP __ ; LCP __ s; CLS __ |
| Motion perf traces | | long tasks > 50 ms: 0; dropped frames __% |
| phase-verifier | PASS | link to output |
| security-reviewer | 0 HIGH / 0 MEDIUM | LOW items + justification |

### Production smoke test (only for a release to production, PHASE_09 T9.6)
**Release:** `<sha>` · **Date / who:** … · Fill in on production; a tick from staging does not count.

| # | Check | How | Result |
|---|---|---|---|
| 1 | Read-only script: 0 failures, nothing skipped | `pnpm smoke:production --app … --admin … --media … --release <sha>` (paste the last line) | |
| 2 | Server checks: 0 FAIL, roles PASS, schema matches | `check.sh`, `deploy.sh production --verify-roles`, `--check-schema` | |
| 3 | The server does not answer without Cloudflare | `check.sh` line "origin lock"; `https://<server address>` in a browser fails | |
| 4 | securityheaders.com and Mozilla's HTTP Observatory (now on developer.mozilla.org) for app and admin | Grade A+ in both, as staging had | |
| 5 | Super Admin logs in with **both** passkeys | Two devices, one after the other | |
| 6 | Musalli: scan the poster of a pilot masjid, follow, times shown | Android and iPhone | |
| 7 | Installed app opens without internet | Flight mode, both phones | |
| 8 | A notice arrives as a notification and opens | From the masjid admin's phone, both phones | |
| 9 | A photo and a voice note load through `media.` | Same notice | |
| 10 | Donation screen shows the masjid's own UPI ID and name | Compare with the paper; **don't pay** | |
| 11 | Report a post, remove it: the link says "no longer available" | Own test post | |
| 12 | A test alert reaches the Super Admin's phone; the uptime monitor and Sentry report a test | Buttons in each | |
| 13 | Legal pages in four languages without a DRAFT banner, grievance contact shown; the contact form sent once reaches the Super Admin | Settings → Legal, Contact | |

## 4. Screenshots
List of generated screenshots (paths) for new screens in en / hi / ur / te, and a one-line comparison note against `docs/design-references`.

## 5. Deviations from spec
Each with DECISIONS link and reason.

## 6. Known limitations / follow-ups
Must be empty or explicitly deferred with a DECISIONS entry.

## 7. What the owner should test now
Pointer to `owner/PHASE_TESTING_GUIDE.md → Phase XX`, plus: test credentials / invite links / seed data notes, and anything that changed from the guide.
