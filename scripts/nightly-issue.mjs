// Last job of .github/workflows/nightly.yml: makes a red nightly run visible as one GitHub issue, assigned to the owner
// (GitHub mails the assignee about every new comment). Red: the issue is opened, or gets a comment for every further red
// night. Green: it gets a last comment and is closed. Uses only the `gh` CLI of the runner and the job's own token.
// Only an issue that the workflow itself opened counts: anybody can open one with the same title here.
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
 * Opens, updates or closes the issue and returns the line for the log.
 * @param {Record<string, { result: string }>} jobs
 * @param {{ owner: string, run: string }} context
 * @param {(...args: string[]) => string} gh
 */
function report(jobs, { owner, run }, gh) {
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

  if (red.length === 0) {
    if (issue) gh('issue', 'close', String(issue.number), '--comment', `All nightly checks passed: ${run}`);
    return `green${issue ? `, issue ${String(issue.number)} closed` : ''}`;
  }
  const body = `Failed last night:\n\n${red.join('\n')}\n\nDetails: ${run}\n\nWhat to do: tell Claude Code "the nightly run is red".`;
  if (issue) gh('issue', 'comment', String(issue.number), '--body', body);
  else gh('issue', 'create', '--title', TITLE, '--assignee', owner, '--body', body);
  return `red (${String(red.length)}), issue ${issue ? 'updated' : 'opened'}`;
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
  /** @type {[string, Record<string, { result: string }>, object[], string, string[]][]} */
  const cases = [
    ['red, only issues of others', red, others, 'red (2), issue opened', ['create', '--title']],
    ['red, own issue behind them', red, [...others, own], 'red (2), issue updated', ['comment', '7']],
    ['green, only issues of others', green, others, 'green', []],
    ['green, own issue behind them', green, [...others, own], 'green, issue 7 closed', ['close', '7']],
    ['green, no issue', green, [], 'green', []],
  ];
  for (const [name, jobs, issues, line, action] of cases) {
    /** @type {string[][]} */
    const calls = [];
    const said = report(jobs, { owner: 'the-owner', run: 'https://example.invalid/run' }, (...args) => {
      calls.push(args);
      return args[1] === 'list' ? JSON.stringify(issues) : '';
    });
    assert.equal(said, line, name);
    const [list, ...rest] = calls;
    assert.equal(list?.[list.indexOf('--author') + 1], 'github-actions[bot]', name);
    assert.deepEqual(
      rest.map((args) => args.slice(1, 3)),
      action.length === 0 ? [] : [action],
      name,
    );
  }
  process.stdout.write(`nightly-issue self-test: ${String(cases.length)} cases pass\n`);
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
  const line = report(jobs, { owner, run: `${server}/${repo}/actions/runs/${runId}` }, (...args) =>
    execFileSync('gh', [...args, '--repo', repo], { encoding: 'utf8' }),
  );
  process.stdout.write(`nightly-issue: ${line}\n`);
}
