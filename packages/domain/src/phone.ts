// Phone numbers a masjid publishes as contacts (template param `phone`, Ilm contacts — DECISIONS #104): stored and
// sent in E.164 ("+" then 7–15 ASCII digits, no leading zero), so a WhatsApp or call link can be built from them as is.

const E164 = /^\+[1-9][0-9]{6,14}$/;
/** "+" and an Indian mobile number: the 91 was forgotten. */
const MISSING_91 = /^\+[6-9][0-9]{9}$/;

/** Is `value` a phone number in E.164 form ("+910000000000")? Spaces, dashes and non-ASCII digits are refused. */
export function isE164(value: unknown): value is string {
  return typeof value === 'string' && E164.test(value);
}

/**
 * A number as somebody typed or stored it, in E.164: spaces and dashes go, an Indian mobile number may come without the
 * "+" or the country code ("98765 43210", "09876543210", "919876543210").
 *
 * "+98765 43210" is refused: it reads as a number of another country. So the few foreign numbers of that shape (ten digits
 * in all, for example some of Singapore) can't be entered either (DECISIONS #257).
 *
 * @returns `null` when it is neither E.164 nor an Indian mobile number, or the 91 is missing after the "+".
 */
export function toE164(value: string): string | null {
  const number = value.replace(/[\s-]/g, '');
  if (/^(91|0)?[6-9][0-9]{9}$/.test(number)) return `+91${number.slice(-10)}`;
  return isE164(number) && !MISSING_91.test(number) ? number : null;
}

/**
 * A number as people read it: an Indian mobile "+919876543210" → "+91 98765 43210"; any other E.164 number as stored.
 * Shown wrapped by the caller in an LTR isolate where the text around it may be RTL.
 */
export function formatPhone(e164: string): string {
  return e164.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');
}

/**
 * WhatsApp's click-to-chat link for an E.164 number (Ilm contacts, blood camp — DECISIONS #104): `https://wa.me/<digits>`
 * — the number without "+" (WhatsApp's documented format) — with the greeting pre-filled and URL-encoded.
 *
 * @returns `null` when `number` is not E.164 (nothing to open).
 */
export function whatsappChatUrl(number: string, text?: string): string | null {
  if (!isE164(number)) return null;
  const base = `https://wa.me/${number.slice(1)}`;
  return text === undefined || text === '' ? base : `${base}?text=${encodeURIComponent(text)}`;
}
