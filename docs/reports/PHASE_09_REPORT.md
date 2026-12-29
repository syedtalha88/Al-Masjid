# PHASE 09 REPORT — Hardening, production, Play Store & pilot

> **Status: DRAFT. Claude Code's part is built; its last test run and the release to staging are open (§3).** After that
> the phase still needs the owner: production, Google Play, the lawyer, the scholar, translators, real phones (§7). By the
> owner's rule nothing goes live before the owner says so.

**Date:** 29 Dec 2026 · **Branch:** `feat/phase-09` · **Staging:** <https://app-staging.almasjids.com> ·
<https://admin-staging.almasjids.com> · **Decisions:** #184–#270

## 1. Summary

The app was measured, attacked, reviewed and repaired: load and restart tests, a logged-in ZAP scan and hand-made attacks
on the local copy, two security reviews of the whole code, an accessibility pass, emergency guides, a restore drill, server
watch and alerts. The Android project builds. Production is prepared as a guide, not set up. Besides the plan, the owner's
nine changes of 25 Dec were built (#250 to #255) and the QR poster was redrawn (#263).

## 2. Tasks

| Task | Claude Code's part | Left for the owner |
|---|---|---|
| T9.1 Security hardening | ✅ [ASVS checklist](../security/ASVS_L2_CHECKLIST.md), [attack tests](../security/ABUSE_TESTS.md), whole-code reviews #265, #266, #270 | O107 (the same on staging), O109, O117, O42 (outside test) |
| T9.2 Load & resilience | ✅ [report](LOAD_T9.2.md), medium size (#228) | O94 (staging) |
| T9.3 Performance & motion | ✅ [report](PERF_T9.3.md), first visit loads in one wave (#268) | O96 (trace on a cheap phone) |
| T9.4 Accessibility | ✅ [report](A11Y_T9.4.md) | O81 (screen reader), O80 |
| T9.5 Backups, runbooks, monitoring | ✅ 16 [runbooks](../runbooks/README.md), local restore drill, server watch incl. CPU, logins, failing notifications (#269) | O83 (last command), O84 to O91, O114 |
| T9.6 Production setup | ✅ [guide](../runbooks/PRODUCTION_SETUP.md), smoke script, signing apart from the build (#265) | O104 to O106 |
| T9.7 Google Play | ✅ project, store pictures, texts, unsigned test bundle (#237, #238) | O97 to O102 |
| T9.8 Pilot readiness | ✅ guide, "What's new", feedback category, pilot filter | O76, O77 |
| T9.9 Launch checklist | ✅ [list](../LAUNCH_CHECKLIST.md) | every open box names its O-number |

## 3. Verification results

| Gate | Result | Numbers |
|---|---|---|
| Typecheck / lint / format / i18n | open | |
| Unit + coverage gates | open | |
| Integration tests (database, API, jobs) | open | |
| E2E (Pixel 7, iPhone 14, admin, push) | open | Last green CI run: 52558206156 (c0882326), before the last changes |
| Visual pictures | open | |
| Bundle budgets | open | |
| Lighthouse on the built stack | open | |
| Lighthouse on staging | open | Before #268 (e9b165b6, one run), LCP: app first visit 4976 ms, admin 3017 ms, app again 1047 ms, admin 945 ms |
| Image scan, secrets, dependencies | open | |
| Smoke script against staging | open | |
| phase-verifier | Not complete, as expected | Everything it found that Claude Code can do is done or deferred in #267 |
| security-reviewer, whole code | 0 HIGH | 4 MEDIUM and 8 LOW in two halves, all fixed or decided (#265, #266, #269, #270) |

## 4. Screenshots

`e2e/visual/__screenshots__/` (four languages, Pixel 7 and iPhone 14), new in this phase: the two printed posters. Google
Play pictures: `pnpm store:shots`.

## 5. Deviations from the plan

- Load tests at medium size on the local copy (#228); connections per copy of the API reach the pool at 300 requests/s (#235).
- The first visit on staging missed 2.5 s in Lighthouse; changed in #268, the nightly run there only reports.
- No screen reader was run by Claude Code; the accessibility tree was checked instead (#224).

## 6. Known limitations / follow-ups

The table "Open follow-ups" in [PROGRESS](../PROGRESS.md) is complete: each row waits for an owner task, for the live app, or
until after the launch (#267).

## 7. What the owner should do now

[MY_PENDING_TASKS](../../owner/MY_PENDING_TASKS.md), from the top. For the pilot, the boxes in part A of the
[launch checklist](../LAUNCH_CHECKLIST.md) decide.
