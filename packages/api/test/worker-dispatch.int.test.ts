// 01 §5.8 — every scheduled / follow-up job is wired into the real worker: one job per queue of Phases 05 and 08 (UPI
// change-lock, drives, report triage, SLA alerts, CDN purge, media access, retention dry run, stats) runs to
// completion through `startJobWorkers` on the Docker MongoDB + Redis; a forged payload fails without running.
import { idText, isId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { seedPublicId } from '@mc/db/seed';
import { COUNTER_CHECK_MAX_MS } from '@mc/db/state';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runDevSeed } from '../src/jobs/seed.ts';
import { processCountersReconcile } from '../src/jobs/stats/reconcile.ts';
import { type RunningJobWorkers, startJobWorkers } from '../src/jobs/worker.ts';
import type { CdnPurger } from '../src/media/cdn-purge.ts';
import { redisSendLedger } from '../src/push/ledger.ts';
import type { PushSender } from '../src/push/sender.ts';
import { alertService } from '../src/queue/alerts.ts';
import { JOB_TIMEOUT_MS, SCHEDULES } from '../src/queue/jobs.ts';
import { testRedisUrl } from '../src/testing/redis.ts';
import { useTestRedis } from '../src/testing/vitest.ts';
import { silentLogger } from './helpers.ts';

const testRedis = useTestRedis(import.meta.url);
const NOW = new Date('2026-11-14T06:30:00Z');

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let bull: Redis | undefined;
let workers: RunningJobWorkers | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const w = () => {
  if (!workers) throw new Error('no workers');
  return workers;
};

const purgedTags: string[][] = [];
const purger: CdnPurger = {
  purge: () => Promise.resolve(),
  purgeTags: (tags) => {
    purgedTags.push([...tags]);
    return Promise.resolve();
  },
};
const sentTo: string[] = [];
const sender: PushSender = {
  send: (target) => {
    sentTo.push(target.endpoint);
    if (target.endpoint.endsWith('/broken')) return Promise.reject(new Error('push service broke'));
    return Promise.resolve({ kind: 'sent' });
  },
};

/** The job's final state (polls; BullMQ needs a QueueEvents connection for `waitUntilFinished`). */
async function settled(queue: Queue, id: string): Promise<string> {
  for (let i = 0; i < 200; i += 1) {
    const state = await (await queue.getJob(id))?.getState();
    if (state === 'completed' || state === 'failed') return state;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return 'timeout';
}

beforeAll(async () => {
  test = await createTestDatabase('worker-dispatch');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  await runDevSeed(asSystem.handle, 'local', NOW);
  bull = new Redis(testRedisUrl(), { maxRetriesPerRequest: null });
  workers = await startJobWorkers({
    db: asSystem.handle,
    connection: bull,
    ledger: redisSendLedger(testRedis().redis),
    sender,
    logger: silentLogger(),
    clock: { now: () => NOW },
    prefix: `${testRedis().prefix}bull`,
    cdnPurger: purger,
    retention: { media: undefined, purger, mediaOrigin: undefined, privateFiles: undefined },
    cloudinaryUsage: () => Promise.resolve({ usedPercent: 12 }),
    jobOptions: { 'cdn-purge': { attempts: 1 }, 'media-access': { attempts: 1 }, 'alert-send': { attempts: 1 } },
  });
});

afterAll(async () => {
  await workers?.close();
  bull?.disconnect();
  await asSystem?.dispose();
  await test?.dispose();
});

describe('an alert to a phone that is no longer in the database (#232 AM2)', () => {
  it('is sent, and its push keys are gone from Redis afterwards — sent or failed', async () => {
    const alerts = alertService(w().queues, silentLogger());
    const queue = w().queues.queue('alert-send');
    for (const label of ['works', 'broken']) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/${label}`;
      const keys = { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) };
      const to = { kind: 'phone', locale: 'ur', subscription: { endpoint, keys } } as const;
      expect(await alerts.raise({ type: 'login_ended', to, key: label })).toBe(true);
      await expect.poll(() => sentTo, { timeout: 10_000 }).toContain(endpoint);
      await expect.poll(() => queue.getJob(`alert.login_ended.${label}`), { timeout: 10_000 }).toBeUndefined();
    }
    expect(await queue.getJobCounts('completed', 'failed', 'waiting', 'delayed')).toEqual({
      completed: 0,
      failed: 0,
      waiting: 0,
      delayed: 0,
    });
    // The worker was dead for more than three days (AN6): the job and its keys go, and nobody gets old news.
    const endpoint = 'https://fcm.googleapis.com/fcm/send/three-days';
    const stale = { endpoint, keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } };
    await queue.add(
      'alert-send',
      {
        alertId: 'login_ended.three-days',
        to: { kind: 'phone', locale: 'en', subscription: stale },
        alert: { type: 'login_ended', params: {} },
      },
      {
        jobId: 'alert.login_ended.three-days',
        timestamp: Date.now() - 73 * 60 * 60_000,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
    await expect.poll(() => queue.getJob('alert.login_ended.three-days'), { timeout: 10_000 }).toBeUndefined();
    expect(sentTo).not.toContain(endpoint);
    // An endpoint outside the allow-list never becomes a job.
    const subscription = { endpoint: 'https://example.com/x', keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } };
    expect(
      await alerts.raise({ type: 'login_ended', to: { kind: 'phone', locale: 'en', subscription }, key: 'evil' }),
    ).toBe(false);
  });
});

describe('the worker runs every job of Phases 05 and 08', () => {
  it('each queue’s job completes through the real dispatcher', async () => {
    const item: unknown = (
      await t()
        .db.collection('items')
        .findOne({ public_id: seedPublicId('alpha', 0) })
    )?.['_id'];
    if (!isId(item)) throw new Error('seed post missing');
    const tags: string[] = ['m-test'];
    const jobs = [
      ['cdn-purge', { tags }],
      ['media-access', { itemId: idText(item) }],
      ['sla-alerts', {}],
      ['report-triage', {}],
      ['payment-activate', {}],
      ['campaign-close', {}],
      ['retention', { dryRun: true }],
      ['stats-snapshot', {}],
      ['counters-reconcile', {}],
    ] as const;
    for (const [name, payload] of jobs) {
      await w().queues.enqueue(name, payload, { jobId: `dispatch.${name}` });
    }
    for (const [name] of jobs) {
      expect(await settled(w().queues.queue(name), `dispatch.${name}`), name).toBe('completed');
    }
    expect(purgedTags).toContainEqual(['m-test']);
    expect(await t().db.collection('stats_snapshots').countDocuments()).toBe(1);
    expect(await t().db.collection('audit_log').countDocuments({ action: 'retention.run' })).toBeGreaterThan(0);
  });

  it('leaves the traces the job monitor reads: every scheduled job from the start, then each scheduled success (T9.5)', async () => {
    const key = `${testRedis().prefix}bull:mc:job-runs`;
    const client = new Redis(testRedisUrl());
    try {
      const started = await client.hgetall(key);
      expect(Object.keys(started)).toEqual(expect.arrayContaining(SCHEDULES.map(({ job }) => job)));
      // The run asked for by hand above does not count (a retention dry run is no retention)…
      const queue = w().queues.queue('retention');
      expect(await settled(queue, 'dispatch.retention')).toBe('completed');
      expect(await client.hget(key, 'retention')).toBe(started['retention']);
      // …a scheduled one does.
      await queue.upsertJobScheduler('now', { every: 60_000, limit: 1 }, { name: 'retention', data: { dryRun: true } });
      await expect.poll(() => client.hget(key, 'retention'), { timeout: 10_000 }).not.toBe(started['retention']);
      await queue.removeJobScheduler('now');
    } finally {
      client.disconnect();
    }
  });

  it('counters-reconcile reports a wrong counter and changes nothing (T9.5)', async () => {
    if (!asSystem) throw new Error('no mc_system handle');
    const reported: unknown[] = [];
    const deps = { db: asSystem.handle, logger: silentLogger(), report: (error: unknown) => reported.push(error) };
    expect((await processCountersReconcile(deps)).total).toBe(0);
    expect(reported).toEqual([]);
    const stats = t().db.collection('masjid_stats');
    const row = await stats.findOneAndUpdate({}, { $inc: { followers: 3 } }, { returnDocument: 'after' });
    expect((await processCountersReconcile(deps)).drift.followers).toBe(1);
    expect(reported).toMatchObject([{ name: 'CounterDriftError', total: 1 }]);
    expect((await stats.findOne({}))?.['followers']).toBe(row?.['followers']);
    await stats.updateOne({}, { $inc: { followers: -3 } });
    // MongoDB gives up before the job does, so a slow check never runs on behind its retry (security review L6).
    expect(COUNTER_CHECK_MAX_MS).toBeLessThan(JOB_TIMEOUT_MS['counters-reconcile']);
  });

  it('a forged payload (written around the producer’s schema check) fails and runs nothing', async () => {
    const queue = w().queues.queue('cdn-purge');
    const before = purgedTags.length;
    await queue.add('cdn-purge', { tags: ['not a tag'] }, { jobId: 'dispatch.forged', attempts: 1 });
    expect(await settled(queue, 'dispatch.forged')).toBe('failed');
    expect(purgedTags).toHaveLength(before);
  });
});
