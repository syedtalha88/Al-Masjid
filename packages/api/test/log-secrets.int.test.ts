// Review of DECISIONS #232, AN1 — ioredis hangs the refused command with all its arguments on the error. For the alert that
// tells a locked-out phone, those arguments are the phone's push address and keys: they must never reach a log line.
// Real Redis, real BullMQ: the write is refused because this Redis user may not touch the queues.
import { inspect } from 'node:util';

import { Redis } from 'ioredis';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { alertService } from '../src/queue/alerts.ts';
import { cdnPurgeService } from '../src/queue/cdn.ts';
import { createJobQueues } from '../src/queue/queues.ts';
import { captureLogger } from './helpers.ts';

const url = process.env['REDIS_URL_TEST_RL_PUBLIC'];
if (!url) throw new Error('REDIS_URL_TEST_RL_PUBLIC missing: run `pnpm setup:local`');
const connection = new Redis(url, { maxRetriesPerRequest: 1 });
const queues = createJobQueues(connection, 'bull:refused');
afterAll(async () => {
  await queues.close();
  connection.disconnect();
});

describe('a queue write that Redis refuses', () => {
  it('is logged without the phone’s push address and keys', async () => {
    const { logger, lines } = captureLogger();
    const printed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const raised = await alertService(queues, logger).raise({
      type: 'login_ended',
      to: {
        kind: 'phone',
        locale: 'en',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/ENDPOINT-SECRET',
          keys: { p256dh: `P256DH-SECRET${'A'.repeat(74)}`, auth: 'AUTH-SECRET-0123456789' },
        },
      },
      key: 'refused',
    });
    expect(raised).toBe(false);
    await cdnPurgeService(queues, logger).purgeTags(['TAG-SECRET'], 'refused');

    const text = JSON.stringify(lines());
    expect(text).toContain('alert not enqueued');
    expect(text).toContain('NOPERM'); // what went wrong stays readable
    expect(text).not.toMatch(/SECRET/);
    expect(inspect(printed.mock.calls, { depth: 9 })).not.toMatch(/SECRET/);
    printed.mockRestore();
  });

  it('a wrong Redis password is not printed either: not by the logger, not by BullMQ', async () => {
    const { logger, lines } = captureLogger();
    const printed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const wrong = new URL(url);
    wrong.password = 'PASSWORD-SECRET';
    const refused = new Redis(wrong.href, { maxRetriesPerRequest: 0, retryStrategy: () => null });
    const seen: unknown[] = [];
    refused.on('error', (error) => {
      seen.push(error);
      logger.error({ err: error }, 'redis connection error');
    });
    const own = createJobQueues(refused, 'bull:refused');
    await expect(
      own.enqueue('alert-send', { alertId: 'x', to: { kind: 'super' }, alert: { type: 'test' } }),
    ).rejects.toThrow();
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines())).toContain('redis connection error');
    expect(JSON.stringify(lines())).not.toMatch(/SECRET/);
    expect(printed).not.toHaveBeenCalled();
    printed.mockRestore();
    await own.close().catch(() => undefined);
    refused.disconnect();
  });
});
