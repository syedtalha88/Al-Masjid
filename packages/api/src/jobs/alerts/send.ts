// `alert-send` (01 §5.8, PHASE_04 T4.6): one admin / Super Admin alert to every subscribed phone of its recipients, in
// each admin's app language. The worker is the only process with the VAPID private key, so the APIs and other jobs only
// enqueue alerts; an alert is fixed words per type (never free text), opening a fixed admin app path. Gone subscriptions
// are deleted; a retryable answer retries the job (BullMQ backoff — at most a repeated alert, which `tag` collapses).
import { type DbHandle, parseId, systemScope } from '@mc/db';
import { type AlertTarget, getAlertTargets, recordAlertDelivery } from '@mc/db/state';
import { alertText } from '@mc/i18n/push-text';
import type { Clock } from '@mc/shared/clock';
import { uuidText } from '@mc/shared/contracts/public';
import { type AdminAlertPayload, adminAlertPayloadSchema } from '@mc/shared/contracts/push';

import type { createLogger } from '../../logger.ts';
import type { PushSender } from '../../push/sender.ts';
import type { JobPayload } from '../../queue/jobs.ts';
import { abortReason } from '../abort.ts';
import { largestRetryAfter, PushRetryError } from '../push/send-batch.ts';

type Logger = ReturnType<typeof createLogger>;

/** Where each alert opens in the admin app. */
const ALERT_PATH: Readonly<Record<AdminAlertPayload['type'], string>> = {
  credential_counter_regression: '/account',
  super_passkey_added: '/account',
  super_passkey_removed: '/super/settings',
  super_admin_locked: '/super/audit',
  account_deletion_requested: '/super/deletion-requests',
  login_ended: '/',
  super_login_ended: '/',
  alerts_moved: '/account',
  email_login_added: '/account',
  phone_added: '/account',
  push_job_stuck: '/super',
  test: '/',
  payment_request: '/super/payments',
  payment_request_owner: '/profile',
  payment_approved: '/payment',
  payment_rejected: '/payment',
  payment_active: '/payment',
  payment_stopped: '/profile',
  payment_restored: '/profile',
  needy_upi_stopped: '/needy',
  needy_upi_restored: '/needy',
  super_upi_stopped: '/super/audit',
  super_upi_restored: '/super/audit',
  report_urgent: '/super/reports',
  report_autohide: '/super/reports',
  item_removed: '/posts',
  ruqyah_removed: '/ruqyah',
  contact_removed: '/profile',
  sla_50: '/super',
  sla_80: '/super',
  sla_100: '/super',
  retention_failed: '/super/audit',
  cloudinary_70: '/super/stats',
  cloudinary_90: '/super/stats',
  jobs_late: '/super/stats',
  push_failing: '/super/stats',
  server_disk: '/super',
  server_memory: '/super',
  server_cpu: '/super',
  server_service: '/super',
  server_login: '/super',
};

/** Alerts live four hours at the push service and always arrive at once. */
const ALERT_TTL_S = 4 * 60 * 60;
/**
 * An alert that carries its phone ("your login was ended") is sent once and is still news on a phone that was off for the
 * weekend. A job that waited longer than this for the worker is dropped unsent.
 */
const LOGIN_ENDED_TTL_S = 3 * 24 * 60 * 60;

export interface AlertDeps {
  readonly db: DbHandle;
  readonly sender: PushSender;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Aborted when the run's deadline passes (F62): no further phone is sent to; deliveries so far are recorded. */
  readonly signal?: AbortSignal | undefined;
}

/** The phones of an alert: read from the database, or the one the job carries (no `id`: nothing to note or delete). */
async function targetsOf(
  deps: AlertDeps,
  to: JobPayload<'alert-send'>['to'],
): Promise<readonly (Omit<AlertTarget, 'id'> & { readonly id?: AlertTarget['id'] })[]> {
  if (to.kind === 'phone') {
    const { endpoint, keys } = to.subscription;
    return [{ endpoint, ...keys, locale: to.locale }];
  }
  const recipients =
    to.kind === 'super'
      ? ({ kind: 'super' } as const)
      : {
          kind: 'admins' as const,
          adminIds: to.adminIds.flatMap((text) => {
            const id = parseId(text);
            return id ? [id] : [];
          }),
        };
  return getAlertTargets(deps.db, systemScope(), recipients, deps.clock.now());
}

/**
 * Sends one alert.
 *
 * @throws PushRetryError when some phones should be tried again (and it is not the last attempt).
 */
export async function processAlertSend(
  deps: AlertDeps,
  payload: JobPayload<'alert-send'>,
  /** `waitedMs`: since the alert was raised (jobs wait for as long as the worker is dead). */
  attempt: { readonly final: boolean; readonly waitedMs?: number },
): Promise<{ readonly delivered: number; readonly pruned: number }> {
  const scope = systemScope();
  if (payload.to.kind === 'phone' && (attempt.waitedMs ?? 0) > LOGIN_ENDED_TTL_S * 1000) {
    // Old news by now, and the push address it carries was deleted from the database long ago (AN6).
    deps.logger.warn({ alertId: payload.alertId, type: payload.alert.type }, 'alert dropped: older than three days');
    return { delivered: 0, pruned: 0 };
  }
  const targets = await targetsOf(deps, payload.to);
  const masjid = uuidText.safeParse(payload.alert.params['masjid']);
  const delivered: AlertTarget['id'][] = [];
  const gone: AlertTarget['id'][] = [];
  let [sent, pruned, retry] = [0, 0, 0];
  const retryHints: { retryAfterS?: number | undefined }[] = [];
  const ttlS = payload.to.kind === 'phone' ? LOGIN_ENDED_TTL_S : ALERT_TTL_S;
  for (const target of targets) {
    if (deps.signal?.aborted === true) break;
    const words = alertText(payload.alert.type, target.locale);
    const message: AdminAlertPayload = adminAlertPayloadSchema.parse({
      v: 1,
      kind: 'alert',
      type: payload.alert.type,
      t: words.title,
      b: words.body,
      u: ALERT_PATH[payload.alert.type],
      ...(masjid.success ? { m: masjid.data } : {}),
      tag: payload.alertId,
      l: target.locale,
    });
    const outcome = await deps.sender.send(target, JSON.stringify(message), { ttlS, urgency: 'high' });
    if (outcome.kind === 'sent') {
      sent += 1;
      if (target.id) delivered.push(target.id);
    } else if (outcome.kind === 'gone') {
      if (target.id) {
        pruned += 1;
        gone.push(target.id);
      }
    } else if (outcome.kind === 'retry') {
      retry += 1;
      retryHints.push({ retryAfterS: outcome.retryAfterS });
    }
  }
  await recordAlertDelivery(deps.db, scope, { delivered, gone }, deps.clock.now());
  if (deps.signal?.aborted === true) throw abortReason(deps.signal);
  deps.logger.info(
    { alertId: payload.alertId, type: payload.alert.type, phones: targets.length, delivered: sent },
    'alert sent',
  );
  if (retry > 0 && sent === 0 && !attempt.final) {
    throw new PushRetryError(retry, largestRetryAfter(retryHints));
  }
  return { delivered: sent, pruned };
}
