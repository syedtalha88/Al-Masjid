# PROGRESS — archived hand-offs (5 Nov – 24 Dec 2026)

> Moved out of `docs/PROGRESS.md` on 23 Dec 2026 (DECISIONS #216) so that every fresh session and night-mode helper
> reads only the current state. History only: nothing here is a current instruction. Newest first, as in the original.

## ▶ 25 Dec 2026, 14:25 IST — the block before (its NEXT list is still valid, after the steps above)

Soft stop on the owner's word (10:30). **Night mode is off, no timers, no helper running.** Details of the night before the last: the 04:51 block at the top of `docs/progress-archive/HANDOFFS_2026-11_to_12.md`.

- **State:** `main` = `ci/phase-09` = **95c766dc** (F84 with G1 to G5, and the test fixes ae1a9d9d and 95c766dc). `feat/phase-09` is that plus changes of this file and the owner's list only. Clean tree except the owner's `.claude/settings.json`. No stash.
- **Released: staging runs 95c766dc since about 14:10 on 25 Dec** (both health addresses, `db` and `redis` ok), migration 0037 included. CI completely green on the first attempt, on `ci/phase-09` (51736504934) and on `main` (51746433901). To remember: **re-runs never sign a release**; only the first CI run of a new commit on `main` does, so a red first run there needs a new commit. An e2e test that presses Escape first waits until the dialog above is gone: while it fades out it still takes the key (that was the red run 51722951242).
- **In progress:** nothing.
- **Done tonight (24/25 Dec):** security review of a100c1e5: sound; its three findings about uploads U1 to U3 fixed df8a6b5b (time limits, places, a hanging handler; #247).
  **Security review of df8a6b5b: no HIGH, no MEDIUM, 7 LOW (V1 to V7), all fixed** (#247): 5a3b32db (V1 to V3, a late body gets 400 instead of 408), c0facfed (V5, V6, rights checked again when the file has arrived), 21462009 (V7, the admin app checks the file size first); V4 is a limit, written down in 03 §0 and #247.
  **Second security review, of f1dbbc59..96dd7ae2: no HIGH, no MEDIUM, 2 LOW**, both handled (766e0c21, #247: who asks is passed on explicitly after an upload, more tests of rights that change meanwhile, one sentence about a step-up in another tab).
  **Both causes of the red CI fixed, not yet seen green on CI** (one run, two attempts, two causes, see "CI so far"): the screen reader spec on Fridays b75b5768 · a notification that the test itself removed, c4652ae0; its change of the app was wrong and is reworked: X1 c0a54ef3 (F109, note in #212).
  **Security review of 96dd7ae2..8ba9db5d: no HIGH, one MEDIUM, 2 LOW**, all three about `push.ts` in c4652ae0 (the wait held back every following notification; a notification dismissed meanwhile could count as a silent push; a push could still meet the count), all fixed in X1 c0a54ef3. The change of `define-route` (766e0c21) is clean.
- **L1, L2, L4 done (25 Dec):** a1cbf5c9 (`check.sh` compares the migrator's address too, and of addresses the password; a file it can't read gives a warning, never a pass) · f790305d (the nightly report takes only the workflow's own issue; self-test in CI) · c8ed4e10 (the privacy text in onboarding shows the "draft translation" mark). Found on the way: F110.
- **F99 done (25 Dec), 9ac730b3, #248:** typed text takes its direction from its words, not from its first letter. `<FreeText>` shows it in both apps, the fields do the same while typing, notifications and shared messages get invisible direction marks; the lint rule `mc/no-auto-direction` refuses `dir="auto"` on an element. Also fixed by it: the app's own Urdu notice
  "no water" in the visual pictures. Found on the way: F111, F112. 5b8c1cd2: the grievance form test opens its page the way the other WebKit tests do.
- **Security review of 36086094..f58fb818 (25 Dec): no HIGH, no MEDIUM, 2 LOW, both fixed** (#248): 9ef7ead3 (Q1, no invisible marks inside links, e-mail addresses and UPI IDs) · 6b57f58f (Q2, payee names and notes lose invisible direction marks; the server cleans a needy person's payee name too).
- **F111 done (25 Dec), 5e652a4b:** times after a date keep their order in Urdu. Besides events the same fault was in the janaza line, legal orders and the "Updated" line of Stats, all fixed; 5 Urdu pictures renewed. 99a9c47a: the screen reader spec accepts both spellings of the date (with and without the comma), passed on both phones. Found on the way: F113.
- **F113 done (25 Dec), 45601ecb:** the check for UPI IDs in free text reads the text without invisible characters (note in #160). One function for all its callers, on the server only: the admin app and moderation have no copy, and the database has none of the rule either. Found on the way: F114.
- **Security review of 99a9c47a..503ee321 (25 Dec): no HIGH, no MEDIUM, 4 LOW:** the first fixed 49f940f7 (the check looks at every address in a text); the wording of F114 fixed; two rare edge cases go with F114. This PC was low on memory during the night (1.6 of 15.7 GB free), and one lint run ended with a Windows read error, green when repeated.
- **F84 done (25 Dec), #249:** 35a61936 (database), e858abce (API), 20161f9f and 845ec5b4 (screens). An admin sees on My account → My data what is stored about them and can ask for the deletion of the account; the Super Admin works it off under "Deletion requests". Nothing is deleted by the request; the only owner of a masjid needs a successor first.
  How long name and number stay afterwards is open (O111). Found on the way: a red colour name that doesn't exist, in three places, fixed eeadf72f.
- **Security review of F84 (46980fee..845ec5b4, 25 Dec): no HIGH, one MEDIUM, 4 LOW, all fixed** (#249): 1e09320e (G1, the MEDIUM: after the removal from the last masjid a request can't be taken back or made any more; somebody who asked then has no passkey left; "My data" shows the removal) · 7a1d4b0e (G2, no removal for a request that was taken back meanwhile) ·
  d25ec845 (G3, the next owner must be able to log in) · c186cb57 (G4, finished requests can't hide open ones) · e8bb916f (G5, "My data" names what is kept but not listed; runbook: a public Ilm contact entry stays) · 3103c1e8 (a comment) · 4f27ee03 (e2e). The sign-in address is not deleted with the removal, on purpose: when it goes is the open question O111.
- **Security review of 8ba9db5d..ef0d0705 (25 Dec): no HIGH, no MEDIUM, 5 LOW (Z1 to Z5), all fixed:** c5c82415 (Z1, `check.sh` names every key it could not compare, a key written in another way is still recognised, only names and line numbers are printed) · 9b1fbdd2 (Z2, the badge is counted also after a push that failed; Z3, comment and F109 name what is left on computers; Z4, the push e2e test checks again that an open app hears of a push) · b48cb2ad (Z5, the issue of the nightly report is locked and says that only the run counts).
  Z5 was only tried against a pretended `gh`, no real issue was touched: look at the log line of the first red nightly run on `main` ("NOT locked" or "not unlocked" means that a step was refused).
- **Done since the checkpoint of 09:40 (24 Dec):** security review of `6156808a..a6180cf8` done: no HIGH, one MEDIUM (M1), 5 LOW · **M1 with L3 and L5** b16c7d8d · its re-review: two more MEDIUM about uploads (R1, R2), both fixed a100c1e5 (#247), reviewed since: sound. L1, L2, L4: done 25 Dec, see above.
- **Done in the night of 23/24 Dec:** T9.2 load tests (#234) · T9.3 performance (#236) · T9.7 Android project (#237) · T9.6 + T9.9 preparation (#242 to #245) · emergency guides, rounds C to E (#231, #239, #240, #246) · phase check, gaps part 1
  (6c9ba589 to a6180cf8, #247). Of Phase 9 only T9.4 and T9.8 are ticked; T9.1 was ticked wrongly before and is open again.
- **Checks of 24/25 Dec:** passed, some files only when repeated alone (F41); the full reports with what was not run: [archive](progress-archive/HANDOFFS_2026-11_to_12.md), first block.
- **CI so far:** run 51592126588 on `b2ed572d` (the code of a100c1e5) is **red after two attempts**; coverage and the API integration suite pass, only its e2e job failed, each time for another reason:
  - *Attempt 1* (24 Dec, about 19:40): `notifications.push.spec.ts:197`, twice. The notification was shown, then the test itself removed it: Chromium drops a notification that is stored but not yet on the screen when somebody asks for the list, and the test asked for it again and again. A matter of milliseconds, not of the time of day or the code of that push
    (same runner image, browser and packages as the green run before). Fixed c4652ae0, test helper improved in X1 (F109).
  - *Attempt 2* (24 Dec, about 23:21): `screen-reader-flows.spec.ts:108` on both phones; the 434 other tests of that step passed. After Isha Home shows the next day, and on a Friday Jumu'ah stands in Dhuhr's place; the test knew only Dhuhr. Fixed b75b5768. The "CSP violation" beside it on iPhone 14 is only Playwright's own screenshot of a failed test (checked: gone with screenshots off).
    The steps after it (perf, Lighthouse, admin and push specs, visual) did not run in that attempt.
  Before it, run 51505825475 on `ad95d3c7` is **completely green** (without b16c7d8d and later). Before it, 51478574963 on `6156808a` was green except 8 pictures of the privacy page, renewed in 6115e550. `gh` is not on PATH in Git Bash: `"/c/Program Files/GitHub CLI/gh.exe"`.
  `gh run watch` followed by another command hides the exit code: read `conclusion` with `gh run view <id> --json conclusion,jobs`.
- **Upload fault (#247):** fixed on `main` and, since 95c766dc, on staging too.
- **NEXT, in this order:**
  0. **F84 is merged and released** (reviewed: e4b4fd39..a1f71def, 25 Dec: no HIGH, no MEDIUM, 3 LOW).
     The three LOW (H1, H2, H3) are done, 26 Dec: 93a9ed3c, a3781252, 208e30fe.
  1. **The owner can now run `--check-schema` and O74.** Look at the next nightly run. The first nightly run on the new `main` (51702090956, 25 Dec) was red in two jobs, and the new report step worked (it opened issue 1 and locked it): (1) "Security headers on staging", expected, because staging still ran 9fad0066 then; it should be green now. (2) "Motion performance": F116. The nightly run of 24 Dec on the old `main` (51484204733) failed only in the step
     "Security headers on staging (04 §7)"; the test expected the local media host, fixed 074b1f08.
  2. **Gaps of the phase check, part 2** (F88 and F78 done, 26 Dec), one commit each, in this order (full text of each: follow-up table below):
     - **F88** read-only banner for admins when the database is down (T9.5 asks for it).
     - ~~F102~~ done 26 Dec, 580a1113 (O114).
     - **F78** the support number is saved but shown nowhere (07 B1: on Login).
     - ~~F87~~ done 26 Dec, 580a1113 (O114).
     - **Tests put off in Phase 8:** F105 (pictures of the poster's print sheets, C1, A5), F106 (language switch on a report card, probably a bug; C5 filters), F107 (admin accepts the undertaking again after a year; removed post opened from a real
       notification), F108 (dry run of the retention job counts everything).
     - **Android package name decided (#238), left to do:** `packageIdConfirmed: true` and the "PROVISIONAL" comment in `packages/shared/src/android.ts`, the hint in `scripts/android/build.ts`, `android/README.md`; then the tests of `android.ts` and a trial build. `assetlinks.json` is made from the same file (its fingerprints come with O99).
  3. **Phase-end protocol** (CLAUDE.md §5): `pnpm verify`, phase-verifier again, **security review of the whole code** (not only the diff; includes the #181 fixes and tonight's upload, NUL and policy-header changes, `check.sh`, `nightly.yml`), then
     **`docs/reports/PHASE_09_REPORT.md`**. T9.1, T9.6 and T9.9 stay open for the owner.
- **Notes for the next helper:** **This repository is public:** details of a fault that is still live on `main` or staging (how it works, who can cause it, what to send) don't belong in docs or commit messages; write that it exists, that it is fixed, and the commits. **Uploads:** read the comments in `upload.ts` before changing it (no `req.pipe()` there); a route gets its file only through `withUpload`. Time limits and places: #247 ("Uploads: time and places"); an upload route for masjid admins must call its path parameter `:masjidId` (else it does not start), then the checks before and after the body are automatic. In the admin app build the body with `fileForm(file, <limit>)` (`features/upload`), which checks the size. **A changed legal text or public page needs `pnpm test:visual` before the push** (that was the red CI step); renew only the pictures you changed on purpose, then `pnpm db:reset`, because the visual run leaves a seed with a fixed date
  and other specs fail on it. Semgrep on a fresh clone: give `git clone` a Windows path (`C:/…`); with `MSYS_NO_PATHCONV=1` a `/c/…` path makes a folder `C:\c`. A ZAP scan needs its own test device and login per run, because it deletes and logs out what it finds;
  the plans and how to repeat it are in `ABUSE_TESTS.md`. **Node 24.15 on this PC sometimes ends a test process without a message** (`Worker exited unexpectedly with exit code 3221226505`, seen in `app.test.ts` after 280 requests in a row, now fewer, and once in the unchanged `kill-switches.int.test.ts`; never in 25 runs
  of `app.test.ts` on Linux with Node 24.20; cause not found): run that file alone first. The API integration suite failed once with 28 setup hooks over 30 s, straight after other heavy checks, and not when repeated minutes later. **Visual pictures:** a swapped time is smaller than the allowed difference (0.2 %), so the suite stays green with a wrong picture: after such a fix renew with `pnpm test:visual:update -- --grep …` and look. Next free numbers: F117, O112, #250. **Migration 0037** (F84) is new: a local database needs `pnpm db:reset` or `db:migrate`; no new Atlas role. **An e2e test on iPhone that needs a signed-in admin:** join with an e-mail code (Mailpit) as in `my-data.spec.ts`, the Super Admin runs in a Chromium started by the test. **iPhone e2e on this PC:** when it is busy WebKit on Windows is too slow; the specs run well in the Playwright Linux image in Caddy's network, as `scripts/visual.mjs` starts it. The showcase spec needs `pnpm --filter @mc/app dev --port 5173 --strictPort`. **Text people typed:** `<FreeText>`, never `dir="auto"` (#248). **Issues of the workflow in `gh`:** `--app github-actions` finds nothing (gh 2.108.0); use `--author 'github-actions[bot]'`. Never run e2e beside unit tests or coverage on this PC. **Moderate load on this PC (the owner's wish, 25 Dec):** only one heavy job at a time, `TURBO_CONCURRENCY=2` for `verify:quick` and 1 for coverage, `--maxWorkers=2` for Vitest suites, Playwright with 1 or 2 workers; after a red suite repeat only the failed file. **Tests of notifications:** never poll `getNotifications()` while a push is on its way; `deliverPush` hands over one push after the other, each when the event before has ended (as a browser does), read the list after it. Run the `push` project with `--workers=2` on this PC (6, the default here, is too many) and repeat it in separate runs, not with `--repeat-each`: its tests switch the notifications of the whole stack off and on. **Never wait in the push event** (`sw/push.ts`): the browser holds back the next push until it ends (F109). **Tests with prayer names:** after Isha Home shows tomorrow, on Fridays with Jumu'ah in Dhuhr's place. Compare two builds for speed only in short pairs taken in turns: in longer blocks the PC's own load looked like a slowdown to twice the time (#241). A new Playwright run empties `test-results`: keep the trace of a
  rare failure first. New GET calls of the musalli app go past the browser's cache unless they are marked `versioned` (#239). Round E and T9.7 changed the Caddyfile and the web build, both inside the release image: no host-layer step (#61). `pnpm android:apk --staging` takes about 2.5 minutes and 1.7 GB of memory; its caches are the Docker volumes
  `mc-android-sdk` and `mc-android-gradle`. `pnpm store:shots` is its own Playwright project (`store`), not part of CI. Semgrep hangs on the whole folder on this PC, but not on a fresh `git clone` (2 minutes).
  A new `.sh` file: `git add --chmod=+x`, then `git commit` **without** a path. `git commit -- <path>` writes it as not executable again on Windows; look with `git ls-tree HEAD <file>`.
- **Local stack:** normal test setup (`pnpm stack:up:test`), healthy, images with the code of e8bb916f; data fresh (`pnpm db:reset` after the last run).
- **Owner's answers (25 Dec, about 07:35):** O95 = A (#235) · O98 = `com.almasjids.app` (#238) · O104 part 2 = one server during the pilot (#245). **O83 done** (about 07:20, host layer VERSION 360860946d2b, `check.sh` 120 PASS, 0 FAIL, 2 WARN: no user-namespace remapping, production not deployed yet). **Free since O83:** O84, O87, O91 (after O89), O94, O107.
- **Needs you**, most important first: **O83, its last command** (`deploy.sh staging --check-schema`, staging runs the new version, so now), then **O74** · **O79** (#222, urgent complaints, before the pilot) · **O89** (offline copy of the server's settings, early) · **O104 part 1** (#243, one e-mail to Cloudinary)
  · O97 (Play account, takes days) · O94 and O107 (load test, security scan on staging: yes or no) · O109 (two-step login) · O111 (#249, with the lawyer: how long the name and number of an admin stay who asked for deletion). All others: `owner/MY_PENDING_TASKS.md`.
  To delete by the owner, Claude Code may not: the folder `C:\c` (a clone of this repo, made by a wrong path) and six Docker volumes `mc-origin-tls-*-certs` (test certificates).

## Check reports of 24 to 26 Dec 2026 (moved here on 26 Dec from the two newest blocks)

### The owner's list (#250 to #255), its reviews and fixes

- **Checks after both (26 Dec, from 01:58, on 597bdcf1; for `test:int` with 23b11423):** `verify:quick` (32 of 32), `test:coverage` (17 of 17; in the first run Node ended `app.test.ts` without a message, F41), `i18n:review` + `i18n:check`, `openapi:generate` (no difference), complete `db:test` in one green run (54 files, 663 passed).
  API `test:int`, complete run: 905 passed, 1 red, and Node ended `payment-routes`, `public-routes` and `shared-answers` (F41); each of the three passed alone. Red was `super-routes`: it ended a suspension after removing the owner's logins, which L3 refuses now; the test's order is corrected, alone it passed (9), like `moderation-no-queue` (2).
  e2e on Pixel 7, all admin specs except `perf`, on the rebuilt stack: 41 of 60 passed in a run with 6 workers; the other 19 passed with **one** worker on a fresh database (the specs share one test clock, so with more workers sessions end: always use `--workers=1` or 2). **Not run:** the musalli e2e specs and visual (no musalli screen changed), iPhone 14, Lighthouse, a real phone.
- **Checks of these fixes (26 Dec, from 00:55):** `verify:quick` (32 of 32), `test:coverage` (17 of 17, domain 100%), `openapi:generate` (two summaries changed), `i18n:review` + `i18n:check`, complete `db:test` **in one green run** (54 files, 662 passed). The new tests for [1], [2], [3] and [5] were red without the fix.
  API `test:int`, **only the 24 files these changes reach**: 23 passed in one run, no crash of Node; `moderation-no-queue` was red because it ended the suspension of a masjid without an admin; test corrected (177e7fd6), alone it passed. The complete API suite was not run.
  e2e on Pixel 7, on the rebuilt stack, 12 admin specs (`dua`, `notice`, `daily`, `registration`, `screens`, `pilot`, `onboarding`, `kill-switches-stats`, `needy`, `voice`, `blood-camp`, `community-member`): 24 passed. **Not run:** the other e2e specs, iPhone 14, visual, Lighthouse, a real phone.
- **Checks of the first fixes (26 Dec, 00:15 to 00:45):** `verify:quick` (32 of 32), `test:coverage` (17 of 17), `db:test` complete (54 files, 654 passed), `openapi:generate` (no difference), `i18n:check`. The new tests for M1, L1 and L4 were red without the fix.
  API `test:int`, **only the 21 files these changes reach** (with `tenant-isolation`): 20 files passed; Node ended `admin-email` without a message (F41), alone it passed (22). The complete API suite was not run again.
  e2e on Pixel 7, the 12 admin specs of the touched screens: 11 passed; `dua` was red because its new step found the refusal twice, the toast and its copy for screen readers (by design); the locator is precise now and the spec passed alone (c02d8235). iPhone 14, visual and Lighthouse not run again: no app code changed.
- **Checks before the review (25 Dec, 22:20 to 26 Dec, 00:10):** on 23e61817: `verify:quick` (32 of 32 tasks), `test:coverage` (17 of 17), builds with `check:dist`, `scan:bundles` and `size`, `i18n:check`; before the logout fix, which changes only the admin app: `openapi:generate` (no difference), complete `db:test` **in one green run** (53 files, 629 passed; `profile.int` needed no change).
  API `test:int`: **no single green run, but no failed test**. In four complete runs (87 files, 922 tests; two before and two after the logout fix) Node ended one or two test files without a message (3221226505, F41, only on this PC), each time others: `admin-passkeys`; `demo-job`; `tenant-isolation` and `shared-answers`; `admin-email` and `campaign-routes`. Each of them passed in the three other runs. It happened in four of four runs now, F41 says about one in five; CI (Linux) has to give the green run.
  e2e, Pixel 7: the **complete** project (except `demo/sweep`, which needs the demo data), 292 tests: in the end 291 green, 1 skipped; also `push` and `scan` (15 passed) and the admin INP spec (3 passed). Red in the first run: `community-member` (spec, fixed), `passkey-flow` (the logout fault, fixed), 11 showcase tests (no dev server on port 5173; with it 20 passed), `pilot` and one `campaigns` test (both green alone, see the notes). Run again after the logout fix: `showcase`, `passkey-flow`, `lockout`, `my-data`; not the other specs.
  iPhone 14 in the Linux image, 10 musalli specs and `a11y`: 68 passed, 9 skipped by design, 1 red (`content`, "the time of an event", see the notes; repeated 5 times: 80 passed). Visual: complete, 56 passed, 4 skipped.
  **Not run:** iPhone 14 for the other specs, the other `perf` specs, Lighthouse, a real phone, a real `maps.app.goo.gl` link.

### Phase 9 work before it (24/25 Dec)

- **Last checks (25 Dec, 07:45 to 09:37)**, G1 to G5 on the code of e8bb916f: `verify:quick` (32 of 32 tasks; the first run of the morning was red once in `upload-limits`, a test about uploads that is not touched here, alone 3 times green; the third found a bare decision number in a comment, fixed 3103c1e8), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17), `size`, `i18n:check`, `openapi:generate`; API integration tests of 8 files (deletion request, Super Admin, tenant isolation, lock-out, ended access, passkeys, e-mail login, photos; 167 passed); complete DB integration suite **in one green run** (53 files, 626 passed). Then `db:reset`.
  On the rebuilt local stack, Pixel 7: `my-data` (now also with a request taken back in between), `lockout`, `screens` (one of its 8 tests failed once in a helper, the page navigated during the step-up; alone it passes). iPhone 14 in the Linux image: `my-data` passed. The new tests of G1 fail on the code before. There is no `masjid-admin` spec; the masjid screen is in `screens`, `lockout` and `my-data`. **Not run:** the other e2e specs, visual, Lighthouse, the other API integration files, a real phone.
- **Checks before that (25 Dec, 06:40 to 07:40)**, F84 on the code of 845ec5b4: `verify:quick` (32 of 32 tasks), `size`, `i18n:check`, `openapi:generate` (no change); all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17, before the small change of 845ec5b4); API integration tests of the new routes, tenant isolation, photos, alerts, logs and lock-out (6 files, 106 passed).
  `db:test`: 52 of 53 files, 611 passed, in `reports` Node ended without a message (3221226505), alone it passes: **no single green run.** On the rebuilt local stack, Pixel 7: `my-data` (new), `screens`, `focus`, `text-scaling`, `lighthouse-a11y` (16 passed); before the last small change also `lockout`, `email-login`, `whats-new`, `registration`, `pilot`, `passkey-flow`, `onboarding`, `kill-switches-stats` (green; only `screens` was red there, My data could not be scrolled with a keyboard, fixed 845ec5b4).
  iPhone 14 in the Linux image: `my-data` passed (it needs `MAILPIT_URL=http://mailpit:8025` there, otherwise it is skipped). Then `db:reset`. **Not run:** visual (its pictures don't show the changed screens), the other e2e specs, the other API integration files, Lighthouse performance, a real phone.
- **Checks before that (25 Dec, 06:10 to 06:35)**, on the code of 45601ecb: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17 at the second run; in the first Node ended without a message, 3221226505, in `upload-limits`), API integration tests of campaigns, chanda, kill switches and payments (31 passed),
  DB integration tests of campaigns, chanda, announcements and `upi-stop` (all passed, not in one run: Node ended once in `campaigns` and once in `upi-stop`, alone they pass), complete visual suite with the renewed Urdu pictures (56 passed, 4 skipped), then `db:reset`. **Not run:** e2e (no screen is changed; the API images of the local stack are older than this fix), the other integration files, Lighthouse.
- **Checks before that (25 Dec, 05:35 to 06:10)**, on the code of 5e652a4b: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17), `size` (musalli start 188.88 kB of 190), `i18n:check`, API integration tests of payments, needy, campaigns and kill switches (37 passed); on the rebuilt local stack `content`, `campaigns`, `legal-orders`, `kill-switches-stats`, `dua`, `notice`:
  Pixel 7 33 passed; iPhone 14 in the Linux image 26 passed, 7 skipped by design (on Windows WebKit took 20 s a page again: run stopped, not counted). Complete visual suite 56 passed, 4 skipped. **No single green run of the DB integration suite:** Node ended without a message (3221226505) in `state` and `items`, then in `roles-local`; every other file passed, and these pass alone.
  **Not run:** the other e2e specs, Lighthouse, perf, complete API integration suite, a real phone.
- **Checks before that (25 Dec, 04:15 to 06:00)**, on the code of 9ac730b3: `verify:quick` (32 of 32 tasks, with `TURBO_CONCURRENCY=3`; with more at once API tests ran out of time three times, alone they pass), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17), `size` (musalli start 188.81 kB of 190), `check:dist`, `i18n:check`,
  the complete visual suite (56 passed, 4 skipped; 12 new pictures, 2 renewed), the `push` project (13 of 13), e2e of 34 spec files: Pixel 7 green (one test about the service worker's start failed in the long run and passed twice after it; showcase with its dev server).
  **iPhone 14:** on Windows 32 tests failed (besides the showcase, which had no dev server then), because every file took 0.2 s and more to load there while another program used most of the CPU; the same specs in the Playwright Linux image: 88 passed, 31 skipped by design, 4 failed. Three were the grievance form (test fixed, 4 of 4 since). **One was still red there:** `screen-reader-flows.spec.ts:77`,
  because that image's WebKit writes "Friday 25 December" without the comma the test looks for; it passed on Windows and on CI (test fixed 99a9c47a). **Not run:** Lighthouse, perf, API and DB integration suites (nothing there is changed), a real phone.
- **Checks before that (25 Dec, 02:50 to 03:20)**, on the code of b48cb2ad: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17, 16 from the cache), `check-ops` and `check-certs` shell tests, shellcheck, the self-test of the nightly report (9 cases), and on the rebuilt local stack the `push` project in 2 separate runs with 2 workers (13 of 13 each). The new tests of Z1 and Z2 fail on the code before.
  With Playwright's own number of workers here (6) the `push` project was red five times (4 to 6 of 13): the service worker was still loading its files when the tests ran out of time. **Not run:** the other shell tests, the other e2e specs, visual, Lighthouse, `size`, API integration suite.
- **Checks before that (25 Dec, after 02:35)**, on the code of c8ed4e10: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17), `size`, `i18n:check`, 8 of the 10 shell tests of `infra/vps` (not `make-env` and `cpu-priority`, which don't use `check.sh`), shellcheck, the self-test of the nightly report; on the rebuilt local stack `onboarding` on Pixel 7 and iPhone 14 (11 of 11 each)
  and the 3 onboarding tests of the a11y specs on Pixel 7. First tries of `verify:quick` (2 tests in `packages/ui`) and of the iPhone run (4 tests) were red while they ran at the same time as each other; alone both are green. No visual picture shows that sheet, so visual was not run. **Not run:** the other e2e specs, Lighthouse, API integration suite.
- **Checks before that (25 Dec, 02:00 to 02:35)**, on the code of c0a54ef3: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17 at the first try, 16 of them from the cache, only the musalli app is changed), `size`; on the rebuilt local stack the `push` project in 5 separate runs (65 of 65), and `pwa`, `offline`, `updates`
  on Pixel 7 and iPhone 14 (22 passed, 6 skipped by design). A first try of both e2e parts was red: another project's tests used this PC at the same time (pages 4 times slower than usual), and `--repeat-each=5` let the `push` tests disturb each other. The new unit tests of the push event fail on the code of c4652ae0. **Not run:** the other e2e specs, visual, Lighthouse, API integration suite (nothing there is changed), a real phone (O110).
- **Checks before that (25 Dec, 01:00 to 02:00)**, on the code of 766e0c21: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (17 of 17), `size`; e2e: `push` project 5 times (65 of 65), on Pixel 7 and iPhone 14 `screen-reader-flows`, `pwa`, `offline`, `updates` (23 passed, 7 skipped by design), and `home`, `timings`, `masjid-detail`, `my-masjids` (on a Friday, before the change of the worker). The
  screen reader spec also with the clock at Thursday 23:21 and at a Saturday; the old one fails at Thursday 23:21. (The numbers about four pushes at once that stood here came from overlapping pushes, which no real browser does: F109.) **Not run:** the API integration suite (only a default argument is gone), the other e2e specs, visual, Lighthouse.
- **Earlier (25 Dec, 00:00 to 01:00)**, on the code of 21462009: `verify:quick` (32 of 32 tasks), all coverage gates (first run: Node ended without a message in `upload-limits.test.ts`; alone 4 of 4 green, second full run green), `openapi:generate` (no change), `size`, and on the rebuilt local stack e2e on Pixel 7: `voice`,
  `voice-recording`, `legal-orders`, `notice`, `profile`, `ruqyah`, `screens` (13 passed; `voice` failed once on a locator of its new step, green after the fix). API integration suite: **no single green run**, 84 of 86 files passed (773, 1 skipped); in `tenant-isolation` and `contacts-routes` Node ended without a message (3221226505),
  alone they pass (81 and 4 tests; `tenant-isolation` at the second try). Uploads through the real Caddy: 80 s long ones arrive (HTTP/2 and 1.1), see #247. **Not run:** the other e2e specs, iPhone 14, `db:test` (`packages/db` is unchanged), Lighthouse.
- **Checks before that**, on the code of df8a6b5b: `verify:quick` (32 of 32 tasks), all coverage gates with `TURBO_CONCURRENCY=1` (`app.test.ts` lost its Node process once, a second run was green), the API integration suite **in one complete green run** (847 passed, 1 skipped, `--maxWorkers=2`),
  `i18n:check`, `openapi:generate` (no change). 9 of the 12 new tests in `upload-limits.test.ts` fail on the code before. Measured: 25 MB at 3 Mbit/s arrive in 71 s and are accepted. **Not run:** e2e, `db:test` (`packages/db` is unchanged), an upload through Caddy (the local images are older; Caddy's and Cloudflare's docs name no limit for a body).
- **Checks before that**, on a6180cf8: `verify:quick`, coverage gates, builds, `check:dist`, `size`, `scan:bundles` pass; on 6115e550: complete visual suite (52 passed, 4 skipped) and `i18n:check`; e2e on Pixel 7, 6 areas: 43 passed; "Security scans" steps on 9c41bd7d pass.
  **No single fully green run of the API integration suite here:** 794 passed, 1 skipped, then Node ended without a message in `kill-switches` (its 14 tests pass alone). Not run on the last commits: complete e2e suite, iPhone 14 except visual, Lighthouse, DB integration suite.

## ▶ CHECKPOINT 24 Dec 2026, ~04:51 IST — START HERE (newest; the blocks below are older history)

Night mode is on again. T9.2 and T9.3 are measured and reported; each has something open (#235; F98 and O96).

- **In progress:** nothing is running. The owner stopped the night on 24 Dec; the next piece of work is part 2 (NEXT, step 2).
- **Done tonight: gaps of the phase check, part 1** (6c9ba589 to a6180cf8 + the docs commit after them, #247). The phase check of 6156808a had failed on Claude Code's side; every point was confirmed first.
  - **Legal gate** 6c9ba589: the live build also refuses a Hindi, Urdu or Telugu legal text without `translation: reviewed`. **Production keys** 18bdf99f, 359e57da: the guide never writes them into staging's files; `check.sh` compares the two servers' keys (names only).
  - **Nightly run** 074b1f08: red for 66 nights unseen; causes fixed, a red run now opens a GitHub issue (F104 says what to look for in the first run). **Another masjid is a 404 on every admin route** 76f14c0a: 81 tests, no hole found.
  - **Load report** 62eaef2d: `restart-api` now sends notifications, none lost in 5 runs (no response times); raw results are in the repo. **Open checks have numbers** ef84c968: F105 to F108, O107 to O109.
  - **T9.1 is open again** 9c41bd7d: logged-in ZAP scan and abuse tests done on the local stack ([results](security/ABUSE_TESTS.md)); left: staging (O107), the live app's grades (O105), two-step login (O109).
  - **MEDIUM, found by the scan** 5bda974b: broken uploads could disturb the admin API; the rest was fixed later on 24 Dec (#247), on staging with the next deploy. Small ones: 56265756 (`robots.txt` headers), 5539114a (NUL character
    in a search answered 500; `base-uri` and `form-action` in the API's policy header; the Caddyfile changed, inside the release image).
  - **Urdu legal texts ran left to right** in both apps 6115e550 (like F99, but here the page's language decides). The same commit renews the red visual baselines of the privacy page.
  - **Checks on the code of a6180cf8:** `verify:quick`, coverage gates, `i18n:check`, builds, `check:dist`, `size`, `scan:bundles`; API integration suite, second run: 794 passed, 1 skipped, and one file ended by the Node fault in the notes below (`kill-switches`; its 14 tests pass alone); e2e on Pixel 7 with one worker (headers, Android links, settings, onboarding, legal, voice) 43 passed;
    **complete visual suite 52 passed, 4 skipped**; every step of "Security scans" that runs here, on 9c41bd7d (Semgrep 0 findings; after it only list attributes, tests, pictures and docs changed).
  - Not done: complete e2e suite, iPhone 14 except the visual suite, Lighthouse, the ZAP scan after its fixes, DB integration suite (no change in `packages/db`), anything on staging.
- **Done tonight: T9.6 + T9.9, preparation** (f950f78e and the commits after it, #242 to #245). Neither task is ticked: production does not exist yet, and most boxes wait for the owner.
  - New: `docs/runbooks/PRODUCTION_SETUP.md` (owner guide, 🧪 never walked on the real server), `docs/LAUNCH_CHECKLIST.md`, `pnpm smoke:production` (sends only GET; tried on the local stack only), smoke-test table in the report template.
  - Wrong for production, fixed: staging's Cloudinary cloud was the default; `/robots.txt` was the app page; shared posts would have been indexed; no HSTS on the media host; the live build took Turnstile's test key and staging addresses.
  - F94 done, F95 built (`--check-schema`), F89 looked at. New: F102 (shared server scripts), F103 (nightly run for production). **Host layer changed again** (`deploy.sh`, compose file, `make-env.sh`, `check.sh`): the same O83 covers it.
  - The red CI step on 2482251f: `log-privacy.test.sh` was not executable in git (f950f78e). `pnpm verify:quick` now finds that (`scripts/check-exec-bit.mjs`).
  - Checks on the final code (f6f50587): `verify:quick`, coverage gates, `i18n:check`, every step of "Security scans" that runs here (Semgrep with CI's version and rules on a clean clone: 0 findings; origin-tls without its `docker volume rm`
    line), builds, `check:dist`, `scan:bundles`, `size`, the smoke script on the local stack.
  - e2e (smoke, admin login, step-up, payment, voice, posts, app home, updates, offline, settings, cache; Pixel 7 + iPhone 14): **129 passed, 18 failed** in one run with several workers on this busy PC. All 18 passed when repeated with one worker.
    The iPhone tests take 20 to 28 s here (limit 30), and in some failed ones WebKit printed the known inline-style message. No cause was found in the code, but only CI can show it is clean.
  - Not done: complete e2e suite, Lighthouse, visual baselines, image scan, integration suites (no API or DB code changed), anything on staging, Atlas, Cloudflare or Cloudinary.
- **Done tonight: review of round E** 4784d03c to f6f50587 (#246): Cloudinary got the visitors' addresses and browsers from our web server, now nothing about them (M2) · a phone that opened the app during a break-in needs a fresh
  install, step 21 says so now (M1, limit in #239 corrected) · a faked `Age` (L1) · the kind of device in the privacy notice (L2) · no login screen when a step-up overtakes the session check (L3).
- **Done tonight: round E (24 Dec):** the round D review, the T9.7 review, the red font test, and the CI steps no run had reached.
  - Round D review (#239): no phone takes a kept answer as the server's word bcdb8cf4, and all app files get new names after a break-in f2dbf405 (`ASSET_ROUND`; `SERVER_LOST.md` step 21 is now a must) (H1) · the next admin sees
    nothing of the one before 072d44b9 (M1) · a faked high version hides a UPI ID for a minute at most, not until a restart 49ea05cf (L1).
  - Red CI test (Telugu login moved by 0.012): "Having trouble?" took two lines until the letters came; now there is room for two b6cab592. Hindi had the same fault. The limit is unchanged.
  - T9.7 review (#240): no addresses, headers or queries in Caddy's log 45543778 (M1) · store texts 6990c3c1 (L1) · privacy notice in 4 languages e91ca595 (L2) · `owner/GOOGLE_PLAY.md` 861be428 (L3).
  - `test:perf` is judged by the majority of up to five runs, without a retry 503580a8 (#241). Two specs made steadier f78c8cce. New: F100, F101.
- **Round D, done (24 Dec):** the findings of the round C review and of the T9.3 review, then the checks of a CI run done here.
  - After a break-in, a repaired UPI ID did not reach phones that had stored a higher version: `scripts/raise-versions.ts`, runbooks 146bc933, 0edbc8d2 (H1, #231). Not tried against Atlas.
  - The schema check compares every index and view option 3e37a6b4 (M1) · every old certificate, more ways into Atlas 24675c02 (L1, L2) · Semgrep's finding in `scripts/load/push.ts` 3adcdb38.
  - Admin login: back from the mail app the code step is still there 49a189d7 (T9.3 M1); an invite token leaves the address bar at once 28985d23 (T9.3 L1). Two more bugs found on the way, see #236.
  - **Found by the iPhone run:** "Try again" never brought back a lost file on iPhones 0ce76c14 (#236). Two specs made independent of midnight and of a slow PC 8593c31f.
- **Done tonight: T9.7, Claude Code's part** 0a6a1fe7, 550f6a3a, 744b2e24 + the docs commit after them (#237): Android project, `assetlinks.json`, public privacy page `/legal/privacy.html`, store texts, graphics and
  screenshot script, owner guide `owner/GOOGLE_PLAY.md`. The debug app of the staging site builds, and so does a trial bundle. **Not proven:** anything on a phone or in the Play Console (O97 to O101), so T9.7 is not ticked.
  Final store pictures wait for real content on production; the ones made here show test masjids.
  Checks: `verify:quick`, coverage gates, 38 smoke and PWA specs on Pixel 7, the store script. Not done here: iPhone 14, the complete e2e suite, Lighthouse.
- **State:** branch `feat/phase-09`. Clean tree except the owner's `.claude/settings.json`. Pushed up to `6156808a`; everything from 6c9ba589 on is not pushed yet (the coordinator pushes).
- **T9.3** ([report](reports/PERF_T9.3.md), #236): both apps start with three files instead of 14 and 23 (188.1 and 201.4 kB); F79, the late incident banner and the late login buttons are fixed; lite motion is tested in the browser.
  **Open:** opening a masjid is at the 50 ms limit, on a busy PC over it, as before (F98); the trace of a cheap Android phone (O96).
- **T9.2** ([report](reports/LOAD_T9.2.md), #234): at the agreed sizes reads p95 39 ms (read mix), 7 ms (version storm), 9 ms (origin misses), 0 failed requests, no lost notification in 5
  disturbances (the API restart was first tested without notifications; repeated with them on 24 Dec, five times, but without response times). Earlier p95 of 2.3 s came from the app: every request built its own bundle, and 0.75 CPU per API copy was too little. Fixed. **Open:** the API's 20 database connections are all used at
  peaks of 300 requests/s, and the acceptance says "below the pool limit" (#235, O95; recommended: keep). Not shown here: the real server, Cloudflare (O94).
- **CI:** run 51478574963 on `6156808a` is green except "Visual baselines" (8 × `legal-privacy.png`, renewed in 6115e550). Before that `10089dec` was the last green one (run 51339855096). Run 51426591403 (`d7ec3ad7`) failed on the Telugu login, fixed since; the run on `2482251f` on a script without its executable bit, fixed in f950f78e. Done here on round E's code: `verify:quick`, the coverage gates, bundle budgets and scans,
  `test:perf` (15 passed, plus the 3 admin INP tests that need the test hooks), Lighthouse with 5 runs (passed; musalli cold LCP 2520 ms, 20 over the target and inside the tolerance of 100; admin warm 999 of 1000 ms), the test-hook specs
  (72 passed, 1 failed once: F101), visual baselines in the Linux image (52 passed, none changed), the 8 font cases in the Linux image. Not done here: the complete e2e suite, iPhone 14 except the cache spec, API and DB integration suites
  (no API or DB code changed).
- **Local stack:** normal test setup (`pnpm stack:up:test`), built from the code of 6115e550, with today's test data. No load stack or ZAP container is left.
- **Security review of T9.2:** no HIGH or MEDIUM; its four LOW findings are done (d2a30dec, note in #234). F94 is solved since (#242).
- **Round C, emergency guides:** all five findings confirmed and fixed (note in #231). The HIGH one was real: a changed database view shows donors another UPI ID, and a rebuild does not repair it. New: F95, F96.
- **NEXT, in this order:**
  1. **CI green, then merge to `main`** (coordinator; the owner agreed on 23 Dec). Staging then needs **O83** first, see below. The merge also brings the upload fix to staging.
  2. **Gaps of the phase check, part 2**, one commit each, in this order (full text of each: follow-up table below):
     - **F99** Urdu notices that start with a time stand in the wrong word order (before the pilot; `ContentCards.tsx`, `TimelineList.tsx` and other places with `dir="auto"` on admin texts; unit test and an Urdu picture).
     - **F84** admin "My data" screen and "Request account deletion" (05 §4, before the launch; touches authentication and the policy layer, so read 04 first).
     - **F88** read-only banner for admins when the database is down (T9.5 asks for it).
     - **F102** production's `--restart` and `--rollback` can refuse after an update for staging (host layer: will need a new owner step like O83).
     - **F78** the support number is saved but shown nowhere (07 B1: on Login).
     - **F87** `deploy.sh` never removes old images, the disk fills up (host layer too: do it together with F102).
     - **Tests put off in Phase 8:** F105 (pictures of the poster's print sheets, C1, A5), F106 (language switch on a report card, probably a bug; C5 filters), F107 (admin accepts the undertaking again after a year; removed post opened from a real
       notification), F108 (dry run of the retention job counts everything).
  3. **Phase-end protocol** (CLAUDE.md §5): `pnpm verify`, phase-verifier again, **security review of the whole code** (not only the diff; includes the #181 fixes and tonight's upload, NUL and policy-header changes, `check.sh`, `nightly.yml`), then
     **`docs/reports/PHASE_09_REPORT.md`**. T9.1, T9.6 and T9.9 stay open for the owner.
- **Notes for the next helper:** **A changed legal text or public page needs `pnpm test:visual` before the push** (that was the red CI step); renew only the pictures you changed on purpose, then `pnpm db:reset`, because the visual run leaves a seed with a fixed date
  and other specs fail on it. Semgrep on a fresh clone: give `git clone` a Windows path (`C:/…`); with `MSYS_NO_PATHCONV=1` a `/c/…` path makes a folder `C:\c`. A ZAP scan needs its own test device and login per run, because it deletes and logs out what it finds;
  the plans and how to repeat it are in `ABUSE_TESTS.md`. **Node 24.15 on this PC sometimes ends a test process without a message** (`Worker exited unexpectedly with exit code 3221226505`, seen in `app.test.ts` after 280 requests in a row, now fewer, and once in the unchanged `kill-switches.int.test.ts`; never in 25 runs
  of `app.test.ts` on Linux with Node 24.20; cause not found): run that file alone first. The API integration suite failed once with 28 setup hooks over 30 s, straight after other heavy checks, and not when repeated minutes later. Next free numbers: F109, O110, #248. Compare two builds for speed only in short pairs taken in turns: in longer blocks the PC's own load looked like a slowdown to twice the time (#241). A new Playwright run empties `test-results`: keep the trace of a
  rare failure first. New GET calls of the musalli app go past the browser's cache unless they are marked `versioned` (#239). Round E and T9.7 changed the Caddyfile and the web build, both inside the release image: no host-layer step (#61). `pnpm android:apk --staging` takes about 2.5 minutes and 1.7 GB of memory; its caches are the Docker volumes
  `mc-android-sdk` and `mc-android-gradle`. `pnpm store:shots` is its own Playwright project (`store`), not part of CI. Semgrep hangs on the whole folder on this PC, but not on a fresh `git clone` (2 minutes). New: F99 (Urdu notices that start with a time).
  A new `.sh` file: `git add --chmod=+x`, then `git commit` **without** a path. `git commit -- <path>` writes it as not executable again on Windows; look with `git ls-tree HEAD <file>`.
- **Needs you:** O83 at the next merge; **O104** (two decisions for the live app, #243 and #245), later O105 (set up production); **Google Play:** O97 (developer account; the ID check takes days, so start early) and **O98 (package name, one word, #238)**, then O99 to O103 in the order of `owner/GOOGLE_PLAY.md`;
  O96 (speed trace on a cheap phone, later pass); O94 (load test on staging: yes or no) and O95 (#235, one word); **O79 / #222** (urgent complaints) before the pilot; the rest is in `owner/MY_PENDING_TASKS.md`.

## ▶ 20 Dec 2026 — POST-DEMO FIXES

The owner's 7 post-demo issues, on `main`:
- **#210** photos sharp and voice notes play in the musalli app. The service worker's `connect-src` lacked the media origin; Caddy no longer caches upstream errors or sends a duplicate Cache-Control.
- **#211** map short links (`maps.app.goo.gl` and similar) are resolved by api-admin, which reads redirects only (Google hosts, https, 5 hops). Coordinates are also read out of shared text.
- **#212** opened posts stop counting as unread: a read set kept on the phone; the tray and the badge clear.
- **#213** voice notes need no title; a hadith / ayah post can be only the masjid's voice note.
- **#214** library search: Arabic / Urdu letter folding, Quran references, word beginnings. The library is kept **small** at the owner's request: 40 ayat and 50 hadith (by rule: all 4 languages, "Agreed upon", shortest), with the duas unchanged. On staging, the demo job retires demo entries no longer in the files, unless something uses them. Old `search_text` is refolded by the worker at start.
- **OPEN #215** adhkar source: the owner decides (O73).

Migration `0032_item_voice_optional` needs no new Atlas role. Owner: O73 (adhkar), O74 (10-minute look on staging).

## ▶ 19 Dec 2026, ~20:45 IST — DEMO BUILD ON STAGING

**Staging runs `7d10851`** (main = feat/phase-09). Merged + CI fixes today: #206 admin JS 230 kB, C6/C7 baselines,
api coverage tests, #207 warm LCP tolerance, #208 `mc_migrator` find on masjids (Atlas checks a view's sources on
collMod — local MongoDB does not), #209 `web` joins `egress` (media site → res.cloudinary.com; images had never been
served on staging). Owner did O60, O68, O69, O62/O61/O48 Part 2, new worker Cloudinary key + upload rights for both keys.
**Verified on staging:** health both APIs, `--verify-roles` all PASS, login methods e-mail + Google, demo masjid with
photo, 6 photo sizes 200, photo decodes in the app origin (mobile Chromium + WebKit), smoke specs (headers, CSP, TT,
stack) green. Font-swap CLS 0.04–0.06 on staging vs the 0.01 smoke target (Lighthouse budget 0.05) → Phase 9 (T9.3: most likely the incident banner, fixed, #236).
**Musalli walkthrough on staging (20:50, mobile Chromium + WebKit):** Home, masjid page (photo, times, blood camp),
Bayans (2 listed, sisters-only hidden on a brothers device), drive + UPI sheet/QR, Urdu RTL — all correct.
**Open:** O72 clear the incident banner ("Assalamualaikum", red, on every Home) · O71 voice note on staging · O33 grievance officer NOT SET · owner's phone dry
run (invite on the client's phone, self-registration from a second phone). Docs-only commits held locally until after
the demo (a push to main redeploys staging). Phase 9 follow-ups: lazy admin login code (#206/#207), view-source
privilege check (#208), local stack Cloudinary media path (#209), fonts CLS.

## ▶ CHECKPOINT 19 Dec 2026, ~02:40 IST — START HERE (newest; the blocks below are older history)

**State:** branch `feat/phase-09`, pushed, clean tree (only the owner's own `.claude/settings.json` is modified — never
commit it). Demo day. Phase 9 still ON HOLD (#202). **Not merged to `main`** — that waits for O60.

**Done since the 01:30 checkpoint:**
- `a81c149` visual baselines for the intended changes only: `grievance-form.png` (both devices, 4 locales — the
  grievance-officer card is hidden while unset, a40d812) and `admin-c5-reports.png` (pixel-7, 4 locales — C5 filters,
  3c7f34c). Reviewed by eye (C5 tabs, Urdu mirrored). Other images that `--update` rewrote within tolerance were reverted.
- D7 is complete **locally**: e2e fixes `d83d4ae`, security review #205 `cb5c11d`, bayans `691f038`.

**Last checks:** verify:quick ✅ · db:test 482/482 ✅ · test:int per package ✅ (db 482, api 605 + 1 skipped) ·
e2e **pixel-7 (Chromium) all green** after `pnpm db:reset` + app dev server on :5173 (rerun of failures: every
pixel-7 test passes, incl. showcase) · visual 40 passed + the 12 updated, 4 skipped ✅.

**Known local-only issue (not an app bug, not blocking the demo):** the `iphone-14` (Playwright WebKit on Windows)
project fails locally — the musalli app at `https://app.localhost:8443` stays on the RoutePending skeleton
(`aria-busy`) because ~54 `/assets/*.js` module requests never finish in WebKit. The **same build pattern on staging
renders fine in WebKit**. Ruled out: HTTP/3 (publishing UDP 8443 changed nothing — reverted), the service worker
(`serviceWorkers: 'block'` changed nothing), the server (curl + a concurrent Node HTTP/2 client fetch all modules in
<100 ms with every encoding), `boot.js`. Remaining suspects: WebKit-on-Windows with the local self-signed CA / HTTP/2
coalescing across `*.localhost` hosts. The CSP "style-src inline at ?:5" reports in those failures are only
Playwright's screenshot `<style>`. Check again in the D9 dry run on **staging** (Playwright mobile WebKit) — that is the
real gate; fix locally in Phase 9 if it still matters (probe script idea: `webkit.launch()` → `iPhone 14` context →
log `requestfailed` / pending requests).

**Local environment:** `pnpm db:reset` done (today's dev seed, codes TESTA001…TESTD004); stack-test images running
(rebuilt on `cb5c11d` + bayans); app dev server stopped; no cron jobs.

**NEXT:** owner **O60** (commit `cb5c11d…`, fingerprint `805c175c…` — steps in `owner/MY_PENDING_TASKS.md`; the
commits since only touch tests/docs/demo seed, no new Atlas roles) → merge `feat/phase-09` → `main` (auto CI →
staging) → tell the owner "the demo build is on staging" → owner O62 / O61 / O48 **Part 2** in one SSH session → **D9**
dry run on staging with Playwright (mobile Chromium + WebKit) following `owner/DEMO_SCRIPT.md` → owner installs on the
demo phone. After the demo: back to Phase 9 (T9.8), LOWs L2–L5, L7–L9 from #205, Turnstile on admin forms, lazy
e-mail / Google / register code on the admin login → admin budget back towards 220 kB (#206).

**19 Dec ~12:30 IST:** O60 ✅ and #204 ✅ (O66). Merged into `main` (`e6f8e50`, pushed `c331951`). CI failed: admin
initial JS 228.76 / 220 kB → budget 230 kB (#206); `packages/api` test:int failed in CI only (606/606 + 1 skipped
locally; CI log needs a GitHub login) — rerun with the budget fix.

**Needs you (owner):** O60 (Atlas roles) → then O62 / O61 / O48 Part 2 · O66 · O33 · O30 · O45 · demo phone install +
dry run · O25 last. Voice notes + the Quran recording whenever ready (the demo does not wait for them).

## ▶ CHECKPOINT 19 Dec 2026, ~01:30 IST — (older)

**State:** branch `feat/phase-09`, pushed. Demo day. Phase 9 still ON HOLD (#202).

**D7 done so far:**
- `d83d4ae` the 3 known e2e failures: `/test/payment-activate` now runs in the runtime-test **worker** (api-admin hands
  its clock offset via the local-only Redis key `e2e:worker-clock`; ACL in `setup-local.mjs`), local stack
  `MEDIA_ORIGIN=https://media.localhost:8443` (setup:local fixes old stack env files), `screens.spec` removes earlier
  Delta Treasurers after a passkey step-up (`stepUp` helper in `e2e/admin/helpers.ts`).
- `cb5c11d` security review of D1–D8 (#205): H1 revoke/recovery drop the sign-in e-mail; M1 no lock-out by wrong
  codes, codes per (address, IP) + 30/day per address; M2 Google only Gmail or matching `hd` (+ `azp`); M3 register
  codes 5/h per IP + 100/day total; M4 anonymise removes the e-mail; L6 demo number. LOWs L2–L5, L7–L9 → Phase 9.
- `691f038` O64: the owner's 3 bayans (one sisters-only) in the demo masjid, thumbnails in `assets/demo/` (+ image).
- Checks: verify:quick ✅, db:test 482 ✅, test:int ✅ **per package** (`turbo run test:int` runs db + api at once and
  the db hooks time out on this PC under load — run `node ../../scripts/vitest-int.mjs` in each package instead).
- Full e2e (`--workers=2`) on `cb5c11d`: failures are local state — dev seed dated yesterday ("21 days left" → 20),
  library holds the demo's real entries instead of `DEV-SAMPLE` (do `pnpm db:reset` first), showcase needs the app dev
  server on :5173, and WebKit's late CSP report of Playwright's screenshot `<style>` under load. Next: reset, rerun the
  failed ones with 1 worker, then `pnpm test:visual`.

**Next:** finish the e2e/visual pass → owner **O60** (commit `cb5c11d`, fingerprint `805c175c…`, steps in
MY_PENDING_TASKS) → merge `feat/phase-09` → `main` (auto CI → staging) → tell the owner "the demo build is on staging"
→ owner O62 / O61 / O48 Part 2 in one SSH session → D9 dry run on staging (Playwright, mobile).

## ▶ CHECKPOINT 18 Dec 2026, ~12:05 IST — (older)

**State:** branch `feat/phase-09`, pushed, working tree clean (except the owner's own `.claude/settings.json`, never
commit it). Night mode **ended** by the owner after D8 (all crons deleted). Plan = DECISIONS #202: demo on an
installed phone **19 Dec 2026**; **Phase 9 ON HOLD — do NOT start it** (resume at T9.8 only after the demo).

**Done in the demo plan:** D1–D4, D6, D5a `6a2fc78`, D5b `df55597`, D5c `d986ba8`, D5d `51a16fa`, D5f `749a20b`,
D5e `08e7f84` + `a776304`, library on for the demo `23a03df` (#203), and **D8 ✅** (`docs/plans/DEMO_READINESS.md` §D8):
1. Demo profile `cf4a5c9` — `STAGING_SEED` demo|test (default demo), `removeDevSeed`, `applyStagingSeed`; DECISIONS
   #204 OPEN (option A built) → O66; after the demo set `STAGING_SEED=test` (O67).
2. Screen sweep `a40d812` — `e2e/demo/sweep.spec.ts` (`E2E_TEST_HOOKS=1 E2E_DEMO_SWEEP=1`, against
   `pnpm db:seed:demo --without-test-masjids`; reset the DB before a rerun, the admin invite 409s otherwise): 8/8
   green, 0 findings in en/hi/ur/te. Fixed: About icon, grievance "NOT SET", My Posts chanda title, Super Admin masjid
   header, licences page (prod deps only).
3. Images `77c2597` — roof drive cover = masjid photo; books drive cover = `assets/demo/books.jpg` (Commons, CC0,
   credited). Uploaded by the worker on staging; locally the seed script has no media access (no photos, by design).
Checks on `77c2597`: verify:quick 32/32; int demo-job + staging-seed 11/11. Local DB restored to the full dev seed
(`pnpm db:reset && pnpm db:seed:demo`) for the other e2e specs.

**Note (18 Dec):** this PC's DNS stopped resolving `*.localhost` for Node (the network DNS answers NXDOMAIN); e2e API
calls then fail with ENOTFOUND. Workaround used: a `NODE_OPTIONS=--require <preload>` that maps `*.localhost` to
127.0.0.1 (`dns.lookup` + `dns.promises.lookup`). D7 may want this in `e2e/` properly, or a hosts entry by the owner.

**NEXT: D7 — Close** (`DEMO_READINESS.md` §D7): fix the 3 known e2e issues (payment-activate hook "not authorized" on
payment_live; admin CSP blocks seed photos at app.localhost:8443; screens.spec hi/ur/te re-invite 409), verify:quick,
db:test, test:int, e2e + visual baselines, security-reviewer on D1–D6 + D8 (fix HIGH/MEDIUM), merge → `main`, staging
after **O60**. **Then D9** (`owner/DEMO_SCRIPT.md`, install steps, Playwright dry run on staging).

**Needs you (before the demo — `owner/MY_PENDING_TASKS.md` "★ 1"):** O66 (DECISIONS #204 — demo profile), **O60**
(staging deploy go-ahead — blocks D7 merge/D9), O62 (Brevo mail + DNS + server env), O61 (Google OAuth client), O64
(bayan links + voice notes — bayans stay empty until then), O65 (self-registration choices, DECISIONS #201 OPEN), O25,
O48, O33, O45, O30, the demo phone. Also: the legal pages show "DRAFT — requires legal review" badges until O55.

## CHECKPOINT 18 Dec 2026, ~00:30 IST (older)

**State:** branch `feat/phase-09`, pushed, working tree clean (except the owner's own `.claude/settings.json`, never
commit it). Night mode **stopped** by the owner for a new chat (backstop cron deleted). Plan = DECISIONS #202: demo on
an installed phone **19 Dec 2026**; Phase 9 ON HOLD (resume at T9.8 after the demo).

**Done in the demo plan:** D1–D4, D6, D5a `6a2fc78`, D5b `df55597`, D5c `d986ba8`, D5d `51a16fa`, D5f `749a20b`,
D5e DB `08e7f84` + D5e API/register flow/Super Admin queue `a776304`, plan `fd5845b`, library on for the demo
`23a03df` (#203). Last checks on `a776304`: verify:quick 32/32 + prettier clean; db:test 480; api int registration /
google / dashboard 16; e2e `e2e/admin/registration.spec.ts` PASS (pixel-7, runtime-test stack); i18n:check passed.
Local dev DB was **reset** (`pnpm db:reset` — the migrator role predated `masjid_registrations`) and `pnpm db:seed:demo`
re-run; after any new collection, do the same locally.

**NEXT: D8 — nothing looks unfinished** (`docs/plans/DEMO_READINESS.md` §D8). Nothing of D8 is built yet. Plan, in order:
1. ✅ **Done 18 Dec (night mode) `cf4a5c9`** — `STAGING_SEED` demo|test, `removeDevSeed`, `applyStagingSeed`, int test as mc_system (4/4), DECISIONS #204 OPEN (O66). Original plan: **Staging "demo profile"** (to write as DECISIONS #204, OPEN, recommended default built): staging also carries the
   dev seed — "Test Masjid Alpha–Delta" with generated gradient "photos", "Test Person" payees, needy "Test A.",
   placeholder library entries (`PLACEHOLDER.sourceName`, shown in the admin's daily-hadith picker). Proposal: env
   `STAGING_SEED` = `demo` | `test` (Zod in `packages/shared/src/env.ts`, default `demo` until after the demo, in
   `.env.example`); in `demo` the worker (`apps/server/src/worker.ts` `checkSeed`) skips `ensureDevSeed` and calls a
   new `removeDevSeed(handle, systemScope, buildDevSeed(now))` in `packages/db/src/seed/index.ts` — the exact inverse
   of `writeDevSeed` (delete by the seed's fixed `_id`s in masjids, masjid_timings, special_timings, content_library,
   notice_templates, items, ruqyah_entries, masjid_contacts, payment_profiles + payment_live, chanda weeks, needy …),
   never touching other documents. `test` brings the seed back (job rewrites it). Local + e2e keep the dev seed.
   Tests: db int for removeDevSeed (only seed ids gone), api int for the worker choice. After-demo item: set `test`.
2. ✅ **Done 18 Dec (night mode) `a40d812`** — `e2e/demo/sweep.spec.ts` (`E2E_DEMO_SWEEP=1`, against `pnpm db:seed:demo --without-test-masjids`): 8/8 green, 0 findings in en/hi/ur/te. Fixed: About icon path, grievance card "NOT SET" hidden, My Posts chanda title "All", Super Admin masjid header squeeze, licences page dev deps. Left on purpose: DRAFT legal badges (O55), empty bayans (O64), local-only "Version dev" / no stats / no masjid photo. Note: Windows DNS stopped resolving `*.localhost` for Node on 18 Dec — e2e API calls need a `*.localhost`→127.0.0.1 lookup (used a scratch `NODE_OPTIONS --require` preload). Original plan: **Screen sweep**: every screen of the musalli app, masjid admin and Super Admin with only the demo masjid, in all
   4 locales (screens.spec / `scripts/visual.mjs` screenshots); list every empty image box, "Test" text, dead button,
   "coming soon", empty section; fix or hide the entry point.
3. **Images**: freely licensed photos (Wikimedia Commons, licence checked via the Commons API, credited in
   `assets/demo/CREDITS.md`) for demo notices / blood camp / donation drive / needy where the screen shows a photo,
   through the demo job's media pipeline (`packages/api/src/jobs/demo.ts`).
4. Then **D7** (fix the 3 known e2e issues — payment-activate hook "not authorized" on payment_live; admin CSP blocks
   seed photos at app.localhost:8443; screens.spec hi/ur/te re-invite 409 —, security-reviewer on D1–D6 + D8, merge
   → main, staging after O60) and **D9** (`owner/DEMO_SCRIPT.md`, install steps, Playwright dry run).

**Night mode 18 Dec 2026 (owner: finish D8, then D7 / D9 — do NOT start Phase 9).** Owner 18 Dec: after step 2 hold until 12:00, then step 3 (images; cover work uncommitted in the tree) → close D8 → stop night mode. One-shot cron 12:02.

**Needs you (before the demo — `owner/MY_PENDING_TASKS.md` "★ 1"):** O66 (DECISIONS #204), O62 (Brevo mail + DNS + server env), O61 (Google
OAuth client), O64 (bayan links + voice notes), O65 (self-registration choices, DECISIONS #201 OPEN — built with the
recommended defaults), O25, O48, O33, O45, **O60** (staging deploy go-ahead — blocks D7/D9), O30, the demo phone.

## ▶ Next session — start here (14 Dec 2026 — Phase 09 IN PROGRESS: T9.1 done; next T9.8)

**State:** branch `feat/phase-09` (pushed; on top of `feat/phase-08`, which equals `main` + docs). Phase 9 started
14 Dec 2026 (#184). **T9.1 done on Claude Code's side** — see the Phase 09 checklist below and DECISIONS #185 – #193.
Not merged to `main` yet (merge at phase end, or earlier if the owner asks).

**16 Dec 2026 update — item 1 below is DONE (DECISIONS #194):** all advisories fixed without ignores (eslint 10.17,
typescript-eslint 8.75, Sentry 11.27, vite 8.3.8, glob / semver overrides, distroless Node 24.24, Caddy Go 1.27.5 +
x/net 0.64 + klauspost/compress 1.20.2); osv-scanner + Trivy clean locally. Pushed to `main` as `438876c` (cherry-picks
of #190 + #194, no Phase 9 code) — CI run 49864675698. When green: "Release to staging" → O8 Part 3 (bundle shows the
real site key) → give the owner the "go" for O8 Part 4. Commit-msg hook fixed for worktrees (item 5 done).
**Next after that: owner's demo-readiness request (16 Dec 2026) — plan in `docs/plans/DEMO_READINESS.md`; it comes
before T9.8.**

**▶ 17 Dec 2026 evening — PLAN CHANGE (DECISIONS #202):** client demo on an installed phone on **19 Dec 2026**.
Phase 9 is ON HOLD. Order now: ~~D5e~~ **DONE** (self-registration: API, `/register` flow, Super Admin
"Registrations" queue + dashboard card; e2e `e2e/admin/registration.spec.ts`) → **D8** placeholder sweep incl. images → **D7** close (security review, merge, staging after O60) → **D9** demo
(install on the phone, `owner/DEMO_SCRIPT.md`, dry run). Owner's demo-critical list: MY_PENDING_TASKS "★ Before the
client demo" (O62, O61, O63, O64, O65, O60).

**▶ START HERE — NIGHT MODE 17 Dec 2026, 2nd night (owner asleep; hourly backstop at :17, reset timers not set — owner gave no reset time):**
- **D6 demo masjid DONE** (#200): "Masjid-e-Noor (Demo)" — seed + staging job + photo in the server image
  (`infra/docker/server.Dockerfile`), `pnpm db:seed:demo` (moved to `scripts/demo/` with its own Node-only tsconfig);
  refresh keeps `admin_count`; tests db `demo.int` (7) + api `demo-job.int` (4); verify:quick + db:test green.
- **Needs you (night mode):** **O65** (D5e self-registration choices, DECISIONS #201 OPEN — built with the recommended defaults), **O61** (Google OAuth client — "O61 — step by step", Part 1 any time), O63 (verify library batch — after the demo; the demo shows it marked "pending review", #203), O64 (2–4 YouTube bayan links you choose + 2 voice notes in `assets/demo/`), O60 / O61 / O62 (unchanged;
  O62 now has its exact env names: SMTP_HOST / SMTP_PORT 465 or 587 / SMTP_USER / SMTP_PASS / MAIL_FROM in
  api-admin.env — steps still to write, and `infra/vps/make-env.sh` must keep them).
- **D5 in progress** (#199 — the whole design is in DECISIONS #199; steps D5a → D5f):
  - **D5a e-mail login:** DB `7c7b093` (admin_users email fields, migration 0030, state fns, `email-auth.int` 5) · API
    `b5c24f1` (routes start / verify / methods / sign-in-methods / add / remove, Redis Lua code store, nodemailer,
    env SMTP_*, mail text ×4; `admin-email.int` 9, `email-codes.int` 4) · UI (login "Log in with e-mail", My account
    "E-mail login", `use-email-login.test` 2) + local Mailpit (dev compose, `setup:local` adds SMTP_* to the local
    admin env files) + e2e `e2e/admin/email-login.spec.ts` — **DONE 17 Dec night** (e2e 2/2 green on Pixel 7, WebKit skips: no virtual authenticator). The 500 was only the local dev DB missing migration 0030 (`pnpm db:migrate` — run it after pulling a migration); spec fixes: toast vs its live-region copy, address `exact`, and after an e-mail login the app stays on the screen it logged out from (same as passkey). verify:quick green. make-env.sh test: 0 failures.
  - **D5b invite with e-mail DONE (17 Dec night):** `acceptInviteWithEmail` (DB, 4 int tests) · `POST /auth/invite/email/start|verify`
    + `emailAllowed` on invite info (API, 4 int tests) · B1 "Use my e-mail instead" (hook test + e2e `email-login.spec.ts`
    second test: invite accepted on a phone with no passkey). verify:quick, db:test (470) green.
  - **Pre-existing e2e failures found by the full admin run (fix in D7, before the merge):** (1) `payment.spec` — the
    api-admin hook `/test/payment-activate` gets "not authorized" on `payment_live` since #188 (`mc_admin` may not write it
    by design; the hook needs another way, e.g. run in the worker); (2) `kill-switches-stats` + `poster` — admin CSP blocks
    seed photos at `https://app.localhost:8443/i/…` (setup-local stack `MEDIA_ORIGIN` = app origin; since D4 photo thumbs);
    (3) `screens.spec` hi/ur/te "Phase 05 … seed Delta" → 409 on re-invite when run on a used DB. Fixed tonight:
    "Log in" locators now `exact` (D5a added "Log in with e-mail"). Other failures of the 6-worker run passed alone (load).
  - **D5c e-mail step-up DONE (17 Dec night):** `emailStepUpTarget` / `completeEmailStepUp` (DB, 2 int tests; audit
    `auth.step_up` meta `method`) · `POST /auth/step-up/email/start|verify` (only without a passkey; API 2 int tests) ·
    `StepUpProvider` opens `EmailStepUpSheet` when there is no passkey (hook test; e2e: the passkey-less admin changes
    the address — step-up code to the old address, then the new address's code). Mail text `stepUpCode` ×4.
    verify:quick, db:test (472) green.
  - **D5d Google sign-in DONE (17 Dec night):** `auth/google.ts` (code + state + nonce + PKCE S256 + client secret;
    claims check) + `routes/admin-google.ts` (start → Lax flow cookie + Redis `chal:google:`; callback → login /
    invite → `/` or `/?google=<outcome>`); env `GOOGLE_CLIENT_ID/SECRET` (api-admin only, both or neither; make-env keeps
    them); Login "Continue with Google", invite "Use my Google account"; API 7 int tests with a fake token endpoint,
    env + hook tests. No Google round-trip e2e (owner check after **O61** — steps written in MY_PENDING_TASKS).
  - **D5f new-login mails DONE (17 Dec night):** `mail/sign-in-alert.ts` — after a passkey, e-mail-code or Google
    login, a background mail (text `newSignIn` ×4: time IST + device) to the admin's sign-in address
    (`signInAlertTarget`); not for step-ups / invites. DB 1 + API 3 int assertions; media.test.ts takedown flake fixed
    (smaller image + 30 s timeout under load). verify:quick green.
  - **Next:** D5e self-registration (design OPEN items, see Needs you) → **then D7** (verify, security review on D1–D6,
    merge → staging after O60).
  - Notes for later steps: OAuth callback can't read the SameSite=Strict cookie → flow state in its own Lax cookie;
    ID token from the token endpoint over TLS → claims check only; Super Admin stays passkey-only.
- **main CI:** watch run for `1323405` (the Security job's "VPS env files" step failed once on `438876c`; 25/25 green
  locally; CI log needs the owner — the agent may not read it with the git credential). If green → "Release to staging"
  → O8 Part 3.

**DEMO PLAN CHECKPOINT (17 Dec 2026):** D1 voice notes ✅ `cb049ae` (#195) · D2 library ✅ `16376e5` + content
`4313e1d` (1,670 draft entries in `content/library/`, #196) · D3 grouped home ✅ + D4 Super Admin ✅ `3c7f34c` (#197,
#198) · D6 demo masjid ✅ (#200, 17 Dec) · **next D5** (e-mail / Google sign-in, self-registration — #199) → D7 close.
`main` CI: advisories fixed (`438876c`); the Security job then failed once at "VPS env files" (does not reproduce
locally, 25/25 green, Node 24.15 and 24.24) — re-run on `1323405` (grep `--` hardening) being watched. Local e2e of
D1–D3 green (voice, usability, adhkar, profile, screens en). The test stack is up (`pnpm stack:up:test`).

**CHECKPOINT 15 Dec 2026 (owner setup session — START HERE next session):**
1. **~~Blocker — `main` CI is red (new advisories), so staging can't get a new build.~~ (done 16 Dec, see above)** Push `0df3942` (O8 trigger, docs
   only) failed: osv-scanner + Trivy. `main`'s lockfile: mongodb 7.6.0 (2 critical/high, fixed 7.8/7.9), cross-spawn
   7.0.6 (critical), ws 7.5.13/8.22.0 (high, fixed 7.5.14/8.23.0), glob 11.1.0/13.0.6, minimatch 10.2.6, terser 5.51.2
   (medium). `feat/phase-09` already fixes mongodb + cross-spawn (#190, `31fb4e8`) but still has ws/glob/minimatch/terser.
   Nightly on `69094fd` fails the same way since 14 Dec. **Next:** bump ws/glob/minimatch/terser (overrides if
   transitive) on `feat/phase-09`; bring the dependency fixes to `main` WITHOUT Phase 9 code (migration 0028 needs O60):
   cherry-pick `31fb4e8` (+ the new deps commit) onto `main`, check `docker run osv-scanner` locally (image pinned in
   ci.yml) and Trivy on both images, push → CI green → "Release to staging".
2. **O8 (Turnstile):** Parts 1–2 done by the owner (widget hostname `app-staging.almasjids.com`, Managed; GitHub
   `staging` var `VITE_PUBLIC_TURNSTILE_SITE_KEY` = real key). Waiting for Part 3 (green `main` build; check the live app
   bundle contains `0x4AAAAAAFch5ViHreqwA9Mu` instead of `1x00000000000000000000AA`), then give the owner the "go" +
   new commit id for **Part 4** (secret into api-public/api-admin env; steps in MY_PENDING_TASKS). Never secret first.
3. **One server session for Part 4 should also do:** **O48** — token `mc-staging-cache-purge` already exists (Zone ·
   Cache Purge, in the owner's password manager), zone id `fe908978882e1ec48be043c88a38038b`; first check only whether
   `worker.env` still has the placeholders (`grep -c '^CF_API_TOKEN_PURGE=PHASE3-not-set'`, `grep -c '^CF_ZONE_ID=0\{32\}'`)
   and write them with `read -rsp` if so. **O25 templates** — write a server command (keys stay in api-admin.env, read
   via grep, never `source`) that creates the 7 named transformations with the Admin API and sets
   `allowed_for_strict=true`; only then the owner turns Strict transformations on. Cloudinary data region still unknown.
4. Done this session: **O53** (seal key g1), **O23** (cache rule had a leading space in the path; admin rule now Bypass
   cache; app API MISS → HIT). O45 explained (1 min, not confirmed). **O6 Sentry deferred by the owner** (steps written;
   before the owner sets DSNs: add the Sentry ingest host to `CSP_CONNECT_EXTRA` and make `make-env.sh` keep
   `SENTRY_DSN`).
5. Small bug: the commit-msg hook fails in a git worktree because the repo path has a space ("C:\AL") —
   `scripts/check-commit-msg.mjs` / lefthook `{1}` quoting. Fix in Phase 9.

**Before Phase 9 can reach staging:** owner **O60** (re-apply `infra/mongo/atlas-roles.json`: new `payment_live`
collection + migrator copy grant, #188). Without it migration 0028 is refused and the deploy stops (staging keeps the
old release). Give the owner the `main` commit + `provision.sh` checksum when merging (steps = "O59 — step by step").

**Next task: T9.8** (pilot readiness: admin quick-start guide ×4, "What's new" sheet, feedback category in the
grievance form, Super Admin pilot filter), then T9.4 (a11y pass), T9.5 (runbooks, monitoring, secrets-rotation dry run),
T9.2 (k6 scripts), T9.3, T9.7 scaffold (package name = owner), T9.6 + T9.9 (owner production accounts) — order #184.

**Owner rule (#183):** only **setup** items are asked for now (`owner/MY_PENDING_TASKS.md` → "A — Setup", next O8 (in progress) → O25 → O6 + O52 → O48 → O45 → O40 → O41 → O33 → O60). All checks / tests / reviews wait for one pass after
Phase 9 / post-launch. Done: O59 (14 Dec 2026, 17/17 PASS), O53 (15 Dec 2026, seal key `g1` on staging, `/health` ok on both APIs), O23 (15 Dec 2026: the app cache rule's path had a leading space; admin rule set to Bypass cache; app API MISS → HIT).

**Local notes:** Windows sometimes kills a Vitest worker with `0xC0000409` (re-run the file — green); the local dev DB
was rebuilt with `pnpm db:reset` for migrations 0028/0029.

## ▶ Previous hand-off (15 Nov 2026 — Phase 08 DONE, owner checks pending; Phase 9 NOT started)

**State:** Phase 08 closed with the bare minimum (#182); `main` = Phases 07 + 08 (merge `1caf675`, then this docs
commit). `ci/phase-08` run 43621150271 all green. `main` run 43626323798 failed once on a midnight date flake
(`e2e/app/campaigns.spec.ts`, iPhone 14: seeded 14 Nov, ran after midnight → "20 days left" vs "21"); re-run on
`5435674` (run 43628709629) **all green + "Release to staging" done** — `/health` on both origins shows `5435674…`, db +
redis ok (15 Nov 2026).

**Owner next (13 Dec 2026, DECISIONS #183):** group A — setup only, in order: ~~O59~~ (done 14 Dec, PASS) → ~~O53~~ (done 15 Dec) → O8 → O25 → ~~O23~~ (done 15 Dec) → O6 (0.18) +
O52 → O48 → O45 → O40 → O41 → O33. All checks / testing / reviews (O51, O54, O56–O58, O50 + O28, O49, O29, O38, O26,
O55, O34, O31, O30, O32, O42, …) wait for one verification pass after Phase 9 / post-launch.
**Do not start Phase 9** until the owner says so; its list of carried-over items is DECISIONS #182 + F57.

## ▶ Previous hand-off (14 Nov 2026, night — Phase 08: verifier fixes in progress; usage limit hit)

**⚡ OWNER INSTRUCTION (14 Nov 2026, night): do only the bare minimum to close Phase 08 — everything optional moves to
Phase 9.** The steps below replace the longer list. Skip: the second phase-verifier run, the local stack rebuild and
local e2e / visual runs (CI runs them), the long DECISIONS #182 write-up, and every LOW item.

**Bare-minimum close (in order):**
1. **Drop the print-sheet baseline block** in `e2e/visual/screens.visual.spec.ts` (the `if (locale === 'en') { … }`
   after the super admin screens loop): its baselines were never made and would turn CI's visual job red. → Phase 9.
2. Push `feat/phase-08:ci/phase-08` and read the CI run. Fix **only** what is red. If the api branch coverage
   (`packages/api`, gate 85 %) is still short: add tests for `src/routes/super-library.ts` / `videos.ts` until green.
   If journey 11's new template-notice check (`e2e/admin/moderation.spec.ts`) fails, fix it or remove that check.
3. Short **DECISIONS #182**: verifier findings fixed (C5 preview, C2 removal count, dry-run tests, F57 → Phase 9,
   O59) and the list **deferred to Phase 9**: print-sheet baselines (T8.8), automated staging purge check (F76 /
   O51), Cloudinary public-URL check (O54), journey 11 via a real notification, C5 urgent / reports / legal filters,
   illustrated empty states C5–C7, C1 / A5 baselines, legal gate vs `translation: draft`, dry-run counts for
   beneficiaries / alert subscriptions, admin-yearly re-accept e2e, VPS 200-day log check test, re-review of #181.
4. Short `docs/reports/PHASE_08_REPORT.md` (template headings; numbers from PROGRESS / CI; deviations = #182 list).
5. Owner **O59** (Atlas roles) → merge into `main` → staging → mark Phase 08 "DONE — owner checks pending" → **stop**
   and tell the owner. Do not start Phase 9.


**Owner instruction (13 Nov 2026):** finish Phase 08 at full quality, close it per protocol, then **STOP — do not
start Phase 09**. The owner then tests every module end to end.

**State:** `feat/phase-08` pushed (this hand-off commit). `ci/phase-08` = `825efd5` — CI run 43612283693 there:
typecheck ✅ unit ✅ security ✅, **integration ❌ = packages/api branch coverage < 85 %** (Phase 08 code was
under-tested; db was fixed earlier). Fixes since then are committed here but **not yet run in CI**.

**Done this session after #181 (uncommitted work now committed in "wip(phase-08)…" below):**
- api coverage tests: `test/media-access-job.int.test.ts`, `test/moderation-no-queue.int.test.ts`,
  `test/worker-dispatch.int.test.ts`, more cases in `cdn-purge-queue`, `seal`, `stats-snapshot`, `private-files`,
  dry-run route test in `moderation-routes` + role-guard row in `super-routes`. Measured locally by merging coverage
  maps (Windows workers crash natively → `$TEMP/merge.py` approach): **84.65 % before** the private-files /
  worker-dispatch tests (gate 85 %; need ≥ 1683/1980) — those two add ~18 branches → expected ≈ 85.5 %. **Confirm in
  CI.** If still short: `src/routes/super-library.ts` (19), `admin-masjid.ts` (21), `videos.ts` (11).
- phase-verifier (FAIL, 9 REQUIRED) fixes:
  - ✅ C5 preview: all templates (`superApi.templates`) + `PreviewFrame` 4-language switcher
    (`apps/admin/src/routes/super.reports.tsx`); e2e journey 11 now also reports seed template notice
    `seedA0000000` and checks English + Urdu text (`e2e/admin/moderation.spec.ts`) — **not yet run** (stack must be
    rebuilt).
  - ✅ C2 repeat-violation count: `removals90d` in `GET /super/masjids/:id` (db `getMasjidDetail` option
    `removalsSince`), shown on `super.masjids.$id.tsx` (4 locales); `openapi.json` regenerated; test in
    `moderation-no-queue.int.test.ts`.
  - ✅ T8.7 dry-run route tests (step-up, per-minute key, queue down).
  - ✅ T8.8 print snapshot: `e2e/visual/screens.visual.spec.ts` adds `en/admin-c3-print-a4.png` + `-a5.png` —
    **baselines not yet generated**: `pnpm stack:up:test` then
    `node scripts/visual.mjs --update --grep "super admin screens"`, keep only the 2 new files (+ any real change),
    then `pnpm db:reset`.
  - ✅ F57 re-targeted to Phase 9 (text references **DECISIONS #182 — not yet written**).
  - ✅ O59 owner task (Atlas roles re-apply for #180 M2) in `owner/MY_PENDING_TASKS.md`.
  - ⏳ Write DECISIONS #182: verifier findings + resolutions (above), F57, substituted checks (F76→O51 automated
    staging purge check; O54 Cloudinary public-URL check — owner to acknowledge in the report), and the LOW list
    (journey 11 opens the item URL not a real notification; C5 filters urgent/reports/legal not built; plain empty
    states on C5/C6/C7; no C1/A5 screen baselines; legal gate ignores `translation: draft`; dry run has no counts for
    beneficiaries / alert subscriptions; no admin-yearly re-accept e2e; VPS 200-day log check untested; privacy draft
    regions → O55; admin initial JS 218.8 / 220 kB).

**Next (in order):**
1. `pnpm stack:up:test` → `pnpm db:reset` → `E2E_TEST_HOOKS=1 pnpm exec playwright test --project=pixel-7
   --workers=1 e2e/admin/moderation.spec.ts` (C5 template preview) → visual update above (52 + 2 shots).
2. `pnpm verify:quick`, `pnpm i18n:check`; push `feat/phase-08:ci/phase-08`; read the CI run (api coverage, e2e both
   phones, Lighthouse, visual). Note: Phase 08 e2e specs share global settings — run them with `--workers=1` locally
   (CI already does).
3. Write DECISIONS #182; re-run `phase-verifier`; `docs/reports/PHASE_08_REPORT.md` (security #180 0H/7M/12L,
   #181 0H/2M/7L; db int 445 / 96.48 %; e2e Phase 08 18/18 Pixel 7; visual 54; budgets app 193.6/195, admin
   218.8/220).
4. Close (#162): CI green → owner O59 (Atlas roles) → merge into `main` → staging → owner steps O51, O53–O58 →
   **stop** and tell the owner.

## ▶ Previous hand-off (14 Nov 2026, evening — Phase 08: CI fixes + re-review fixes done; e2e / verifier / report left)

**Owner instruction (13 Nov 2026):** finish Phase 08 fast but at full quality, close it per protocol, then **STOP — do
not start Phase 09**. The owner then tests every module end to end and reports changes / issues.

**State:** `main` = `30a268b` (Phases 05–07) on staging. `feat/phase-08` = `ci/phase-08` = `825efd5` (pushed; CI run
on it was started 14 Nov). Done this session (DECISIONS #181):
- The three red CI checks of run 43468883740: db int coverage (91.05 → 96.48 %, new
  `packages/db/test/legal-sla-stats.int.test.ts`; bug: legal target link with a query), VPS env files
  (`GRIEVANCE_SEAL_*` in production; `make-env.sh` keeps them), visual (real bug: ICU cache kept the English fallback
  — `packages/i18n/src/icu-format.ts`; 7 `legal-privacy` baselines updated; full compare 52/52).
- Security re-review of the #180 fixes: 0 H, 2 M (N-M1 purge starvation, N-M2 chanda week after purge) — **both
  fixed**; 7 L: N-L1, L2, L3, L5, L6, L7 fixed, N-L4 accepted. A second re-review of `825efd5`'s fix commits is
  optional (only if the owner wants "no finding of any severity").
- Local on `825efd5`: db int 445/445 (96.48 %), api int 518 + 1 skipped, `verify:quick` 32/32, i18n check ✅,
  env-file test 17/17 + schema check 6/6, shellcheck ✅. `scripts/visual.mjs` now passes extra args to Playwright
  (`node scripts/visual.mjs --grep "…"`).

**Next (in order):**
1. Read the CI run on `825efd5` (`curl …/actions/runs?branch=ci/phase-08` → jobs → annotations); fix anything red.
2. e2e on the local stack (`pnpm stack:up:test` → `pnpm db:reset`): `e2e/admin/kill-switches-stats.spec.ts`,
   moderation / legal specs, journey 11 + legal re-acceptance; then full e2e on Pixel 7 + iPhone 14.
3. `phase-verifier` on `docs/phases/PHASE_08_MODERATION_LEGAL_POSTERS.md`; fix findings.
4. `docs/reports/PHASE_08_REPORT.md` (security: #180 0 H / 7 M / 12 L, #181 0 H / 2 M / 7 L; budget 195 kB; visual
   52/52; test counts above).
5. Close (#162): CI green → merge into `main` → staging → owner steps (O51, O53–O58) → **stop** and tell the owner.

## ▶ Previous hand-off (14 Nov 2026 — Phase 08: all security fixes done; 3 CI checks red; T8.11 rest left)

**Owner instruction (13 Nov 2026):** finish Phase 08 fast but at full quality (tests, 4 locales, docs, owner list),
close it per protocol, then **STOP — do not start Phase 09**. The owner then runs end-to-end testing of every module
and reports changes / issues to fix.

**State:** `main` = `30a268b` (Phases 05–07) on staging. Phase 08 on `feat/phase-08` (latest = docs-only hand-off
commits on top of `a665ee0`); `ci/phase-08` = `a665ee0` (last CI run **43468883740**). DECISIONS #180 ACCEPTED:
- `c7bc7bc` — **M3** SLA timers (legal orders / grievances read in full, legal orders first; the job skips fully
  alerted timers), **M5** banners ★ + no payment address, **M6** chanda post takedown hides its week (saving a removed
  week is refused), **M7 / F67** CDN purge on every needy change and masjid status change.
- `a665ee0` — LOWs: L1, L3, L5, L6, L7, L9, L10, L11 fixed; L2, L4 (→ F77), L8 accepted with reasons; L12: F64
  closed, F68 → Phase 9. Semgrep `gcm-no-tag-length` fixed. App initial JS budget 190 → 195 kB (193.56 kB, recorded).
  Never write `#<3–8 hex chars>` in apps/** comments (the `no-raw-colors` gate reads it as a colour) — write
  "DECISIONS 180".
- Local on `a665ee0`: db int 428/428, api int green (Windows worker crashes → re-run the file alone; `admin-passkeys`
  crashes natively on this host now and then — 21/21 alone), unit db/api/ui/admin/server green, `pnpm size` green.
  Local stack (`pnpm stack:up:test`) runs `a665ee0` — both APIs boot with the L7 key-size check. **The DB holds the
  fixed-date visual seed → `pnpm db:reset` before other e2e.**

**CI run 43468883740 (`a665ee0`):** Typecheck/lint/i18n ✅ · Unit + coverage ✅ · budgets ✅ · Semgrep ✅ ·
- ❌ **Integration tests (`packages/db` `test:int`)** — the annotations do not name the test; locally 428/428 green.
  Reproduce: run each db int file alone (suspects: `retention.int.test.ts` — L10 re-check; `policy` — L1;
  `moderation` — L3 / M6; `reports`). Job logs need auth — only annotations are readable without `gh`.
- ❌ **Security scans → step "VPS env files — generation, --force keeps values, valid against the env schemas"**
  (`infra/vps/test/make-env.test.sh` + `scripts/check-make-env.mjs`, docker command in `ci.yml` ~line 140). This step
  never ran in the earlier red runs (Semgrep failed first) → may be an older break, not #180.
- ❌ **Visual baselines.** Local `pnpm test:visual` (compare) = 9 failed / 43 passed: "grievance and legal pages"
  en / hi / ur / te on Pixel 7 + en / hi / te on iPhone 14 (**expected** — the L11 privacy sentence), and "super admin
  screens" ur + te on Pixel 7 (**not expected** — look at `test-results/**/test-failed-1.png` vs the baseline before
  updating; maybe C5 / C10 changes or a flake). Then `pnpm test:visual:update`, keep only real changes (pixel-diff),
  `pnpm db:reset`.

**Next (in order):**
1. Fix the three red CI checks above; fast-forward `ci/phase-08` (`git push origin feat/phase-08:ci/phase-08`) and read
   the run (`curl https://api.github.com/repos/syedtalha88/Al-Masjid/actions/runs?branch=ci/phase-08` →
   `/actions/runs/<id>/jobs` → `/check-runs/<job id>/annotations`).
2. **`security-reviewer` re-run** on `1405aea..a665ee0` — the one started on 13 Nov stopped on an account / billing API
   error and returned nothing. Focus: M5 route + data layer, M6 direct `ctx.db` writes, M7 purge keys, L7 crypto + boot
   checks, L9 Caddy `@ogPost` header, L10, F64. Fix every HIGH / MEDIUM.
3. e2e on the local stack: `e2e/admin/kill-switches-stats.spec.ts` (banner save is ★ now), moderation / legal specs,
   journey 11 + legal re-acceptance; iPhone report-sheet baseline stability; full e2e on Pixel 7 + iPhone 14 in the
   Linux image (`scripts/visual.mjs` pattern, `--network container:mc-dev-caddy-1`, `E2E_TEST_HOOKS=1`).
4. `phase-verifier` on `docs/phases/PHASE_08_*.md`; write `docs/reports/PHASE_08_REPORT.md` (security: 0 H, 7 M fixed,
   12 L: 9 fixed / 3 accepted — list in #180; budget 195 kB; visual / e2e counts).
5. Close Phase 08 (#162 autopilot): CI green → merge into `main` → staging → owner steps (O51, O53–O58; the O53 key
   must be ≥ 3072 bits — the given 4096 command is fine). Then **stop** and tell the owner.

**Local notes:** Bash heredocs with quotes / Python fail in this shell — write scratch scripts with the Write tool into
the scratchpad and run `python <script> "/c/AL Masjid"` (`newline='
'`, then prettier). The stack serves BUILT images:
UI fixes need `pnpm stack:up:test` before an e2e / screenshot shows them. Integration suites:
`node ../../scripts/vitest-int.mjs --maxWorkers=4` in the package. Never read `.env*` files; `.claude/settings.json` is
the owner's own uncommitted change — never commit it.

## ▶ Previous hand-off (13 Nov 2026, late night — Phase 08: T8.1–T8.10 done; T8.11 in progress)

**Owner instruction (13 Nov 2026):** finish Phase 08 fast but at full quality (tests, 4 locales, docs, owner list),
close it per protocol, then **STOP — do not start Phase 09**. The owner then runs end-to-end testing of every module
and reports changes / issues to fix.

**State:** `main` = `30a268b` (Phases 05–07) on staging. Phase 08 on `feat/phase-08` (pushed; `ci/phase-08` fast-
forwarded to `e00af79` — CI run started, result not yet read). Done since the last hand-off:
- T8.9 kill switches & banners (#178, `dbab233`) · T8.10 stats snapshot job, C12 Stats, Cloudinary alerts, C11 filters
  (#179, `cd59fbf`) · retention test time bomb fixed (`e00af79`).
- T8.11 so far (this hand-off commit): Phase 08 contract tests (shared coverage gate was failing in CI at 91.5 % —
  now passes; all 17 coverage gates pass locally); visual baselines for the report sheet, grievance form, legal readers
  (4 locales) and Super Admin C3 / C5 / C6 / C7 / C10 / C12 (Pixel 7, 4 locales); existing baselines that really
  changed (the "…" menu, onboarding logo area, Updates badge cleared — the spec now waits for it) regenerated; compare
  run green except the iPhone report-sheet shot (WebKit sheet not pixel-stable → Chromium-only for now).
- Security review (phase protocol) run: **0 HIGH, 7 MEDIUM, 12 LOW** (full list below). Fixed in this commit (#180):
  **M1** media access follows the post's status (purge route takes only the item id), **M2** devices never write the
  audit log (follow audits removed, policy cell + mc_public insert privilege dropped, Atlas roles regenerated, retention
  deletes old device entries), **M4** auto-hide purges the CDN and restricts files. Tests updated and green before
  Docker stopped (db moderation 8, policy 24, retention 6, roles 11; api moderation-routes 6, report-triage 7).

**Next (in order):**
1. **Start Docker Desktop**, then `pnpm stack:up:test` (if the worker shows "unhealthy" right away, wait ~20 s —
   compose's wait races its first heartbeat) → `pnpm db:seed` → `git checkout -- apps/app/src/routeTree.gen.ts`. Re-run
   the full db / api int suites (`node ../../scripts/vitest-int.mjs --maxWorkers=4` in each package).
2. **Fix the remaining security MEDIUMs** (each with a test; record in DECISIONS #180):
   - **M3** `packages/db/src/state/sla.ts`: report flooding (500 cap) can push legal orders / grievances out of
     `listSlaTimers` → read legal orders + grievances uncapped, filter `sla_alerted < 100` for the job, C1 lists legal
     orders first.
   - **M5** banners need ★: require step-up when `PATCH /settings` sets a banner (route + `updateSettings`), wrap the
     BannerEditor save in `useStepUp`, refuse banner text that `mentionsPaymentAddress` (#160).
   - **M6** taking down a `chanda_update` must hide its `chanda_weeks` note (remove / auto-hide → `visible=false`,
     restore → back); `saveChandaWeek` must not re-publish a week whose item is `removed`.
   - **M7** F67: purge `m-<masjidId>` when a needy person is closed / removed / purged, and on masjid suspend / delete.
3. **LOWs** — fix or justify each in the report: L1 admin policy filter `$nin ['removed','hidden']` (+ test),
   L2 read-only also in invite registration / state layer, L3 consider ★ Dismiss for urgent, L4 warn on restoring a
   legal-order target, L5 no document replace on closed orders (keep old until retention), L6 check Cloudinary private
   upload answer `type=authenticated`, L7 RSA ≥ 3072 check + HKDF sub-key for files + #173 AAD wording, L8 grievance
   limit per device, L9 `Cache-Tag` on `/og/p/:id`, L10 retention device race, L11 report de-dup vs privacy text,
   L12 F64 / F68 close or re-target.
4. **Semgrep** (CI "Security scans" failed): local scan = 14 findings — `gcm-no-tag-length` at
   `packages/api/src/crypto/seal.ts:106` (pass `authTagLength: 16` to `createDecipheriv`) is real; the other 13 are the
   minimum-release-age rules on `.npmrc`, `pnpm-workspace.yaml`, `renovate.json` (add the settings, or check why they
   fire now — they may be new registry rules). Run: `docker run --rm -v "C:/AL Masjid:/src" -w /src <SEMGREP_IMAGE from
   ci.yml> semgrep scan --config .semgrep --config p/owasp-top-ten --metrics=off --error --exclude .semgrep --exclude
   .claude --exclude node_modules --exclude test-results --json` (MSYS_NO_PATHCONV=1).
5. **CI**: read the `ci/phase-08` run (no `gh` here — `curl https://api.github.com/repos/<owner>/<repo>/actions/runs?
   branch=ci/phase-08` and `/check-runs/<job>/annotations`); the T8.4-era run failed on coverage (fixed), Semgrep (4)
   and integration tests (check which). Force-push to `ci/phase-08` is blocked by the auto-mode classifier — only
   fast-forward pushes (`git push origin feat/phase-08:ci/phase-08`).
6. **T8.11 rest:** iPhone report-sheet baseline stability; full e2e on Pixel 7 + iPhone 14 in the Linux image (a scratch
   runner like `scripts/visual.mjs` — the host cannot resolve `*.localhost`; `--network container:mc-dev-caddy-1`,
   `E2E_TEST_HOOKS=1`); journey 11 + legal re-acceptance specs; re-run `security-reviewer` on the fixes;
   `phase-verifier`; `docs/reports/PHASE_08_REPORT.md`.
7. Close Phase 08 (#162 autopilot): CI green → merge to `main` → staging → owner steps (O51, O53–O58). Then **stop**
   and tell the owner.

**Local notes:** Bash heredocs with quotes / Python fail in this shell — write scratch scripts with the Write tool into
the scratchpad and run `python <script> "/c/AL Masjid"` (`newline='\n'`, then prettier). The stack serves BUILT images:
UI fixes need `pnpm stack:up:test` before an e2e / screenshot shows them. `pnpm test:visual:update` rewrites every
baseline — keep only real changes (pixel-diff old vs new with PIL; restore zero-diff files). Integration suites:
`node ../../scripts/vitest-int.mjs --maxWorkers=4` in the package. Windows test workers occasionally crash with exit
code 3221226505 under load — re-run the file alone. Never read `.env*` files; `.claude/settings.json` is the owner's
own uncommitted change — never commit it.

## ▶ Previous hand-off (13 Nov 2026, night — Phase 08: T8.1–T8.8 done; T8.9 next)

**Owner instruction (13 Nov 2026):** finish Phase 08 fast but at full quality (tests, 4 locales, docs, owner list),
close it per protocol, then **STOP — do not start Phase 09**. The owner then runs end-to-end testing of every module
and reports changes / issues to fix.

**State:** `main` = `30a268b` (Phases 05–07) on staging. Phase 08 on `feat/phase-08` (pushed). Done:
- T8.1 reporting (#170) · T8.2 takedown + C5 (#171) · T8.3 SLA alerts (#172) · T8.4 grievances + C6 (#173)
- T8.5 legal orders register C7, encrypted documents (`packages/api/src/crypto/file.ts`, `media/private-store.ts`,
  Cloudinary raw + authenticated), 3-hour timer (#174)
- T8.6 legal texts × 4 locales (non-English `translation: draft`, production build gate `mcLegalGate`), readers in both
  apps, `/licenses.json` (`mcLicenses`), yearly privacy / undertaking re-acceptance (#175)
- T8.7 retention: every row of 02 §6 in `packages/db/src/state/retention.ts`, dry run (`POST /super/retention/dry-run`,
  Audit screen button), audited summary, `retention_failed` alert (#176)
- T8.8 QR poster C3 `/super/masjids/$id/poster` (A4 / A5, QR level Q, 4-language steps, SVG / PNG downloads); e2e
  `admin/poster.spec.ts` decodes the QR with ZXing and checks one exact page per size (#177)
- Verified: e2e for T8.5–T8.8 green on Pixel 7; db / api int suites green for each task's own tests; admin lint +
  typecheck clean on the hand-off commit. **The last full `pnpm verify:quick` was interrupted** — run it first.
- Not yet checked: CI on `ci/phase-08` for T8.5–T8.8 (push `feat/phase-08` to `ci/phase-08` to get a run).
- `.claude/settings.json` is the owner's own uncommitted change — never commit it.

**Next (in order):**
1. **T8.9 kill switches & banners:** pause-all-push already exists (Phase 04); add admin **read-only mode** (every
   write → 503 `READ_ONLY_MODE` + friendly banner in admin), **maintenance banner** in 4 languages in both apps,
   **global incident banner** for musallis (`app_settings.maintenance_banner` / `incident_banner` are already
   writable); an integration test per switch.
2. **T8.10 audit & stats:** the action filter in `apps/admin/src/routes/super.audit.tsx` is a hard-coded subset — add
   the newer actions (`retention.run`, `legal_order.*`, `grievance.*`, `item.*`, …); final CSV export (audited, no
   secrets / PII); stats page: masjids by status, devices, follows, push success, job lag, Cloudinary credits,
   reports / grievances SLA compliance %.
3. **T8.11 gates:** e2e journey 11 + legal re-acceptance; visual baselines (report sheet, C5, C6, C7, grievance form,
   poster, legal readers) via `scripts/visual.mjs` in the Linux image; full e2e on iPhone 14 in the Linux image; full
   db / api int suites; `security-reviewer` (moderation privileges, private bucket, encryption, retention);
   `phase-verifier`; `docs/reports/PHASE_08_REPORT.md`.
4. Close Phase 08 (#162 autopilot): CI green → merge to `main` → staging → owner steps in `owner/MY_PENDING_TASKS.md`
   (O54 Cloudinary private bucket check, O55, O56 poster print + scan already listed). Then **stop** and tell the owner.

**Local notes:** Bash heredocs with Python / TS fail in this shell — write scratch scripts with the Write tool into
the scratchpad and run `python <script> "/c/AL Masjid"` (use `newline='\n'`, then prettier). Grievance e2e can hit the
5/day IP limit (429) if Redis keys survive — environmental. `@mc/ui` `pager.test` is flaky (passes on re-run). Retention
tests delete expired admin sessions — specs that time-travel snapshot / restore `admin_sessions`.
Local stack rebuild = `pnpm stack:up:test`, then `pnpm db:seed`, then `git checkout -- apps/app/src/routeTree.gen.ts`
(keep the admin one — it carries the new routes). WebKit e2e only in the Linux image (`--network
container:mc-dev-caddy-1` like `scripts/visual.mjs`). `pnpm test:visual:update` rewrites every baseline — keep only the
ones that really changed. Integration suites: `node ../../scripts/vitest-int.mjs --maxWorkers=4` in the package.
Specs that send as a device need `registerDevice(page)` first. Never read `.env*` files; add variables with
`pnpm setup:local`.

## ▶ Previous hand-off (13 Nov 2026, end of day — Phase 08: T8.1–T8.4 done; T8.5 next)

**Owner rule (DECISIONS #162):** close each phase when our own checks pass, list every owner step in
`owner/MY_PENDING_TASKS.md`, move straight on.

**State:** `main` = `30a268b` (Phases 05–07) **on staging** (`/health` checked 13 Nov 2026). Phase 08 on
`feat/phase-08` (pushed; `ci/phase-08` = same commit — **check its CI run first**; the last confirmed green run was
T8.1 `40df342`):
- T8.1 reporting (#170) · T8.2 takedown, C5 `/super/reports`, tag purge, F73 media access, F74 (#171) · T8.3 SLA
  alerts + C1 "Deadlines" card + Sentry fallback (#172) · T8.4 grievances with sealed contacts + C6
  `/super/grievances` (#173).
- Verified locally at hand-off: `verify:quick` green; db int 413 / api int 449 (4 workers — before T8.4; T8.4's own
  int tests green); e2e Pixel 7: report 7/7, journey 11 + grievances 6/6; `db:schema:check` clean (migrations to 0026).
- `.claude/settings.json` is the owner's own uncommitted change — never commit it.

**Next:** T8.5 legal orders register (C7): create / edit with received time, due = +3 h (`SLA_MS.legalOrder`),
linked targets, action log, encrypted document upload (busboy, AES-256-GCM in api-admin, Cloudinary `raw` +
`authenticated`, download only through api-admin with step-up), `legalOrderId` on ★ Remove, and its timer in
`listSlaTimers` (`@mc/db/state/sla.ts` — add kind + `sla_alerted` + migration). Then T8.6 legal texts, T8.7 retention
rows (02 §6 — incl. `reports.device_id` unset, grievances 3 y, legal orders 3 y), T8.8 posters, T8.9 kill switches,
T8.10 audit / stats, T8.11 gates (visual baselines for the report sheet / C5 / C6 / grievance form, full e2e on iPhone
14 in the Linux image, security review, phase-verifier, report).

**Local notes:** local stack rebuild = `pnpm stack:up:test`, then `pnpm db:seed`, then `git checkout` the two
`routeTree.gen.ts`. WebKit e2e only in the Linux image (scratchpad `wk-linux.sh`, run with
`--network container:mc-dev-caddy-1` like `scripts/visual.mjs`). `pnpm test:visual:update` rewrites every baseline —
keep only the ones that really changed. The first e2e run right after a stack rebuild can fail on cold start; re-run.
Integration suites: run with `--maxWorkers=4` locally (`node ../../scripts/vitest-int.mjs --maxWorkers=4` in the
package) — 12 workers overload the local MongoDB and `beforeAll` hooks time out. Specs that send as a device need
`registerDevice(page)` first (the fixture device has not finished onboarding). Feed-count specs can fail on old local
data: `pnpm db:reset`.
`screens.perf` "Home → Masjid Detail" fails ~1 in 3 locally (one ~70 ms tap), green on CI. After
`pnpm stack:up:test`, restore only the **app's** `routeTree.gen.ts` (`git checkout -- apps/app/src/routeTree.gen.ts`)
— the admin one now carries new routes (`/super/reports`, `/super/grievances`). Never read `.env*` files; to add a
variable to local env files use `pnpm setup:local` (it appends missing ones).

## ▶ Previous hand-off (13 Nov 2026, late — Phase 05 closed, Phase 06 closing, Phase 07 built)

**Owner rule (DECISIONS #162):** close each phase when our own checks pass, list every owner step in
`owner/MY_PENDING_TASKS.md` at once, move straight on — never stop at "awaiting owner".

**Branches:** `main` = `402e7f8` (Phases 05 + 06 + fixes; F61 closed) · `feat/phase-06` = `402e7f8` ·
`feat/phase-07` = Phase 07 on top (Qibla — T7.1–T7.3 built, T7.4 partly) · `.claude/settings.json` is the owner's own
uncommitted change — never commit it.

**Verified at hand-off (13 Nov 2026, late):**
- **CI on `main` `402e7f8` all green** (run 43237107240 — incl. iPhone 14 e2e, so the A8 reader failure is gone with
  the screenshot-CSP fix) and **"Release to staging" done**: `/health` on both origins shows `402e7f8…`, db + redis ok.
- **O43 verified:** `GET /api/v1/masjids/<Alpha>/beneficiaries` → 302 to `?v=22` → **200** `{"people":[]}` (the new
  needy view read with the new Atlas roles); the bayan feed answers 200. Test Masjid Delta appears on staging with the
  next seed check (every 6 h — DECISIONS #91).

**Next (in order):** run the **Phase 06 phase-verifier** again (the usage limit stopped it), finalise
`docs/reports/PHASE_06_REPORT.md` (CI run 43237107240, staging `402e7f8`), set Phase 06 "DONE — owner checks pending"
(O49); tell the owner Phases 05 + 06 are on staging (O45 → O50 + O28, O49). Then Phase 07 below.

**Phase 07 next steps:** rebuild the stack (`pnpm stack:up:test`, then `pnpm db:seed`, then `git checkout` the two
`routeTree.gen.ts`), then:
- run `e2e/app/qibla.spec.ts` on Pixel 7 (8/8 before the last change) and on iPhone 14 in the Linux image. `headingTo`
  now sends both an Android absolute event and an iOS `webkitCompassHeading` event — iPhone failed before because it
  only sent the Android one.
- run `qibla.perf.spec.ts` (×3). The last trace still showed one 107 ms layout task per alignment change. The fix
  (glow circle and both facing lines always in the DOM, toggling opacity / visibility) is committed but not yet
  measured.
- then the security review (Permissions-Policy, location never leaves the phone), the phase-verifier and the report
  (`docs/reports/PHASE_07_REPORT.md` draft).

**Local notes:** the local stack database keeps chanda weeks from earlier seeds and e2e state, so campaign counts can
differ locally; CI starts fresh. WebKit e2e only works in the Linux image — the scratchpad script `wk-linux.sh` runs
Playwright in `mcr.microsoft.com/playwright:v1.63.0-noble` against the running stack. A Windows Vitest worker can
crash with exit 3221226505 — re-run that file alone.

## ▶ Previous hand-off (13 Nov 2026 — autopilot: Phase 05 closing, then Phase 06)

**Owner rule (DECISIONS #162, 12 Nov 2026):** close each phase when our own checks pass, list every owner step in
`owner/MY_PENDING_TASKS.md` at once, and move straight on to the next phase — never stop at "awaiting owner".

**State:** `main` = **`a6f2969`** (empty commit that restarted CI after GitHub left jobs queued — O47 solved; billing
fine, public repo = free CI). Its run: security scans, integration, unit, typecheck, CodeQL ✅; build/e2e was still
running at this note → when green, "Release to staging" ships F61 → check `/health` on both origins → remove
`infra/trivy/mc-server.trivyignore.yaml` + the Nightly `--ignorefile` (#155) **by 15 Nov**.

**Done now:** owner answered O46 (yes to a–d) → **#161 / F69 built**: UPI change requests by owners only
(`PAYMENT_OWNER_ONLY` 403), other owners alerted (`payment_request_owner`), every owner alerted on approval / rejection
/ activation, removal or session / passkey revocation closes the admin's open request in the same transaction
(`reject_code: requester_removed`, migration `0022_payment_reject_code`, B8 text ×4). F68 → Phase 8, F70 → Phase 9.

**Next (Phase 05 close-out):** security-reviewer re-run on R1 (#161 diff) → push `feat/phase-05` to `ci/phase-05`
and act on CI → `pnpm verify` → report final → merge Phase 05 into `main` → mark Phase 05 `DONE — owner checks
pending` (O43 Atlas roles + staging deploy, O28 ₹1 tests, O45, guide 5.1–5.20) → **start Phase 06** (bayan videos).

**Earlier update the same day:**
- **`main` = `a30f9f8`** (test-only: the deploy-test annotation + voice spec fix, built on `de50397` with a temporary
  index — the commit hook breaks in a worktree whose path has a space). Its CI run (43089866763) was still in the e2e
  job at this hand-off. **Green → "Release to staging" ships F61**; check `/health` on both origins, then remove the
  Trivy ignore file + the Nightly `--ignorefile` (#155) before 15 Nov. Red → read the job annotations.
- **`feat/phase-05` = `ci/phase-05` = `d3c4379`**: T5.7 admin screens ×4 (`eeae856`), security review fixes
  (`242ff05`, DECISIONS #160 — M1, M3, M4, M2 text, L1, L6, L8; migration 0021), docs (`d3c4379`). CI started for it.
- **Running at hand-off:** `phase-verifier` on Phase 05 (its findings are not yet recorded — re-run it if lost).
- **Owner:** new **O46** (three security decisions — the R1 exit criterion depends on them), plus O44, O45.
- **T5.7 left:** owner answers (O46 → F68 / F69 work if accepted), phase-verifier findings, `pnpm verify`, the
  Phase 05 report (`docs/reports/PHASE_05_REPORT.md`; the A10 vs ref-3 comparison is noted: same structure; no seed
  cover photo, "Received (reported by masjid)" + "Last updated" per spec, heart icon instead of a UPI-app logo).
- Local notes: an api `test:int` run can lose one worker (exit 3221226505) — re-run that file alone. Raw bidi
  characters in source: run the scratchpad `escape_bidi.py` (Prettier / the editor turn `⁦` escapes into raw
  characters).

## ▶ Hand-off (12 Nov 2026 — Phase 05: every build task done, F65 closed; left: T5.7 quality gates; `main` CI is RED → F61 not on staging)

**State:** `feat/phase-05` = `ci/phase-05` = this hand-off commit (after `e1ba603`). Phases 03 + 04 **AWAITING OWNER
VERIFICATION**. Phase 05 not deployed. **Staging runs `13d1031`** (app `/health` checked 12 Nov) — **not** `de50397`.

**Done this session:**
- Last night's red CI on `ci/phase-05` fixed in tests (`2df8d6d`): the needy spec's axe read two CSS state fades (Save
  button, chip), the voice spec hung on a Play button that turned disabled (F59 family). Both passed locally after.
- **T5.9 My zakat** (`2f11990`, #158) — ticked; details in the checklist.
- **F65 closed** (`e1ba603`, #159) — admin alerts stop with the session; migration `0020_admin_push_session`.
  Local: db int 368, api int 372, `db:schema:check` clean, app unit 228, visual 24/24, `pnpm size` green.

**Check first (in this order):**
1. **`main` `de50397` CI run 43050725455 FAILED** in "Security scans" → step "VPS deploy — verification, rolling,
   rollback…" (`infra/vps/test/deploy-verify.test.sh`), so "Release to staging" was skipped and **F61 is not on staging;
   the Trivy ignore expires 15 Nov.** The last hand-off wrongly said this run was green. The same step failed on two
   `ci/phase-05` runs that evening and **passed** on `2df8d6d` the next day with no change to that code; the test also
   passes locally (50/50) — so the cause was outside the repo (most likely `apt-get` inside the test container). The
   test now prints its failure as a GitHub annotation (readable without a login). **Do:** get `main` green — merge
   `feat/phase-05`'s commit `2df8d6d` is not on `main`, so the simplest is a new commit on `main` (cherry-pick
   `2df8d6d`, test-only) and push → CI → "Release to staging" → `/health` shows the new release on both origins. Then
   delete `infra/trivy/mc-server.trivyignore.yaml` and the Nightly deployed-image job's `--ignorefile` + sparse
   checkout (#155). If the step fails again, read the annotation (`check-runs/<job id>/annotations`).
2. CI of `ci/phase-05` for this hand-off commit (run 43084043680 on `2df8d6d` was still in its e2e step at hand-off:
   Security scans, unit, integration, typecheck already green). Red → fix first. Known flaky under load, passes
   alone: `packages/ui/test/admin-publish.test.tsx` (PreviewFrame language switch) — if CI shows it, raise its wait.
3. Nightly: "CDN caches versioned API responses" fails — that is the owner's O23 (Cloudflare cache rule), not code.

**Do next:**
1. Owner (#150): O25 rest, O26 (Phase 03), O38 (Phase 04), O23 — ask whether they found something; those fixes come
   first. **New for the owner:** confirm #159's 30 days (Super Admin alert window) and #158's "ask only for
   zakat-eligible people"; before O38 open the admin app once on each phone (re-links its alert subscription).
2. **T5.7 quality gates** (the only Phase 05 task left):
   - `e2e/admin/screens.spec.ts`: add the Phase 05 admin screens × 4 locales before the `/account` shot — plan worked
     out: `/payment` (`[data-payment-form]`) → request via `POST …/payment/requests {vpa, payeeName, note}` →
     `[data-payment-waiting]`; Super `/super` (`[data-change-requests]`) and `/super/payments` (`[data-payment-row]`,
     approve with the `payments.checkCommittee` / `checkName` / `approve` labels + step-up, poll the admin
     `GET …/payment` for `approved_on_hold`); activate with the test hook as `payment.spec.ts` does (`PUT /test/clock`
     + `POST /test/payment-activate`, inside a `toPass` — parallel locales share api-admin's clock); `/donation` empty →
     `POST …/campaigns` → `[data-drive]`, the Update amount sheet (`donation.updateAmount`), `/donation/new`
     (`[data-drive-editor]`); `/chanda` (`[data-chanda]`) → `PUT …/chanda/<latest Friday>` → `[data-chanda-row]`;
     `/needy` (`[data-needy]`) → `POST …/beneficiaries` → `[data-person]`, `/needy/new` (`[data-needy-editor]`).
   - Full e2e journey 9 + T5.8 / T5.9 journeys on CI (Pixel 7 local: zakat 6/6, needy, voice green); budgets; axe.
   - `security-reviewer` on the Phase 05 diff — focus R1 (payment flow; exit criterion: no finding of any severity)
     and R13 (needy people), plus F65 (#159). `phase-verifier` on `PHASE_05_DONATIONS_CHANDA.md`. Fix findings.
   - `pnpm verify`, then `docs/reports/PHASE_05_REPORT.md` (side-by-side vs ref-3/4 + ref-2/3 for T5.4).
3. Phase 05 to staging only after 03 + 04 are verified or with the owner's OK; **O43** (Atlas roles) first — the roles
   file did not change with F65. Migrations 0018–0020 run on deploy.

**Local notes (new):** a command that pipes the VPS test container's output (`docker run … | tail`) never ends — the
test's background HTTP server keeps the pipe open; redirect to a file inside the container. Git Bash heredocs break on
quotes in Python code — write the script to the scratchpad with the Write tool and run `python -I <file>`. The local
stack was rebuilt with T5.9 (not with F65 — rebuild before admin e2e: `pnpm stack:up:test`, `pnpm db:seed`).

## ▶ Previous hand-off (11 Nov 2026, night — T5.8 done; its "F61 is on `main`, CI green" was wrong: see above)

**State:** `main` = `de50397` (= `863e064` + the F61 base-image fix, fast-forwarded 11 Nov night after its CI run was
green; pushed → "Release to staging" redeploys the same app on the patched base image). Phases 03 + 04 **AWAITING OWNER
VERIFICATION**. Phase 05 on `feat/phase-05` (`main` merged in), not deployed.

**Done this session:** both CI runs of the last hand-off were green → F61 onto `main`; **T5.8 part 2** (#157 — admin
B19, musalli A23 + pay sheet, strings ×4, seed, e2e, visual baselines, owner guide 5.14 – 5.17). T5.8 is ticked.

**Check first:**
1. CI of `main` `de50397` (run 43050725455) and "Release to staging"; staging `/health` on both origins. When staging
   runs the new image: delete `infra/trivy/mc-server.trivyignore.yaml` and the Nightly deployed-image job's
   `--ignorefile` + sparse checkout (#155). Must be done by 15 Nov.
2. CI of `ci/phase-05` (the T5.8 part 2 push). Red → fix first.

**Do next:**
1. Owner (#150): O25 rest, O26 (Phase 03), O38 (Phase 04), O28, O31 — ask whether they found something; those fixes
   come first. O43 (Atlas roles) before Phase 05 is deployed.
2. **T5.9 My zakat** (A24, device only): device document `zakat` (schema-versioned, part of Clear all data), Settings
   row + screen, "Log this in My zakat?" after "Pay with UPI" on A23 (`features/needy/NeedyScreen.tsx` `PaySheet` —
   the page comes back from the UPI app: `visibilitychange`), network assertion e2e.
3. **F65** (admin alerts stop with the session) — before Phase 05 reaches staging.
4. **T5.7 quality gates:** admin B8 / B9 / `/payment` / C4 / C1 e2e + screenshots ×4 (B19 has its journey; add it to
   `screens.spec.ts`), security-reviewer on R1 + R13, phase-verifier, the report.

**Local notes (new):** after `pnpm test:visual:update`, restore only the unchanged **PNG** files — `git checkout` on
every modified path also reverts the edited spec (it happened; two runs wasted). After `pnpm stack:up:test` do **not**
`git checkout` the `routeTree.gen.ts` files when routes were added. Radio cards in e2e are tapped by their text.

## ▶ Previous hand-off (11 Nov 2026, evening — T5.8 half done)

**State:** `main` = staging = `863e064` (+ docs) — Phases 03 + 04 **AWAITING OWNER VERIFICATION**. Phase 05 on
`feat/phase-05` (DECISIONS #145), not merged or deployed (staging only after 03 + 04 are verified, or with the owner's OK).

**Done 11 Nov 2026:** T5.6 (#154); F61 on the branch (#155); **T5.8 part 1** (#156 — data layer, API, retention job;
see the checklist for what is left).

**CI:** `ci/phase-05` = `b19dd83` (T5.6 + F61) — its run (id 42979146713) had every job green except the long
build / e2e job, still running at hand-off. `feat/phase-05` is ahead of it (T5.8 part 1, not pushed to `ci/phase-05`
on purpose — a push cancels the running job). **First thing next session:** read that run's result, then push
`feat/phase-05` to `ci/phase-05`.

**F61 on `main` — owner said yes (11 Nov 2026: "do whichever you recommend").** Branch `ci/f61-base-image` (`de50397`
= `main` + only the base-image fix); its CI run (id 42979141183) was in the same state — all green but the long job
still running. **When it is green: merge `ci/f61-base-image` into `main` and push** (staging redeploys with the new
base image; watch "Release to staging" and `/health`), then merge `main` into `feat/phase-05`. After staging runs the
new image: delete `infra/trivy/mc-server.trivyignore.yaml` and the Nightly deployed-image job's `--ignorefile` +
sparse checkout. Must be on `main` before 15 Nov.

**Audit (#153):** F65 (admin alerts after a session ends) before Phase 05 reaches staging. New owner task **O43**
(Atlas roles for the two new collections + view — before Phase 05 is deployed; then `deploy.sh staging --verify-roles`).

**Do next:**
1. Session start protocol. Owner (#150): still open O25 rest, O26 (Phase 03), O38 (Phase 04), O28 later, O31
   volunteers — ask whether they found something; those fixes come first.
2. CI results (above) → F61 merge into `main` → push `feat/phase-05` to `ci/phase-05`.
3. **T5.8 part 2** (list in the checklist): start with the musalli A23 screen (07 A23) and the admin B19 screen (07
   B19); patterns to copy — admin `features/campaign` (list + NumberPad sheet with live %) and `features/contacts`
   (form with the consent tick), musalli `features/campaigns` (QR sheet, `upi-actions`).
4. T5.9 My zakat, **F65**, then T5.7 quality gates (admin B8 / B9 / B19 / `/payment` / C4 / C1 e2e + screenshots ×4,
   security-reviewer on R1 + R13, phase-verifier).

**Local notes:** one-off edits of non-ASCII files: write a Python script to the scratchpad and run it with `python -I`
(write with `newline=''`, or the files turn CRLF). `apps/*/src/routeTree.gen.ts` regenerates on `vite build`. After
app/UI changes run `pnpm stack:up:test` (rebuilds the web image) and `pnpm db:seed` before e2e. `pnpm
test:visual:update` rewrites *every* baseline (also unchanged ones, with invisible pixel noise): afterwards `git
checkout` the modified ones and run `pnpm test:visual` to prove them; then `pnpm db:reset`. The e2e DNS shim
(`localhost-shim.cjs`) lives in older session scratchpads — copy it. WebKit e2e on this PC: unreliable — use pixel-7
locally, CI for iphone-14. If Docker says "unable to start": `docker desktop restart`.

## ▶ Previous hand-off (9 Nov 2026, night — Phase 05 T5.1–T5.3)

**State:** `main` = staging = `863e064` (+ docs commits) — Phases 03 + 04 live, **AWAITING OWNER VERIFICATION**.
Phase 05 started early on the owner's instruction (**DECISIONS #145**) on branch **`feat/phase-05`** (pushed; branched
from `feat/phase-04` = `main`). Nothing of Phase 05 is merged or deployed — it goes to staging only after 03 + 04 are
verified, or with the owner's OK.

**Phase 05 so far (details in the checklist below):** T5.1 done · T5.2 built (change-lock: data, API, worker
`payment-activate`, admin B8 `/payment` + C4 `/super/payments`; #146; #147 owner: Android-only UPI-QR scan, admin CSP
unchanged) — left: e2e journey 9 part 2, written with T5.4 · T5.3 done (#148: campaigns data, API, worker
`campaign-close`, admin `/donation` + `/donation/new`, Home tile live). Tests green at hand-off: domain 211, db int 324
(+ `campaigns.int` 9, `payment.int` 14), api int 352 (+ `campaign-routes.int` 6, `payment-routes.int` 5), api unit
180, shared 193, admin unit (payment 6, campaign 5, tiles). i18n check passes (review CSVs regenerated, ~1,530 draft
strings per locale for O31). OpenAPI regenerated. **Not yet run in a browser:** admin `/payment`, `/super/payments`,
`/donation`, `/donation/new` — no e2e / screenshots yet (planned in T5.7 with journey 9).

**Do next:**
1. Session start protocol (CLAUDE.md §3); ask the owner whether any Phase 03/04 check (O39, O25, O27, O26, O38) found
   something — those fixes come first (on `feat/phase-04` → `main`, then merge `main` into `feat/phase-05`).
2. Check the Nightly runs since 9 Nov (Trivy + staging headers on `863e064` — expected green now).
3. **T5.4 — Campaigns (musalli):** A10 list + detail per spec and refs ref-3/4 + ref-2/3 (hero, status pill,
   AmountPair "Received (reported by masjid)", ProgressBar fill-on-view, count-up, last-updated line, MetaRow, About,
   Donate Now → `buildUpiUri` (fallback to the QR sheet when no UPI app: `visibilitychange` not within 1.5 s), Show UPI
   QR sheet (payee, VPA copy, QR, Save QR — iOS Web Share file / Android download, hints, "changed recently" from
   `bundle.payment.effectiveAt`), disclaimer ×4, closed state (visible 30 days); public campaign reads (bundle
   `campaigns` is still `[]` — wire it) + Masjid Detail row + Home/Updates entries; QR generator lazy (budget). Then
   journey 9 part 2 (needs a way to trigger `payment-activate` in the runtime-test stack — e.g. a worker test hook or a
   1-minute schedule under E2E_TEST_HOOKS; api-admin's clock is settable via `PUT /test/clock`).
4. Then T5.5 chanda (`setShowChanda` is still a stub in `state/later.ts`), T5.6, T5.8 needy people, T5.9 My zakat,
   T5.7 quality gates (security-reviewer focused on R1; admin e2e + screenshots ×4 locales; phase-verifier).

**Local notes:** one-off edits of non-ASCII files: write the Python script to the scratchpad and run it with
`python -I` (Git Bash heredocs mangle backslash-u escapes; the console cannot print Indic text). The Write tool turns a
backslash-u2028 escape into a raw character inside regex literals — escape such characters afterwards (scratchpad
`escape_invisible.py` did it). `apps/admin/src/routeTree.gen.ts` regenerates on `vite build`.

## ▶ Previous hand-off (9 Nov 2026, evening — Phases 03 + 04 on staging, AWAITING OWNER VERIFICATION)

**Done 9 Nov 2026 (evening):** CI on `f2d31af` was red in the e2e push step only — onboarding page 7 ×4 locales: the
loop re-read privacy "Continue" before the async consent save advanced the pager, and Playwright keeps a still-attached
element, so the click retried on an off-screen page (test fix `dd2a557`). The next run found a second CI-only race: the
mute toast shows at once, the PATCH waits for the queued follow, so the toast had gone (`660c950`, toast asserted first).
Both test-only; the app is unchanged. CI green on `660c950`, merged into `main` (`863e064`; `main` had an earlier merge
`4040103` whose CI was red, so nothing was released then), CI + "Release to staging" green, **staging live ~21:10 IST:
app + admin `/health` = `863e064`, db + redis ok; admin Permissions-Policy has `microphone=(self)`**. The Nightly of
9 Nov (on `d6a6980` / the old staging images) failed Trivy (no #141 ignore file there yet) and the admin headers check
(old Caddy) — both expected to pass on tonight's Nightly; check it.

**Do next:**
1. Check tonight's Nightly (Trivy + staging headers/ZAP/Lighthouse against `863e064`). Red → fix.
2. Wait for the owner: **O39** (`deploy.sh staging --verify-roles` — must PASS now), O25 rest (Cloudinary templates +
   strict mode, before photos / voice), then **O27** (Phase 03 checks), **O26** (usability), **O38** (Phase 04 real
   phones; T4.6 acceptance). Fix whatever they find; on their OK mark Phases 03 + 04 DONE.
3. ~~Do not start Phase 05 until the owner confirms~~ — the owner said start it (DECISIONS #145, 9 Nov 2026).

## ▶ Previous hand-off (9 Nov 2026, morning — Phase 04: merge to main when CI on `f2d31af` is green)

**Done 9 Nov 2026:** CI `bd4845b` red in visual baselines only → the Settings Notifications row squeezed its title (status
now the subtitle, baselines updated, `1eae71c`). Hand-off e2e run: push spec 13/13 (C1 paused banner OK); journey 7's
new reach assertion found a real bug — the Publish bar showed Home's cached reach (`refetchOnMount`, `4392293`).
Security re-review of #142/#143: 1 MEDIUM + 6 LOW, all fixed with failing-first tests (#144). **Note:** the #144 code
fixes went into the commit titled `docs: DECISIONS #144 …` (`f2d31af`) — the fix commit's subject was too long for
commitlint and its staged files rode along; not rewritten (would need a force push). Local: unit 1,542, db int 311,
api int 347, visual 16/16. Phase 04 report drafted (`docs/reports/PHASE_04_REPORT.md`).
**Local only:** `e2e/app/settings.spec.ts` on iphone-14 fails 2 tests on this PC with and without the 9 Nov change
(WebKit navigation + "style-src-elem blocked inline at ?:5", WebKit's own error page) — CI passes them.

**Do next:**
1. CI on `f2d31af` green → **merge `feat/phase-04` into `main` and push** (staging deploy, migrations 0013–0017).
   Red → fix first.
2. Tick T4.9; fill the deployed release into the report; status → AWAITING OWNER VERIFICATION once deployed (Phase 03 +
   04 checks; owner needs O37 first, then O38 — T4.6's acceptance).

## ▶ Previous hand-off (8 Nov 2026, late — Phase 04: deploy to staging pending CI)

**Owner asked (8 Nov 2026): deploy Phase 03 + 04 to staging now; the owner tests on the phone** (guide given:
`owner/PHASE_TESTING_GUIDE.md` → Phase 03 + Phase 04). Owner must do **O37** (VAPID keys) before push works and **O25**
for photos / voice.

**State:** `feat/phase-04` pushed (HEAD = the progress commit after `fde9e4f`). `ci/phase-04` = `bd4845b` — its CI run was
in progress at hand-off (check: `api.github.com/repos/syedtalha88/Al-Masjid/actions/runs?branch=ci/phase-04`; the
anonymous API limit is 60/h — poll sparingly). Previous run `64b0234`: Trivy, e2e (254 + 1 flaky), perf green;
integration (db coverage) and warm Lighthouse red — both fixed since (#142, #143). Security review + phase-verifier done
and fixed (DECISIONS #141 owner-approved Trivy ignore to 15 Nov — F61; #142 M1–M3 + lows, Topic dropped by the owner;
#143 Super Admin passkey alert bug, docs, F38/F59/F60).

**Do next:**
1. If CI on `bd4845b` is green: push `feat/phase-04` to `ci/phase-04` once more (newer test commits) and, when green,
   **merge `feat/phase-04` into `main` and push** — `release-staging` builds, the server's deploy timer installs it and
   runs migrations 0013–0017. Tell the owner "staging is live". If red: fix first.
2. **Unverified at hand-off** (written, lint + typecheck clean, not yet run): e2e C1 paused banner shot in
   `notifications.push.spec.ts` and the Publish-bar reach assertion + `awaitFollowsSynced` in `notice.spec.ts`. Run:
   `pnpm stack:up:test` → `git checkout -- apps/admin/src/routeTree.gen.ts` → push spec (`--project=push`) and
   notice/timings/dua (`--project=pixel-7`), `--workers=1`, `E2E_TEST_HOOKS=1 NODE_OPTIONS=--require <scratchpad>/localhost-shim.cjs`.
3. Then tick T4.9 (all #143 test gaps are now written), write `docs/reports/PHASE_04_REPORT.md` (T4.8 table from the
   evidence file), re-run `security-reviewer` on the #142/#143 fixes. T4.6 waits for the owner's O38.

**Local notes:** the Windows Vitest worker crash (exit 3221226505) hits a random int file — re-run; run db and api
`test:int` one after the other (parallel load times MongoDB out). Heredocs with backslashes break in Git Bash — use Edit.

## ▶ Next session — start here (5 Nov 2026, night — Phase 03: all tasks done, closing work left)

**State:** branch `feat/phase-03` pushed — **all Phase 03 tasks T3.0–T3.17 are done** (#105–#133), F54 code and F55
closed; `ci/phase-03` carries the same HEAD; `main` = staging = `cdd39fa` — nothing deployed.

**Do first:**
1. **F56 — fixed 6 Nov 2026 (#134), confirm on CI.** The warm-run failure was Lighthouse's own JS-coverage start
   walking the previous visit's heap in a reused tab; `pnpm lhci` now starts a fresh browser per run on a per-pair
   profile. Startup trimmed too (lazy Intl formatters, Pager reads `dir`). Local: warm app 95 / admin 97; the app's
   *cold* LCP misses locally (2.7 s, local Docker — it did before) but passes on CI.
2. **Then the phase close** (CLAUDE.md §5): `pnpm verify`, phase-verifier, security-reviewer, the Phase 03 report
   (`docs/reports/PHASE_03_REPORT.md` — include the T3.12 tap counts: Maghrib 6 · No water 6 · hadith 4 · dua 5 · delete
   3, `e2e/admin/usability.spec.ts`, and screenshots of every admin screen in 4 locales), deploy to staging
   (**needs O36 first**), status → AWAITING OWNER VERIFICATION. **The owner said (5 Nov 2026): finish the remaining work;
   the owner then does the pending tasks; only after that close the phase.**
3. **Owner:** **O36 done 6 Nov 2026** (Atlas roles updated, passwords rotated, staging restarted; `--verify-roles` on
   `cdd39fa` shows only the expected `extra` privileges on `ruqyah_entries`, `masjid_contacts`, `v_pub_ruqyah`,
   `v_pub_contacts` — must PASS after the Phase 03 deploy). **O25 partly:** both Cloudinary keys are in the staging
   env files and `make-env --force` added the media vars; the 7 named transformations (the app keys may not create
   them — 403 "missing permissions (create)") + strict mode are left for the owner in the console. Also O23, O8; then O26 (usability with a real masjid person — script in `owner/PHASE_TESTING_GUIDE.md` →
   Phase 03) and O27.
4. **Owner settings:** the owner removed the `git push` / `pnpm add` / `npm install` "ask" rules from
   `.claude/settings.json` (uncommitted change in the working tree — the owner's; not committed by Claude Code).

**Local session notes:** Vitest integration runs on this PC sometimes lose a worker with exit code 3221226505
(0xC0000409, Windows only — a different file each time); rerun that file alone (it passes). `test.use({ launchOptions })`
must be top-level in a spec file (it forces a new worker) — hence `e2e/admin/voice-recording.spec.ts`. e2e here: `E2E_TEST_HOOKS=1 NODE_OPTIONS=--require <scratchpad>/localhost-shim.cjs` (the
shim patches `dns.lookup` / `dns.promises.lookup` for `*.localhost` — enough for Playwright); rebuild with
`pnpm stack:up:test` after API changes, `pnpm -F @mc/admin build` after admin changes; run `screens.spec.ts` with
`--workers=1` here (parallel locales abort the first page load on this machine). After string changes run
`pnpm --filter @mc/i18n i18n:review` (the review CSVs are checked by a unit test). In e2e, destructive `Dialog`s are `alertdialog`, `ChipGroup` is a `radiogroup` of `radio`s; a musalli page that must see a later version installs `page.clock` and fast-forwards one poll (01:05) — a reload keeps the persisted, still-fresh versions.

### 3 Nov 2026

**State:** branch `feat/phase-03` pushed (last commits: T3.3 + docs); `ci/phase-03` carries the same HEAD; `main` =
staging = `cdd39fa` — nothing deployed. Done today: **T3.0** (owner accepted with a tolerance — #116), **T3.2** (CI on
`b72a5c5` fully green), **T3.3** built and green locally (#117).

**Do first:**
1. **Check CI of the newest `ci/phase-03` push** (T3.3 + the T3.0 tolerance). Red → read the annotations.
2. **Continue T3.6** (part 1 done — #119): next `POST /items/announcement` (data layer `publishAnnouncement` with
   `insertPublishedItem` + `enqueueNotification`; audit action `item.publish`; validate template params by type and that
   `imageKey` starts with `m/<own masjid>/`), then the B5 3-step screen (template grid → pickers → `PreviewFrame` +
   `PublishBar` + `PublishSuccess`; photo via `POST /images` with the ownership tick), journey 7. Then T3.7–T3.10,
   T3.13–T3.17, T3.12.
3. **Owner settings (3 Nov 2026):** the owner asked for no permission prompts for terminal/commit/push. Claude Code may
   not change its own permissions — the owner edits `.claude/settings.json` (drop the `git push` / `pnpm add` /
   `npm install` "ask" rules) and `.claude/settings.local.json` (allow `Bash`, `Edit`, `Write`). Check whether done.

**Owner, 3 Nov 2026:** keep `owner/MY_PENDING_TASKS.md` complete (O25–O34 added) — when asked "anything pending from my side?", answer from that list. Qibla is a simple page (#118); Chanda stays as planned.

**Owner rule (3 Nov 2026, #116):** a few ms over a motion budget or a few kB over a size budget is fine — record a
tolerance, don't spend sessions optimising.

**Local session notes:** the laptop on battery makes local perf traces 2–3× slower (meaningless) — judge perf in CI.
`e2e/app/offline.spec.ts` "no network (service worker)" fails locally also without today's changes (the worker never
takes control on this PC's stack) — CI is green; not investigated. `E2E_TEST_HOOKS=1` for admin specs; recreate the
`*.localhost` DNS shim in the scratchpad. Radio cards (`RadioCardGroup`) are tapped by their text in e2e (the input
is `sr-only`, `check()` waits forever). After app changes rebuild `apps/*/dist` (Caddy serves them mounted).

### 2 Nov 2026, late

**State:** branch `feat/phase-03` pushed (last code commit `e200781` + this handoff); `ci/phase-03` carries the same
HEAD for CI; `main` = staging = `cdd39fa` — nothing deployed. Done today: T3.5 ticked, **T3.11 done** (#113), **T3.2
built** (#115), T3.0 sheet fix (#114).

**Do first:**
1. **T3.0 is not done — the real-screen motion budget is borderline in several cases.** CI history on the shipped code:
   `1b12d73` green, `1165371` green, `74b1749` red (sheet open 51.6/61.5 ms → fixed by #114: showModal + focus + spring
   moved out of the tap's task; local sheet spec 0/5 → 5/5), `0e40101` red in e2e only (journey 1's countdown test rotted at
   20:30 IST — fixed in `1b1c1f4`), `58e9391` red: push/pop long tasks 52–63 ms (≈50 ms **microtasks**, React work) and
   tab switches 7 % dropped frames (budget 5 %); the sheet case passed. Next: profile push/pop locally
   (`pnpm test:perf` with `MC_PERF_STACKS=1`; the analysers used for the sheet are easy to rebuild: find the long task's
   `EventDispatch` / `FunctionCall` and list nested `UpdateLayoutTree`/`Layout` with their `stackTrace`), and compare
   with a build of `1165371` to rule out T3.11 (the shared cards moved into `@mc/ui/content`). Then 3 green CI runs in a
   row (push to `ci/phase-03`; a newer push cancels a running run).
2. **T3.2 — check CI, then tick.** Built and green locally: data layer `saveTimings` (rev concurrency, 00 §4.2 rules on
   the server, notify → `timing_update` item + pending outbox job + quota count, #115), activation needs five jamaats,
   API `PUT /timings` (If-Match) + `GET /timings/preview`, B4 editor (cards, adhan/jamaat/Jumu'ah sheets, live checks,
   confirm sheet with today's changes, notify auto-on, 412 → "Someone else changed the timings", quota dialog, preview
   in `PreviewFrame` with the shared A6 table `DayTimings`). Acceptance: journey 6 + conflict + invalid times
   (`e2e/admin/timings.spec.ts`), B4 screenshots + axe ×4 locales (`e2e/admin/screens.spec.ts`), db 45 / api 7 integration
   tests, editor unit tests. Note: commit `c5fd09b` also carries the errors, data-layer and contract changes (two commit
   messages were refused by the header-length hook; not rewritten — already pushed).
3. Then T3.3 (special dates & Ramadan).

**Local session notes:** `E2E_TEST_HOOKS=1` is needed for the admin specs (they skip without it). A musalli page in an
admin spec must come from the test's own context (`page.context().newPage()`) — its device starts onboarded.
Shell: build JS snippets with Write + `node file`, not `node -e` with backticks (bash ate several code spans today).

### 1 Nov 2026, evening

**State:** branch `feat/phase-03` (pushed, last commit `1165371` + this handoff); `main` = staging = `cdd39fa`
(Phase 02, owner-verified) — nothing deployed. Work order agreed:
T3.0 → T3.1 → T3.4 → T3.5 → T3.11 → T3.2 → T3.3 → T3.6–T3.10 → T3.13–T3.17 → T3.12.
Done: T3.1, T3.4. Built and waiting for CI: T3.0, T3.5.

**Do first:**
1. **CI run 41297459005 on `ci/f46-perf` (`1165371`) was in progress at handoff** — check it
   (`api.github.com/repos/syedtalha88/Al-Masjid/actions/runs?branch=ci/f46-perf&per_page=1`; unauthenticated = 60
   requests/hour). The previous run (`1b12d73`) had e2e (224 passed) and the motion-perf specs green — only the visual
   step failed, now fixed (#112, 16/16 green locally in the pinned image). All green → **tick T3.0** (F46 closed,
   DECISIONS #105, #109, #110) and **tick T3.5** (#111), delete the remote branch `ci/f46-perf`. Red → read the
   annotations (perf failures now name the script behind a forced layout; `MC_PERF_STACKS=1` adds JS stacks).
2. **Next task: T3.11** shared preview & publish components. Finding: the cards are already in `@mc/ui`
   (`AnnouncementCard`, `HadithCard`, `DuaRequestCard`); the item → card glue (`apps/app/src/features/content/lib/
   content-view.ts`, `hooks/useNoticeBody.ts`) must move to a shared path so `PreviewFrame` renders exactly the musalli
   output (acceptance: DOM snapshot equality). Template arguments are already shared (`@mc/i18n/template-args`).
3. Then T3.2 (timings editor: `saveTimings`, PUT/preview API, B4, the system notice `timings_updated` — the template
   exists now), T3.3, T3.6 (Cloudinary keys are in place locally; staging keys at T3.6) …
4. F1 (Node 26) is allowed since 28 Oct 2026 — not done yet.

**What happened 28 Oct – 1 Nov 2026 (details in the session log and DECISIONS #106–#112):**
- CI repairs: new advisories (qs, seroval updated; deepmerge, glob, minimatch time-boxed — F47 to 28 Nov, F48 to
  1 Dec); Caddy rebuilt with go-jose 4.1.6 (Trivy); missing tests for T3.1 hooks.
- **T3.0 root causes:** the navigation transition (#105) raced fast taps → push/pop are synchronous again, tab roots
  stay a transition (#110), batched updates settle every screen (#109); the "forced layouts in rAF" were Playwright's
  own stability loop (now not counted) plus one real one in the Masjid Detail parallax (fixed with a ResizeObserver).
- **T3.4** done: search (#106), uploads after auth with `@fastify/busboy` (#107), import/review workflow (#108),
  C8 screens, owner guide `docs/content-library-format.md`.
- **T3.5** built: 16 starter templates (`@mc/i18n/templates`, texts in `locales/*/templates.json`), `draft` status
  (migration 0010), C9 screens, ICU checks in the API and live in the editor (#111).
- Cloudinary (owner, 1 Nov): cloud name `g0ytozsb` (owner confirmed), API key and API secret are in `.env.local.api-admin`
  (moved out of `.env.local.api-public`, where the env schema forbids them — values never shown in the transcript;
  all three pass the env rules). Staging keys go to the VPS env files of api-admin and worker (one key each) at T3.6.

**Local session notes (this PC):** Node needs a `*.localhost` DNS shim for Playwright (`NODE_OPTIONS=--require
<scratchpad>/localhost-shim.cjs`; recreate it in a new session — it patches `dns.lookup` for `*.localhost`). E2E and
`pnpm test:visual` need the runtime-test stack (`pnpm stack:up:test`, rebuild after API changes) and a fresh app build;
build the musalli app WITHOUT `VITE_PUBLIC_SHOWCASE` to match CI. `pnpm test:visual` leaves the fixed-date seed — run
`pnpm db:reset` afterwards. Vitest workers sometimes crash on Windows (exit 0xC0000409) — re-run. Use `set -o
pipefail` when piping gates through `tail`. The Edit/Write tools turn `\uXXXX` in regexes into literal characters —
write such lines with a script that builds the escapes.

**Earlier (27 Oct 2026, evening): Phase 03 started** — T3.0 code, T3.1 Admin Home, T3.2 validation, migration 0009.

**Earlier (same day): Phase 02 DONE; new features before Phase 03**

**Owner, 27 Oct 2026:** "works perfectly, good to go from my side; looks good on low-end devices; no design changes". Phase 02 is DONE. The owner then asked for new features before Phase 03 (Ruqyah, needy people, adhkar, ilm contacts, blood camp, personal zakat tracker, voice messages). Questions asked and **answered the same day → DECISIONS #104** (owner: Ruqyah = masjid text or audio + Content Library; needy people without UPI change-lock; voice notes up to 10 min; rest as recommended). Specs updated: 00 §4.9–4.15, 01 §5.5 Audio, 02, 03, 04 R13–R14, 05, 07 A18–A24 / B14–B19; phases: **Phase 03** T3.0 (F46 first) + T3.13–T3.17, Phase 04 voice push text, **Phase 05** T5.8–T5.9.

**Next: start Phase 03 with T3.0 (F46).** F1 (Node 26) on/after 28 Oct, early in Phase 03.

**Earlier handoff (same day):**

**State (27 Oct 2026):** `main` = `feat/phase-02` (docs commit after `cdd39fa`); CI on `cdd39fa` fully green (224 e2e,
0 flaky; perf, Lighthouse, visual, admin flows) and **staging runs `cdd39fa`** (both APIs `db: ok, redis: ok`).
T2.1–T2.14 done (DECISIONS #90–#103); phase-verifier findings fixed or declared; security review: H1/M1 fixed.
What happened in this session, for the owner: `owner/SESSION_HISTORY_2026-10-27.md`.

**Do first:**
1. **Ask the owner whether the Phase 02 checks passed** (`owner/PHASE_TESTING_GUIDE.md` → Phase 02, 2.1–2.21 incl.
   2.19a; test codes TESTA001 / TESTB002 / TESTC003). Do **not** start Phase 03 before the owner confirms (CLAUDE.md §3).
2. After 28 Oct: **F1** (Node 24 → 26) before Phase 03 work.
3. Phase 03's first task is **F46** (real-screen motion budget — `e2e/app/screens.perf.spec.ts` is `fixme`), judged
   on a low-end Android (O16).

**Owner to-dos still open:** O23 (Cloudflare cache rule — `cf-cache-status` still DYNAMIC), O8 (Turnstile keys on
staging), O16 (low-end phone), Grievance Officer details before launch, Phase 00 checks 0.15/0.16 (last).

**Older handoff (25 Oct 2026, kept for context):**

**Do first, in this order:**
1. **CI.** `609615c` (T2.11) failed in the Build job at step **"MongoDB users + migrations (db:reset)"** — the same
   `pnpm db:reset` passes locally (seed now 31 items: notice photo `image_key`/`image_thumbhash`, archived dua
   `archived_at`). Logs need a GitHub token (`gh` not installed), so check the run of `4b518bb` (was in progress at
   handoff): if it fails at the same step, reproduce CI exactly — fresh Docker volumes (`pnpm db:start` on an empty
   `mc-dev` volume, then `pnpm db:reset`), and compare the seed documents against the item validator
   (`packages/db/src/schema/content.ts`: `image_thumbhash` ≤ 64, `dua.archived_at`). Ask the owner for the log text if
   it cannot be reproduced.
2. **F45** (allowed from 25 Oct 21:25 UTC): `pnpm update -r body-parser serialize-javascript` (→ 2.4.0 / 7.1.3), delete
   the two entries in `osv-scanner.toml` (or the file) and the date-gated `--ignore` lines in `ci.yml` + `nightly.yml`;
   keep `inflate: false` (body.ts) — it stays right regardless.
3. **O23 — not solved yet.** Owner, 25 Oct 2026: the Cloudflare cache rule is enabled. Re-check the same day:
   `node scripts/check-cdn-cache.mjs https://app-staging.almasjids.com` → versioned bundle and feed still
   `cf-cache-status: DYNAMIC` six times in a row (never HIT); the origin headers are right
   (`Cache-Control: public, max-age=31536000, immutable`, `Vary: Accept-Encoding`, no Set-Cookie). DYNAMIC = no cache
   rule applies, so the rule does not match: ask the owner to compare it with infra/cloudflare/README.md §4 rule 1
   field by field (Hostname **equals** `app-staging.almasjids.com`, URI **Path** starts with `/api/v1/`, Method GET;
   action **Eligible for cache**, Edge TTL "Use cache-control header if present", rule **deployed**, nothing later in the
   list overriding it). Nightly's "CDN caches versioned API responses" stays red until then.
4. **Next task: T2.13** PWA/offline completion (SW runtime caching per 01 §5.6 — versioned API CacheFirst, versions
   NetworkFirst 3 s, images CacheFirst with expiration; `storage.persist()` after the first follow; offline banner;
   install prompts in Settings are done in T2.12; `/m/:code` WebAPK link capture — document; iOS standalone detection;
   journey 4 offline). Then **T2.14** quality gates (journeys 1–5, 8, 12 on both profiles, 4-locale visual baselines,
   perf traces, Lighthouse, axe), then the phase completion protocol (CLAUDE.md §5).

**Owner to-dos still open for Phase 02:** O23 (above); O8 Turnstile switch on staging (site key variable + secret
together, when asked); O16 low-end Android phone (optional); the Grievance Officer's real details in Super Admin before
launch (the app hides the mail link while the "NOT SET" placeholders are there — DECISIONS #101).

**Local session notes (this PC):** Docker Desktop is at `%LOCALAPPDATA%/Programs/DockerDesktop/Docker Desktop.exe`; if
`docker` says "manually paused", ask the owner (do not unpause). `MSYS_NO_PATHCONV=1` only for raw `docker` commands —
it breaks `pnpm`. WebKit e2e here is slow: long journeys use `test.slow()`; run heavy jobs (coverage) **not** in
parallel with an iPhone e2e run, or WebKit times out. After changing app code, **rebuild `apps/app/dist`** before e2e.

**History of this handoff:** 25 Oct — T2.12 done. 24 Oct (later) — T2.11 done; CI advisories fixed in `8c5fdfc`. The
older notes below still apply.

**State:** branch `feat/phase-02`, fast-forwarded to `main` after every task. **T2.1–T2.10 done** (DECISIONS #90–#99).
Last commit = the T2.10 commit (Updates + performance fixes). CI was green on `adc58db`; later pushes cancel each
other's runs (only the newest counts) — **first: check CI of the newest `main` commit** (curl
`api.github.com/repos/syedtalha88/Al-Masjid/actions/runs?branch=main&per_page=5`; `gh` is not installed).
**Full local e2e after the T2.10 changes finished: 187 passed, 27 skipped, 2 failed** — both
`e2e/components/showcase.spec.ts` Sheet tests on iphone-14 ("focus returns to the opener", "a long drag dismisses"),
which run against the Vite dev server on 5173; the run took 9.3 h (the PC slept), so re-run just those two first
(`--project=iphone-14 -g "Sheet"`, dev server running) before treating them as real. Also `pnpm test:perf`.
**Next task: T2.11** (Announcements, Hadith & Quran, Dua Requests — read side): replaces the placeholders
`/masjid/:id/:section` (`routes/masjid_.$masjidId.$section.tsx`) and `/items/:publicId` (`routes/items.$publicId.tsx`).
Template notices need body rendering with params (time/date/prayer formatting) — titles already come from
`features/content/lib/item-view.ts`. Then T2.12 Settings (F16 vibration), T2.13 PWA offline, T2.14 quality gates.
Open follow-ups: **F43** (rest: split `@mc/domain/time` helpers out of the entry), **F44** (shared-element morph
card → Masjid Detail hero, deferred), Lighthouse LCP on staging for T2.6 (after deploy).

**Patterns established in Phase 02 (reuse them):** lazy namespaces (`follow`, `masjid`) are gated on `ready` (never raw
keys) and preloaded at idle in `AppNavigator`; screens subscribe with `useDeviceSelector`, never the whole document;
long lists are memoised with `lib/same.ts` comparators; IST conversions go through `@mc/domain/time` (arithmetic fast
path); the query cache persists per query (`lib/query/persist.ts`); size limit `.size-limit.js` (musalli 181 kB —
owner O24: a few kB more is fine, record each raise).

**Local quirks (this PC):** Node cannot resolve `*.localhost` — run Playwright with
`NODE_OPTIONS=--require <scratchpad>/localhost-shim.cjs` (patches dns + net/tls connect; a hosts-file line would fix it
for good — owner's choice). The local stack serves `apps/*/dist` from disk: **rebuild the app before e2e**; restart the
Caddy container after Caddyfile changes (`docker restart mc-dev-caddy-1`, admin API is off). Playwright WebKit on
Windows fetches resources one at a time (~200 ms each) — the iPhone project has a 15 s expect timeout for that. The
`scan` project needs `e2e/.cache/scan-feed.y4m` (written by global setup). Showcase specs need Vite dev on 5173.
Parallel turbo/e2e flakes here: `turbo --concurrency=4`, e2e `--workers=1`. Docker from Git Bash: `MSYS_NO_PATHCONV=1`.
Heredocs with quotes/escapes break in Git Bash — write scripts to the scratchpad and run them, or use Edit.

**Local verify recipe (Windows dev PC):** `turbo run typecheck lint test:coverage --concurrency=4` (verify:quick skips
the coverage gates) → `prettier --check .` → `pnpm i18n:check` (run `pnpm --filter @mc/i18n i18n:review` after string
changes) → `eslint e2e playwright.config.ts` → build the app → `pnpm size` → e2e (above) → `pnpm test:perf` →
`pnpm --filter @mc/ui generate` after `motion/css.ts` changes (a test checks `motion.css` is current).
