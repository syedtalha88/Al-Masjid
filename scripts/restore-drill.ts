// `pnpm drill:restore` — restore drill on the LOCAL database (PHASE_09 T9.5): dump → restore into a new scratch database
// on the same Docker MongoDB → migrations + schema check → content, counter and reference checks → timings → the scratch
// database and the dump are deleted. Never touches the source, and refuses anything but this machine: the address is
// built here (localhost), the Docker engine must be the local one, and only a `mc_restore_drill_*` database is dropped.
//   node scripts/restore-drill.ts [--dump-dir <folder outside the repo>] [--report <file.md>]
// Exit 1 when any check fails, 130 when interrupted (Ctrl+C cleans up first; a second one stops at once). The Atlas point-in-time drill (production) is a separate, owner-run exercise.
import { spawn, spawnSync } from 'node:child_process';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  assertLocalMongo,
  compareRestore,
  createDbHandle,
  type DatabasePrint,
  drillDatabaseName,
  dropDrillDatabase,
  fingerprintDatabase,
  systemScope,
} from '@mc/db';
import { checkSchema, migrateDatabase } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { checkCounters, type CounterCheck } from '@mc/db/state';

const root = fileURLToPath(new URL('..', import.meta.url));
const CONTAINER = 'mc-dev-mongo-1'; // infra/compose/docker-compose.dev.yml

const { values: args } = parseArgs({ options: { 'dump-dir': { type: 'string' }, report: { type: 'string' } } });

const envFile = join(root, '.env.local.compose');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const password = process.env['MONGO_ROOT_PASSWORD'];
if (!password) throw new Error('MONGO_ROOT_PASSWORD is missing — run `pnpm setup:local` first');
const source = process.env['MONGODB_DB_NAME'] ?? 'masjid_connect_dev';
const rootUri = `mongodb://root:${encodeURIComponent(password)}@localhost:27018/?directConnection=true&authSource=admin`;
assertLocalMongo(rootUri);

// The dump runs inside the local container; a DOCKER_HOST or context that points elsewhere would dump another server.
const endpoint = spawnSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
  encoding: 'utf8',
}).stdout.trim();
const engine = process.env['DOCKER_HOST'] ?? endpoint;
if (!/^(npipe|unix):\/\//.test(engine)) throw new Error('the restore drill needs the local Docker engine');

const dumpParent = resolve(args['dump-dir'] ?? tmpdir());
if (!relative(root, dumpParent).startsWith('..') && !/^[A-Za-z]:/.test(relative(root, dumpParent))) {
  throw new Error('--dump-dir must be outside the repository (a dump holds the whole database)');
}
mkdirSync(dumpParent, { recursive: true });
const dumpDir = mkdtempSync(join(dumpParent, 'mc-drill-'));
const archive = join(dumpDir, 'dump.archive.gz');

const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};
// The dump holds the whole database: it goes whatever ends this process — an error, Ctrl+C, a clean-up that fails.
process.on('exit', () => {
  try {
    rmSync(dumpDir, { recursive: true, force: true });
  } catch {
    process.stderr.write(`the dump could not be deleted — delete this folder by hand: ${dumpDir}\n`);
    process.exitCode = 1;
  }
});
/**
 * Deletes the dump. On Windows another program (a virus scanner, for example) may hold the file for a moment: tried again
 * for about ten seconds.
 *
 * @throws when it is still held then.
 */
async function deleteDump(): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      // The pauses of `maxRetries` grow at every level of the folder: minutes, not seconds.
      await rm(dumpDir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (tries === 10) throw error;
      await sleep(1000);
    }
  }
}
const interrupted = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
  process.on(signal, () => {
    if (interrupted.signal.aborted) process.exit(130);
    say('interrupted — cleaning up (once more: stop at once, and the scratch database stays)');
    interrupted.abort(new Error('interrupted'));
  });
}

const timings: { step: string; seconds: number }[] = [];
async function timed<T>(step: string, fn: () => Promise<T>): Promise<T> {
  interrupted.signal.throwIfAborted();
  const started = performance.now();
  const result = await fn();
  const seconds = (performance.now() - started) / 1000;
  timings.push({ step, seconds });
  say(`  ${step} — ${seconds.toFixed(1)} s`);
  return result;
}

/**
 * Runs one MongoDB tool in the container. It reads the root password from the container's own environment into a config
 * file in the container's memory, so no password is in a command line here or in the process list.
 */
async function tool(command: string, stream: { from?: string; to?: string }): Promise<void> {
  const script = `umask 077; c=$(mktemp -p /dev/shm); trap 'rm -f "$c"' EXIT
printf 'password: "%s"\\n' "$MONGO_INITDB_ROOT_PASSWORD" >"$c"
${command} --quiet --config "$c" -u root --authenticationDatabase admin`;
  const child = spawn('docker', ['exec', '-i', CONTAINER, 'bash', '-c', script], { stdio: ['pipe', 'pipe', 'pipe'] });
  // Its end closes the tool's input or output in the container, which ends the tool there too.
  interrupted.signal.addEventListener('abort', () => child.kill(), { once: true });
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
  const exit = new Promise<number | null>((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });
  if (stream.from) await pipeline(createReadStream(stream.from), child.stdin);
  else child.stdin.end();
  if (stream.to) await pipeline(child.stdout, createWriteStream(stream.to));
  else child.stdout.resume();
  const code = await exit;
  if (code !== 0) throw new Error(`${command.split(' ')[0] ?? 'tool'} failed (${String(code)}): ${errors.trim()}`);
}

const started = new Date();
const scratch = drillDatabaseName(started);
const problems: string[] = [];
let restored: DatabasePrint | undefined;
let counters: { source: CounterCheck; copy: CounterCheck } | undefined;
let comparison: ReturnType<typeof compareRestore> | undefined;
let migrated: Awaited<ReturnType<typeof migrateDatabase>> | undefined;
let dumpBytes: number;

const countersOf = async (database: string): Promise<CounterCheck> => {
  const handle = createDbHandle({ uri: rootUri, database, process: 'script', local: true });
  try {
    return await checkCounters(handle, systemScope());
  } finally {
    await handle.close();
  }
};

say(`restore drill: ${source} → ${scratch} (local MongoDB)`);
try {
  const before = await fingerprintDatabase(rootUri, source);
  if (Object.keys(before.collections).length === 0) throw new Error(`${source} is empty — run \`pnpm db:reset\` first`);
  await timed('dump', () => tool(`mongodump --db ${source} --archive --gzip`, { to: archive }));
  dumpBytes = statSync(archive).size;
  const after = await fingerprintDatabase(rootUri, source);

  await timed('restore', () =>
    tool(`mongorestore --archive --gzip --nsInclude '${source}.*' --nsFrom '${source}.*' --nsTo '${scratch}.*'`, {
      from: archive,
    }),
  );
  restored = await timed('content check', () => fingerprintDatabase(rootUri, scratch));
  comparison = compareRestore(before, after, restored);
  problems.push(...comparison.different.map((name) => `${name}: missing or different in the copy`));

  migrated = await timed('migrations', () => migrateDatabase(rootUri, scratch, MIGRATIONS));
  const drift = await timed('schema check', () => checkSchema(rootUri, scratch));
  problems.push(...drift.map((line) => `schema: ${line}`));

  counters = await timed('counters and references', async () => ({
    source: await countersOf(source),
    copy: await countersOf(scratch),
  }));
  // The copy must be exactly as good as the source; differences the source already has are shown, not blamed on it.
  if (counters.copy.total !== counters.source.total) problems.push('counters: the copy differs from the source');
} finally {
  const cleaning = performance.now();
  // Each part on its own: a dump that is held must not keep the scratch database alive, nor the other way round.
  const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
  await deleteDump().catch((error: unknown) => {
    problems.push('clean-up: the dump is still there, delete its folder by hand');
    say(`  the dump in ${dumpDir} could not be deleted: ${reasonOf(error)}`);
  });
  if (interrupted.signal.aborted) await sleep(1000); // a restore that was cut off lets go of the scratch database first
  try {
    await dropDrillDatabase(rootUri, scratch);
  } catch (error) {
    const reason = reasonOf(error);
    problems.push(`clean-up: ${scratch} is still there, drop it by hand (${reason})`);
    say(`  the scratch database ${scratch} could not be deleted: ${reason}`);
  }
  timings.push({ step: 'clean-up', seconds: (performance.now() - cleaning) / 1000 });
  if (interrupted.signal.aborted) process.exit(130);
}

const collections = Object.entries(restored.collections).sort(([a], [b]) => a.localeCompare(b));
const documents = collections.reduce((sum, [, { count }]) => sum + count, 0);
const total = timings.reduce((sum, { seconds }) => sum + seconds, 0);
const wrongCounters = Object.entries({ ...counters.copy.drift, ...counters.copy.orphans }).filter(([, n]) => n > 0);
const report = [
  `| Step | Seconds |`,
  `|---|---|`,
  ...timings.map(({ step, seconds }) => `| ${step} | ${seconds.toFixed(1)} |`),
  `| **all** | **${total.toFixed(1)}** |`,
  ``,
  `- Started: ${started.toISOString()}. Source \`${source}\`, scratch copy \`${scratch}\` (${problems.some((p) => p.startsWith(`clean-up: ${scratch}`)) ? 'NOT deleted' : 'deleted'}), dump ${(dumpBytes / 1024).toFixed(0)} KiB (${problems.some((p) => p.startsWith('clean-up: the dump')) ? 'NOT deleted' : 'deleted'}).`,
  `- Collections: ${String(collections.length)}, documents: ${String(documents)}, views: ${String(Object.keys(restored.views).length)}.`,
  `- Same content (MongoDB \`dbHash\`): ${String(comparison.equal.length)} collections. Written to by the running app during the dump, so not comparable: ${comparison.changedMeanwhile.join(', ') || 'none'}. Missing or different: ${comparison.different.join(', ') || 'none'}.`,
  `- Migrations: ${String(migrated.applied.length)} applied, ${String(migrated.skipped.length)} already in the copy. Schema check: ${problems.some((p) => p.startsWith('schema:')) ? 'DRIFT' : 'no drift'}.`,
  `- \`counters-reconcile\` dry run on the copy: ${wrongCounters.length === 0 ? 'no wrong counter, no dangling reference' : wrongCounters.map(([name, n]) => `${name} ${String(n)}`).join(', ')} (source: ${String(counters.source.total)} in total).`,
  `- Result: **${problems.length === 0 ? 'PASS' : 'FAIL'}**${problems.map((p) => `\n  - ${p}`).join('')}`,
  ``,
  `| Collection | Documents |`,
  `|---|---|`,
  ...collections.map(([name, { count }]) => `| ${name} | ${String(count)} |`),
  ``,
].join('\n');
say(`\n${report}`);
if (args.report) writeFileSync(resolve(args.report), report);
process.exitCode = problems.length === 0 ? 0 : 1;
