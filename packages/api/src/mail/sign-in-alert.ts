// "New login" alerts (demo plan D5f, DECISIONS #199): after every new admin session (passkey, e-mail code or Google —
// not step-ups), the admin's sign-in address, if they have one, gets a short mail with the time (IST) and the device
// summary, so a login they did not make is noticed. Many logins in a row are merged
// (mail-hold.ts). Sent in the background after the response; a failure is logged
// without the address. The Super Admin has no sign-in address, so gets none (their passkey alerts are push, T4.6).
import { type DbHandle, type newId, publicScope } from '@mc/db';
import { signInAlertTarget } from '@mc/db/state';
import { calendarDateInZone, wallClockInZone } from '@mc/domain/time';
import { mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';

import { decryptField, type FieldKeyRing } from '../crypto/field.ts';
import type { createLogger } from '../logger.ts';
import { EMAIL_CONTEXT } from '../routes/admin-email.ts';
import { createMailHold, type MailHold } from './mail-hold.ts';
import type { Mailer } from './mailer.ts';

/** Between time and device in the `newSignIn` text, in every language. */
const SEPARATOR = ' — ';

/** A mail's date and time in India (`2026-12-23 13:30 IST`). */
export const istTime = (at: Date): string => `${calendarDateInZone(at)} ${wallClockInZone(at)} IST`;

/** The lines of a merged mail (AN5), one event each; `…` when earlier ones were left out. */
export const listed = (lines: readonly string[], more: number): string =>
  [...(more > 0 ? ['…'] : []), ...lines].join('\n');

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
  /** Merges the mails of one address when many logins come in a row (AN5); the default is one of its own. */
  readonly mailHold?: MailHold | undefined;
  readonly logger: ReturnType<typeof createLogger>;
}): SignInAlert {
  const hold = deps.mailHold ?? createMailHold();
  const failed = (error: unknown) => {
    deps.logger.warn(
      { event: 'mail.failed', kind: 'newSignIn', err: error instanceof Error ? error.name : 'unknown' },
      'mail failed',
    );
  };
  return (adminId, at, device) => {
    setImmediate(() => {
      void (async () => {
        // Read now, not when a held mail goes out: the address may have been replaced by then.
        const target = await signInAlertTarget(deps.db, publicScope(), adminId);
        if (!target) return;
        const send = async (logins: readonly string[], more: number) => {
          const [first = '', ...rest] = listed(logins, more).split(SEPARATOR);
          const words = mailText('newSignIn', target.uiLocale, {
            name: target.displayName,
            app: BRAND.adminName,
            time: first, // the text joins the two with the separator
            device: rest.join(SEPARATOR),
          });
          const to = decryptField(deps.keyRing, target.emailEnc, EMAIL_CONTEXT);
          await deps.mailer.send({ to, subject: words.subject, text: words.text });
          deps.logger.info({ event: 'mail.sent', kind: 'newSignIn' }, 'sign-in mail sent');
        };
        hold.offer(`newSignIn:${target.emailEnc}`, `${istTime(at)}${SEPARATOR}${device}`, (logins, more) =>
          send(logins, more).catch(failed),
        );
      })().catch(failed);
    });
  };
}
