// PHASE_09 T9.5 (security review L6): the counter check gives MongoDB a time limit with every query, so a slow one stops on
// the server instead of running on after the weekly job has given up on it.
import { describe, expect, it, vi } from 'vitest';

import type { DbHandle } from '../src/client.ts';
import { systemScope } from '../src/scope.ts';
import { checkCounters, COUNTER_CHECK_MAX_MS } from '../src/state/reconcile.ts';

describe('checkCounters time limit', () => {
  it('shares one budget between all queries and never sends 0 (no limit)', async () => {
    const limits: unknown[] = [];
    let elapsed = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    const db = {
      collection: () => ({
        aggregate: (_: unknown, options: { maxTimeMS?: number }) => {
          limits.push(options.maxTimeMS);
          elapsed += 100_000;
          return { toArray: () => Promise.resolve([]) };
        },
      }),
    };
    const handle = { db: () => Promise.resolve(db) } as unknown as DbHandle; // only what the check uses
    try {
      expect((await checkCounters(handle, systemScope())).total).toBe(0);
    } finally {
      clock.mockRestore();
    }
    expect(limits.slice(0, 4)).toEqual([COUNTER_CHECK_MAX_MS, 140_000, 40_000, 1]);
    expect(limits).toHaveLength(11);
    expect(limits.every((limit) => typeof limit === 'number' && limit > 0)).toBe(true);
  });
});
