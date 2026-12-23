// Are the background jobs alive? (PHASE_09 T9.5, 04 §13.) A dead worker cannot report itself, so the worker only leaves
// traces in Redis — its heartbeat, and when each scheduled job last succeeded — and api-admin reads them: every minute
// for the alerts, and on `GET /api/admin/health/jobs` for the outside uptime monitor (which also notices when api-admin
// itself is gone). Everything lives under the BullMQ prefix, the only key space both processes share (04 §12.2).
import type { Redis } from 'ioredis';

import type { createLogger } from '../logger.ts';
import type { AlertService } from './alerts.ts';
import { JOB_NAMES, type JobName, SCHEDULES } from './jobs.ts';
import type { JobQueues } from './queues.ts';

type Logger = ReturnType<typeof createLogger>;

/** What is wrong, in fixed codes (logs, Sentry, `ops.mjs jobs` on the server — never on the public route). */
export type JobProblem = 'worker_down' | 'outbox_overdue' | `late:${JobName}` | `backlog:${JobName}`;

/** The oldest waiting job of a queue may be this old. */
export const BACKLOG_AFTER_MS = 15 * 60_000;
/** The public route reads Redis at most this often, however often it is called. */
export const MONITOR_CACHE_MS = 15_000;
export const WATCH_INTERVAL_MS = 60_000;
/** Checks in a row with a problem before anyone is alerted: a deploy replaces the worker within this time. */
export const ALERT_AFTER_CHECKS = 5;
/** A problem that stays is alerted again after this long. */
export const REALERT_AFTER_S = 6 * 60 * 60;

/** Hash field next to the jobs' own: '1' while the sweeper sees overdue outbox jobs. */
const OUTBOX_FIELD = 'outbox-overdue';
const runsKey = (prefix: string): string => `${prefix}:mc:job-runs`;
const alertedKey = (prefix: string): string => `${prefix}:mc:jobs-alerted`;

/**
 * Worker start: every scheduled job without a recorded success counts from now, so a new installation is not "late".
 * Recorded successes stay. After a loss of the Redis data nothing is recorded until the worker is restarted — which is
 * also what puts the BullMQ schedulers back — so the monitor reports exactly that.
 */
export async function startJobRuns(redis: Redis, prefix: string, now: Date): Promise<void> {
  for (const { job } of SCHEDULES) await redis.hsetnx(runsKey(prefix), job, now.toISOString());
}

/** Records a scheduled job's success; the outbox sweeper's `result` also says whether push jobs are overdue. */
export async function recordJobRun(
  redis: Redis,
  prefix: string,
  job: JobName,
  at: Date,
  result?: unknown,
): Promise<void> {
  const overdue =
    typeof result === 'object' && result !== null && 'outboxOverdue' in result && result.outboxOverdue === true;
  await redis.hset(runsKey(prefix), {
    [job]: at.toISOString(),
    ...(job === 'outbox-sweeper' ? { [OUTBOX_FIELD]: overdue ? '1' : '0' } : {}),
  });
}

export interface JobMonitorDeps {
  readonly redis: Redis;
  readonly queues: JobQueues;
  readonly prefix: string;
  /** The key the worker keeps alive (apps/server heartbeat.ts). */
  readonly heartbeatKey: string;
}

/**
 * Reads the worker's traces.
 *
 * @returns the problems, none when all is well. A dead worker is reported alone: everything else follows from it.
 * @throws when Redis cannot be read (`/health` reports that on its own).
 */
export async function readJobProblems(deps: JobMonitorDeps, now: Date): Promise<readonly JobProblem[]> {
  if ((await deps.redis.exists(deps.heartbeatKey)) === 0) return ['worker_down'];
  const problems: JobProblem[] = [];
  const runs = await deps.redis.hgetall(runsKey(deps.prefix));
  for (const { job, lateAfterMs } of SCHEDULES) {
    const last = Date.parse(runs[job] ?? '');
    if (Number.isNaN(last) || now.getTime() - last > lateAfterMs) problems.push(`late:${job}`);
  }
  if (runs[OUTBOX_FIELD] === '1') problems.push('outbox_overdue');
  for (const name of JOB_NAMES) {
    // Ascending = oldest first (pinned by stats-snapshot.int). Paused push jobs are `delayed`, so they never count.
    const [oldest] = await deps.queues.queue(name).getJobs(['waiting'], 0, 0, true);
    if (oldest && now.getTime() - oldest.timestamp > BACKLOG_AFTER_MS) problems.push(`backlog:${name}`);
  }
  return problems;
}

/** Sentry groups by name and message: one issue for a dead worker, one for late jobs. */
export class JobMonitorError extends Error {
  constructor(problems: readonly JobProblem[]) {
    super(problems.includes('worker_down') ? 'the worker is not running' : 'background jobs are late or piling up');
    this.name = 'JobMonitorError';
  }
}

export interface JobMonitor {
  /** For the public route: whether everything is fine (at most {@link MONITOR_CACHE_MS} old). Rejects when unknown. */
  ok(): Promise<boolean>;
  /** One round of the alert loop (every {@link WATCH_INTERVAL_MS} once started). Never throws. */
  watch(): Promise<void>;
  /** Starts the alert loop. @returns a stop function. */
  start(): () => void;
}

/**
 * api-admin's monitor. Alerts go to the log, to Sentry (e-mail) and — while the worker that sends pushes is alive — to
 * the Super Admin's phones; once per {@link REALERT_AFTER_S} however many api-admin containers run.
 *
 * @param now - injectable clock (tests).
 */
export function jobMonitor(
  deps: JobMonitorDeps & {
    readonly logger: Logger;
    readonly alerts: AlertService;
    readonly report?: ((error: unknown) => void) | undefined;
  },
  now: () => Date = () => new Date(),
): JobMonitor {
  let cached: { readonly at: number; readonly problems: Promise<readonly JobProblem[]> } | undefined;
  let badChecks = 0;

  const watch = async (): Promise<void> => {
    try {
      const at = now();
      const problems = await readJobProblems(deps, at);
      if (problems.length === 0) {
        badChecks = 0;
        await deps.redis.del(alertedKey(deps.prefix));
        return;
      }
      badChecks += 1;
      if (badChecks < ALERT_AFTER_CHECKS) return;
      const first = await deps.redis.set(alertedKey(deps.prefix), at.toISOString(), 'EX', REALERT_AFTER_S, 'NX');
      if (first !== 'OK') return;
      deps.logger.error({ problems }, 'background jobs need attention');
      deps.report?.(new JobMonitorError(problems));
      if (!problems.includes('worker_down')) {
        const key = at.toISOString().slice(0, 16).replace(':', '-');
        await deps.alerts.raise({ type: 'jobs_late', to: { kind: 'super' }, key });
      }
    } catch (error) {
      deps.logger.warn({ err: error }, 'job monitor could not read Redis');
    }
  };

  return {
    async ok() {
      const at = now().getTime();
      if (!cached || at - cached.at >= MONITOR_CACHE_MS) cached = { at, problems: readJobProblems(deps, now()) };
      return (await cached.problems).length === 0;
    },
    watch,
    start() {
      const timer = setInterval(() => void watch(), WATCH_INTERVAL_MS);
      return () => {
        clearInterval(timer);
      };
    },
  };
}
