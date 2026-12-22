import { readFileSync } from 'node:fs';

import type { DbHandle } from '@mc/db';
import { ShiftableClock } from '@mc/shared/clock';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createAdminApp, createPublicApp } from '../src/app.ts';
import type { JobQueues } from '../src/queue/queues.ts';
import { type AdminHookContext, TEST_HOOKS_MARKER, testHookRoutes, WORKER_CLOCK_KEY } from '../src/test-hooks/index.ts';
import { captureLogger, silentLogger } from './helpers.ts';

// 10 §3: e2e test hooks work when an entrypoint mounts them, and are absent from the route table and the
// OpenAPI document otherwise. (Which builds/images contain them is checked by apps/server and CI.)

const base = { release: 'test-sha', trustedProxyMode: 'none' } as const;

function withHooks(start = Date.parse('2026-10-13T10:00:00Z')) {
  let real = start;
  const clock = new ShiftableClock(() => real);
  const created = createPublicApp({
    ...base,
    logger: silentLogger(),
    clock,
    testRoutes: testHookRoutes({ service: 'api-public', clock }),
  });
  return {
    ...created,
    clock,
    tick: (ms: number) => {
      real += ms;
    },
  };
}

describe('test hooks mounted (test-hook mode)', () => {
  it('GET /test/clock reports the process clock and the module marker', async () => {
    const { app } = withHooks();
    const response = await request(app).get('/api/v1/test/clock');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ now: '2026-10-13T10:00:00.000Z', marker: TEST_HOOKS_MARKER });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('PUT sets, advances and resets the clock; time keeps flowing after a jump', async () => {
    const { app, tick } = withHooks();
    const put = async (body: object) => {
      const response = await request(app).put('/api/v1/test/clock').send(body);
      return (response.body as { now: string }).now; // shape checked by the route's response schema
    };
    expect(await put({ set: '2026-11-01T00:00:00Z' })).toBe('2026-11-01T00:00:00.000Z');
    tick(1_500);
    expect(await put({ advanceMs: 24 * 60 * 60_000 })).toBe('2026-11-02T00:00:01.500Z');
    expect(await put({ reset: true })).toBe('2026-10-13T10:00:01.500Z');
  });

  it('rejects malformed changes with VALIDATION_FAILED (strict bodies)', async () => {
    const { app } = withHooks();
    for (const body of [{ set: 'tomorrow' }, { set: '2026-11-01T00:00:00Z', extra: 1 }, { advanceMs: 1.5 }, {}]) {
      const response = await request(app).put('/api/v1/test/clock').send(body);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('the admin app mounts them under /api/admin and logs a loud warning', async () => {
    const clock = new ShiftableClock();
    const { logger, lines } = captureLogger();
    const { app } = createAdminApp({ ...base, logger, testRoutes: testHookRoutes({ service: 'api-admin', clock }) });
    expect((await request(app).get('/api/admin/test/clock')).status).toBe(200);
    expect(lines().some((line) => line['msg'] === 'TEST HOOKS ENABLED (APP_ENV=local, NODE_ENV=test)')).toBe(true);
  });

  it('DELETE /test/rate-limits clears the counters (only when the entrypoint provides a reset)', async () => {
    const clock = new ShiftableClock();
    let resets = 0;
    const resetRateLimits = () => {
      resets += 1;
      return Promise.resolve(4);
    };
    const { app } = createAdminApp({
      ...base,
      logger: silentLogger(),
      adminOrigin: 'https://admin.test',
      testRoutes: testHookRoutes({ service: 'api-admin', clock, resetRateLimits }),
    });
    expect((await request(app).delete('/api/admin/test/rate-limits')).status).toBe(403); // CSRF guard first
    const cleared = await request(app)
      .delete('/api/admin/test/rate-limits')
      .set({ Origin: 'https://admin.test', 'X-MC-CSRF': '1' });
    expect(cleared.body).toEqual({ deleted: 4 });
    expect(resets).toBe(1);
    const without = createAdminApp({
      ...base,
      logger: silentLogger(),
      testRoutes: testHookRoutes({ service: 'api-admin', clock }),
    });
    expect((await request(without.app).get('/api/admin/test/rate-limits')).status).toBe(404);
  });

  it('DELETE /test/rate-limits on api-public hands the reset the calling client’s own keys (F80)', async () => {
    const clients: unknown[] = [];
    const { app } = createPublicApp({
      ...base,
      logger: silentLogger(),
      testRoutes: testHookRoutes({
        service: 'api-public',
        clock: new ShiftableClock(),
        resetRateLimits: (client) => Promise.resolve(clients.push(client)),
      }),
    });
    expect((await request(app).delete('/api/v1/test/rate-limits')).body).toEqual({ deleted: 1 });
    expect(clients).toEqual([{ narrow: '127.0.0.1', wide: null }]);
  });

  it('POST /test/payment-activate: mounted only with queues + redis; the worker runs the job as of this clock', async () => {
    const clock = new ShiftableClock();
    const DAY = 86_400_000;
    clock.advance(DAY);
    const db = Object.create(null) as DbHandle; // never used: the worker, not api-admin, runs the job (DECISIONS #188)
    const enqueued: { name: string; jobId: string | undefined }[] = [];
    const queues: JobQueues = {
      enqueue: (name, _payload, options) => {
        enqueued.push({ name, jobId: options?.jobId });
        return Promise.resolve();
      },
      // the worker finished the job (BullMQ Job: getState + returnvalue)
      queue: () =>
        ({
          getJob: () =>
            Promise.resolve({ getState: () => Promise.resolve('completed'), returnvalue: { activated: 2 } }),
        }) as unknown as ReturnType<JobQueues['queue']>,
      close: () => Promise.resolve(),
    };
    const store = new Map<string, string>();
    const writes: string[] = [];
    const redis = {
      lrange: () => Promise.resolve([]),
      set: (key: string, value: string) => {
        store.set(key, value);
        writes.push(`set ${key}`);
        return Promise.resolve('OK');
      },
      del: (key: string) => {
        writes.push(`del ${key}`);
        return Promise.resolve(store.delete(key) ? 1 : 0);
      },
    };
    const appWith = (extra: Partial<AdminHookContext>, withRedis: boolean) =>
      createAdminApp({
        ...base,
        logger: silentLogger(),
        adminOrigin: 'https://admin.test',
        testRoutes: testHookRoutes({
          service: 'api-admin',
          clock,
          admin: { db, pepper: Buffer.alloc(32), adminOrigin: 'https://admin.test', ...extra },
          ...(withRedis ? { redis } : {}),
        }),
      }).app;
    const post = (app: ReturnType<typeof appWith>) =>
      request(app).post('/api/admin/test/payment-activate').set({ Origin: 'https://admin.test', 'X-MC-CSRF': '1' });
    expect((await post(appWith({}, true))).status).toBe(404);
    expect((await post(appWith({ queues }, false))).status).toBe(404);

    const originalSet = redis.set;
    let offsetSeen = Number.NaN;
    redis.set = (key, value) => {
      offsetSeen = Number(value);
      return originalSet(key, value);
    };
    const response = await post(appWith({ queues }, true));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ activated: 2 });
    expect(Math.abs(offsetSeen - DAY)).toBeLessThan(5_000); // this process's clock offset, handed to the worker
    expect(writes).toEqual([`set ${WORKER_CLOCK_KEY}`, `del ${WORKER_CLOCK_KEY}`]); // and taken back
    expect(enqueued).toEqual([{ name: 'payment-activate', jobId: expect.stringMatching(/^e2e-activate-/) as string }]);
  });

  it('are never registered in the OpenAPI registry', () => {
    const { registry } = withHooks();
    const paths = registry.definitions.flatMap((definition) =>
      definition.type === 'route' ? [definition.route.path] : [],
    );
    expect(paths).toContain('/api/v1/health');
    expect(paths.filter((path) => path.includes('/test/'))).toEqual([]);
  });
});

describe('test hooks absent (every shipped configuration)', () => {
  it('/test/clock is a plain 404 on both apps', async () => {
    const publicApp = createPublicApp({ ...base, logger: silentLogger() }).app;
    const adminApp = createAdminApp({ ...base, logger: silentLogger(), adminOrigin: 'https://admin.test' }).app;
    for (const [app, path] of [
      [publicApp, '/api/v1/test/clock'],
      [adminApp, '/api/admin/test/clock'],
    ] as const) {
      const response = await request(app)
        .put(path)
        .set({ Origin: 'https://admin.test', 'X-MC-CSRF': '1' })
        .send({ reset: true });
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('the committed openapi.json has no test paths', () => {
    const document = readFileSync(new URL('../openapi.json', import.meta.url), 'utf8');
    expect(document).not.toContain('/test/');
    expect(document).not.toContain(TEST_HOOKS_MARKER);
  });
});
