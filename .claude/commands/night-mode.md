---
description: Night mode — work non-stop, park owner items, auto-resume after usage-limit resets, keep context lean
argument-hint: <usage reset time from /usage, e.g. 02:40> (optional "off" to stop)
---

**Night mode** for Masjid Connect. Argument: `$ARGUMENTS`.

If the argument is `off`: CronList → CronDelete every night-mode job, write the hand-off (step 4 of "Working"), give
the owner the "Needs you" list, and stop. Otherwise:

## 1. Start-up (once)

1. **Reset timers.** Claude can't read the usage limit itself — the owner passes the reset time shown by `/usage` (or
   the "limit reached · resets …" line) as the argument. If no time was given, ask once in one line, and meanwhile go
   on working (the backstop below still covers it). Then, with CronCreate (one-shot, `recurring: false`, local time;
   use the exact minute + 2):
   - **Reset 1** = the given time → prompt `/night-mode continue`.
   - **Reset 2** = Reset 1 + 5 h (the next 5-hour window starts with the first message after Reset 1) → same prompt.
   - **Backstop** (recurring, every hour at an off-minute such as `17 * * * *`) → prompt `/night-mode continue`.
     Jobs only fire when the session is idle, so the backstop does nothing while Claude is working; it only restarts
     work after a limit pause or an unexpected stop. It also covers a weekly limit whose reset time is unknown.
   Tell the owner the actual next-run times CronCreate returns. Jobs live only in this session: VS Code must stay
   open and the PC awake (no sleep) all night.
2. Read the newest "▶ Next session — start here" block in `docs/PROGRESS.md` and continue from it. (An argument of
   `continue` means a timer fired: skip step 1 if CronList shows the jobs; re-create any that are gone.)

## 2. Working (repeat until the owner says stop)

1. **Never stop.** Finish a task or sub-task → commit → immediately take the next one (order in PROGRESS / the phase
   file). Never end a turn to wait for the owner. Quality rules are unchanged: CLAUDE.md §4 per task, every test,
   typecheck, lint, review gate and Definition of Done exactly as in the day. Night mode changes *pace*, never *quality*.
2. **Anything that needs the owner** (decision, credential, account, server/Atlas/Cloudflare action, review, test on a
   phone): do not ask and wait. Write it to `owner/MY_PENDING_TASKS.md` (setup → group A, checks → later pass), and if
   it is a design choice, an `OPEN` entry in `docs/DECISIONS.md` with options + recommendation. Also add one line to the
   "Needs you (night mode)" list in the PROGRESS start-here block. Then switch to work that isn't blocked by it.
3. **Never do at night without the owner:** SSH / server / Atlas / Cloudflare actions, deleting or rewriting > ~200
   lines of verified code, anything weakening security / privacy / legal posture, new paid services. Park them (2).
4. **Checkpoint after every task:** tick PROGRESS, update the start-here block (state, next task, Needs-you list),
   commit + push the branch. This file-based state is what makes a resume (or a context summary) lose nothing.

## 3. Keeping the context lean (same quality, fewer tokens)

- **Files, not memory.** All state lives in PROGRESS / DECISIONS / MY_PENDING_TASKS, so the automatic context summary
  can drop old detail safely. Never rely on something said only earlier in the chat.
- **Logs to files, grep the result.** Builds, tests, scans, lint → redirect to the scratchpad, then read only the
  summary and failures (`Tests`, `FAIL`, `error`). Never print full logs.
- **Read narrowly.** Grep first, then read only the needed line ranges; don't re-read big docs (DECISIONS is 3,500+
  lines) — grep the entry. Don't re-read a file just edited.
- **Delegate wide searches** (many files, "where is X used") to an Explore agent and keep only its conclusion. Don't
  delegate the actual implementation or the final verification — those stay in this chat.
- **Long runs in the background** (`run_in_background`) and work on the next independent step meanwhile; no polling.
- **Short messages.** Between tool calls at most one line of status; no long recaps until the owner is back.
- **When the owner is back** (or says `/night-mode off`): one summary — done tasks with commits, then the
  "Needs you" list (decisions, setup items, checks), each with its task id.
