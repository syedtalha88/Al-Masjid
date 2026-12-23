// Run by sentry-process.test.ts as a process of its own: the real SDK with the real options, and a transport that
// prints what it would send instead of sending it.
import { createLogger } from '@mc/api';
import * as Sentry from '@sentry/node';

import { exitOnUncaughtError } from '../../src/lifecycle.ts';
import { sentryInitOptions } from '../../src/sentry.ts';

Sentry.init({
  ...sentryInitOptions({
    dsn: 'https://key@sentry.invalid/1',
    release: 'test',
    environment: 'local',
    process: 'worker',
  }),
  transport: () => ({
    send: (envelope) => {
      process.stdout.write(`SENTRY ${JSON.stringify(envelope)}\n`);
      return Promise.resolve({});
    },
    flush: () => Promise.resolve(true),
  }),
});
exitOnUncaughtError(createLogger({ process: 'worker', level: 'info', release: 'test' }), process, async () => {
  await Sentry.close(2000);
});

// What ioredis does: the refused command with every argument hangs on the error, and the text quotes personal data.
// All texts come from outside: a Sentry event also quotes the source lines around the error.
const [person = '', secret = '', alive = ''] = process.argv.slice(2);
void Promise.reject(Object.assign(new Error(`refused for ${person}`), { command: { name: 'auth', args: [secret] } }));
// Still alive after this long: nobody ended the process.
setTimeout(() => {
  process.stdout.write(`${alive}\n`);
  process.exit(0);
}, 5000);
