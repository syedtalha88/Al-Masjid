// Sign-in mail words (demo plan D5, DECISIONS #199): what api-admin puts into the login / confirm-address e-mails in the
// admin's language (`locales/<locale>/mail.json`, plain text — never HTML). Server only.
import en from '../locales/en/mail.json' with { type: 'json' };
import hi from '../locales/hi/mail.json' with { type: 'json' };
import te from '../locales/te/mail.json' with { type: 'json' };
import ur from '../locales/ur/mail.json' with { type: 'json' };
import type { Locale } from './locales.ts';
import { formatRuntimeMessage } from './runtime-message.ts';

export type MailKind = keyof typeof en;

const MAIL: Readonly<Record<Locale, typeof en>> = { en, hi, ur, te };

/**
 * A mail's subject and body in `locale`, with the admin's name, the app's name and the mail's own values filled in.
 *
 * @throws Error when a catalogue message does not format (caught by `i18n:check` before it ships).
 */
export function mailText(
  kind: MailKind,
  locale: Locale,
  // `code` for the code mails; `time` and `device` for the new-login alert (D5f).
  values: { readonly name: string; readonly app: string } & Readonly<
    Partial<Record<'code' | 'time' | 'device' | 'masjid' | 'link' | 'reason', string>>
  >,
): { readonly subject: string; readonly text: string } {
  const message = MAIL[locale][kind];
  const subject = formatRuntimeMessage(message.subject, locale, values);
  const text = formatRuntimeMessage(message.body, locale, values);
  if (subject === null || text === null) throw new Error(`mail text ${kind}/${locale} does not format`);
  return { subject, text };
}
