import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  buildUpiUri,
  cleanUpiText,
  isValidVpa,
  mentionsPaymentAddress,
  normalizeVpa,
  parseUpiUri,
  UPI_TEXT_MAX,
  VPA_MAX_LENGTH,
  vpaKey,
} from '../src/upi.ts';

// PHASE_05 T5.1 · 01 §5.7 · 04 R1 / §6: a VPA as the database accepts it (02 payment_profiles: the pattern and ≤ 100
// characters); `upi://pay?pa=…&pn=…&tn=…&cu=INR` with RFC 3986 percent-encoding, payee name and note ≤ 50 characters,
// non-ASCII kept as UTF-8; an admin's UPI-QR scan accepts only `upi://pay` and takes `pa` / `pn` (never `am`, `mc` …).

const localChars = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_'));
const handleHead = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'));
const handleChars = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-'));
/** Any VPA the database pattern accepts, ≤ 100 characters. */
const vpa = fc
  .tuple(
    fc.string({ unit: localChars, minLength: 2, maxLength: 60 }),
    handleHead,
    fc.string({ unit: handleChars, minLength: 1, maxLength: 30 }),
  )
  .map(([local, head, rest]) => `${local}@${head}${rest}`);
/** A name or note as the build keeps it: printable text in any script, single spaces, ≤ 50 characters. */
const text = fc
  .array(
    fc.constantFrom(...Array.from('abcXYZ09 &=?#%+/@:;,\'"!()*~'), 'मस्जिद', 'کمیٹی', 'మసీదు', 'é', '👍🏽', 'क्ष', 'ज़'),
    {
      minLength: 1,
      maxLength: 12,
    },
  )
  .map((parts) => parts.join('').replace(/\s+/g, ' ').trim())
  .filter((value) => value.length > 0 && Array.from(value).length <= UPI_TEXT_MAX);

describe('isValidVpa', () => {
  it('accepts what the database accepts', () => {
    for (const ok of ['ab@ybl', 'masjid.committee@okhdfcbank', 'MASJID-01_x@paytm', 'a.b-c_d@oksbi.in']) {
      expect(isValidVpa(ok)).toBe(true);
    }
    fc.assert(fc.property(vpa, (value) => isValidVpa(value)));
  });

  it('refuses everything else', () => {
    for (const bad of [
      '',
      'a@ybl', // local part ≥ 2
      'ab@', // no handle
      'ab@1bank', // handle starts with a letter
      'ab@y', // handle ≥ 2
      '@ybl',
      'ab ybl',
      'ab@@ybl',
      'a b@ybl',
      'ab@yb l',
      'ab@ybl\n',
      ' ab@ybl',
      'ab@ybl&am=1',
      'javascript:alert(1)',
      `${'a'.repeat(VPA_MAX_LENGTH - 3)}@ybl`, // 101 characters
    ]) {
      expect(isValidVpa(bad), bad).toBe(false);
    }
    expect(isValidVpa(`${'a'.repeat(VPA_MAX_LENGTH - 4)}@ybl`)).toBe(true); // exactly 100
    expect(isValidVpa(42)).toBe(false);
    expect(isValidVpa(null)).toBe(false);
  });
});

describe('vpaKey', () => {
  it('compares without upper / lower case and without a dot or dash after the handle', () => {
    expect(vpaKey(' Test.Masjid@OkBank ')).toBe('test.masjid@okbank');
    expect(vpaKey('test.masjid@okbank.-')).toBe('test.masjid@okbank');
    expect(vpaKey('test-masjid@okbank')).not.toBe(vpaKey('test.masjid@okbank'));
  });
});

describe('normalizeVpa', () => {
  it('trims and lowercases the handle; the user part keeps its case', () => {
    expect(normalizeVpa('  Masjid.Ali@OKHDFCBank \n')).toBe('Masjid.Ali@okhdfcbank');
    expect(normalizeVpa('no-at-sign ')).toBe('no-at-sign');
  });

  it('is idempotent and keeps valid VPAs valid', () => {
    fc.assert(
      fc.property(vpa, (value) => {
        const once = normalizeVpa(value);
        return normalizeVpa(once) === once && isValidVpa(once);
      }),
    );
  });
});

describe('buildUpiUri', () => {
  it('builds pa, pn, tn, cu=INR in that order', () => {
    expect(buildUpiUri({ vpa: 'masjid@okhdfcbank', payeeName: 'Masjid Committee', note: 'Renovation' })).toBe(
      'upi://pay?pa=masjid@okhdfcbank&pn=Masjid%20Committee&tn=Renovation&cu=INR',
    );
  });

  it('leaves the note out when there is none (or only spaces)', () => {
    expect(buildUpiUri({ vpa: 'ab@ybl', payeeName: 'A' })).toBe('upi://pay?pa=ab@ybl&pn=A&cu=INR');
    expect(buildUpiUri({ vpa: 'ab@ybl', payeeName: 'A', note: '   ' })).toBe('upi://pay?pa=ab@ybl&pn=A&cu=INR');
  });

  it('normalizes the VPA', () => {
    expect(buildUpiUri({ vpa: ' ab@YBL ', payeeName: 'A' })).toBe('upi://pay?pa=ab@ybl&pn=A&cu=INR');
  });

  it("percent-encodes RFC 3986 reserved characters, including encodeURIComponent's !'()*", () => {
    const uri = buildUpiUri({ vpa: 'ab@ybl', payeeName: "A&B=C?D#E%F+G/H!I'J(K)L*M~N", note: 'x' });
    expect(uri).toBe('upi://pay?pa=ab@ybl&pn=A%26B%3DC%3FD%23E%25F%2BG%2FH%21I%27J%28K%29L%2AM~N&tn=x&cu=INR');
  });

  it('keeps non-ASCII names as UTF-8, never transliterated', () => {
    expect(buildUpiUri({ vpa: 'ab@ybl', payeeName: 'मस्जिद' })).toBe(
      `upi://pay?pa=ab@ybl&pn=${encodeURIComponent('मस्जिद')}&cu=INR`,
    );
    expect(buildUpiUri({ vpa: 'ab@ybl', payeeName: 'مسجد کمیٹی' })).toContain('pn=%D9%85%D8%B3%D8%AC%D8%AF%20');
  });

  it('neutralizes injection: no raw &, newline, control or bidi-override character reaches the URI', () => {
    const uri = buildUpiUri({
      vpa: 'ab@ybl',
      payeeName: 'Thief&pa=evil@ybl&am=99999\r\nX\u202Eevil\u0000',
      note: 'tn\n&mc=0000\u2066x',
    });
    expect(uri).toBe(
      'upi://pay?pa=ab@ybl&pn=Thief%26pa%3Devil%40ybl%26am%3D99999%20Xevil&tn=tn%20%26mc%3D0000x&cu=INR',
    );
    expect(parseUpiUri(uri)).toEqual({
      vpa: 'ab@ybl',
      payeeName: 'Thief&pa=evil@ybl&am=99999 Xevil',
      note: 'tn &mc=0000x',
    });
  });

  it('keeps joiners that Indic and Arabic scripts need (ZWJ / ZWNJ)', () => {
    expect(parseUpiUri(buildUpiUri({ vpa: 'ab@ybl', payeeName: 'क्\u200Dष \u200Cی' }))?.payeeName).toBe(
      'क्\u200Dष \u200Cی',
    );
  });

  it('cuts payee name and note to 50 characters without splitting a letter', () => {
    const long = 'ab'.repeat(40);
    expect(parseUpiUri(buildUpiUri({ vpa: 'ab@ybl', payeeName: long, note: long }))).toEqual({
      vpa: 'ab@ybl',
      payeeName: long.slice(0, UPI_TEXT_MAX),
      note: long.slice(0, UPI_TEXT_MAX),
    });
    // 49 × "a" then "क्ष" (3 code points): the conjunct does not fit, so it is dropped whole.
    const name = `${'a'.repeat(49)}क्ष`;
    expect(parseUpiUri(buildUpiUri({ vpa: 'ab@ybl', payeeName: name }))?.payeeName).toBe('a'.repeat(49));
    // An emoji with a skin tone is one letter of two code points: it fits exactly.
    const emoji = `${'a'.repeat(48)}👍🏽`;
    expect(parseUpiUri(buildUpiUri({ vpa: 'ab@ybl', payeeName: emoji }))?.payeeName).toBe(emoji);
  });

  it('drops direction marks from payee name and note (LRM, RLM, ALM): two names that look the same are the same', () => {
    const marked = '\u200FTest\u200E Masjid\u061C';
    expect(cleanUpiText(marked)).toBe('Test Masjid');
    expect(buildUpiUri({ vpa: 'ab@ybl', payeeName: marked, note: marked })).toBe(
      'upi://pay?pa=ab@ybl&pn=Test%20Masjid&tn=Test%20Masjid&cu=INR',
    );
    expect(parseUpiUri(`upi://pay?pa=ab@ybl&pn=${encodeURIComponent(marked)}`)?.payeeName).toBe('Test Masjid');
    expect(() => buildUpiUri({ vpa: 'ab@ybl', payeeName: '\u200E\u200F\u061C' })).toThrow(RangeError);
  });

  it('refuses an invalid VPA or an empty payee name', () => {
    expect(() => buildUpiUri({ vpa: 'not a vpa', payeeName: 'A' })).toThrow(RangeError);
    expect(() => buildUpiUri({ vpa: 'ab@ybl&am=1', payeeName: 'A' })).toThrow(RangeError);
    expect(() => buildUpiUri({ vpa: 'ab@ybl', payeeName: ' \n\u202E ' })).toThrow(RangeError);
  });

  it('round-trips: parse(build(x)) ⊇ x', () => {
    fc.assert(
      fc.property(vpa, text, fc.option(text, { nil: undefined }), (pa, payeeName, note) => {
        const parsed = parseUpiUri(buildUpiUri({ vpa: pa, payeeName, ...(note === undefined ? {} : { note }) }));
        expect(parsed).toEqual({ vpa: normalizeVpa(pa), payeeName, note: note ?? null });
      }),
    );
  });
});

describe('parseUpiUri', () => {
  it('reads pa, pn and tn from a bank QR; ignores am, mc, tr, cu …', () => {
    expect(
      parseUpiUri('upi://pay?pa=Masjid.Ali@OKSBI&pn=Masjid%20Committee&am=500.00&mc=8661&tr=123&cu=INR&mode=02'),
    ).toEqual({ vpa: 'Masjid.Ali@oksbi', payeeName: 'Masjid Committee', note: null });
  });

  it("accepts '+' as a space, any case of the scheme, surrounding spaces, and a missing pn", () => {
    expect(parseUpiUri('  UPI://Pay?pn=Jama+Masjid&pa=ab@ybl \n')).toEqual({
      vpa: 'ab@ybl',
      payeeName: 'Jama Masjid',
      note: null,
    });
    expect(parseUpiUri('upi://pay?pa=ab@ybl')).toEqual({ vpa: 'ab@ybl', payeeName: null, note: null });
    expect(parseUpiUri('upi://pay?pa=ab%40ybl&pn=&tn=')).toEqual({ vpa: 'ab@ybl', payeeName: null, note: null });
  });

  it('cleans names: control and bidi characters gone, spaces collapsed, ≤ 100 characters', () => {
    expect(parseUpiUri('upi://pay?pa=ab@ybl&pn=%E2%80%AEA%0A%0A%20B%00')?.payeeName).toBe('A B');
    expect(parseUpiUri(`upi://pay?pa=ab@ybl&pn=${'x'.repeat(150)}`)?.payeeName).toBe('x'.repeat(100));
  });

  it('refuses anything that is not a upi://pay link with exactly one valid pa', () => {
    for (const bad of [
      '',
      'javascript:alert(1)//upi://pay?pa=ab@ybl',
      'https://evil.example/upi://pay?pa=ab@ybl',
      'upi://mandate?pa=ab@ybl',
      'upi://payx?pa=ab@ybl',
      'upi:pay?pa=ab@ybl',
      'upi://pay',
      'upi://pay?',
      'upi://pay?pn=NoVpa',
      'upi://pay?pa=not%20a%20vpa',
      'upi://pay?pa=ab@ybl%26am=1', // an encoded & inside pa is part of the value → invalid VPA
      'upi://pay?pa=ab@ybl&pa=evil@ybl', // ambiguous
      'upi://pay?pa=ab@ybl&pn=%E0%A4', // malformed UTF-8
      'upi://pay?pa=%ZZ',
      `upi://pay?pa=ab@ybl&pn=${'x'.repeat(5000)}`, // absurdly long QR text
    ]) {
      expect(parseUpiUri(bad), bad).toBeNull();
    }
  });

  it('never throws, whatever the text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (value) => {
        const parsed = parseUpiUri(`upi://pay?${value}`);
        return parsed === null || isValidVpa(parsed.vpa);
      }),
    );
  });
});

describe('mentionsPaymentAddress (DECISIONS #160)', () => {
  it('finds a UPI ID or a upi: link anywhere in the text', () => {
    for (const text of [
      'Please pay to test.person@okexample',
      'Send your chanda: testmasjid@ybl.',
      'UPI: someone@paytm, thank you',
      'Scan upi://pay?pa=x@ybl',
      'Line one\nTEST-PERSON_9@okicici',
      'UPI://PAY',
    ])
      expect(mentionsPaymentAddress(text), text).toBe(true);
  });

  it('lets ordinary text and email addresses through', () => {
    for (const text of [
      'Roof repairs before the rains',
      'Write to info@masjid.org or admin@example.co.in.',
      'Meet at 5 @ the gate',
      'a@b',
      '',
    ])
      expect(mentionsPaymentAddress(text), text).toBe(false);
  });

  it('reads the text without invisible characters', () => {
    // Every invisible character free text may hold (safeText), and the ones it refuses.
    const invisible = [
      ...['\u200C', '\u200D', '\u200E', '\u200F', '\u061C', '\uFE0E', '\uFE0F'],
      ...['\u00AD', '\u034F', '\u200B', '\u2060', '\u2068', '\uFEFF', '\u{E0001}', '\u0000'],
    ];
    for (const char of invisible) {
      for (const text of [
        `Pay test.person${char}@okexample now`,
        `Pay test.person@${char}okexample now`,
        `Pay test.person${char}@${char}okexample now`,
        `Pay ${Array.from('test.person@okexample').join(char)} now`,
        `Scan u${char}pi${char}://pay`,
      ])
        expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
    }
  });

  it('reads other forms of a letter, digit or sign as the plain one', () => {
    for (const text of [
      'Pay test.person\uFF20okexample', // full-width @
      'Pay test.person\uFE6Bokexample', // small @
      'Pay \uFF54\uFF45\uFF53\uFF54\uFF20\uFF59\uFF42\uFF4C', // full-width letters
      'Pay test.person@\u{1D428}\u{1D424}example', // mathematical letters
      'Scan \uFF55\uFF50\uFF49\uFF1A//pay',
      'Pay \u0966\u0967\u0968\u0969@okexample', // Devanagari digits
      'Pay \u06F0\u06F1\u06F2\u06F3@okexample', // Urdu digits
      'Pay test.person@\u0323okexample', // a combining mark
      'Pay test.person\u200A@\u2009okexample', // spaces too narrow to be seen as one
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
  });

  it('dots that end or interrupt a sentence do not make a UPI ID an e-mail address', () => {
    for (const text of [
      'Pay test.person@okexample\u2026',
      'Pay test.person@okexample\u2026thank you',
      'Pay test.person@okexample...thank you',
      'Pay test.person\u200E@okexample\u2026thank you',
      'Pay test.person@okexample.\u200Ethank you',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
  });

  it('stays fast when a very long run of dashes or dots follows the handle', () => {
    // Unbounded, the check took time with the square of the length: this text many seconds, more than a test may take.
    for (const run of ['-', '.-'])
      expect(mentionsPaymentAddress(`test.person@ybl${run.repeat(200_000 / run.length)}x`), run).toBe(true);
  });

  it('a full stop without a space after the handle of a known app does not make it an e-mail address', () => {
    for (const text of [
      'Pay test.person@ybl.Thankyou',
      'test.person@paytm.Thanks',
      'Pay test.person@okaxis.5 people came',
      'Pay test.person@YBL.In the office', // only "in" or "IN" is a mail ending, not the first word of a sentence
      'Pay test.person @ybl.Thankyou',
      'Write to info@paytm.co.in@ybl.Thankyou',
    ])
      expect(mentionsPaymentAddress(text), text).toBe(true);
    for (const text of [
      'Write to care@paytm.com',
      'Write to care@paytm.com. Thank you',
      'Write to care@paytm.co.in...thank you',
      'WRITE TO CARE@PAYTM.COM',
      'Write to info@upi.example.org',
      'Write to info@example.Thankyou', // not the handle of a known app: it may be a domain
    ])
      expect(mentionsPaymentAddress(text), text).toBe(false);
  });

  it('looks at every address in a text', () => {
    for (const text of [
      'info@example.org test.person@okexample',
      'info@example.org,test.person@okexample',
      'me@test.person@okexample',
      '@@test.person@okexample',
    ])
      expect(mentionsPaymentAddress(text), text).toBe(true);
    for (const text of ['@testmasjid', 'a @testmasjid', 'x@testmasjid', 'me@example.org@example.com'])
      expect(mentionsPaymentAddress(text), text).toBe(false);
  });

  it('lets ordinary text in the four languages, e-mail addresses and times through', () => {
    for (const text of [
      'Jamaat 5:15\u202FPM @ the main hall',
      'Meet at 5 \u200E@ the gate',
      'Write to info@masjid.org\u200E, or call',
      'Write to info\u200E@masjid.org\u2026',
      'Write to info\uFF20masjid\uFF0Eorg',
      'Mail: info@example.co.in...thank you',
      // Test words with joiners and marks, as Hindi, Telugu and Urdu spelling needs them.
      '\u092A\u0930\u0940\u0915\u094D\u200D\u0937\u093E \u096B:\u0967\u096B @ \u0939\u0949\u0932',
      '\u0C2A\u0C30\u0C40\u0C15\u0C4D\u200C\u0C37 5:15 @ \u0C39\u0C3E\u0C32\u0C4D',
      '\u0622\u0632\u0645\u0627\u0626\u0634\u200C \u06F5:\u06F1\u06F5 @ \u06C1\u0627\u0644\u200F info@example.org',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(false);
  });

  it('finds a UPI ID with a space or a line break around its "@" when the handle is a real one', () => {
    for (const text of [
      'Pay test.person @ybl',
      'Pay test.person@ ybl',
      'Pay test.person @ okaxis now',
      'Pay test.person@\nptsbi',
      'Pay test.person\n@OKHDFCBANK, thank you',
      'Pay test.person \u00A0@\u00A0 upi.',
      'Pay test.person @ ybl...thank you',
      'Pay test.person @ ybl-thank you',
      'Pay test.person\u200E @\u200F \uFF59\uFF42\uFF4C', // invisible marks, full-width letters
      'Pay \u0966\u0967\u0968\u0969 @ paytm', // Devanagari digits
      'Test title test.person@\nybl', // a title and a text, one under the other as a push shows them
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
  });

  it('a spaced "@" before anything else is a place or a time', () => {
    for (const text of [
      'Jamaat 10 @ the gate',
      'Camp from 10 to 14 @ SBI, main road', // a bank's own name is also a place
      'Meet at 5:15 @ Masjid Test',
      'Test upstairs @ upiana hall', // only the whole handle counts
      'Write to info @ paytm.com',
      'Write to info @ ybl-example.org',
      '@ybl',
      'a @ybl',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(false);
  });

  it('refuses a upi: link, not the word UPI before a colon', () => {
    for (const text of ['upi:pay?pa=test', 'UPI:/pay?pa=test', 'upi://mandate?pa=test', 'UPI: someone@paytm'])
      expect(mentionsPaymentAddress(text), text).toBe(true);
    for (const text of [
      'Chanda by cash or UPI: ask the office',
      'UPI:',
      'UPI: pay at the office',
      'UPI:Paytm/GPay accepted',
      'UPI:Payment at the office',
    ])
      expect(mentionsPaymentAddress(text), text).toBe(false);
  });

  // Made-up codes: no bank has the letters TEST or ABCD.
  it('refuses an IFSC code, with which anybody can pay into a bank account (DECISIONS #266)', () => {
    for (const text of [
      'A/c 123456789, IFSC TEST0001234',
      'IFSC:TEST0001234.',
      'Test0001234', // a phone writes the first letter of a line large
      'ifsc code test0abc123',
      'TEST0ABCDEF',
      'IFSC\u2009TEST0001234',
      'TEST\u200B0001234',
      '\uFF34\uFF25\uFF33\uFF34\uFF10\uFF10\uFF10\uFF11\uFF12\uFF13\uFF14', // full-width
      'TEST\u0966\u0966\u0966\u0967\u0968\u0969\u096A', // the digits of Hindi, Telugu, Urdu and Arabic
      'TEST\u0C66\u0C66\u0C66\u0C67\u0C68\u0C69\u0C6F',
      'TEST\u06F0\u06F0\u06F0\u06F1\u06F2\u06F3\u06F9',
      'TEST\u0660\u0660\u0660\u0661\u0662\u0663\u0669',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
  });

  it('refuses a payment link (DECISIONS #266)', () => {
    for (const text of [
      'https://rzp.io/i/test',
      'Give here: rzp.io/l/test',
      'HTTPS://RAZORPAY.ME/@test',
      'https://pages.razorpay.com/test',
      'https://payments.cashfree.com/links/test',
      'cf.pay/test',
      'https://paytm.me/test',
      'http://p-y.tm/test',
      'https://m.paytm.me/test',
      'phon.pe/test',
      'https://imjo.in/test',
      'https://pmny.in/PAYUMN/test',
      'www.paypal.me/test',
      'https://buy.stripe.com/test',
      'https://donate.stripe.com/test',
      'rzp\u200B.io/i/test',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(true);
  });

  it('no false alarm: words, numbers and other links stay allowed (DECISIONS #266)', () => {
    for (const text of [
      'Call the office: 9876543210, +91 98765 43210 or 040-23456789', // a phone number is allowed (#160)
      'Call9876543210',
      'Reg. no. TEST1234567, plot TEST0123, hall A0 and B0',
      'Receipt TEST00012345 and ABTEST0001234', // longer than an IFSC code
      'Vehicle TS09AB1234, GSTIN 36ABCDE0234F1Z5',
      'Welc0meback', // small letters count only with a digit after the 0
      'https://youtu.be/AbCd0fGhIj1', // a video id has 11 characters too
      'https://www.youtube.com/watch?v=aBcD0123456',
      'Congratulations to the volunteers, registration until 10:00',
      'We accept Paytm, PhonePe, PayPal and Razorpay at the office',
      'care@rzp.io/i, xrzp.io/i and rzp.io.',
      'https://paytm.com/blog and https://example.org/rzp.io',
      '\u0928\u092E\u0942\u0928\u093E 0001234',
    ])
      expect(mentionsPaymentAddress(text), JSON.stringify(text)).toBe(false);
  });
});
