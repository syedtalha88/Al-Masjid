// "Your login was ended" (review of #232, AM2): the person who was logged out or locked out, or whose login was removed, hears of it —
// it may have been a thief, or somebody at the wrong name. By then their alert phones and perhaps their address are deleted, so
// both come from before the change (`AccessEnded`, @mc/db/state): a push to those phones, sent by the worker, and a mail to
// that address (a Super Admin has none). In the background after the commit; a failure is logged without address or phone.
import type { AccessEnded, OnAccessEnded } from '@mc/db/state';
import { mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';

import { decryptField, type FieldKeyRing } from '../crypto/field.ts';
import type { createLogger } from '../logger.ts';
import { type AlertService, tellPhones } from '../queue/alerts.ts';
import { EMAIL_CONTEXT } from '../routes/admin-email.ts';
import { createMailHold, type MailHold } from './mail-hold.ts';
import type { Mailer } from './mailer.ts';
import { istTime, listed } from './sign-in-alert.ts';

/** For a change made `at` this time: the callback the state functions call after their commit. */
export type AccessEndedNotice = (at: Date) => OnAccessEnded;

/** The notice sender; without mail (or without job queues) the other way still works. Never throws. */
export function accessEndedNotifier(deps: {
  readonly alerts?: AlertService | undefined;
  readonly mailer?: Mailer | undefined;
  /** Merges the mails of one address when many come in a row (AN5); the default is one of its own. */
  readonly mailHold?: MailHold | undefined;
  readonly keyRing: FieldKeyRing;
  readonly logger: ReturnType<typeof createLogger>;
}): AccessEndedNotice {
  const hold = deps.mailHold ?? createMailHold();
  const mail = async (mailer: Mailer, ended: AccessEnded, emailEnc: string, times: string): Promise<void> => {
    try {
      const words = mailText('loginEnded', ended.uiLocale, {
        name: ended.displayName,
        app: BRAND.adminName,
        time: times,
      });
      await mailer.send({
        to: decryptField(deps.keyRing, emailEnc, EMAIL_CONTEXT),
        subject: words.subject,
        text: words.text,
      });
      deps.logger.info({ event: 'mail.sent', kind: 'loginEnded' }, 'login-ended mail sent');
    } catch (error) {
      deps.logger.warn(
        { event: 'mail.failed', kind: 'loginEnded', err: error instanceof Error ? error.name : 'unknown' },
        'mail failed',
      );
    }
  };
  return (at) => (ended) => {
    const type = ended.role === 'super_admin' ? 'super_login_ended' : 'login_ended';
    tellPhones(deps.alerts, ended.news === 'email_added' ? 'email_login_added' : type, ended);
    const { mailer } = deps;
    const { emailEnc } = ended;
    if (!mailer || !emailEnc) return;
    // The stored value is new whenever an address is set, so an address that was just replaced has a hold of its own.
    hold.offer(`loginEnded:${emailEnc}`, istTime(at), (times, more) =>
      mail(mailer, ended, emailEnc, listed(times, more)),
    );
  };
}
