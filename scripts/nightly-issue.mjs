// Last job of .github/workflows/nightly.yml: makes a red nightly run visible as one GitHub issue, assigned to the owner
// (GitHub mails the assignee about every new comment). Red: the issue is opened, or gets a comment for every further red
// night. Green: it gets a last comment and is closed. Uses only the `gh` CLI of the runner and the job's own token.
// Env: RESULTS (`toJSON(needs)`), GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_RUN_ID, GITHUB_SERVER_URL, GH_TOKEN.
import { execFileSync } from 'node:child_process';

const TITLE = 'Nightly checks are failing';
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

const gh = (/** @type {string[]} */ ...args) => execFileSync('gh', [...args, '--repo', repo], { encoding: 'utf8' });

// `skipped` is not a failure: the staging job skips itself while no staging address is set.
const red = Object.entries(jobs)
  .filter(([, job]) => job.result !== 'success' && job.result !== 'skipped')
  .map(([name, job]) => `- \`${name}\`: ${job.result}`);
/** @type {{ number: number, title: string }[]} */
const open = JSON.parse(gh('issue', 'list', '--state', 'open', '--limit', '200', '--json', 'number,title'));
const issue = open.find((candidate) => candidate.title === TITLE);
const run = `${server}/${repo}/actions/runs/${runId}`;

if (red.length === 0) {
  if (issue) gh('issue', 'close', String(issue.number), '--comment', `All nightly checks passed: ${run}`);
  process.stdout.write(`nightly-issue: green${issue ? `, issue ${String(issue.number)} closed` : ''}\n`);
} else {
  const body = `Failed last night:\n\n${red.join('\n')}\n\nDetails: ${run}\n\nWhat to do: tell Claude Code "the nightly run is red".`;
  if (issue) gh('issue', 'comment', String(issue.number), '--body', body);
  else gh('issue', 'create', '--title', TITLE, '--assignee', owner, '--body', body);
  process.stdout.write(`nightly-issue: red (${String(red.length)}), issue ${issue ? 'updated' : 'opened'}\n`);
}
