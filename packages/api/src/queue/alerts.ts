// Raising admin alerts from the API (01 §5.8 `alert-send`, PHASE_04 T4.6): the API only enqueues — the worker, the
// only process with the VAPID private key, sends. An alert names a fixed type and its recipients, never free text;
// `key` makes it unique (the BullMQ job id), so raising the same alert twice sends it once.
import type { DisplacedPhones } from '@mc/db/state';

import { newToken } from '../crypto/field.ts';
import type { createLogger } from '../logger.ts';
import type { JobInput } from './jobs.ts';
import type { JobQueues } from './queues.ts';

type Logger = ReturnType<typeof createLogger>;
type AlertJob = JobInput<'alert-send'>;

export interface AlertService {
  /**
   * Enqueues one alert. Never throws: an alert that cannot be enqueued is logged (the event itself is in the audit
   * log and on the Super Admin dashboard).
   *
   * @param masjidId - the masjid it is about: tapped, the admin app opens with that masjid selected (F123). Not for Super
   *   Admin alerts.
   * @param key - what makes this alert unique (`[A-Za-z0-9_.-]`, e.g. a credential id) — the same key sends once.
   * @returns whether it was enqueued.
   */
  raise(input: {
    readonly type: AlertJob['alert']['type'];
    readonly to: AlertJob['to'];
    readonly key: string;
    readonly masjidId?: string;
  }): Promise<boolean>;
}

/** The alert service over the job queues; `null` queues (unit tests) make it a no-op. */
export function alertService(queues: JobQueues | null, logger: Logger): AlertService {
  return {
    async raise({ type, to, key, masjidId }) {
      if (queues === null) return false;
      const alertId = `${type}.${key}`.slice(0, 120);
      try {
        await queues.enqueue(
          'alert-send',
          { alertId, to, alert: { type, params: masjidId === undefined ? {} : { masjid: masjidId } } },
          // Push keys are in the job itself: nothing of it stays (05 §1 data minimisation).
          { jobId: `alert.${alertId}`, ...(to.kind === 'phone' ? { keepNothing: true } : {}) },
        );
        return true;
      } catch (error) {
        logger.error({ err: error, type }, 'alert not enqueued');
        return false;
      }
    },
  };
}

/**
 * Tells phones that are no longer in the database, or are about to go: the alert carries the subscription itself. One job per
 * phone, so that a phone whose push service is busy is tried again whatever became of the others. Never throws.
 */
export function tellPhones(
  alerts: AlertService | undefined,
  type: AlertJob['alert']['type'],
  { uiLocale, phones }: DisplacedPhones,
): void {
  for (const { endpoint, p256dh, auth } of phones) {
    void alerts?.raise({
      type,
      to: { kind: 'phone', locale: uiLocale, subscription: { endpoint, keys: { p256dh, auth } } },
      key: newToken(), // every change is its own news
    });
  }
}
