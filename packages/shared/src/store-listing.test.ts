import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { BRAND } from './brand.ts';

// PHASE_09 T9.7 (DECISIONS #237): the Google Play texts in `android/store/listing/`. Limits: Play Console help 9859152
// (title 30, short 80, full 4,000 characters) and 9898842 (metadata policy), read on 24 Dec 2026.

const LOCALES = { en: 'en-IN', hi: 'hi-IN', ur: 'ur', te: 'te-IN' } as const;

interface Listing {
  readonly playLocale: string;
  readonly review: string;
  readonly short: string;
  readonly tagline: string;
  readonly full: readonly string[];
}

const read = (locale: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../android/store/listing/${locale}.json`, import.meta.url), 'utf8'),
  ) as Listing;
const fullText = (listing: Listing) => listing.full.join('\n').replaceAll('{name}', BRAND.name);

describe.each(Object.entries(LOCALES))('store listing (%s)', (locale, playLocale) => {
  const listing = read(locale);
  const full = fullText(listing);

  it('fits Google Play', () => {
    expect(listing.playLocale).toBe(playLocale);
    expect(BRAND.name.length).toBeLessThanOrEqual(30);
    expect(listing.short.length).toBeGreaterThan(20);
    expect(listing.short.length).toBeLessThanOrEqual(80);
    expect(full.length).toBeGreaterThan(500);
    expect(full.length).toBeLessThanOrEqual(4000);
  });

  it('takes the name from the brand and leaves no gap open', () => {
    expect(listing.full.join('\n')).toContain('{name}');
    expect(listing.full.join('\n')).not.toContain(BRAND.name);
    expect(`${listing.short}${listing.tagline}${full}`).not.toMatch(/[{}[\]]|TODO|lorem/i);
  });

  it('holds no religious text: no vowelled Arabic, no verse brackets', () => {
    // Quran and hadith text is written with vowel marks (U+064B to U+0652) or between ﴿ ﴾. A plain Urdu word has one
    // mark at most ("مثلاً").
    expect(`${listing.short}${listing.tagline}${full}`).not.toMatch(
      /[\u064B-\u0652]\p{L}+[\u064B-\u0652]|[\uFD3E\uFD3F]/u,
    );
  });

  it('makes no claim about ranking, numbers of people or awards', () => {
    expect(full).not.toMatch(/#1|\bbest\b|\btop\b|award|million|lakh|rated|★|⭐/i);
  });

  it('says who still has to read it', () => {
    expect(['owner', 'native-speaker-needed', 'reviewed']).toContain(listing.review);
  });

  it('has the same sections and points as the English text', () => {
    const shape = (item: Listing) => item.full.map((line) => (line === '' ? '' : line.startsWith('• ') ? '•' : 'text'));
    expect(shape(listing)).toEqual(shape(read('en')));
  });
});
