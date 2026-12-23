// "New login" alerts (demo plan D5f, DECISIONS #199): after every new admin session (passkey, e-mail code or Google —
// not step-ups), the admin's sign-in address, if they have one, gets a short mail with the time (IST) and the device
// summary, so a login they did not make is noticed. Sent in the background after the response; a failure is logged
// without the address. The Super Admin has no sign-in address, so gets none (their passkey alerts are push, T4.6).
import { type DbHandle, type newId, publicScope } from '@mc/db';
import { signInAlertTarget } from '@mc/db/state';
import { calendarDateInZone, wallClockInZone } from '@mc/domain/time';
import { mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';

import { decryptField, type FieldKeyRing } from '../crypto/field.ts';
import type { createLogger } from '../logger.ts';
import { EMAIL_CONTEXT } from '../routes/admin-email.ts';
import type { Mailer } from './mailer.ts';

/** A mail's date and time in India (`2026-12-23 13:30 IST`). */
export const istTime = (at: Date): string => `${calendarDateInZone(at)} ${wallClockInZone(at)} IST`;

/** Sends (in the background) the new-login alert for `adminId`'s new session. Never throws. */
export type SignInAlert = (adminId: ReturnType<typeof newId>, at: Date, device: string) => void;

/**
 * The new-login alert sender.
 *
 * @returns a fire-and-forget function; it mails only an active masjid admin with a sign-in address.
 */
export function signInAlerter(deps: {
  readonly db: DbHandle;
  readonly keyRing: FieldKeyRing;
  readonly mailer: Mailer;
  readonly logger: ReturnType<typeof createLogger>;
}): SignInAlert {
  return (adminId, at, device) => {
    setImmediate(() => {
      void (async () => {
        const target = await signInAlertTarget(deps.db, publicScope(), adminId);
        if (!target) return;
        const words = mailText('newSignIn', target.uiLocale, {
          name: target.displayName,
          app: BRAND.adminName,
          time: istTime(at),
          device,
        });
        const to = decryptField(deps.keyRing, target.emailEnc, EMAIL_CONTEXT);
        await deps.mailer.send({ to, subject: words.subject, text: words.text });
        deps.logger.info({ event: 'mail.sent', kind: 'newSignIn' }, 'sign-in mail sent');
      })().catch((error: unknown) => {
        deps.logger.warn(
          { event: 'mail.failed', kind: 'newSignIn', err: error instanceof Error ? error.name : 'unknown' },
          'mail failed',
        );
      });
    });
  };
}
