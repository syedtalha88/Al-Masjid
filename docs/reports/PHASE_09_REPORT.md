# PHASE 09 REPORT — Hardening, production, Play Store & pilot

> **Status: Claude Code's part is complete, the phase is not.** What is left needs the owner: production, Google Play, the
> lawyer, the scholar, translators, real phones (§7). By the owner's rule nothing goes live before the owner says so.
> One budget is missed: the first visit on staging (§5).

**Date:** 30 Dec 2026 (release 47f13253 on staging) · **Branch:** `feat/phase-09` · **Staging:** <https://app-staging.almasjids.com> ·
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
| T9.3 Performance & motion | ✅ [report](PERF_T9.3.md), first visit in one wave (#268, no measurable gain) | O96 (trace on a cheap phone) |
| T9.4 Accessibility | ✅ [report](A11Y_T9.4.md) | O81 (screen reader), O80 |
| T9.5 Backups, runbooks, monitoring | ✅ 16 [runbooks](../runbooks/README.md), local restore drill, server watch incl. CPU, logins, failing notifications (#269) | O83 (last command), O84 to O91, O114 |
| T9.6 Production setup | ✅ [guide](../runbooks/PRODUCTION_SETUP.md), smoke script, signing apart from the build (#265) | O104 to O106 |
| T9.7 Google Play | ✅ project, store pictures, texts, unsigned test bundle (#237, #238) | O97 to O102 |
| T9.8 Pilot readiness | ✅ guide, "What's new", feedback category, pilot filter | O76, O77 |
| T9.9 Launch checklist | ✅ [list](../LAUNCH_CHECKLIST.md) | every open box names its O-number |

## 3. Verification results

| Gate | Result | Numbers |
|---|---|---|
| Typecheck / lint / format / i18n | green | CI run 52577385702; the released commit 47f13253 differs only in one test and is green too (52592584033) |
| Unit + coverage gates | green | 2,598 passed, 1 skipped; `packages/domain` 100 % |
| Integration tests (database, API, jobs) | green | 1,679 passed, 1 skipped |
| E2E (Pixel 7, iPhone 14, admin, push) | green | 522 passed (234 + 207 + 81); motion under a slowed processor 15 passed |
| Visual pictures | green | 55 passed, 1 more passed at the second try (Bayans, Urdu, iPhone 14) |
| Bundle budgets | within limits, almost full | musalli app 189.3 of 190 kB, admin app 204.9 of 205 kB (first JavaScript, gzipped) |
| Lighthouse on the built stack | green | LCP: app first visit 2,500 ms (at the target), admin 2,404 ms, app again 327 ms, admin 917 ms |
| Lighthouse on staging | **over the budget** | LCP: app first visit 3,392 ms, admin 3,158 ms (budget 2,500), app again 1,372 ms, admin 1,312 ms (budget 1,000); about as before #268 |
| Image scan, secrets, dependencies | green | Semgrep 0 findings in 1,579 files, gitleaks no leaks, no known vulnerability in 1,138 packages; no HIGH or CRITICAL with a fix available in the server images |
| Smoke script against staging | green | 0 failures of 42; 5 lines are for production only |
| Nightly run on the new version | green | 52600438863: ZAP baseline, security headers, images, motion 45 passed |
| phase-verifier | Not complete, as expected | Everything it found that Claude Code can do is done or deferred in #267 |
| security-reviewer, whole code | 0 HIGH | 4 MEDIUM and 8 LOW in two halves, all fixed or decided (#265, #266, #269, #270) |

## 4. Screenshots

`e2e/visual/__screenshots__/` (four languages, Pixel 7 and iPhone 14), new in this phase: the two printed posters. Google
Play pictures: `pnpm store:shots`.

## 5. Deviations from the plan

- Load tests at medium size on the local copy (#228); connections per copy of the API reach the pool at 300 requests/s (#235).
- **The first visit on staging takes 3.2 to 3.4 s in Lighthouse, not 2.5.** #268 did not change that (F42). The phone test decides (O96).
- No screen reader was run by Claude Code; the accessibility tree was checked instead (#224).

## 6. Known limitations / follow-ups

The table "Open follow-ups" in [PROGRESS](../PROGRESS.md) is complete: each row waits for an owner task, for the live app, or
until after the launch (#267).

## 7. What the owner should do now

[MY_PENDING_TASKS](../../owner/MY_PENDING_TASKS.md), from the top. For the pilot, the boxes in part A of the
[launch checklist](../LAUNCH_CHECKLIST.md) decide.
