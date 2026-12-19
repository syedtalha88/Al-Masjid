// Demo plan D5e (DECISIONS #201): the registration form's rules — the API's map-link rule is the database validator's
// (one list of allowed hosts), and phones are normalized to +91XXXXXXXXXX.
import { MAP_URL_PATTERN } from '@mc/db/schema';
import { indianMobileSchema, MAP_URL_REGEX } from '@mc/shared/contracts';
import { describe, expect, it } from 'vitest';

const DB_RULE = new RegExp(MAP_URL_PATTERN);

describe('registration contracts', () => {
  it('map links: the API and the database validator agree', () => {
    const samples = [
      'https://maps.app.goo.gl/TestPlace1',
      'https://goo.gl/maps/abc',
      'https://www.google.com/maps?q=17.38,78.48',
      'https://www.google.co.in/maps/place/Test',
      'https://maps.google.com/?q=1,2',
      'https://www.openstreetmap.org/#map=18/17.38/78.48',
      'https://evil.example/maps',
      'http://maps.google.com/?q=1,2',
      'https://maps.google.com.evil.example/',
      'https://google.com.evil.example/maps',
      'javascript:alert(1)',
      'https://maps.app.goo.gl/a b',
    ];
    for (const url of samples) expect(MAP_URL_REGEX.test(url), url).toBe(DB_RULE.test(url));
    expect(samples.filter((url) => MAP_URL_REGEX.test(url))).toHaveLength(6);
  });

  it('phones: Indian mobiles in any usual spelling become +91XXXXXXXXXX; others are refused', () => {
    for (const phone of ['98765 43210', '+91 98765-43210', '919876543210', '09876543210']) {
      expect(indianMobileSchema.parse(phone)).toBe('+919876543210');
    }
    for (const phone of ['12345', '5876543210', '+1 202 555 0100', '98765432101']) {
      expect(indianMobileSchema.safeParse(phone).success, phone).toBe(false);
    }
  });
});
