// `node scripts/find-payment-texts.ts` — once per environment before the launch (PROGRESS F121; steps in
// docs/runbooks/UPI_FRAUD.md): lists stored texts followers can read that name a UPI ID, a bank account or a payment
// link. New texts are refused when they are saved; these were saved before. Reads only, changes nothing, and prints the
// place, never the text.
//   MONGODB_URI_SYSTEM, MONGODB_DB_NAME, APP_ENV   from the environment (a server's worker.env) or .env.local.worker
// Exit 0: nothing found. Exit 1: something is listed. Any other exit: it did not run.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDbHandle, systemScope } from '@mc/db';
import { findPaymentTexts } from '@mc/db/state';

const envFile = join(fileURLToPath(new URL('..', import.meta.url)), '.env.local.worker');
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overrides what the environment already says
const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};

try {
  const database = need('MONGODB_DB_NAME');
  const handle = createDbHandle({
    uri: need('MONGODB_URI_SYSTEM'),
    database,
    process: 'script',
    local: need('APP_ENV') === 'local',
  });
  try {
    const { checked, found } = await findPaymentTexts(handle, systemScope());
    for (const { view, id, masjidId, fields } of found) {
      process.stdout.write(`  ${view} ${id}${masjidId ? ` (masjid ${masjidId})` : ''}: ${fields.join(', ')}\n`);
    }
    process.stdout.write(
      `find-payment-texts — ${database}: ${String(found.length)} of ${String(checked)} documents name a payee\n`,
    );
    if (found.length > 0) process.exitCode = 1;
  } finally {
    await handle.close();
  }
} catch (error) {
  process.stderr.write(`find-payment-texts did not finish: ${error instanceof Error ? error.name : 'error'}\n`);
  process.exitCode = 2;
}
