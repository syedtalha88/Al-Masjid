// Entrypoint for the server's own watch (infra/vps/watch.sh, check.sh — PHASE_09 T9.5), run inside a running api-admin
// container, so the host needs no credential:  docker exec <api-admin> /nodejs/bin/node dist/ops.mjs …
//   jobs                 prints one code per problem with the background jobs, or `ok`; exit 0 / 1
//   alert <server type>  the Super Admin's alert push (sent by the worker) and a Sentry report (e-mail); exit 0, or 75
//                        when only Sentry could be told, or 1 when nobody could
// Prints fixed codes only. An alert is a fixed type, never free text from the host.
import { alertService, createJobQueues, createLogger, QUEUE_PREFIX, readJobProblems } from '@mc/api';
import { loadServerEnv } from '@mc/shared/env';
import { Redis } from 'ioredis';

import { WORKER_HEARTBEAT_KEY } from './heartbeat.ts';
import { alertExit, parseOpsCommand, ServerProblemError } from './ops-command.ts';
import { startServerSentry } from './sentry.ts';

const command = parseOpsCommand(process.argv.slice(2));
if (!command) {
  process.stderr.write('usage: ops.mjs jobs | alert <server_disk|server_memory|server_service>\n');
  process.exit(2);
}

const env = loadServerEnv('api-admin', process.env);
const redis = new Redis(env.REDIS_URL_ADMIN, {
  connectTimeout: 5_000,
  maxRetriesPerRequest: 1,
  retryStrategy: () => null,
  connectionName: 'mc-ops',
});
redis.on('error', () => undefined); // the command that needed it rejects
const queues = createJobQueues(redis);
let exit: number;
try {
  if (command.kind === 'jobs') {
    const deps = { redis, queues, prefix: QUEUE_PREFIX, heartbeatKey: WORKER_HEARTBEAT_KEY };
    const problems = await readJobProblems(deps, new Date());
    exit = problems.length === 0 ? 0 : 1;
    process.stdout.write(`${problems.length === 0 ? 'ok' : problems.join('\n')}\n`);
  } else {
    const logger = createLogger({ process: 'api-admin', level: 'error', release: env.RELEASE });
    const sentry = startServerSentry({
      dsn: env.SENTRY_DSN,
      release: env.RELEASE,
      environment: env.APP_ENV,
      process: 'api-admin',
    });
    // The host decides how often (watch.sh: once a day per problem). Per minute, not per hour: a second problem within the
    // hour of the first one is an alert of its own.
    const key = new Date().toISOString().slice(0, 16).replace(':', '-');
    const pushed = await alertService(queues, logger).raise({ type: command.type, to: { kind: 'super' }, key });
    sentry?.report(new ServerProblemError(command.type), { group: ['server', command.type] });
    await sentry?.flush();
    exit = alertExit(pushed, sentry !== undefined);
    process.stdout.write(pushed ? 'alert handed over\n' : 'alert not handed over\n');
  }
} catch {
  exit = 1;
  process.stdout.write('redis_unreachable\n');
}
redis.disconnect();
process.exit(exit);
