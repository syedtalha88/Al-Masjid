# Retrospective — post-demo fixes, 20–21 Dec 2026

The owner's 7 post-demo issues took a whole day and a large token budget. This report covers where the time went, which
of it was avoidable, and the rules that now prevent it (CLAUDE.md §4.1–§4.4).

## What was delivered

DECISIONS #210–#214 (photos and voice through the service worker, map short links, unread count, untitled voice notes and
voice-only hadith / ayah, library search plus a small library). #215 (adhkar source) is OPEN with the owner (O73). Staging
runs `b2a6469`.

## Where the time went

| # | Loss | Cost | Avoidable? | Root cause |
|---|---|---|---|---|
| 1 | Built and ran a download of the **whole Quran + every hadith** (~11,000 sequential requests). The owner then asked for 30–50 entries. | ~2.5 h of fetching, plus code and tests for a 9,000-entry library | **Yes** | "The library is too little" was read as "as big as possible". The size was never confirmed, and the cost was never estimated before starting. The script printed no progress, so its length was unknown until it was too late. |
| 2 | CI run 1 red: **domain coverage below 100%** (new map-link code). | 1 CI cycle (~55 min) | **Yes** | Only `pnpm verify:quick` ran before the push, and it does not check coverage. `pnpm test:coverage` would have caught it in 3 minutes. |
| 3 | CI run 3 red: the **e2e voice-recording spec** still filled the voice-note title field that #213 removed. | 1 CI cycle | **Yes** | A UI field was removed without searching `e2e/` for its label. Affected specs were not run locally. |
| 4 | CI run 2 cancelled: the **Playwright browser download hung** for 56 minutes and hit the 60-minute job limit. | 1 CI cycle | Partly | A GitHub runner / download hang. The job also had only 6 minutes of headroom (a green run took 54 minutes). Fixed: 3 tries of 10 minutes each, job limit 75 minutes. |
| 5 | CI run 4 red: **Lighthouse LCP 2,730 ms > 2,500 ms** on app code identical to a passing run. | 1 CI cycle, plus a docs commit to restart CI | Partly | Runner noise. Without the `gh` CLI the failed job could not be re-run, so a commit was needed to start a new run. |
| 6 | **Watching CI and the deploy** was expensive. | ~20 tool calls of 10-minute waits; GitHub API rate limit hit | **Yes** | No `gh` CLI. A header-based deploy check gave one false positive. The health endpoint's `version` field, which names the deployed commit exactly, was found only at the end. |
| 7 | Five pushes, one per fix. | Each push restarted or cancelled CI | **Yes** | No rule to push one batch once everything passes locally. |
| 8 | Small local detours. | Minutes each | Yes | A stale Vitest coverage lock; a `find` run from the repo root after a failed `cd`; `test:int` run in parallel across packages, which times out locally; `#213` in comments flagged as a hex colour. |
| 9 | The context ran out mid-task (7 issues in one session) and had to be summarized. | Re-reading files | Partly | Large batch. It was mitigated by one commit per issue and the PROGRESS block. |

**Avoidable total:** about 2.5 hours of fetching plus 3 CI cycles (about 3 hours) of the ~5.5 CI hours.

## What went right (keep doing)

- The root cause of the blurry photos and silent voice notes (#210) was confirmed on staging before anything changed. The service worker's `connect-src` lacked the media origin.
- Test-first on domain logic caught real bugs before push: the reference "bare" flag, and a broken `%` escape that crashed the map-link parser.
- Risks were checked before writing to the database: MongoDB PCRE syntax, collation versus index use, the 60-second transaction limit (the import is now chunked), and the retire step skipping entries in use.
- One logical commit per issue, a DECISIONS entry for each, and the owner's pending list kept up to date.

## Process changes

Binding rules are in **CLAUDE.md §4.1–§4.4**:
- Confirm the size and scope of ambiguous requests, and estimate long jobs, before building.
- A fixed pre-push gate: coverage, i18n, OpenAPI, db and integration tests, and an e2e search for changed labels.
- One push per batch.
- CI and deploy watching through `gh` and the health `version` field.
- Tool hygiene.

New owner setup item **O75**: install and sign in to the GitHub CLI on this PC.
