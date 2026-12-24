// `pnpm load` — load and resilience tests on this machine (PHASE_09 T9.2, sizes: DECISIONS #228). How to use it, and
// what to do for a full-size run: load/README.md.
//   pnpm load up [--followers 5000] [--masjids 1000] [--big 10] [--admins 200]
//   pnpm load <test …|all> [--set RATE=300 …] [--quick]
//   pnpm load report   (tables on the screen, charts into docs/reports/evidence)
//   pnpm load down
// Never sends anything beyond this machine: the containers, the database and the push service are local ones.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import type { TestDatabase } from '@mc/db/testing';

import { explainHottest, startProfiler } from './explain.ts';
import { measure } from './measure.ts';
import { type Fanout, finishedFanout, publishTo, reachablePhones, resetPushes, untilAccepted } from './push.ts';
import { report } from './report.ts';
import { assertLocalEngine, docker, down, openScratch, readState, root, say, up } from './stack.ts';

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: join(tmpdir(), 'mc-load') },
    followers: { type: 'string', default: '5000' },
    masjids: { type: 'string', default: '1000' },
    big: { type: 'string', default: '10' },
    admins: { type: 'string', default: '200' },
    set: { type: 'string', multiple: true, default: [] },
    quick: { type: 'boolean', default: false },
  },
});
const dir = resolve(args.out);
const inside = relative(root, dir);
if (!inside.startsWith('..') && !/^[A-Za-z]:/.test(inside)) throw new Error('--out must be outside the repository');

const settings = Object.fromEntries(
  args.set.map((entry) => {
    const match = /^([A-Z_]+)=(\d+)$/.exec(entry);
    if (!match?.[1] || !match[2]) throw new Error(`--set wants NAME=number, not ${entry}`);
    return [match[1], match[2]];
  }),
);
const quick: Record<string, string> = args.quick
  ? { DURATION: '20', WINDOW: '20', FOLLOWERS: '1700', WRITES: '270' }
  : {};
/** A test's own settings, then `--quick`, then `--set`. */
const withSettings = (own: Record<string, string> = {}) => ({ ...own, ...quick, ...settings });

type Result = Record<string, unknown>;
type Test = (db: TestDatabase) => Promise<Result>;

/** How slowly the push service answers while something is restarted: there must be a middle to restart in. */
const SLOW = { min: 200, max: 600 };
const NORMAL = { min: 50, max: 300 };
/** What the load behind a resilience test is: enough to see a gap, little enough to leave the CPU to the restart. */
const background = (seconds: number) => ({ RATE: '50', DURATION: String(seconds), ...settings });

async function healthy(container: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (docker(['inspect', '-f', '{{.State.Health.Status}}', container]).trim() === 'healthy') return;
    await sleep(500);
  }
  throw new Error(`${container} is not healthy again after 90 s`);
}

/** Publishes to big masjid `n` under a steady read load, and does `disturb` once a fifth of the phones were reached. */
async function fanoutWith(db: TestDatabase, n: number, seconds: number, disturb: () => Promise<void>): Promise<Result> {
  const phones = await reachablePhones(db);
  await resetPushes(SLOW);
  let fanout: Fanout | undefined;
  const load = await measure(db, dir, 'origin-misses', background(seconds), async () => {
    await sleep(8000);
    const item = await publishTo(dir, n);
    await untilAccepted(Math.floor(phones / 5));
    await disturb();
    fanout = await finishedFanout(db, item, phones);
  });
  return { load, fanout };
}

const WORKER = 'mc-dev-worker-1';
const REDIS = 'mc-dev-redis-1';
const APIS = ['mc-dev-api-public-1', 'mc-dev-api-public-2', 'mc-dev-api-admin-1', 'mc-dev-api-admin-2'];

const TESTS: Readonly<Record<string, Test>> = {
  'read-mix': async (db) => ({ load: await measure(db, dir, 'read-mix', withSettings()) }),
  'version-storm': async (db) => {
    await resetPushes(NORMAL);
    return { load: await measure(db, dir, 'version-storm', withSettings({ FOLLOWERS: args.followers })) };
  },
  'admin-burst': async (db) => ({ load: await measure(db, dir, 'admin-burst', withSettings()) }),
  'fan-out': async (db) => {
    const phones = await reachablePhones(db);
    await resetPushes(NORMAL);
    let fanout: Fanout | undefined;
    const load = await measure(db, dir, null, {}, async () => {
      fanout = await finishedFanout(db, await publishTo(dir, 1), phones);
    });
    return { load, fanout };
  },
  'origin-misses': async (db) => ({ load: await measure(db, dir, 'origin-misses', withSettings()) }),
  // (f) One after the other, as a deploy does it (infra/vps/deploy.sh), in the middle of a fan-out.
  'restart-api': (db) =>
    fanoutWith(db, 7, 90, async () => {
      for (const container of APIS) {
        docker(['restart', '-t', '30', container]);
        await healthy(container);
      }
    }),
  'restart-redis': (db) =>
    fanoutWith(db, 2, 60, async () => {
      docker(['restart', REDIS]);
      await healthy(REDIS);
    }),
  'restart-worker': (db) =>
    fanoutWith(db, 3, 60, async () => {
      docker(['restart', '-t', '30', WORKER]);
      await healthy(WORKER);
    }),
  // Harder than a restart: no signal, no time to finish (power cut, out of memory).
  'kill-worker': (db) =>
    fanoutWith(db, 4, 90, async () => {
      docker(['kill', WORKER]);
      docker(['start', WORKER]);
      await healthy(WORKER);
    }),
  // The publish's hand-over to the queue is lost; the outbox sweeper must find the job in MongoDB.
  'publish-without-redis': async (db) => {
    const phones = await reachablePhones(db);
    await resetPushes(NORMAL);
    let fanout: Fanout | undefined;
    const load = await measure(db, dir, 'origin-misses', background(60), async () => {
      await sleep(5000);
      docker(['stop', REDIS]);
      let item: string;
      try {
        item = await publishTo(dir, 5);
        await sleep(15_000);
      } finally {
        docker(['start', REDIS]);
      }
      await healthy(REDIS);
      fanout = await finishedFanout(db, item, phones);
    });
    return { load, fanout };
  },
  explain: async (db) => {
    await resetPushes(NORMAL);
    await startProfiler(db);
    await measure(db, dir, 'read-mix', { RATE: '60', DURATION: '20', WRITES_PER_MINUTE: '60' }, async () => {
      const phones = await reachablePhones(db);
      await finishedFanout(db, await publishTo(dir, 6), phones);
    });
    return { queries: await explainHottest(db) };
  },
};

const [command, ...more] = positionals;
if (command === 'up') {
  const whole = (value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${value} is not a whole number`);
    return n;
  };
  await up(dir, {
    masjids: whole(args.masjids),
    big: whole(args.big),
    followers: whole(args.followers),
    itemsPerMasjid: 40,
    admins: whole(args.admins),
  });
} else if (command === 'down') {
  await down(dir);
} else if (command === 'report') {
  report(dir, join(root, 'docs', 'reports', 'evidence', 'PHASE_09_T9.2_load'));
} else {
  const names = command === 'all' ? Object.keys(TESTS) : positionals;
  if (names.length === 0 || names.some((name) => !(name in TESTS)) || (command === 'all' && more.length > 0)) {
    throw new Error(`usage: pnpm load up | down | report | all | ${Object.keys(TESTS).join(' | ')}`);
  }
  assertLocalEngine();
  const db = await openScratch(readState(dir));
  mkdirSync(join(dir, 'results'), { recursive: true });
  try {
    for (const name of names) {
      say(`— ${name} …`);
      const result = await TESTS[name]?.(db);
      const file = join(dir, 'results', `${name}${args.quick ? '.quick' : ''}.json`);
      writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
      say(`${name}: ${file}`);
      await sleep(5000); // the containers settle before the next test
    }
  } finally {
    await db.dispose();
  }
}
