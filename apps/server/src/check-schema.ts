// Entrypoint: `deploy.sh <env> --check-schema` runs this in the migrator's one-off container (PROGRESS F95). It reads the
// definitions in the live database (rules, indexes, views) and compares them with the schema this release was built with;
// it changes nothing. A changed view is how a stranger could show donors another UPI ID (DECISIONS #231).
// Exit 0 = in sync, 3 = differences (one line each), 1 = the check did not run. Never prints the connection string.
import { checkSchema } from '@mc/db/migrate';

import { bootEnv } from './lifecycle.ts';
import { runSchemaCheck } from './schema-check.ts';

const env = bootEnv('migrate', process);
process.exitCode = await runSchemaCheck(
  () => checkSchema(env.MONGODB_URI_MIGRATOR, env.MONGODB_DB_NAME),
  env.MONGODB_DB_NAME,
  (line) => process.stdout.write(`${line}\n`),
);
