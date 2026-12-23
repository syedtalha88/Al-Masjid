// The stack of the load tests (PHASE_09 T9.2): starts the local production-like stack with the limits of the VPS, on a
// scratch database, and puts everything back afterwards. This machine only: the MongoDB address is built here, and the
// Docker engine must be the local one.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLocalMongo, createDbHandle, type DbUser, mongoPrivileges, roleName, systemScope } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { buildDevSeed, writeDevSeed } from '@mc/db/seed';
import { createTestDatabase, type TestDatabase } from '@mc/db/testing';

import { type LoadSizes, seedLoad } from './seed.ts';

export const root = fileURLToPath(new URL('../..', import.meta.url));
export const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};

/** The processes whose users get a role on the scratch database (their own ones, as in 02 §4.3). */
const USERS = ['mc_public', 'mc_admin', 'mc_system'] as const satisfies readonly DbUser[];
/** Only a database with this name is ever dropped here. */
const SCRATCH_NAME = /^test_load_[a-z0-9_]+$/;

/** The containers of the load stack that the tests look at. */
export const LOAD_CONTAINERS = [
  'mc-dev-api-public-1',
  'mc-dev-api-public-2',
  'mc-dev-api-admin-1',
  'mc-dev-api-admin-2',
  'mc-dev-worker-1',
] as const;

export interface LoadState {
  readonly database: string;
  /** `SESSION_PEPPER` of the load stack (base64): only its own test sessions are hashed with it. */
  readonly pepper: string;
  /** Which stack ran before, to put back. */
  readonly before: 'stack' | 'stack-test' | 'none';
  /** MongoDB's cache before the test (MB), to put back. */
  readonly cacheMb: number;
}

/**
 * MongoDB's cache during a load test. By itself it takes half the memory of Docker's machine, which this PC needs for the
 * load generator; the test data fits many times.
 */
const CACHE_MB = 1024;
const setCache = (client: TestDatabase['client'], mb: number) =>
  client.db('admin').command({ setParameter: 1, wiredTigerEngineRuntimeConfig: `cache_size=${String(mb)}M` });

/** Runs `docker` and returns its output. @throws with Docker's own message when it fails. */
export function docker(args: readonly string[], env: Readonly<Record<string, string>> = {}): string {
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`docker ${args.slice(0, 3).join(' ')}: ${result.stderr.trim()}`);
  return result.stdout;
}

/** @throws when the Docker engine is on another machine. */
export function assertLocalEngine(): void {
  const endpoint = process.env['DOCKER_HOST'] ?? docker(['context', 'inspect', '-f', '{{.Endpoints.docker.Host}}']);
  if (!/^(npipe|unix):\/\//.test(endpoint.trim())) throw new Error('the load tests need the local Docker engine');
}

/** The local root user's address (never logged). */
export function rootUri(): string {
  const envFile = join(root, '.env.local.compose');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const password = process.env['MONGO_ROOT_PASSWORD'];
  if (!password) throw new Error('MONGO_ROOT_PASSWORD is missing — run `pnpm setup:local` first');
  const uri = `mongodb://root:${encodeURIComponent(password)}@localhost:27018/?directConnection=true&authSource=admin`;
  assertLocalMongo(uri);
  return uri;
}

function compose(target: 'load' | 'stack' | 'stack-test', args: readonly string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [join(root, 'scripts/compose.mjs'), target, ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) throw new Error(`docker compose ${target} ${args.join(' ')} failed`);
}

const stateFile = (dir: string) => join(dir, 'state.json');

/** The running load stack's state. @throws when `up` has not run in `dir`. */
export function readState(dir: string): LoadState {
  if (!existsSync(stateFile(dir))) throw new Error(`no load stack in ${dir} — run "up" first`);
  const state = JSON.parse(readFileSync(stateFile(dir), 'utf8')) as LoadState; // written by `up`, checked where it matters
  if (!SCRATCH_NAME.test(state.database)) throw new Error(`${stateFile(dir)} does not name a load test database`);
  return state;
}

/** A client on the scratch database, as the local root user (counters, profiler). */
export async function openScratch(state: LoadState): Promise<TestDatabase> {
  const opened = await createTestDatabase('load_client', rootUri()); // reserves a name only: nothing is written to it
  return {
    ...opened,
    db: opened.client.db(state.database),
    name: state.database,
    dispose: () => opened.client.close(),
  };
}

/**
 * Starts the load stack: scratch database, seed, the stand-in's certificate, the containers.
 *
 * @param dir - a folder outside the repository for the data, the state and the results.
 */
export async function up(dir: string, sizes: LoadSizes): Promise<void> {
  assertLocalEngine();
  if (existsSync(stateFile(dir))) throw new Error('a load stack is already up — run "down" first');
  // `down` deletes this folder with everything in it, so it must be one that was made here.
  if (existsSync(join(dir, 'data'))) {
    throw new Error(`${join(dir, 'data')} exists already and "down" would delete it — choose another --out`);
  }

  const image = spawnSync('docker', ['inspect', '-f', '{{.Config.Image}}', 'mc-dev-api-public-1'], {
    encoding: 'utf8',
  }).stdout.trim();
  const before = image === 'mc-server:test' ? 'stack-test' : image === '' ? 'none' : 'stack';

  const scratch = await createTestDatabase('load', rootUri());
  const pepper = randomBytes(32);
  const status = (await scratch.client.db('admin').command({ serverStatus: 1 })) as {
    wiredTiger: { cache: Record<string, number> };
  }; // the command's fixed reply
  const cacheMb = Math.round((status.wiredTiger.cache['maximum bytes configured'] ?? 0) / 1048576);
  const state: LoadState = { database: scratch.name, pepper: pepper.toString('base64'), before, cacheMb };
  // Written first: whatever fails from here on, `down` knows what to remove.
  mkdirSync(dir, { recursive: true });
  writeFileSync(stateFile(dir), JSON.stringify(state), { mode: 0o600 });
  try {
    mkdirSync(join(dir, 'data'));
    await setCache(scratch.client, CACHE_MB);
    say(`database ${scratch.name}: migrations and seed …`);
    await runMigrations(scratch.db, MIGRATIONS);
    const admin = scratch.client.db('admin');
    for (const user of USERS) {
      const role = roleName(user, scratch.name);
      await admin.command({ createRole: role, privileges: mongoPrivileges(user, scratch.name), roles: [] });
      await admin.command({ grantRolesToUser: user, roles: [{ role, db: 'admin' }] });
    }
    const handle = createDbHandle({ uri: rootUri(), database: scratch.name, process: 'script', local: true });
    try {
      const now = new Date();
      await writeDevSeed(handle, systemScope(), buildDevSeed({ now, today: now.toISOString().slice(0, 10) }));
    } finally {
      await handle.close();
    }
    const targets = await seedLoad(scratch.db, pepper, sizes);
    writeFileSync(join(dir, 'data', 'targets.json'), JSON.stringify(targets));
  } finally {
    await scratch.client.close();
  }

  // A throwaway certificate for the stand-in push service, valid a week; only the load stack's worker trusts it.
  const pem = docker([
    ...[
      'exec',
      'mc-dev-mongo-1',
      'openssl',
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
    ],
    ...['-nodes', '-days', '7', '-subj', '/CN=load test push service', '-keyout', '-', '-out', '-', '-addext'],
    'subjectAltName=DNS:fcm.googleapis.com,DNS:updates.push.services.mozilla.com,DNS:web.push.apple.com',
  ]);
  const part = (name: string) => {
    const found = new RegExp(`-----BEGIN ${name}-----[\\s\\S]+?-----END ${name}-----`).exec(pem)?.[0];
    if (!found) throw new Error(`openssl gave no ${name}`);
    return `${found}\n`;
  };
  writeFileSync(join(dir, 'data', 'push-service.key'), part('PRIVATE KEY'));
  writeFileSync(join(dir, 'data', 'push-service.crt'), part('CERTIFICATE'));

  say('containers …');
  compose('load', ['up', '--build'], composeEnv(dir, state));
  say('load stack is up');
}

const composeEnv = (dir: string, state: LoadState) => ({
  LOAD_DB_NAME: state.database,
  LOAD_SESSION_PEPPER: state.pepper,
  LOAD_DATA_DIR: join(dir, 'data').replaceAll('\\', '/'),
});

/** Puts back the stack that ran before and removes the scratch database, its roles, the stand-in and its network. */
export async function down(dir: string): Promise<void> {
  assertLocalEngine();
  const state = readState(dir);
  const tryDocker = (args: readonly string[]) => spawnSync('docker', args, { stdio: 'ignore' });
  if (state.before === 'none') tryDocker(['rm', '-f', ...LOAD_CONTAINERS, 'mc-dev-caddy-1']);
  else compose(state.before, ['up']);
  tryDocker(['rm', '-f', 'mc-dev-push-service-1', 'mc-load-k6']);
  tryDocker(['network', 'rm', 'mc-dev_load']);

  const scratch = await openScratch(state);
  try {
    if (state.cacheMb > 0) await setCache(scratch.client, state.cacheMb);
    await scratch.db.dropDatabase();
    const admin = scratch.client.db('admin');
    // Dropping a role also takes it from its users.
    for (const user of USERS) {
      await admin.command({ dropRole: roleName(user, state.database) }).catch((error: unknown) => {
        if (!(error instanceof Error && error.message.includes('not found'))) throw error;
      });
    }
  } finally {
    await scratch.client.close();
  }
  rmSync(join(dir, 'data'), { recursive: true, force: true });
  rmSync(stateFile(dir));
  say(`load stack is gone; ${state.before === 'none' ? 'no stack ran before' : `"${state.before}" is back`}`);
}
