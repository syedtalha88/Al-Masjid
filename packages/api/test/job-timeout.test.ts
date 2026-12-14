import { describe, expect, it } from 'vitest';

import { abortReason } from '../src/jobs/abort.ts';
import { JobTimeoutError, withTimeout } from '../src/jobs/worker.ts';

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
