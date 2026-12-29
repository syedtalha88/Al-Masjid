// UPI (01 §5.7, 04 R1 / §6, PHASE_05 T5.1): VPA checks as the database enforces them (02 payment_profiles), the
// `upi://pay` deep link behind "Donate Now" and the UPI QR, and the parser for an admin's scan of the masjid's existing
// UPI QR. We never touch money (CLAUDE.md §2.2): no amount is ever put into or read out of a link.

/** Longest VPA the database accepts (02 payment_profiles `vpa ≤100`). */
export const VPA_MAX_LENGTH = 100;

/** Longest payee name / note put into a link (NPCI deep-link practice: UPI apps cut longer values). */
export const UPI_TEXT_MAX = 50;

/** Longest payee name / note taken from a scanned QR (the database's `payee_name ≤100`). */
const SCANNED_TEXT_MAX = 100;

/** A scanned QR's text is refused beyond this (real UPI QR codes are a few hundred characters). */
const SCAN_MAX_LENGTH = 2048;

// Same as the database validator (packages/db/src/schema/platform.ts VPA_PATTERN).
const VPA = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/;

// Line breaks and tabs become spaces; other control characters, the bidi overrides / isolates (which could make a name
// read differently from what it is) and the invisible direction marks (LRM, RLM, ALM: with one, two names that look the
// same would differ) are dropped. Joiners (ZWJ / ZWNJ) stay: Indic and Arabic scripts need them.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/g;
const INVISIBLE = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** Is `value` a VPA the database accepts (pattern and ≤ {@link VPA_MAX_LENGTH} characters)? */
export function isValidVpa(value: unknown): value is string {
  return typeof value === 'string' && value.length <= VPA_MAX_LENGTH && VPA.test(value);
}

/**
 * Trims and lowercases the handle (the part after "@" — bank handles are case-insensitive); the user part keeps its
 * case. Does not validate: check the result with {@link isValidVpa}.
 */
export function normalizeVpa(value: string): string {
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf('@');
  return at < 0 ? trimmed : `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`;
}

/**
 * How two UPI IDs are compared: without upper / lower case (as UPI treats them) and without a dot or dash after the
 * handle, which the pattern allows but no bank uses. For comparing only, never for showing or paying.
 */
export function vpaKey(value: string): string {
  return normalizeVpa(value)
    .toLowerCase()
    .replace(/[.-]+$/, '');
}

/**
 * Printable single-line text, as a payee name or note is kept: breaks → spaces, control / bidi characters dropped,
 * spaces collapsed, trimmed (joiners kept). The admin's typed payee name is stored this way, so the link shows exactly
 * what the Super Admin approved.
 */
export function cleanUpiText(value: string): string {
  return value.replace(BREAKS, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** At most `max` code points, cut only between letters (a conjunct or an emoji is never split). */
function cut(value: string, max: number): string {
  let out = '';
  let count = 0;
  for (const { segment } of graphemes.segment(value)) {
    const size = Array.from(segment).length;
    if (count + size > max) break;
    out += segment;
    count += size;
  }
  return out;
}

/** RFC 3986 component encoding (UTF-8): also escapes the sub-delimiters encodeURIComponent leaves (!'()*). */
function encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export interface UpiPayee {
  readonly vpa: string;
  readonly payeeName: string;
  readonly note?: string;
}

/**
 * The deep link for "Donate Now" and the UPI QR: `upi://pay?pa=<vpa>&pn=<name>[&tn=<note>]&cu=INR`. The VPA is
 * normalized (it holds only characters that need no escaping); the payee name and note are cleaned (see `clean`), cut
 * to {@link UPI_TEXT_MAX} characters and percent-encoded as UTF-8 — never transliterated. No amount (`am`) is ever set.
 *
 * @throws RangeError when the VPA is invalid or the payee name is empty after cleaning.
 */
export function buildUpiUri({ vpa, payeeName, note }: UpiPayee): string {
  const pa = normalizeVpa(vpa);
  if (!isValidVpa(pa)) throw new RangeError('buildUpiUri(): invalid VPA');
  const pn = cut(cleanUpiText(payeeName), UPI_TEXT_MAX);
  if (pn === '') throw new RangeError('buildUpiUri(): empty payee name');
  const tn = note === undefined ? '' : cut(cleanUpiText(note), UPI_TEXT_MAX);
  return `upi://pay?pa=${pa}&pn=${encode(pn)}${tn === '' ? '' : `&tn=${encode(tn)}`}&cu=INR`;
}

export interface ScannedUpi {
  /** Normalized and valid. */
  readonly vpa: string;
  /** Cleaned, ≤ 100 characters; `null` when the QR has none. */
  readonly payeeName: string | null;
  /** Cleaned, ≤ 100 characters; `null` when the QR has none. */
  readonly note: string | null;
}

/** Query-component decoding ('+' is a space, as many bank QR generators write it); `null` when malformed. */
function decode(value: string): string | null {
  try {
    return decodeURIComponent(value.replaceAll('+', ' '));
  } catch {
    return null;
  }
}

const PREFIX = 'upi://pay?';

/**
 * Reads a scanned UPI QR (04 §6): only `upi://pay?…` (scheme and host in any case) is accepted; `pa` must occur once
 * and be a valid VPA; `pn` and `tn` are taken (cleaned, ≤ 100 characters); everything else — `am`, `mc`, `tr`, `cu`,
 * `mode` … — is ignored.
 *
 * @returns the payee, or `null` for anything else (another scheme or path, no / several / an invalid `pa`, malformed
 *   percent-encoding, text over 2048 characters). Never throws.
 */
export function parseUpiUri(text: string): ScannedUpi | null {
  const value = text.trim();
  if (value.length > SCAN_MAX_LENGTH || value.slice(0, PREFIX.length).toLowerCase() !== PREFIX) return null;
  const found = new Map<string, string[]>();
  for (const pair of value.slice(PREFIX.length).split('&')) {
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    const key = decode(pair.slice(0, eq));
    const content = decode(pair.slice(eq + 1));
    if (key === null || content === null) return null;
    found.set(key, [...(found.get(key) ?? []), content]);
  }
  const [pa, ...others] = found.get('pa') ?? [];
  if (pa === undefined || others.length > 0) return null;
  const vpa = normalizeVpa(pa);
  if (!isValidVpa(vpa)) return null;
  const text_ = (key: string) => {
    const cleaned = cut(cleanUpiText(found.get(key)?.[0] ?? ''), SCANNED_TEXT_MAX);
    return cleaned === '' ? null : cleaned;
  };
  return { vpa, payeeName: text_('pn'), note: text_('tn') };
}

// A UPI-ID-shaped token: user part, "@", then the handle (bank handles have no dot: `@ybl`, `@okaxis`, `@paytm`).
// Every "@" is looked at on its own, with the two characters before it.
const HANDLE_LIKE = /@([a-zA-Z][a-zA-Z0-9.-]{1,64})/g;
const USER_END = /[a-zA-Z0-9._-]{2}$/;

// Not seen by a reader: format characters, whatever Unicode says to draw as nothing (joiners, direction marks, soft
// hyphen, variation selectors …), control characters except line breaks and tabs, and marks on top of a letter.
const UNSEEN = /(?![\t-\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{M}]/gu;
const NARROW_SPACES = /[\u2005\u2006\u2008-\u200A\u202F\u205F]/g;

/**
 * The text as a reader sees it, for {@link mentionsPaymentAddress} only (never stored or shown): compatibility forms
 * as the plain character (NFKD: full-width letters and "@"), without invisible characters, marks and spaces too narrow
 * to notice.
 */
function asRead(text: string): string {
  return text.replace(NARROW_SPACES, '').normalize('NFKD').replace(UNSEEN, '');
}

/** The digits of Arabic, Urdu, Hindi and Telugu as 0 to 9: the "0" of an IFSC code has its place. */
function withPlainDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u0C66-\u0C6F]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String((code & 15) - (code < 0x0966 ? 0 : 6)); // the last two rows of digits start at …6
  });
}

// The handles of the UPI apps: NPCI's list "UPI 3rd party apps" (npci.org.in/what-we-do/upi/3rd-party-apps, as archived
// on 9 Sep 2025), and @upi and @barodampay from SEBI's list of apps with UPI handles (sebi.gov.in, intmId=43, 7 Mar 2025).
// Left out are handles that are only a bank's name (@icici, @axisbank, @idfcbank, @sbi …): "10 to 14 @ SBI" is a place.
const APP_HANDLES = [
  ...['abcdicici', 'abfspay', 'apl', 'axisb', 'axl', 'barodampay', 'bpunity', 'fifederal', 'fkaxis', 'freoicici'],
  ...['goaxb', 'ibl', 'ikwik', 'inhdfc', 'jarunity', 'jupiteraxis', 'kbaxis', 'kphdfc', 'mvhdfc', 'naviaxis'],
  ...['niyoicici', 'okaxis', 'okhdfcbank', 'okicici', 'oksbi', 'oneyes', 'paytm', 'pingpay', 'ptaxis', 'pthdfc'],
  ...['ptsbi', 'ptyes', 'rapl', 'rmrbl', 'seyes', 'shriramhdfcbank', 'superyes', 'tapicici', 'timecosmos', 'upi'],
  ...['waaxis', 'wahdfcbank', 'waicici', 'wasbi', 'yapl', 'ybl', 'yescred', 'yescurie', 'yesfam', 'yesg', 'yespop'],
  'yestp',
];
// With spaces or a line break around the "@" only these count, never an unknown word ("5 @ the gate"). Group 1: what is
// written on right after the handle, looked at without taking it, because the next "@" may need it. At most 64 characters,
// as in HANDLE_LIKE: without a limit a long run of dashes would keep `withoutSentence` busy for seconds.
const APP_ID = new RegExp(
  `[a-z0-9._-]{2}\\s*@\\s*(?:${APP_HANDLES.join('|')})(?![a-z0-9])(?=([a-z0-9.-]{0,64}))`,
  'gi',
);
// The handle of an app followed by one of these is a mail domain ("care@paytm.com"); by anything else it is a sentence
// that goes on without a space ("…@ybl.Thanks"). In small or capital letters only: "…@ybl.In" starts a sentence.
const MAIL_ENDINGS = ['com', 'in', 'org', 'net', 'co', 'edu', 'gov', 'info', 'io', 'biz'];
const MAIL_ENDING = new RegExp(`\\.(?:${[...MAIL_ENDINGS, ...MAIL_ENDINGS.map((e) => e.toUpperCase())].join('|')})$`);

// A link a UPI app opens (`upi://pay?…`, `upi:pay?…`), not the word before a colon ("cash or UPI: ask the office",
// "UPI:Paytm accepted").
const UPI_LINK = /upi:(?:\/|pay[/?])/i;

/** Without the dots and dashes of the sentence: those at the end, and everything from two dots in a row. */
const withoutSentence = (domain: string) => domain.replace(/\.{2}.*$/, '').replace(/[.-]+$/, '');

function namesPayee(text: string): boolean {
  if (UPI_LINK.test(text)) return true;
  // Group 1 always takes part, in both patterns.
  for (const match of text.matchAll(APP_ID)) if (!MAIL_ENDING.test(withoutSentence(String(match[1])))) return true;
  for (const match of text.matchAll(HANDLE_LIKE)) {
    if (!USER_END.test(text.slice(Math.max(0, match.index - 2), match.index))) continue;
    if (!withoutSentence(String(match[1])).includes('.')) return true;
  }
  return false;
}

// The IFSC code of a bank branch (RBI: four letters, a zero, six letters or digits): with it and an account number
// anybody can pay in. In small letters, or with only the first one large as a phone writes it, a digit must follow the
// zero ("welc0meback" is no code). Never in mixed letters, as in a video id, which has 11 characters too.
const IFSC = /(?<![A-Za-z0-9])(?:[A-Z]{4}0[A-Z0-9]{6}|[A-Za-z][a-z]{3}0(?=[a-z]*\d)[a-z0-9]{6})(?![A-Za-z0-9])/;

// The addresses payment services give to payment links, each checked on 29 Dec 2026 in the service's documentation or by
// where the bare address leads: Razorpay, Cashfree, Paytm, PhonePe, Instamojo, PayU, PayPal, Stripe. Only with a path:
// the bare address pays nobody. Not after "@" or a letter: that is an e-mail address or another site.
const LINK_HOSTS = [
  ...['rzp.io', 'razorpay.me', 'pages.razorpay.com', 'payments.cashfree.com', 'cf.pay', 'paytm.me', 'p-y.tm'],
  ...['phon.pe', 'imjo.in', 'pmny.in', 'paypal.me', 'buy.stripe.com', 'donate.stripe.com'],
];
const PAYMENT_LINK = new RegExp(`(?<![a-z0-9@-])(?:${LINK_HOSTS.join('|').replaceAll('.', '\\.')})/`, 'i');

const namesAccountOrLink = (text: string): boolean => IFSC.test(text) || PAYMENT_LINK.test(text);

/**
 * Does free text name a payee — a `upi:` link or a UPI ID ("pay to someone@ybl"), an IFSC code or a link of a payment
 * service (DECISIONS #266)? Texts followers read must not: followers pay only the masjid's change-locked UPI details
 * (04 R1, DECISIONS #160 — security review M2). A phone number alone is allowed (an accepted limit of #160). An email
 * address (`info@masjid.org`: its domain has a dot) is not a UPI ID; a sentence's full stop after a UPI ID does not hide
 * it, for the handles of known apps also without a space after it. With spaces or line breaks around the "@" only those
 * handles count. The text is checked as typed and as a reader sees it (without invisible characters).
 *
 * @returns true when the text should be refused.
 */
export function mentionsPaymentAddress(text: string): boolean {
  const read = asRead(text);
  return (
    namesPayee(text) ||
    namesPayee(read.replace(/\p{Nd}/gu, '0')) || // here only "a digit" matters, in any script
    namesAccountOrLink(text) ||
    namesAccountOrLink(withPlainDigits(read))
  );
}
