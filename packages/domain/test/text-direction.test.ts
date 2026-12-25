import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { directionRuns, markDirection, textDirection, timeParts } from '../src/text-direction.ts';

// Neutral notices only (10 §5: no religious text).
const URDU = 'کل پانی بند رہے گا';
const RLM = '\u200F';
const LRM = '\u200E';
const isolated = (time: string) => `\u2066${time}\u2069`;

describe('textDirection', () => {
  it.each([
    ['plain Urdu', URDU],
    ['a time first', `10:00 AM سے ${URDU}`],
    ['a time and one word', '10:00 AM اجلاس'],
    ['a time with dots', `5 p.m. ${URDU}`],
    ['a time written together with the next word', `10.30pmسے ${URDU}`],
    ['digits first', `25 دسمبر کو ${URDU}`],
    ['a Latin name first', `Test Masjid Alpha میں ${URDU}`],
    ['one Latin and one Urdu word', 'Zoom اجلاس'],
    ['a short label with a Latin name', 'Test Hall میں'],
    ['an emoji first', `📢 ${URDU}`],
    ['a link first', `https://example.org/a/long/path-with-many-words ${URDU}`],
    ['a UPI ID first', `testmasjid@okexample ${URDU}`],
    ['a phone number first', `+91 00000 00000 ${URDU}`],
  ])('is right to left for Urdu text: %s', (_name, text) => {
    expect(textDirection(text)).toBe('rtl');
  });

  it.each([
    ['English', 'Water will not be available from 10:00 AM'],
    ['Hindi', '10:00 AM से पानी नहीं आएगा'],
    ['Telugu', '10:00 AM నుండి నీరు రాదు'],
    ['English that begins with an Urdu word', 'اعلان: the hall is closed for repairs tomorrow'],
    ['only a time', '10:00 AM'],
    ['only a phone number', '+91 00000 00000'],
    ['only a link', 'https://example.org'],
  ])('is left to right for %s', (_name, text) => {
    expect(textDirection(text)).toBe('ltr');
  });

  it.each(['', '   ', '\n', '📢', '—'])('has no direction of its own without letters and digits: %j', (text) => {
    expect(textDirection(text)).toBeUndefined();
  });

  it('counts "am" as a word when it is not part of a time', () => {
    expect(textDirection('I am here اجلاس')).toBe('ltr');
    expect(textDirection('10 amazing اجلاس')).toBe('rtl');
  });

  it('stays fast on long text without spaces', () => {
    const started = performance.now();
    textDirection('a'.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('directionRuns', () => {
  it('keeps text of one direction in one run', () => {
    const text = `10:00 AM سے ${URDU}\n\n${URDU}`;
    expect(directionRuns(text)).toEqual([{ dir: 'rtl', text }]);
  });

  it('gives an Urdu and an English paragraph a run each', () => {
    expect(directionRuns(`${URDU}\n\nNo water tomorrow`)).toEqual([
      { dir: 'rtl', text: `${URDU}\n\n` },
      { dir: 'ltr', text: 'No water tomorrow' },
    ]);
  });

  it('puts lines without words with the line before, at the start with the first that has some', () => {
    expect(directionRuns(`📢\n10:00 AM\n${URDU}\n2:00 PM\nNo water\n+91 00000 00000`)).toEqual([
      { dir: 'rtl', text: `📢\n10:00 AM\n${URDU}\n2:00 PM\n` },
      { dir: 'ltr', text: 'No water\n+91 00000 00000' },
    ]);
  });

  it('gives text without words one run', () => {
    expect(directionRuns('')).toEqual([{ dir: undefined, text: '' }]);
    expect(directionRuns('10:00 AM\n2:00 PM')).toEqual([{ dir: 'ltr', text: '10:00 AM\n2:00 PM' }]);
  });
});

describe('timeParts', () => {
  it('cuts out the times', () => {
    expect(timeParts('10:00 AM سے 2:00 PM تک')).toEqual([
      { text: '10:00 AM', time: true },
      { text: ' سے ', time: false },
      { text: '2:00 PM', time: true },
      { text: ' تک', time: false },
    ]);
    expect(timeParts('شام 5 PM')).toEqual([
      { text: 'شام ', time: false },
      { text: '5 PM', time: true },
    ]);
  });

  it.each([
    'https://example.org/5pm',
    'www.example.org/10:00AM/hall',
    'info5pm@example.org',
    'info@5pm.example.org',
    'testmasjid.5pm@okexample',
  ])('leaves an address whole that holds something like a time: %s', (address) => {
    expect(timeParts(address)).toEqual([{ text: address, time: false }]);
    expect(timeParts(`5 PM ${address} 10:00 AM`)).toEqual([
      { text: '5 PM', time: true },
      { text: ` ${address} `, time: false },
      { text: '10:00 AM', time: true },
    ]);
  });

  it('leaves an address whole when only its beginning looks like the end of a time', () => {
    expect(timeParts('5 pm@example.org')).toEqual([{ text: '5 pm@example.org', time: false }]);
  });

  it('leaves a time alone that a template has isolated already', () => {
    const text = `${isolated('10:00 AM')} سے`;
    expect(timeParts(text)).toEqual([{ text, time: false }]);
    expect(timeParts('')).toEqual([]);
  });
});

describe('markDirection', () => {
  it('marks an Urdu line that does not begin with an Urdu letter, and isolates its times', () => {
    expect(markDirection('10:00 AM سے پانی بند')).toBe(`${RLM}${isolated('10:00 AM')} سے پانی بند`);
    expect(markDirection('پانی 10:00 AM سے بند')).toBe(`پانی ${isolated('10:00 AM')} سے بند`);
  });

  it('marks each line of its own run', () => {
    expect(markDirection(`${URDU}\n\n5 PM\nNo water`)).toBe(`${URDU}\n\n${RLM}${isolated('5 PM')}\nNo water`);
  });

  it.each(['https://example.org/5pm', 'info5pm@example.org', 'testmasjid.5pm@okexample'])(
    'puts no mark into an address: %s',
    (address) => {
      expect(markDirection(`${URDU} ${address}`)).toBe(`${URDU} ${address}`);
      expect(markDirection(`5 PM ${URDU} ${address}`)).toBe(`${RLM}${isolated('5 PM')} ${URDU} ${address}`);
      expect(markDirection(address)).toBe(address);
    },
  );

  it('marks an English line that begins with an Urdu word', () => {
    const text = 'اعلان: the hall is closed for repairs tomorrow';
    expect(markDirection(text)).toBe(`${LRM}${text}`);
  });

  it.each(['', '📢', '10:00 AM', 'No water from 10:00 AM', '10:00 AM से पानी नहीं', URDU])(
    'leaves %j as it is',
    (text) => {
      expect(markDirection(text)).toBe(text);
    },
  );

  it('changes nothing the second time', () => {
    for (const text of ['10:00 AM سے پانی بند', 'اعلان: the hall is closed for repairs tomorrow']) {
      expect(markDirection(markDirection(text))).toBe(markDirection(text));
    }
  });
});

it('never loses a character', () => {
  const piece = fc.constantFrom('10:00 AM', 'پانی', 'water', ' ', '\n', '📢', '12', '\u2066', 'a@b', '.');
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 20 }), (pieces) => {
      const text = pieces.join('');
      const join = (parts: readonly { readonly text: string }[]) => parts.map((part) => part.text).join('');
      expect(join(directionRuns(text))).toBe(text);
      expect(join(timeParts(text))).toBe(text);
      expect(markDirection(text).replace(/[\u200E\u200F\u2066\u2069]/gu, '')).toBe(text.replaceAll('\u2066', ''));
    }),
  );
});
