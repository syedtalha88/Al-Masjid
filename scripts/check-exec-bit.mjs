// Part of `pnpm verify:quick`: every server and Caddy script must be executable in git (100755). Windows does not show
// the bit, CI's "Security scans" job stops at it, and on the server systemd answers 203/EXEC. Not a turbo task: the bit is
// not part of a file's content, so a cached result would hide it. The same two patterns as in .github/workflows/ci.yml.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PATTERNS = ['infra/vps/*.sh', 'infra/caddy/test/*.sh'];
const git = (/** @type {string[]} */ ...args) =>
  execFileSync('git', [...args, '--', ...PATTERNS], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line !== '');

// "<mode> <hash> <stage>\t<path>"; new files that git does not know yet count too: that is when the bit gets forgotten.
const wrong = [
  ...git('ls-files', '-s')
    .filter((line) => !line.startsWith('100755 '))
    .map((line) => line.split('\t')[1]),
  ...git('ls-files', '--others', '--exclude-standard'),
];
if (wrong.length > 0) {
  process.stderr.write(`Not executable in git. Run:\n${wrong.map((p) => `  git add --chmod=+x ${p}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write('check-exec-bit: every server script is executable in git\n');
