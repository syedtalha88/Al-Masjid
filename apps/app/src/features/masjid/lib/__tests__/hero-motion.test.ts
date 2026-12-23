import { describe, expect, it } from 'vitest';

import { heroTransform } from '../hero-motion.ts';

describe('heroTransform (08 §4, §6)', () => {
  it('moves at 0.4 of the scroll, with lite motion too', () => {
    expect(heroTransform(0, 300, false)).toBe('translateY(0px)');
    expect(heroTransform(100, 300, false)).toBe('translateY(40px)');
    expect(heroTransform(100, 300, true)).toBe('translateY(40px)');
  });

  it('grows with the overscroll, up to 1.15', () => {
    expect(heroTransform(-30, 300, false)).toBe('scale(1.1)');
    expect(heroTransform(-300, 300, false)).toBe('scale(1.15)');
    // Before the first size is known.
    expect(heroTransform(-1, 0, false)).toBe('scale(1.15)');
  });

  it('does not grow with lite motion', () => {
    expect(heroTransform(-30, 300, true)).toBe('none');
  });
});
