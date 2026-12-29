# Performance and motion pass (T9.3)

23 Dec 2026, on the development PC, with the production build in the local production-like stack (`pnpm stack:up:test`). Decisions: [#236](../DECISIONS.md).

## Result

The start of both apps is lighter and nothing jumps any more. On this PC almost every budget is met. Two results are too close to their limit to call them safe: the musalli app's first load on a cold start, and the
animation that opens a masjid. A real cheap phone has not been measured yet (O96).

## Budgets (01 §9)

"Before" is commit `a650054c`, "now" is the code of this task. Lighthouse numbers are the median of three loads with its slow phone and "Slow 4G"; each line under "now" is a run of its own.

| Budget | Before | Now | How | Result |
| --- | --- | --- | --- | --- |
| Initial JS, musalli app ≤ 170 kB (CI limit 190) | 195.6 kB | 188.1 kB | `pnpm size` | Over the 170 of 01 §9, inside the recorded limit (#92 to #236) |
| Initial JS, admin app ≤ 220 kB (CI limit 204) | 233.6 kB | 201.4 kB | `pnpm size` | **Met** |
| Lazy file ≤ 60 kB | – | largest 32.5 kB | `pnpm size` | **Met** |
| Initial CSS ≤ 25 kB | 13.0 / 13.5 kB | same | `pnpm size` | **Met** |
| Fonts on first load, per language | – | inside all limits | `e2e/smoke/fonts.spec.ts` | **Met** |
| LCP cold ≤ 2.5 s, musalli app | 2,925 ms | 2,627 · 2,421 · 2,409 ms | `pnpm lhci` | **Met in two of three runs**, see "Small margin" |
| LCP cold ≤ 2.5 s, admin app | 2,542 ms | 2,277 · 2,268 · 2,272 ms | `pnpm lhci` | **Met** |
| LCP warm ≤ 1.0 s, musalli app | 468 ms | 389 · 702 · 319 ms | `pnpm lhci` | **Met** |
| LCP warm ≤ 1.0 s, admin app | 1,127 ms | 1,019 · 1,004 · 953 ms | `pnpm lhci` | **At the limit:** met once, twice inside the 100 ms tolerance (#136, #207) |
| INP ≤ 200 ms | not measured | at most 200 ms in 9 runs of the last build; the slowest tap of the 15 runs before took 80 to 184 ms | `e2e/**/inp.perf.spec.ts`, 4× CPU | **Met** |
| CLS ≤ 0.05 | 0 / 0.024 in one run | 0 | `pnpm lhci` | **Met** |
| Lighthouse Performance ≥ 90, cold | 87 / 95 | 93 to 96 / 97 | `pnpm lhci` | **Met** (warm, musalli app: 89 to 94, inside the 2 points of #142) |
| Accessibility ≥ 95, Best Practices ≥ 95 | 98 / 100, 100 / 96 | same | `pnpm lhci` | **Met** |
| No task over 50 ms while something moves | not kept | quiet PC: 47 to 48 ms opening a masjid, 30 to 33 ms tabs, 39 ms or less elsewhere. Busy PC: 65 to 120 ms | `pnpm test:perf`, 4× CPU | **At the limit** for opening a masjid, met for the rest; see "Opening a masjid" |
| 60 fps while something moves | not kept | quiet PC: 4.1 to 4.5 % of frames dropped opening a masjid, 2.7 % or less elsewhere | the same traces | Inside the limits of the specs, **not proven on a phone** |
| API p95 ≤ 150 ms | – | 39 ms | [T9.2](LOAD_T9.2.md) | **Met** on this PC |

## What was wrong, and what was done

1. **Too many files at the start.** The musalli app started with 14 files and the admin app with 23. Now it is three each (`packages/ui/src/vite/chunks.ts`). All requests of a cold start: 109 → 76 and 38 → 17.
2. **Code nobody uses at the start.** The admin app carried contracts, the invite, the registration and the e-mail login in its first load. They now load when needed.
3. **F79.** On a first launch, five screens loaded before the first onboarding page was drawn. Now they load after it, one at a time, when the browser is idle.
4. **Jumps.** The shift of 0.04 to 0.06 seen on staging most likely was not the fonts. An incident banner that arrives after Home pushed it down by 0.044 (English) and 0.059 (Urdu) here; the numbers match, but it
   was not checked on staging. With fonts one second late, the musalli app shifts by 0.002 at most. The banner now fades in and Home glides down: 0.01 at most. The login buttons of the admin app that
   arrived late (0.023 to 0.034) now come with the screen: 0.007 at most.

## Small margin

The first of the three last Lighthouse runs missed the musalli app's cold LCP by 127 ms. Other programs then used 28 to 79 % of this PC; the blocking time in that run was three times as long as in the others. The next two
runs of the same build passed. So the budget is met with a margin of about 80 to 90 ms, and a busy machine uses that up. CI allows 100 ms on top (#136); that is not new.

## Staging, before and after #268 (30 Dec 2026)

#268 names the files of the first visit in `/boot.js`, so that they load in one wave. LCP on staging, median, by the same GitHub nightly job:

| | Before: e9b165b6 (27, 28, 29 Dec) | After: 47f13253 (30 Dec) | Budget |
| --- | --- | --- | --- |
| Musalli app, first visit | 3,333 · 3,559 · 3,384 ms | 3,392 ms | 2,500 ms |
| Admin app, first visit | 3,261 · 6,907 · 3,251 ms | 3,158 ms | 2,500 ms |
| Musalli app, again | 964 · 1,048 · 1,048 ms | 1,372 ms | 1,000 ms |
| Admin app, again | 1,330 · 1,412 · 1,361 ms | 1,312 ms | 1,000 ms |

**No gain can be measured, and the first visit on staging stays over the budget.** From the development PC the same day: 3,447 and 3,193 ms (first visit, five runs), 1,173 and 1,314 ms (again). The change is active on staging (34 files named).
The local stack meets the budget (2,500 and 2,404 ms in CI): there the server answers in about 10 ms, on staging in 150 to 600 ms. These are Lighthouse's calculated values for a slow phone on slow 4G; what the browser really
needed on this PC's connection was 1.0 to 2.3 s. The next step is the real cheap phone (O96); it decides whether more work here is worth it (F42).

## Opening a masjid

This animation is no faster than before. Its longest task needs 47 to 48 ms of the allowed 50 when the PC is quiet; the spec fails above 65 ms or 8 % dropped frames. In the evening's last full round of the motion and INP specs 28 of 30 passed:
one opening of a masjid and one tab switch failed. A repeat failed 7 of 20 times. To see whether this task had caused it, three builds were tested in turns, 16 times each, while other programs used 15 to 60 % of the PC:

| Passed | Before this task | Before the banner change | Now |
| --- | --- | --- | --- |
| Open a masjid, swipe back | 9 of 16 | 10 of 16 | 8 of 16 |
| Tab switches | 13 of 16 | 13 of 16 | 14 of 16 |

So the change did not make it worse, and did not repair it either. Whether a cheap phone stutters there is a question for the trace (O96). The work on it is **F98**.

## Lite motion (08 §6)

`e2e/app/lite-motion.spec.ts` pretends to be different phones:

| Phone | Expected | Result |
| --- | --- | --- |
| 4 cores, 2 GB | lite | **passes** |
| 4 cores, memory unknown | lite | **passes** |
| 4 cores, 4 GB | full | **passes** |
| 8 cores, 2 GB | full | **passes** |
| Fast phone that drops frames | lite until the app is loaded again | **passes** |

Two gaps were found and closed: dropped frames were not counted while a sheet moves, and the masjid photo still grew when the page was pulled down in lite motion.
Two motions 08 describes are not built, so nothing about them could be checked: the morphs between screens (F44, F71) and the staggered lists (**F97**, new).

## What only a real phone can show

A PC with a slowed-down processor is not a cheap phone: its graphics chip, memory and heat are different. Open until the owner's trace (**O96**): real frame rate, whether a phone of about ₹8,000 chooses lite motion by
itself, and INP with a finger.

## Checks

- `pnpm verify:quick`, `pnpm test:coverage` (one package at a time), `pnpm size`, `pnpm check:dist`, `pnpm scan:bundles`: pass.
- Playwright on `pixel-7`, one worker, the 114 tests of the changed screens (login, registration, onboarding, Home, masjid, offline, fonts, Tab key; Home, fonts and the Tab key also in Urdu): 113 pass, 1 skipped, 0 failed.
- `pnpm lhci`: two of three runs pass. `pnpm test:perf`: 28 of 30, see "Opening a masjid".
- **Not run:** the rest of the end-to-end tests (stopped after 15 tests for lack of time; one failed because of old test logins in the local database and passes now), the picture comparison
  (`pnpm test:visual`), and iPhone (`iphone-14`). CI runs them.
