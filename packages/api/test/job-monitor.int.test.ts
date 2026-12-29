// PHASE_09 T9.5 — is the worker alive, are its scheduled jobs on time, does a queue pile up? Read by api-admin from
// Redis: a dead worker, a job that stops succeeding, a waiting backlog and an overdue outbox are each found; alerts
// start after five bad checks in a row, go out once per problem however many api-admin containers watch, and again when
// the problem returns more than an hour after its recovery. A lasting problem never hides a new one.
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { AlertService } from '../src/queue/alerts.ts';
import { ROUTINE_PURGE_PRIORITY } from '../src/queue/cdn.ts';
import { SCHEDULES } from '../src/queue/jobs.ts';
import {
  ALERT_AFTER_CHECKS,
  BACKLOG_AFTER_MS,
  JOB_PROBLEMS,
  jobMonitor,
  JobMonitorError,
  type JobProblem,
  MONITOR_CACHE_MS,
  PUSH_REALERT_AFTER_S,
  readJobProblems,
  recordJobRun,
  RECOVERED_AFTER_S,
  startJobRuns,
} from '../src/queue/monitor.ts';
import { createJobQueues, type JobQueues } from '../src/queue/queues.ts';
import { testRedisUrl } from '../src/testing/redis.ts';
import { useTestRedis } from '../src/testing/vitest.ts';
import { captureLogger, silentLogger } from './helpers.ts';

const testRedis = useTestRedis(import.meta.url);
const NOW = new Date('2026-12-23T06:30:00Z');
const MINUTE = 60_000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

let bull: Redis | undefined;
let queues: JobQueues | undefined;
let prefix = '';
let heartbeatKey = '';
const r = () => {
  if (!bull) throw new Error('no redis');
  return bull;
};
const deps = () => {
  if (!queues) throw new Error('no queues');
  return { redis: r(), queues, prefix, heartbeatKey };
};
const problems = (now: Date) => readJobProblems(deps(), now);
const marker = (problem: JobProblem) => `${prefix}:mc:jobs-alerted:${problem}`;
const beat = () => r().set(heartbeatKey, 'x');

beforeAll(() => {
  prefix = `${testRedis().prefix}bull`;
  heartbeatKey = `${prefix}:mc:heartbeat:worker`;
  bull = new Redis(testRedisUrl(), { maxRetriesPerRequest: null });
  queues = createJobQueues(bull, prefix);
});

beforeEach(async () => {
  await r().del(`${prefix}:mc:job-runs`, heartbeatKey, ...JOB_PROBLEMS.map(marker));
});

afterAll(async () => {
  await queues?.close();
  bull?.disconnect();
});

describe('readJobProblems', () => {
  it('no heartbeat: the worker is down, and only that', async () => {
    expect(await problems(NOW)).toEqual(['worker_down']);
  });

  it('a fresh start is fine; each job is late once its own time has passed; a success clears it', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    expect(await problems(NOW)).toEqual([]);
    expect(await problems(at(11))).toEqual(['late:outbox-sweeper', 'late:report-triage']);
    expect(await problems(at(9 * 24 * 60))).toEqual(SCHEDULES.map(({ job }): JobProblem => `late:${job}`));
    await recordJobRun(r(), prefix, 'outbox-sweeper', at(10), { outboxOverdue: false });
    await recordJobRun(r(), prefix, 'report-triage', at(10));
    expect(await problems(at(11))).toEqual([]);
    // A restart keeps the recorded successes: a job that has failed for days stays late.
    await startJobRuns(r(), prefix, at(100));
    expect(await problems(at(100))).toContain('late:outbox-sweeper');
  });

  it('lost Redis data (no record, so no schedulers either) is reported until the worker restarts', async () => {
    await beat();
    expect(await problems(NOW)).toHaveLength(SCHEDULES.length);
    await startJobRuns(r(), prefix, NOW);
    expect(await problems(NOW)).toEqual([]);
  });

  it('push jobs overdue in the outbox, and a queue whose oldest job waits too long', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    await recordJobRun(r(), prefix, 'outbox-sweeper', NOW, { requeued: 1, failedStuck: 0, outboxOverdue: true });
    expect(await problems(NOW)).toEqual(['outbox_overdue']);
    await recordJobRun(r(), prefix, 'outbox-sweeper', NOW, { requeued: 0, failedStuck: 0, outboxOverdue: false });

    const queue = deps().queues.queue('alert-send');
    const old = await queue.add('alert-send', {}, { timestamp: NOW.getTime() - BACKLOG_AFTER_MS - 1 });
    const recent = await queue.add('alert-send', {}, { timestamp: NOW.getTime() - 1_000 });
    expect(await problems(NOW)).toEqual(['backlog:alert-send']);
    await old.remove();
    expect(await problems(NOW)).toEqual([]);
    await recent.remove();
  });

  it('too many failed notifications: as the last hourly snapshot said', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    await recordJobRun(r(), prefix, 'stats-snapshot', NOW, { hour: 'x', ameensChanged: 0, pushFailing: true });
    expect(await problems(NOW)).toEqual(['push_failing']);
    await recordJobRun(r(), prefix, 'outbox-sweeper', NOW, { outboxOverdue: false }); // another job says nothing about it
    expect(await problems(NOW)).toEqual(['push_failing']);
    await recordJobRun(r(), prefix, 'stats-snapshot', NOW, { hour: 'x', ameensChanged: 0 }); // a worker from before F89
    expect(await problems(NOW)).toEqual([]);
  });

  it('a prioritized job (routine CDN purge) counts as waiting too, next to a recent takedown purge', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    const queue = deps().queues.queue('cdn-purge');
    const urgent = await queue.add('cdn-purge', {}, { timestamp: NOW.getTime() });
    const old = { timestamp: NOW.getTime() - BACKLOG_AFTER_MS - 1, priority: ROUTINE_PURGE_PRIORITY };
    const routine = await queue.add('cdn-purge', {}, old);
    expect(await problems(NOW)).toEqual(['backlog:cdn-purge']);
    await routine.remove();
    expect(await problems(NOW)).toEqual([]);
    await urgent.remove();
  });
});

describe('jobMonitor', () => {
  const setup = () => {
    let now = NOW;
    const raised: string[] = [];
    const reported: unknown[] = [];
    const groups: unknown[] = [];
    const alerts: AlertService = {
      raise: ({ type, to }) => {
        raised.push(`${type}:${to.kind}`);
        return Promise.resolve(true);
      },
    };
    const make = () =>
      jobMonitor(
        {
          ...deps(),
          logger: silentLogger(),
          alerts,
          report: (error, context) => {
            reported.push(error);
            groups.push(context.group);
          },
        },
        () => now,
      );
    return {
      raised,
      reported,
      groups,
      make,
      set: (value: Date) => {
        now = value;
      },
    };
  };
  const times = async (n: number, fn: () => Promise<void>) => {
    for (let i = 0; i < n; i += 1) await fn();
  };

  it('late jobs: after five bad checks one alert and one report, from two containers together; again after recovery', async () => {
    await beat();
    const { raised, reported, make, set } = setup();
    const one = make();
    const two = make();
    await times(ALERT_AFTER_CHECKS - 1, () => one.watch());
    await times(ALERT_AFTER_CHECKS - 1, () => two.watch());
    expect(raised).toEqual([]); // a deploy that replaces the worker stays quiet
    await one.watch();
    await two.watch();
    await times(5, () => one.watch());
    expect(raised).toEqual(['jobs_late:super']);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toBeInstanceOf(JobMonitorError);

    await startJobRuns(r(), prefix, NOW);
    await one.watch(); // recovered
    set(at(11));
    await times(ALERT_AFTER_CHECKS, () => one.watch());
    expect(raised).toHaveLength(1); // back within the hour: the same trouble, no new alert (L3)
    for (const { job } of SCHEDULES) {
      const key = marker(`late:${job}`);
      const ttl = await r().ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(RECOVERED_AFTER_S);
      await r().del(key); // the hour is over
    }
    await one.watch();
    expect(raised).toHaveLength(2);
  });

  it('good checks do not extend the quiet hour: a problem that comes and goes is alerted again after it', async () => {
    await beat();
    const { make } = setup();
    const monitor = make();
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    await startJobRuns(r(), prefix, NOW);
    await monitor.watch();
    const key = marker('late:retention');
    await r().expire(key, 100);
    await monitor.watch();
    expect(await r().ttl(key)).toBeLessThanOrEqual(100);
  });

  it('an old small problem does not hide a new serious one (M1)', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    await r().hset(`${prefix}:mc:job-runs`, 'counters-reconcile', at(-9 * 24 * 60).toISOString());
    const { raised, reported, groups, make, set } = setup();
    const monitor = make();
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toHaveLength(1);

    set(at(11)); // two more jobs are late now
    await times(ALERT_AFTER_CHECKS - 1, () => monitor.watch());
    expect(raised).toHaveLength(1);
    await monitor.watch();
    expect(raised).toHaveLength(2);

    await r().del(heartbeatKey);
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toHaveLength(2);
    expect(reported.at(-1)).toMatchObject({ message: 'the worker is not running' });
    // One Sentry issue (and mail) each.
    expect(groups).toEqual([
      ['jobs', 'late:counters-reconcile', '2026-12-23'],
      ['jobs', 'late:outbox-sweeper', 'late:report-triage', '2026-12-23'],
      ['jobs', 'worker_down', '2026-12-23'],
    ]);

    await beat(); // the worker is back; what was alerted before stays alerted
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toHaveLength(2);
  });

  it('the weekly read-only check alerts, but does not turn the public yes/no red', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    await r().hset(`${prefix}:mc:job-runs`, 'counters-reconcile', at(-9 * 24 * 60).toISOString());
    const { make, set } = setup();
    const monitor = make();
    expect(await problems(NOW)).toEqual(['late:counters-reconcile']);
    expect(await monitor.ok()).toBe(true);
    set(at(11));
    expect(await monitor.ok()).toBe(false);
  });

  it('failed notifications: an alert of their own, once a day, and the public yes/no stays green', async () => {
    await beat();
    await startJobRuns(r(), prefix, NOW);
    await recordJobRun(r(), prefix, 'stats-snapshot', NOW, { pushFailing: true });
    const { raised, groups, make, set } = setup();
    const monitor = make();
    expect(await monitor.ok()).toBe(true);
    await times(ALERT_AFTER_CHECKS + 1, () => monitor.watch());
    expect(raised).toEqual(['push_failing:super']);
    expect(groups).toEqual([['jobs', 'push_failing', '2026-12-23']]);
    expect(await r().ttl(marker('push_failing'))).toBeGreaterThan(PUSH_REALERT_AFTER_S - 60);

    set(at(11)); // jobs are late as well: that alert has its own words
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toEqual(['push_failing:super', 'jobs_late:super']);
  });

  it('a dead worker is reported to Sentry, but raises no push it could only send after its return', async () => {
    const { raised, reported, make } = setup();
    const monitor = make();
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toEqual([]);
    expect(reported).toMatchObject([{ message: 'the worker is not running' }]);
  });

  it('a worker that stays dead is a new Sentry issue each day: only new issues are mailed (B14)', async () => {
    const { groups, make, set } = setup();
    const monitor = make();
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    await r().del(marker('worker_down')); // six hours are over
    set(at(24 * 60));
    await monitor.watch();
    expect(groups).toEqual([
      ['jobs', 'worker_down', '2026-12-23'],
      ['jobs', 'worker_down', '2026-12-24'],
    ]);
  });

  it('ok() answers the public route and reads Redis at most every 15 seconds', async () => {
    const { make, set } = setup();
    const monitor = make();
    expect(await monitor.ok()).toBe(false);
    await beat();
    await startJobRuns(r(), prefix, NOW);
    expect(await monitor.ok()).toBe(false); // cached
    set(new Date(NOW.getTime() + MONITOR_CACHE_MS));
    expect(await monitor.ok()).toBe(true);
  });

  it('Redis away: ok() rejects (the route answers 503) and the alert loop goes on', async () => {
    const gone = new Redis(testRedisUrl(), { lazyConnect: true, enableOfflineQueue: false });
    const { logger, lines } = captureLogger();
    const monitor = jobMonitor({
      ...deps(),
      redis: gone,
      logger,
      alerts: { raise: () => Promise.resolve(true) },
    });
    await expect(monitor.ok()).rejects.toThrow();
    await expect(monitor.watch()).resolves.toBeUndefined();
    expect(JSON.stringify(lines())).toContain('job monitor could not read Redis');
    gone.disconnect();
    const stop = monitor.start();
    stop();
  });
});
