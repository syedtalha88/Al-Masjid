// `node scripts/raise-versions.ts` — the last step of a repair in the database itself (docs/runbooks/SERVER_LOST.md, part
// B; ATLAS_OUTAGE.md, after a restore): raises the content version of every masjid, so that every phone loads timings,
// posts, contacts and UPI IDs again instead of showing what it kept. Runs as mc_system, whose rights suffice. Safe to run
// again. Prints counts and the ids of masjids that need a person, never a connection string.
//   MONGODB_URI_SYSTEM, MONGODB_DB_NAME, APP_ENV   from the environment (a server's worker.env) or .env.local.worker
// Exit 0: every masjid was raised. Exit 1: some were not — the app must stay off until they are put right.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDbHandle, systemScope } from '@mc/db';
import { raiseContentVersions } from '@mc/db/state';

const envFile = join(fileURLToPath(new URL('..', import.meta.url)), '.env.local.worker');
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overrides what the environment already says
const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};

const database = need('MONGODB_DB_NAME');
const handle = createDbHandle({
  uri: need('MONGODB_URI_SYSTEM'),
  database,
  process: 'script',
  local: need('APP_ENV') === 'local',
});
try {
  const { masjids, raised, repaired, tooHigh, refused } = await raiseContentVersions(handle, systemScope(), new Date());
  for (const id of tooHigh) process.stdout.write(`  not raised, its number is too high: ${id}\n`);
  for (const id of refused) process.stdout.write(`  not raised, the database refuses the masjid's data: ${id}\n`);
  if (repaired > 0) process.stdout.write(`  ${String(repaired)} had no valid number before\n`);
  const done = raised === masjids && masjids > 0;
  process.stdout.write(
    `raise-versions — ${database}: ${String(raised)} of ${String(masjids)} masjids raised${done ? '' : ' — NOT FINISHED'}\n`,
  );
  if (!done) process.exitCode = 1;
} finally {
  await handle.close();
}
