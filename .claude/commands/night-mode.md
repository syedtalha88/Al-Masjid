---
description: Night mode — work non-stop with one fresh helper agent per task, park owner items, auto-resume after usage-limit resets
argument-hint: [usage reset time from /usage, e.g. 02:40 — optional] | continue | off
---

**Night mode** for Masjid Connect. Argument: `$ARGUMENTS`.

**How it works (DECISIONS #216):** this chat is only the **coordinator**. Every task is done by a **fresh helper
agent** (a new, empty context), so the cost of a task does not grow as the night goes on. The coordinator picks the
task, writes the brief, waits, **checks the result itself**, and moves on. All state lives in the repo files, never
only in this chat.

If the argument is `off`: see §6. Otherwise:

## 1. Start-up (once per chat; `continue` = a timer fired)

1. **Timers** (CronCreate, local time). If CronList already shows the night-mode jobs, skip this step; re-create any
   that are gone.
   - **Backstop** (recurring, every 30 min at off-minutes, e.g. `13,43 * * * *`). Use this short prompt, **not**
     `/night-mode continue` (which would paste this whole file into the chat each time): "Night-mode backstop. If a
     helper agent is still running, reply 'helper running' and end the turn. Otherwise carry on the loop in
     .claude/commands/night-mode.md §2 from the START HERE block in docs/PROGRESS.md."
     It also fires while a helper runs (the chat counts as idle then), so the first check matters. After a usage-limit
     pause it restarts work within 30 minutes, also when the reset time is unknown.
   - **Optional, if the owner gave a reset time:** one-shot at that time + 2 min, and one at +5 h (`recurring: false`)
     → `/night-mode continue`. Do **not** ask for the time if it wasn't given; the backstop is enough.
   Tell the owner the next-run times CronCreate returns, in one line.
2. **Owner prerequisites** (say once, in one line, only at the first start): VS Code stays open, and the PC must not
   sleep (Windows: Settings → System → Power → "When plugged in, put my device to sleep after: Never").
3. Read only the **START HERE** block at the top of `docs/PROGRESS.md` (it ends at the line `## Older hand-offs`).
   Don't read the phase file or big docs here; the helper does that.

## 2. The loop (repeat until the owner says stop)

For each round:

1. **Pre-flight** (cheap, in this chat): `git status --short` and `git log -1 --oneline`. If the tree has changes
   other than the owner's `.claude/settings.json`, a helper was cut off: the helper's recovery step handles it (§3, step 1).
2. **Pick the work.** Take the "NEXT" item of the START HERE block, plus the unchecked tasks after it
   (`grep -n "\- \[ \]"` on the checklist, not a full read). Then decide the **batch size**:
   - **One task per helper** for anything real: a new feature, anything that touches auth, the policy layer / DB users
     / views, uploads, UPI / money, push, moderation, or infra (Docker, Caddy, CI, Cloudflare). These are the
     **sensitive** tasks.
   - **A batch of 2–4 small tasks** in one helper when each is small (a docs, i18n, copy or one-file fix) and they sit
     in the same area. That way the helper's start-up reading is paid once, not 4 times.
3. **Start one helper:** Agent tool, `subagent_type: "general-purpose"`, with the brief from §3. **Never** use
   `fork`: a fork copies this whole chat, which is exactly the cost night mode avoids. Put in the brief the exact
   task ids, the phase file, and the doc sections to read (e.g. "`docs/04_SECURITY.md` §Uploads"), so the helper does
   not read whole docs it doesn't need.
4. **While the helper runs:** only one helper at a time (two would clash over files, commits and the local DB). Don't
   start a second one. You may prepare the next round's brief with cheap reads (grep the checklist), nothing more.
   Wait for the completion notification; never poll.
5. **Check the result yourself (§4).** Don't trust the report alone.
6. **Log one line** in the chat: `T9.8 ✓ abc1234 · checks green` (or `✗ …` with what happens next). No recaps.
7. **Push** with the §4.2 rule from CLAUDE.md: one push per batch, because every push restarts the ~55-minute CI. Push
   after about every 3 finished rounds or 2 hours, and always at `off` or a checkpoint. Local commits are already safe
   on disk between pushes. Pushing `main` redeploys staging, so push only green, checked work.
8. Next round.

**When a helper fails or reports PARTIAL/BLOCKED:** start a new helper with a brief about only that problem (the
failing test, the mismatch from §4, the log path). After 2 failed attempts at the same task, park it (§5), write why in
the START HERE block, and move to the next task.

## 3. The helper brief

Don't paste it. Send the helper: "Read `.claude/commands/night-mode.md` §3 and follow the brief there exactly", then the
values: task(s), branch, phase file, doc sections, scratchpad path, the exact commit trailer, and any task-specific hints.

```
You are doing ONE round of night mode on Masjid Connect (repo: c:\AL Masjid). You start with no context, and that is
on purpose: the repo files are the whole state. The owner is asleep, so you cannot ask anyone anything.

Task(s): <T-ids + one-line titles>. Branch: <branch>. Phase file: <docs/phases/…>.
Read only: CLAUDE.md (if it is not already in your context: §2, §4, §6, §9 are binding); the top of
docs/PROGRESS.md (up to the line "## Older hand-offs"); the task(s) in the phase file; <doc sections>.
DECISIONS.md is 4,000+ lines: grep for an entry, never read the whole file.

1. RECOVERY FIRST: run `git status --short`. Changes other than .claude/settings.json (the owner's file, never touch
   or commit it) come from a helper that was cut off. Read the "In progress" line. If the work can be made green
   quickly, finish it. Otherwise `git stash push -m "night-mode: interrupted <task>" -- <those files>`, note the stash
   in the START HERE block, and start the task fresh. Never `git reset --hard`, never `git checkout .`.
2. Before editing, write "In progress: <task ids> — <files you expect to touch>" in the START HERE block (no commit).
3. Do the task(s) exactly by CLAUDE.md §4: plan, check the current docs of third-party APIs, test-first for logic,
   implement, then run every §4.2 gate step that applies, EXCEPT pushing (the coordinator pushes). Night mode changes the
   pace, never the quality.
4. Logs to files: redirect every test/lint/build/e2e output to
   <scratchpad>/night/<task>-<check>.log and read only the summary and failure lines (grep "Tests|FAIL|error|✓|✗").
   Run long jobs in the background. Read files narrowly (grep first, then line ranges).
5. For a wide search across many files, use an Explore agent and keep only its conclusion.
6. Needs the owner (decision, credential, account, phone test, review)? Don't wait: add it to
   owner/MY_PENDING_TASKS.md (setup → group A, checks → the later pass), an OPEN entry in docs/DECISIONS.md if it is a
   design choice, and one line in the START HERE "Needs you (night mode)" list. Then do the parts that aren't blocked.
7. NEVER at night: SSH / server / Atlas / Cloudflare actions, deleting or rewriting more than ~200 lines of verified
   code, anything that weakens security / privacy / legal posture, new paid services, pushing. Park these as in 6.
8. Finish: tick the task in docs/PROGRESS.md and update the START HERE block:
   - replace the "In progress" line with "Done tonight: <task> <hash>" (keep the list);
   - "NEXT": the exact next task, and the file / function to start from;
   - "Notes for the next helper": anything you learned that is not in the code: stack state (rebuilt? DB reset?),
     a flaky test, a gotcha, a command that needs a special flag. Delete notes that are no longer true.
   Commit by Conventional Commits (one logical change per commit, subject < 72 chars, the session's attribution
   trailer), then `git log -1 --oneline` to confirm each commit landed (a lefthook rejection is easy to miss).
   End with a clean tree (except .claude/settings.json).

Your final reply is read by the coordinator, not a person. At most 8 lines, exactly this shape:
STATUS: DONE | PARTIAL | BLOCKED — <one line why, if not DONE>
TASKS: <ids>
COMMITS: <hash subject>, …
CHECKS: <command> → <pass/fail, counts> (<log path>), …
SENSITIVE: yes/no — <areas touched: auth, policy, upload, UPI, push, moderation, infra>
PARKED: <O-numbers / DECISIONS #>, or none
NEXT: <task id>
Report what actually happened. If a check was skipped or failed, say so.
```

## 4. Checking each helper (in this chat; keeps the "confident summary" problem out)

After every helper, before the next round:

1. **Commits landed:** `git log --oneline -n <k>` shows the reported hashes; `git status --short` is clean except
   `.claude/settings.json`.
2. **Checks really passed:** one grep over the reported log files for the summary lines
   (`grep -hE "Tests|FAIL|error|passed|failed" <logs> | tail -20`). A missing log = the check didn't run → treat as not
   run. Compare with what §4.2 requires for the files changed (`git diff --stat <before>..HEAD`): e.g. a `packages/db`
   change needs a `db:test` log, a UI change an e2e log, changed strings an `i18n:check` log.
3. **State saved:** `git diff --stat <before>..HEAD -- docs/PROGRESS.md` is not empty (task ticked, START HERE updated).
4. **Sensitive task?** (SENSITIVE: yes, or the diff touches those areas.) Run the `security-reviewer` agent on
   `git diff <before>..HEAD`. HIGH/MEDIUM findings → a fix helper before anything else. LOW → noted in the START HERE
   block.
5. Anything missing or failing → a fix helper with exactly that gap (§2, "When a helper fails").

## 5. Owner items

Anything that needs the owner is parked, never waited for: `owner/MY_PENDING_TASKS.md`, an OPEN DECISIONS entry for
design choices, and a line in the START HERE "Needs you (night mode)" list. Then the work goes on with what isn't
blocked.

## 6. Keeping this chat small, and stopping

- This chat holds only: the START HERE block, short pre-flight output, helper reports (≤ 8 lines), check greps, and
  one status line per round. Never read big docs, full logs or source files here; a helper does that.
- The automatic context summary is harmless here: everything needed is in the files. Never rely on something said
  only earlier in the chat.
- Every ~20 rounds, or at the end of each night, the coordinator makes sure the START HERE block is complete. The
  owner starts the next night in a **new chat** with `/night-mode`.
- **`off`, or the owner is back:** let the running helper finish (or, if the owner wants to stop now, write the
  "In progress" state into the START HERE block). Then CronList → CronDelete every night-mode job, push (one push), and
  give one summary: the rounds done (task, commit, checks), anything parked or failed twice, and the
  "Needs you" list with task / O-numbers.
