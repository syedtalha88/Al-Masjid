// "Your login was ended" (review of #232, AM2): the person who was logged out or locked out, or whose login was removed, hears of it —
// it may have been a thief, or somebody at the wrong name. By then their alert phones and perhaps their address are deleted, so
// both come from before the change (`AccessEnded`, @mc/db/state): a push to those phones, sent by the worker, and a mail to
// that address (a Super Admin has none). In the background after the commit; a failure is logged without address or phone.
import type { AccessEnded, OnAccessEnded } from '@mc/db/state';
import { mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';

import { decryptField, type FieldKeyRing, newToken } from '../crypto/field.ts';
import type { createLogger } from '../logger.ts';
import type { AlertService } from '../queue/alerts.ts';
import { EMAIL_CONTEXT } from '../routes/admin-email.ts';
import type { Mailer } from './mailer.ts';
import { istTime } from './sign-in-alert.ts';

/** For a change made `at` this time: the callback the state functions call after their commit. */
export type AccessEndedNotice = (at: Date) => OnAccessEnded;

/** The notice sender; without mail (or without job queues) the other way still works. Never throws. */
export function accessEndedNotifier(deps: {
  readonly alerts?: AlertService | undefined;
  readonly mailer?: Mailer | undefined;
  readonly keyRing: FieldKeyRing;
  readonly logger: ReturnType<typeof createLogger>;
}): AccessEndedNotice {
  const mail = async (mailer: Mailer, ended: AccessEnded, emailEnc: string, at: Date) => {
    const words = mailText('loginEnded', ended.uiLocale, {
      name: ended.displayName,
      app: BRAND.adminName,
      time: istTime(at),
    });
    await mailer.send({
      to: decryptField(deps.keyRing, emailEnc, EMAIL_CONTEXT),
      subject: words.subject,
      text: words.text,
    });
    deps.logger.info({ event: 'mail.sent', kind: 'loginEnded' }, 'login-ended mail sent');
  };
  return (at) => (ended) => {
    // One alert per phone, so that a phone whose push service is busy is tried again whatever became of the others.
    for (const { endpoint, p256dh, auth } of ended.phones) {
      void deps.alerts?.raise({
        type: ended.role === 'super_admin' ? 'super_login_ended' : 'login_ended',
        to: { kind: 'phone', locale: ended.uiLocale, subscription: { endpoint, keys: { p256dh, auth } } },
        key: newToken(), // every change is its own news
      });
    }
    if (deps.mailer && ended.emailEnc) {
      mail(deps.mailer, ended, ended.emailEnc, at).catch((error: unknown) => {
        deps.logger.warn(
          { event: 'mail.failed', kind: 'loginEnded', err: error instanceof Error ? error.name : 'unknown' },
          'mail failed',
        );
      });
    }
  };
}
