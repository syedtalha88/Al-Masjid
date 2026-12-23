// `counters-reconcile` (01 §5.8, 02 §5, PHASE_09 T9.5): once a week the worker (`mc_system`) compares the stored counters
// with the documents they count and looks for references to documents that no longer exist. Both are written in one
// transaction with their documents, so any difference is a bug: it is logged and reported (Sentry), never corrected
// silently. The restore drill runs the same check on the restored copy (scripts/restore-drill.ts).
import { type DbHandle, systemScope } from '@mc/db';
import { checkCounters, type CounterCheck } from '@mc/db/state';

import type { createLogger } from '../../logger.ts';

export class CounterDriftError extends Error {
  constructor(total: number) {
    super('stored counters differ from the documents they count');
    this.name = 'CounterDriftError';
    this.total = total;
  }
  readonly total: number;
}

/** One run. @returns the check's result (counts only, no ids). */
export async function processCountersReconcile(deps: {
  readonly db: DbHandle;
  readonly logger: ReturnType<typeof createLogger>;
  readonly report?: ((error: unknown) => void) | undefined;
}): Promise<CounterCheck> {
  const check = await checkCounters(deps.db, systemScope());
  if (check.total === 0) deps.logger.info('counters match');
  else {
    deps.logger.error({ drift: check.drift, orphans: check.orphans }, 'counter drift found');
    deps.report?.(new CounterDriftError(check.total));
  }
  return check;
}
