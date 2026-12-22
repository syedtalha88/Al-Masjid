---
description: Checkpoint and stop — finish the current task, save all state to the repo files, push, so a new chat resumes exactly here
argument-hint: [optional note from the owner, e.g. "stop for today"]
---

**Checkpoint** for Masjid Connect. Owner note: $ARGUMENTS

The goal: a brand-new chat that reads `CLAUDE.md` and `docs/PROGRESS.md` must be able to continue **exactly** where
this one stops, with nothing living only in this conversation.

## 1. Close the current task (do not start a new one)

- If a task is in progress, finish it to its Definition of Done (CLAUDE.md §9): tests written and green, typecheck,
  lint, prettier, i18n check, docs. If it cannot be finished soon, stop at the last green point instead: commit what
  is green, and write down precisely what is left (files, next step, failing test if any).
- Never leave a half-edited file uncommitted. Either finish it, or commit it as WIP only if it is green, or revert
  your own unfinished change. Never touch the owner's own uncommitted files (for example `.claude/settings.json`).

## 2. Save every piece of state to the files

- **`docs/PROGRESS.md`**: tick the finished tasks. Put a new block at the top of the start-here area, titled
  `## ▶ CHECKPOINT <date, time IST> — START HERE (newest; the blocks below are older history)`, with:
  - **State**: branch, last commit(s), pushed or not, clean tree or not.
  - **Done since the last checkpoint**: each task with its commit hash.
  - **Last checks**: what ran, with results (verify:quick, db:test, int tests, e2e, i18n).
  - **Local environment notes**: for example a DB reset or a rebuilt stack.
  - **NEXT**: the exact next task, its plan, and the file paths / functions to start from.
  - **Needs you**: the owner's open items, with their O-numbers.
  - Update the phase status table row too.
  - **Keep the top small** (DECISIONS #216): every new session and night-mode helper reads it. Keep only the newest
    START HERE block and at most 2 recent blocks above `## Older hand-offs`; move older blocks, unchanged, to the top of
    the newest file in `docs/progress-archive/` (start a new file when it passes ~1,500 lines).
- **`docs/DECISIONS.md`**: every non-obvious choice made in the session (ACCEPTED, or OPEN with options and a
  recommendation).
- **`owner/MY_PENDING_TASKS.md`**: every owner action, in the right section (before / after the demo, setup / checks).
- **Plan or phase file**: a status line under the current item when one exists (for example
  `docs/plans/DEMO_READINESS.md`).
- **Memory**: save only new standing preferences or rules from the owner (not task state; that belongs in the repo).

## 3. Close running things

- Stop **only** the background jobs, dev servers and monitors that you started this session.
- Delete the session's cron jobs (CronList → CronDelete), for example the night-mode backstop, so nothing resumes
  work after the owner said stop.
- Leave the local Docker stack running unless the owner asks otherwise.

## 4. Commit and push

- `git status`: stage only your own files. Write a Conventional Commit, for example
  `docs: checkpoint — <what is next>`, with the session's attribution trailer.
- Push the current branch. Never force-push, and never push to `main` unless that is already the agreed flow.

## 5. Report and stop

Give the owner a short reply with:
- what was done (commits);
- where the next chat starts (one line: "next: …");
- the "Needs you" list;
- what was stopped (cron jobs, background jobs).

Then **stop**. Do not start the next task.
