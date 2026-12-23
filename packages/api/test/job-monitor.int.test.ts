// PHASE_09 T9.5 — is the worker alive, are its scheduled jobs on time, does a queue pile up? Read by api-admin from
// Redis: a dead worker, a job that stops succeeding, a waiting backlog and an overdue outbox are each found; alerts
// start after five bad checks in a row, go out once however many api-admin containers watch, and again after recovery.
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { AlertService } from '../src/queue/alerts.ts';
import { SCHEDULES } from '../src/queue/jobs.ts';
import {
  ALERT_AFTER_CHECKS,
  BACKLOG_AFTER_MS,
  jobMonitor,
  JobMonitorError,
  type JobProblem,
  MONITOR_CACHE_MS,
  readJobProblems,
  recordJobRun,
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
const beat = () => r().set(heartbeatKey, 'x');

beforeAll(() => {
  prefix = `${testRedis().prefix}bull`;
  heartbeatKey = `${prefix}:mc:heartbeat:worker`;
  bull = new Redis(testRedisUrl(), { maxRetriesPerRequest: null });
  queues = createJobQueues(bull, prefix);
});

beforeEach(async () => {
  await r().del(`${prefix}:mc:job-runs`, `${prefix}:mc:jobs-alerted`, heartbeatKey);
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
});

describe('jobMonitor', () => {
  const setup = () => {
    let now = NOW;
    const raised: string[] = [];
    const reported: unknown[] = [];
    const alerts: AlertService = {
      raise: ({ type, to }) => {
        raised.push(`${type}:${to.kind}`);
        return Promise.resolve(true);
      },
    };
    const make = () =>
      jobMonitor({ ...deps(), logger: silentLogger(), alerts, report: (error) => reported.push(error) }, () => now);
    return {
      raised,
      reported,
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
    expect(raised).toHaveLength(2);
  });

  it('a dead worker is reported to Sentry, but raises no push it could only send after its return', async () => {
    const { raised, reported, make } = setup();
    const monitor = make();
    await times(ALERT_AFTER_CHECKS, () => monitor.watch());
    expect(raised).toEqual([]);
    expect(reported).toMatchObject([{ message: 'the worker is not running' }]);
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
