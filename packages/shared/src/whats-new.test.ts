import { describe, expect, it } from 'vitest';

import { parseWhatsNewRelease, whatsNewReleaseSchema } from './whats-new.ts';

describe('whats-new release number (T9.8)', () => {
  it('reads a stored number', () => {
    expect(parseWhatsNewRelease('0')).toBe(0);
    expect(parseWhatsNewRelease('12')).toBe(12);
    expect(parseWhatsNewRelease('9999')).toBe(9999);
  });

  it('anything else counts as nothing stored', () => {
    for (const stored of [null, '', ' 1', '-1', '1.5', '1e3', '10000', 'null', '{"release":1}']) {
      expect(parseWhatsNewRelease(stored)).toBeNull();
    }
  });

  it('the schema refuses fractions and numbers out of range', () => {
    expect(whatsNewReleaseSchema.safeParse(3).success).toBe(true);
    for (const value of [-1, 1.5, 10_000, '1', null])
      expect(whatsNewReleaseSchema.safeParse(value).success).toBe(false);
  });
});
