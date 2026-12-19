import { describe, expect, it } from 'vitest';

import { abortReason } from '../src/jobs/abort.ts';
import { largestRetryAfter, PushRetryError } from '../src/jobs/push/send-batch.ts';
import { JobTimeoutError, pushBackoffMs, withTimeout } from '../src/jobs/worker.ts';

// F62 (review L2, #142): a run's deadline aborts its signal, so processors stop instead of racing their retry.
describe('job deadline (F62)', () => {
  it('a run that finishes in time gets an un-aborted signal and its result', async () => {
    let seen: AbortSignal | undefined;
    const result = await withTimeout(
      'push-send-batch',
      (signal) => {
        seen = signal;
        return Promise.resolve(7);
      },
      1_000,
    );
    expect(result).toBe(7);
    expect(seen?.aborted).toBe(false);
  });

  it('past the deadline the signal aborts with JobTimeoutError and the run rejects with it', async () => {
    let seen: AbortSignal | undefined;
    const run = withTimeout(
      'push-send-batch',
      (signal) => {
        seen = signal;
        return new Promise<never>(() => undefined); // never settles
      },
      20,
    );
    await expect(run).rejects.toBeInstanceOf(JobTimeoutError);
    expect(seen?.aborted).toBe(true);
    expect(seen?.reason).toBeInstanceOf(JobTimeoutError);
    expect(seen && abortReason(seen)).toBeInstanceOf(JobTimeoutError);
  });

  it('abortReason falls back to a generic error for non-Error reasons', () => {
    const controller = new AbortController();
    controller.abort('stop');
    expect(abortReason(controller.signal).message).toBe('job aborted');
  });
});

// F63 (review L3, #142): a push service's Retry-After sets the earliest retry; attempts still count.
describe('push backoff (F63)', () => {
  it('is exponential like BullMQ without a hint', () => {
    expect(pushBackoffMs(1, 10_000)).toBe(10_000);
    expect(pushBackoffMs(2, 10_000)).toBe(20_000);
    expect(pushBackoffMs(3, 10_000, new Error('other'))).toBe(40_000);
  });

  it('waits at least the largest Retry-After the push services gave', () => {
    expect(pushBackoffMs(1, 10_000, new PushRetryError(3, 120))).toBe(120_000);
    expect(pushBackoffMs(4, 10_000, new PushRetryError(3, 5))).toBe(80_000); // the longer wait wins
    expect(pushBackoffMs(1, 10_000, new PushRetryError(3))).toBe(10_000);
  });

  it('largestRetryAfter picks the largest hint, or none', () => {
    expect(largestRetryAfter([])).toBeUndefined();
    expect(largestRetryAfter([{}, { retryAfterS: undefined }])).toBeUndefined();
    expect(largestRetryAfter([{ retryAfterS: 3 }, {}, { retryAfterS: 30 }, { retryAfterS: 0 }])).toBe(30);
  });
});
