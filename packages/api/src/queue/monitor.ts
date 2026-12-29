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
export type JobProblem = 'worker_down' | 'outbox_overdue' | 'push_failing' | `late:${JobName}` | `backlog:${JobName}`;

/** The oldest waiting job of a queue may be this old. */
export const BACKLOG_AFTER_MS = 15 * 60_000;
/** The public route reads Redis at most this often, however often it is called. */
export const MONITOR_CACHE_MS = 15_000;
export const WATCH_INTERVAL_MS = 60_000;
/** Checks in a row with a problem before anyone is alerted: a deploy replaces the worker within this time. */
export const ALERT_AFTER_CHECKS = 5;
/** A problem that stays is alerted again after this long. */
export const REALERT_AFTER_S = 6 * 60 * 60;
/** … but failed deliveries stay in their figure (the last 24 hours) for a day: one bad hour is one alert. */
export const PUSH_REALERT_AFTER_S = 24 * 60 * 60;
/** A problem that went away is new again this long after its first good check: one that comes and goes stays quiet. */
export const RECOVERED_AFTER_S = 60 * 60;

/**
 * Alerted, but not part of the public yes/no: the weekly counter check only reads, so nobody misses anything while it is
 * late — and a monitor that is red for days would hide a dead worker. Failed deliveries stay in the figure for a day, so
 * they are left out for the same reason.
 */
const NOT_PUBLIC: ReadonlySet<JobProblem> = new Set<JobProblem>([
  'late:counters-reconcile',
  'backlog:counters-reconcile',
  'push_failing',
]);
/** Every code there is. */
export const JOB_PROBLEMS: readonly JobProblem[] = [
  'worker_down',
  'outbox_overdue',
  'push_failing',
  ...SCHEDULES.map(({ job }): JobProblem => `late:${job}`),
  ...JOB_NAMES.map((job): JobProblem => `backlog:${job}`),
];

/** Hash field next to the jobs' own: '1' while the sweeper sees overdue outbox jobs. */
const OUTBOX_FIELD = 'outbox-overdue';
/** The same for `stats-snapshot`: '1' while too many notifications fail (jobs/stats/snapshot.ts `pushFailing`). */
const PUSH_FIELD = 'push-failing';
const runsKey = (prefix: string): string => `${prefix}:mc:job-runs`;
/** One marker per problem, so a lasting small one never hides a new one. */
const alertedKey = (prefix: string, problem: JobProblem): string => `${prefix}:mc:jobs-alerted:${problem}`;

/**
 * Worker start: every scheduled job without a recorded success counts from now, so a new installation is not "late".
 * Recorded successes stay. After a loss of the Redis data nothing is recorded until the worker is restarted — which is
 * also what puts the BullMQ schedulers back — so the monitor reports exactly that.
 */
export async function startJobRuns(redis: Redis, prefix: string, now: Date): Promise<void> {
  for (const { job } of SCHEDULES) await redis.hsetnx(runsKey(prefix), job, now.toISOString());
}

/**
 * Records a scheduled job's success; the outbox sweeper's `result` also says whether push jobs are overdue, the hourly
 * snapshot's whether too many notifications fail.
 */
export async function recordJobRun(
  redis: Redis,
  prefix: string,
  job: JobName,
  at: Date,
  result?: unknown,
): Promise<void> {
  const said = typeof result === 'object' && result !== null ? result : {};
  const overdue = 'outboxOverdue' in said && said.outboxOverdue === true;
  const failing = 'pushFailing' in said && said.pushFailing === true;
  await redis.hset(runsKey(prefix), {
    [job]: at.toISOString(),
    ...(job === 'outbox-sweeper' ? { [OUTBOX_FIELD]: overdue ? '1' : '0' } : {}),
    ...(job === 'stats-snapshot' ? { [PUSH_FIELD]: failing ? '1' : '0' } : {}),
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
  if (runs[PUSH_FIELD] === '1') problems.push('push_failing');
  for (const name of JOB_NAMES) {
    // Ascending = the oldest of each state (pinned by stats-snapshot.int). Jobs with a priority wait in a state of their
    // own (routine CDN purges, queue/cdn.ts). Paused push jobs are `delayed`, so they never count.
    const oldest = await deps.queues.queue(name).getJobs(['waiting', 'prioritized'], 0, 0, true);
    if (oldest.some((job) => now.getTime() - job.timestamp > BACKLOG_AFTER_MS)) problems.push(`backlog:${name}`);
  }
  return problems;
}

/** What Sentry shows (and mails): the new problems, in fixed codes. */
export class JobMonitorError extends Error {
  constructor(problems: readonly JobProblem[]) {
    super(
      problems.includes('worker_down')
        ? 'the worker is not running'
        : `background jobs need attention: ${problems.join(', ')}`,
    );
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
 * the Super Admin's phones: once per problem and {@link REALERT_AFTER_S} (failed deliveries:
 * {@link PUSH_REALERT_AFTER_S}), however many api-admin containers run.
 *
 * @param now - injectable clock (tests).
 */
export function jobMonitor(
  deps: JobMonitorDeps & {
    readonly logger: Logger;
    readonly alerts: AlertService;
    /** Sentry; `group` makes each set of problems, on each day, an issue of its own: only new issues are mailed. */
    readonly report?: ((error: unknown, context: { readonly group: readonly string[] }) => void) | undefined;
  },
  now: () => Date = () => new Date(),
): JobMonitor {
  let cached: { readonly at: number; readonly problems: Promise<readonly JobProblem[]> } | undefined;
  const badChecks = new Map<JobProblem, number>();

  /** Takes the markers of `problems`, all in one step: two containers never share one round's alert. @returns the new ones. */
  const claim = async (problems: readonly JobProblem[], at: Date): Promise<readonly JobProblem[]> => {
    if (problems.length === 0) return [];
    const transaction = deps.redis.multi();
    for (const problem of problems) {
      const quietS = problem === 'push_failing' ? PUSH_REALERT_AFTER_S : REALERT_AFTER_S;
      transaction.set(alertedKey(deps.prefix, problem), at.toISOString(), 'EX', quietS, 'NX');
    }
    const replies = await transaction.exec();
    return problems.filter((_, i) => replies?.[i]?.[1] === 'OK');
  };

  /** The problems that are gone may be alerted again from {@link RECOVERED_AFTER_S} on (`LT`: never later than that). */
  const release = async (problems: readonly JobProblem[]): Promise<void> => {
    const pipeline = deps.redis.pipeline();
    for (const problem of problems) pipeline.expire(alertedKey(deps.prefix, problem), RECOVERED_AFTER_S, 'LT');
    await pipeline.exec();
  };

  const watch = async (): Promise<void> => {
    try {
      const at = now();
      const problems = await readJobProblems(deps, at);
      const gone = JOB_PROBLEMS.filter((problem) => !problems.includes(problem));
      for (const problem of gone) badChecks.delete(problem);
      for (const problem of problems) badChecks.set(problem, (badChecks.get(problem) ?? 0) + 1);
      // Behind a dead worker the other problems are unknown, not gone: their markers stay.
      if (!problems.includes('worker_down')) await release(gone);

      const lasting = problems.filter((problem) => (badChecks.get(problem) ?? 0) >= ALERT_AFTER_CHECKS);
      const fresh = await claim(lasting, at);
      if (fresh.length === 0) return;
      deps.logger.error({ problems, new: fresh }, 'background jobs need attention');
      deps.report?.(new JobMonitorError(fresh), { group: ['jobs', ...fresh, at.toISOString().slice(0, 10)] });
      if (!fresh.includes('worker_down')) {
        const key = at.toISOString().slice(0, 16).replace(':', '-');
        if (fresh.includes('push_failing')) {
          await deps.alerts.raise({ type: 'push_failing', to: { kind: 'super' }, key });
        }
        if (fresh.some((problem) => problem !== 'push_failing')) {
          await deps.alerts.raise({ type: 'jobs_late', to: { kind: 'super' }, key });
        }
      }
    } catch (error) {
      deps.logger.warn({ err: error }, 'job monitor could not read Redis');
    }
  };

  return {
    async ok() {
      const at = now().getTime();
      if (!cached || at - cached.at >= MONITOR_CACHE_MS) cached = { at, problems: readJobProblems(deps, now()) };
      return (await cached.problems).every((problem) => NOT_PUBLIC.has(problem));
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
