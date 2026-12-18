// `pnpm db:seed:demo` — the demo masjid "Masjid-e-Noor (Demo)" (demo plan D6, DECISIONS #200) into the LOCAL Docker database
// only, as mc_system. Not part of `pnpm db:reset` (the e2e / visual baselines expect the four test masjids). Locally
// there is no photo (the stack's media volume is not reachable from here) — add one in Super Admin → the masjid →
// Masjid photo. Staging writes it with the photo from the worker. Religious content appears only when the Content
// Library has verified entries (import content/library, review, Verify batch). Never prints a password.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureDemoMasjid } from '@mc/api/jobs/demo';
import { applyStagingSeed } from '@mc/api/jobs/seed';
import { createDbHandle } from '@mc/db';
import { DEMO_FOLLOW_CODE } from '@mc/db/seed/demo';

const root = fileURLToPath(new URL('../..', import.meta.url));
for (const file of ['.env.local.worker']) {
  const path = join(root, file);
  if (existsSync(path)) process.loadEnvFile(path);
}
const uri = process.env['MONGODB_URI_SYSTEM'];
if (!uri) throw new Error('MONGODB_URI_SYSTEM is missing — run `pnpm setup:local` first');
const host = new URL(uri).hostname;
if (!['localhost', '127.0.0.1', 'mongo'].includes(host))
  throw new Error('db:seed:demo only writes to the local database');

const database = process.env['MONGODB_DB_NAME'] ?? 'masjid_connect_dev';
const handle = createDbHandle({ uri, database, process: 'script', local: true });
// `--without-test-masjids`: the staging demo profile locally (DECISIONS #204) — the dev seed is taken out first, so the
// database holds what staging shows at the demo (the demo sweep, `E2E_DEMO_SWEEP=1`). `pnpm db:reset` brings it back.
const demoOnly = process.argv.includes('--without-test-masjids');
try {
  if (demoOnly) {
    const removed = await applyStagingSeed(handle, 'local', new Date(), 'demo');
    process.stdout.write(`db:seed:demo — dev seed ${removed}.\n`);
  }
  await ensureDemoMasjid(handle, 'local', new Date(), { force: true });
  process.stdout.write(
    `db:seed:demo — Masjid-e-Noor (Demo) written to ${database}; follow code ${DEMO_FOLLOW_CODE}.\n`,
  );
} finally {
  await handle.close();
}
