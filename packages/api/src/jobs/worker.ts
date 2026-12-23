// The worker's job runtime (01 §5.8, PHASE_04 T4.1): one BullMQ Worker per queue with its processor, every payload
// validated again before it runs (an invalid one fails at once, never retried), a deadline per run, the kill switch
// as a delay (the job waits, it is not lost or failed — T4.7), failures logged and reported on their last attempt,
// and the schedulers in Asia/Kolkata. Only the worker entrypoint (and tests) start it.
import type { DbHandle } from '@mc/db';
import type { CloudinaryStats } from '@mc/db/state';
import { type Clock, systemClock } from '@mc/shared/clock';
import { DelayedError, type Job, type JobsOptions, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import type { createLogger } from '../logger.ts';
import type { CdnPurger } from '../media/cdn-purge.ts';
import type { SendLedger } from '../push/ledger.ts';
import type { PushSender } from '../push/sender.ts';
import { alertService } from '../queue/alerts.ts';
import {
  InvalidJobPayloadError,
  JOB_NAMES,
  JOB_TIMEOUT_MS,
  type JobName,
  parseJobPayload,
  PUSH_BACKOFF,
  QUEUE_PREFIX,
  SCHEDULES,
} from '../queue/jobs.ts';
import { recordJobRun, startJobRuns } from '../queue/monitor.ts';
import { createJobQueues, type JobQueues } from '../queue/queues.ts';
import { processAlertSend } from './alerts/send.ts';
import { processCampaignClose } from './campaigns/close.ts';
import { processMediaAccess } from './cdn/media-access.ts';
import { processCdnPurge } from './cdn/purge.ts';
import { processPaymentActivate } from './payments/activate.ts';
import { processFanout, PushPausedError } from './push/fanout.ts';
import { processSendBatch, PushRetryError } from './push/send-batch.ts';
import { processOutboxSweep } from './push/sweeper.ts';
import { processSlaAlerts } from './reports/sla-alerts.ts';
import { processReportTriage } from './reports/triage.ts';
import { processRetention, type RetentionDeps } from './retention/run.ts';
import { processCountersReconcile } from './stats/reconcile.ts';
import { processStatsSnapshot } from './stats/snapshot.ts';

type Logger = ReturnType<typeof createLogger>;

/** How long a paused job waits before it looks at the kill switch again. */
export const PAUSE_RECHECK_MS = 60_000;
/** Jobs of one queue running at once in this process (send batches each keep 50 requests in flight). */
export const DEFAULT_CONCURRENCY: Readonly<Record<JobName, number>> = {
  'push-fanout': 2,
  'push-send-batch': 4,
  'alert-send': 2,
  'outbox-sweeper': 1,
  'cdn-purge': 1,
  'media-access': 1,
  'sla-alerts': 1,
  'report-triage': 1,
  'payment-activate': 1,
  'campaign-close': 1,
  retention: 1,
  'stats-snapshot': 1,
  'counters-reconcile': 1,
};
/**
 * Queue-wide rate limits (BullMQ `limiter`). `cdn-purge`: Cloudflare Free allows 5 tag-purge requests a minute (bucket
 * 25 — media/cdn-purge.ts); 4 a minute stays under it, so takedown purges (run first — they carry no priority) are not
 * refused because routine purges used the budget (security re-review N-M1).
 */
export const DEFAULT_LIMITERS: Readonly<Partial<Record<JobName, { readonly max: number; readonly duration: number }>>> =
  {
    'cdn-purge': { max: 4, duration: 60_000 },
  };
export const SCHEDULE_TIME_ZONE = 'Asia/Kolkata';

export interface JobWorkerDeps {
  readonly db: DbHandle;
  /** BullMQ connection (`maxRetriesPerRequest: null`, no ioredis keyPrefix). */
  readonly connection: Redis;
  readonly ledger: SendLedger;
  readonly sender: PushSender;
  readonly logger: Logger;
  readonly clock?: Clock;
  /** BullMQ key prefix; tests pass their per-file prefix. */
  readonly prefix?: string;
  readonly concurrency?: Partial<Record<JobName, number>>;
  /** Rate limits per queue (default {@link DEFAULT_LIMITERS}; tests pass `{}` to run without them). */
  readonly limiters?: Partial<Record<JobName, { readonly max: number; readonly duration: number }>>;
  /** Install the schedulers (off in tests, which run the sweeper themselves). */
  readonly schedulers?: boolean;
  /** Reports a job's final failure (Sentry). */
  readonly report?: (error: unknown) => void;
  /** The kill-switch re-check delay (tests shorten it). */
  readonly pauseRecheckMs?: number;
  /** Per-job option overrides (tests shorten the backoff). */
  readonly jobOptions?: Partial<Record<JobName, JobsOptions>>;
  /** Cloudflare purge by tag for takedowns (T8.2); absent locally (nothing in front to purge). */
  readonly cdnPurger?: CdnPurger | undefined;
  /** `retention`'s media part (PHASE_06 T6.4): the worker's media store, the CDN purger, env MEDIA_ORIGIN. */
  readonly retention?: Pick<RetentionDeps, 'media' | 'purger' | 'mediaOrigin' | 'privateFiles'>;
  /** `stats-snapshot` (T8.10): Cloudinary's monthly usage — absent locally. */
  readonly cloudinaryUsage?: (() => Promise<CloudinaryStats>) | undefined;
}

export class JobTimeoutError extends Error {
  constructor(name: JobName, ms: number) {
    super(`${name} did not finish within ${String(ms)} ms`);
    this.name = 'JobTimeoutError';
  }
}

/**
 * Runs `start` with the job's deadline. When it passes, the run's signal is aborted with a {@link JobTimeoutError} and
 * the returned promise rejects with it at once; processors that take the signal stop between sends / pages (F62), so a
 * timed-out run no longer keeps sending next to its retry.
 */
export async function withTimeout<T>(
  name: JobName,
  start: (signal: AbortSignal) => Promise<T>,
  ms: number = JOB_TIMEOUT_MS[name],
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      start(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new JobTimeoutError(name, ms);
          controller.abort(error);
          reject(error);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * BullMQ `backoffStrategy` for {@link PUSH_BACKOFF} (F63): `delay × 2^(attempt−1)` like `exponential`, but at least the
 * push service's `Retry-After` carried by a {@link PushRetryError}. Attempts still count, so a service that keeps
 * answering 429 cannot keep a job alive forever.
 *
 * @param baseDelayMs - the job's `backoff.delay`.
 * @returns the wait in ms before the next attempt.
 */
export function pushBackoffMs(attemptsMade: number, baseDelayMs: number, err?: Error): number {
  const exponential = Math.round(2 ** Math.max(0, attemptsMade - 1) * baseDelayMs);
  const hinted = err instanceof PushRetryError && err.retryAfterS !== undefined ? err.retryAfterS * 1000 : 0;
  return Math.max(exponential, hinted);
}

/** The job's `backoff.delay` (a number backoff is the delay itself). */
function backoffDelayOf(job: { readonly opts: JobsOptions } | undefined): number {
  const backoff = job?.opts.backoff;
  if (typeof backoff === 'number') return backoff;
  return backoff?.delay ?? 0;
}

export interface RunningJobWorkers {
  readonly queues: JobQueues;
  /** Waits until every worker is connected. */
  ready(): Promise<void>;
  close(): Promise<void>;
}

/** Starts a worker for every queue. */
export async function startJobWorkers(deps: JobWorkerDeps): Promise<RunningJobWorkers> {
  const clock = deps.clock ?? systemClock;
  const prefix = deps.prefix ?? QUEUE_PREFIX;
  const queues = createJobQueues(deps.connection, prefix, deps.jobOptions);
  const pauseMs = deps.pauseRecheckMs ?? PAUSE_RECHECK_MS;
  const common = { db: deps.db, clock, logger: deps.logger };

  /** Validates `data` for `name` (invalid → InvalidJobPayloadError) and runs its processor. */
  const run = (
    name: JobName,
    data: unknown,
    { final, waitedMs }: { readonly final: boolean; readonly waitedMs: number },
    signal: AbortSignal,
  ): Promise<unknown> => {
    switch (name) {
      case 'push-fanout':
        return processFanout({ ...common, queues, signal }, parseJobPayload(name, data));
      case 'push-send-batch':
        return processSendBatch({ ...common, ledger: deps.ledger, sender: deps.sender }, parseJobPayload(name, data), {
          final,
          signal,
        });
      case 'alert-send':
        return processAlertSend({ ...common, sender: deps.sender, signal }, parseJobPayload(name, data), {
          final,
          waitedMs,
        });
      case 'outbox-sweeper':
        parseJobPayload(name, data);
        return processOutboxSweep({ ...common, queues });
      case 'cdn-purge':
        return processCdnPurge({ purger: deps.cdnPurger, logger: deps.logger }, parseJobPayload(name, data));
      case 'media-access': {
        const payload = parseJobPayload(name, data);
        return processMediaAccess(
          {
            db: deps.db,
            media: deps.retention?.media,
            purger: deps.cdnPurger,
            mediaOrigin: deps.retention?.mediaOrigin,
            logger: deps.logger,
          },
          payload,
        );
      }
      case 'sla-alerts':
        parseJobPayload(name, data);
        return processSlaAlerts({ ...common, queues, report: deps.report });
      case 'report-triage':
        parseJobPayload(name, data);
        return processReportTriage({ ...common, queues });
      case 'payment-activate':
        parseJobPayload(name, data);
        return processPaymentActivate({ ...common, queues });
      case 'campaign-close':
        parseJobPayload(name, data);
        return processCampaignClose(common);
      case 'retention':
        return processRetention(
          { ...common, ...deps.retention, alerts: alertService(queues, deps.logger) },
          parseJobPayload(name, data),
        );
      case 'stats-snapshot':
        parseJobPayload(name, data);
        return processStatsSnapshot({
          ...common,
          queues,
          alerts: alertService(queues, deps.logger),
          cloudinaryUsage: deps.cloudinaryUsage,
        });
      case 'counters-reconcile':
        parseJobPayload(name, data);
        return processCountersReconcile({ db: deps.db, logger: deps.logger, report: deps.report });
    }
  };

  const processor =
    (name: JobName) =>
    async (job: Job, token?: string): Promise<unknown> => {
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      try {
        return await withTimeout(name, (signal) =>
          run(name, job.data, { final, waitedMs: Date.now() - job.timestamp }, signal),
        );
      } catch (error) {
        if (error instanceof InvalidJobPayloadError) throw new UnrecoverableError(error.message);
        if (error instanceof PushPausedError) {
          await job.moveToDelayed(Date.now() + pauseMs, token);
          throw new DelayedError();
        }
        throw error;
      }
    };

  const limiterOf = (name: JobName) => {
    const limit = (deps.limiters ?? DEFAULT_LIMITERS)[name];
    return limit ? { limiter: { max: limit.max, duration: limit.duration } } : {};
  };
  const workers = JOB_NAMES.map((name) => {
    const worker = new Worker(name, processor(name), {
      connection: deps.connection,
      prefix,
      concurrency: deps.concurrency?.[name] ?? DEFAULT_CONCURRENCY[name],
      ...limiterOf(name),
      settings: {
        // Only asked for non-built-in backoff types, i.e. PUSH_BACKOFF.
        backoffStrategy: (attemptsMade, type, err, job) => {
          if (type !== PUSH_BACKOFF) throw new Error(`unknown backoff type ${String(type)}`);
          return pushBackoffMs(attemptsMade, backoffDelayOf(job), err);
        },
      },
    });
    worker.on('failed', (job, error) => {
      const attempts = job?.opts.attempts ?? 1;
      const last = (job?.attemptsMade ?? attempts) >= attempts || error instanceof UnrecoverableError;
      const entry = {
        job: name,
        id: job?.id,
        attempt: job?.attemptsMade,
        err: { name: error.name, message: error.message },
      };
      if (last) {
        deps.logger.error(entry, 'job failed (no attempts left)');
        deps.report?.(error);
      } else deps.logger.warn(entry, 'job failed; will retry');
    });
    // T9.5: api-admin's monitor reads when each scheduled job last succeeded. Only scheduled runs count (a Super Admin's
    // retention dry run is no retention), on the real clock.
    worker.on('completed', (job, result: unknown) => {
      if (job.repeatJobKey === undefined) return;
      recordJobRun(deps.connection, prefix, name, new Date(), result).catch((error: unknown) => {
        deps.logger.warn({ err: error, job: name }, 'job run not recorded');
      });
    });
    worker.on('error', (error) => {
      deps.logger.error({ job: name, err: { name: error.name, message: error.message } }, 'job worker error');
    });
    return worker;
  });

  if (deps.schedulers ?? true) {
    for (const schedule of SCHEDULES) {
      await queues
        .queue(schedule.job)
        .upsertJobScheduler(
          schedule.job,
          { pattern: schedule.pattern, tz: SCHEDULE_TIME_ZONE },
          { name: schedule.job, data: {} },
        );
    }
    await startJobRuns(deps.connection, prefix, new Date());
  }

  return {
    queues,
    async ready() {
      await Promise.all(workers.map((worker) => worker.waitUntilReady()));
    },
    async close() {
      await Promise.all(workers.map((worker) => worker.close()));
      await queues.close();
    },
  };
}
