import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { positionText } from '../lib/position.ts';

// Owner list check, 26 Dec 2026 (DECISIONS #250): in Urdu the longitude stood first, because each number was its own piece.
describe('positionText', () => {
  it('latitude and longitude are one left-to-right piece', () => {
    expect(positionText({ lat: 17.361389, lng: 78.474444 })).toBe('\u206617.361389, 78.474444\u2069');
  });

  it.each(['en', 'hi', 'ur', 'te'])('%s: the text takes the place as one value', (locale) => {
    const url = new URL(`../../../../../../packages/i18n/locales/${locale}/super.json`, import.meta.url);
    expect(readFileSync(url, 'utf8')).toMatch(/"locationFound": "[^{"]+\{position\}"/);
  });
});
