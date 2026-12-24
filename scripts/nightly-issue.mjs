// Last job of .github/workflows/nightly.yml: makes a red nightly run visible as one GitHub issue, assigned to the owner
// (GitHub mails the assignee about every new comment). Red: the issue is opened, or gets a comment for every further red
// night. Green: it gets a last comment and is closed. Uses only the `gh` CLI of the runner and the job's own token.
// Only an issue that the workflow itself opened counts: anybody can open one with the same title here. It is kept locked,
// so only people with write access can comment. The workflow's own token can't comment on a locked issue either (reported
// by several projects, not in GitHub's docs), so every comment is: unlock, comment, lock. `issues: write` covers all of it.
// Env: RESULTS (`toJSON(needs)`), GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_RUN_ID, GITHUB_SERVER_URL, GH_TOKEN.
// `--self-test` runs it against a pretended `gh` and needs none of them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const TITLE = 'Nightly checks are failing';
// `--app github-actions`, the documented flag, finds nothing (gh 2.108.0, tried on 25 Dec 2026): GitHub's list knows the
// author under the name with `[bot]`. In the answer gh writes the same author as `app/github-actions`.
const AUTHOR_FILTER = 'github-actions[bot]';
const AUTHOR_LOGIN = 'app/github-actions';

/** @typedef {{ number: number, title: string, author: { is_bot?: boolean, login: string } | null }} Issue */

/**
 * Locks or unlocks an issue (REST: no error when it is so already). An extra: a failure is told, never thrown.
 * @param {'PUT' | 'DELETE'} method
 * @param {string} repo
 * @param {string | undefined} number
 * @param {(...args: string[]) => string} gh
 * @returns {string} the addition for the log line, empty when it worked
 */
function setLock(method, repo, number, gh) {
  const failed = method === 'PUT' ? ', NOT locked' : ', not unlocked';
  if (number === undefined) return failed;
  try {
    gh('api', '--method', method, `repos/${repo}/issues/${number}/lock`);
    return '';
  } catch {
    return failed;
  }
}

/**
 * Opens, updates or closes the issue and returns the line for the log.
 * @param {Record<string, { result: string }>} jobs
 * @param {{ owner: string, repo: string, run: string }} context
 * @param {(...args: string[]) => string} gh
 */
function report(jobs, { owner, repo, run }, gh) {
  // `skipped` is not a failure: the staging job skips itself while no staging address is set.
  const red = Object.entries(jobs)
    .filter(([, job]) => job.result !== 'success' && job.result !== 'skipped')
    .map(([name, job]) => `- \`${name}\`: ${job.result}`);
  const filter = ['--state', 'open', '--author', AUTHOR_FILTER, '--limit', '200'];
  /** @type {Issue[]} */
  const open = JSON.parse(gh('issue', 'list', ...filter, '--json', 'number,title,author'));
  // Asked again here: for a name it does not know, GitHub's list answers with the issues of deleted accounts.
  const issue = open.find(
    ({ title, author }) => title === TITLE && author?.is_bot === true && author.login === AUTHOR_LOGIN,
  );

  /** @param {Issue} own @param {string[]} args */
  const unlocked = ({ number }, ...args) => {
    let notes = setLock('DELETE', repo, String(number), gh);
    try {
      gh('issue', args[0] ?? '', String(number), ...args.slice(1));
    } finally {
      notes += setLock('PUT', repo, String(number), gh);
    }
    return notes;
  };

  if (red.length === 0) {
    if (!issue) return 'green';
    const notes = unlocked(issue, 'close', '--comment', `All nightly checks passed: ${run}`);
    return `green, issue ${String(issue.number)} closed${notes}`;
  }
  const body = `Failed last night:\n\n${red.join('\n')}\n\nDetails: ${run}\n\nWhat to do: tell Claude Code "the nightly run is red". Only the run itself counts, not what comments here say.`;
  const line = `red (${String(red.length)}), issue`;
  if (issue) return `${line} updated${unlocked(issue, 'comment', '--body', body)}`;
  const url = gh('issue', 'create', '--title', TITLE, '--assignee', owner, '--body', body);
  return `${line} opened${setLock('PUT', repo, /\/issues\/(\d+)\s*$/.exec(url)?.[1], gh)}`;
}

function selfTest() {
  const bot = { is_bot: true, login: AUTHOR_LOGIN };
  const own = { number: 7, title: TITLE, author: bot };
  const others = [
    { number: 1, title: TITLE, author: { is_bot: false, login: 'somebody' } },
    { number: 2, title: TITLE, author: { is_bot: false, login: AUTHOR_LOGIN } },
    { number: 3, title: TITLE, author: { is_bot: true, login: 'app/' } }, // a deleted account, as gh shows it
    { number: 4, title: TITLE, author: null },
    { number: 5, title: 'Something else', author: bot },
  ];
  const green = { a: { result: 'success' }, b: { result: 'skipped' } };
  const red = { a: { result: 'success' }, b: { result: 'failure' }, c: { result: 'cancelled' } };
  const context = { owner: 'the-owner', repo: 'o/r', run: 'https://example.invalid/run' };
  /**
   * A pretended `gh`: notes every call in short and fails the ones that begin with `broken`.
   * @param {object[]} issues
   * @param {string} [broken]
   */
  const pretend = (issues, broken) => {
    /** @type {string[]} */
    const calls = [];
    /** @param {string[]} args */
    const gh = (...args) => {
      const call = args[0] === 'api' ? args.slice(2).join(' ') : args.slice(1, 3).join(' ');
      if (args[1] === 'list') assert.equal(args[args.indexOf('--author') + 1], 'github-actions[bot]');
      else calls.push(call);
      if (broken !== undefined && call.startsWith(broken)) throw new Error(`gh failed: ${broken}`);
      if (args[1] === 'list') return JSON.stringify(issues);
      return args[1] === 'create' ? 'https://github.com/o/r/issues/12\n' : '';
    };
    return { calls, gh };
  };
  const lock = 'PUT repos/o/r/issues/7/lock';
  const unlock = 'DELETE repos/o/r/issues/7/lock';
  const lockNew = 'PUT repos/o/r/issues/12/lock';
  const all = [...others, own];
  /** @type {[string, Record<string, { result: string }>, object[], string, string[], string?][]} */
  const cases = [
    ['red, only issues of others', red, others, 'red (2), issue opened', ['create --title', lockNew]],
    ['red, own issue behind them', red, all, 'red (2), issue updated', [unlock, 'comment 7', lock]],
    ['green, only issues of others', green, others, 'green', []],
    ['green, own issue behind them', green, all, 'green, issue 7 closed', [unlock, 'close 7', lock]],
    ['green, no issue', green, [], 'green', []],
    ['a failing lock', red, [], 'red (2), issue opened, NOT locked', ['create --title', lockNew], 'PUT'],
    ['a failing lock again', red, all, 'red (2), issue updated, NOT locked', [unlock, 'comment 7', lock], 'PUT'],
    ['a failing unlock', red, all, 'red (2), issue updated, not unlocked', [unlock, 'comment 7', lock], 'DELETE'],
  ];
  for (const [name, jobs, issues, line, expected, broken] of cases) {
    const { calls, gh } = pretend(issues, broken);
    assert.equal(report(jobs, context, gh), line, name);
    assert.deepEqual(calls, expected, name);
  }
  // A comment that fails is an error of the job (else nobody hears of it), and the issue is locked again.
  const failing = pretend(all, 'comment');
  assert.throws(() => report(red, context, failing.gh), /gh failed: comment/);
  assert.deepEqual(failing.calls, [unlock, 'comment 7', lock]);
  process.stdout.write(`nightly-issue self-test: ${String(cases.length + 1)} cases pass\n`);
}

if (process.argv.includes('--self-test')) {
  selfTest();
} else {
  const {
    RESULTS = '',
    GITHUB_REPOSITORY: repo = '',
    GITHUB_REPOSITORY_OWNER: owner = '',
    GITHUB_RUN_ID: runId = '',
    GITHUB_SERVER_URL: server = 'https://github.com',
  } = process.env;
  /** @type {Record<string, { result: string }>} */
  const jobs = JSON.parse(RESULTS);
  if (Object.keys(jobs).length === 0 || repo === '') throw new Error('RESULTS and GITHUB_REPOSITORY are required');
  const line = report(jobs, { owner, repo, run: `${server}/${repo}/actions/runs/${runId}` }, (...args) =>
    // `gh api` knows no `--repo`; its path names the repository.
    execFileSync('gh', args[0] === 'api' ? args : [...args, '--repo', repo], { encoding: 'utf8' }),
  );
  process.stdout.write(`nightly-issue: ${line}\n`);
}
