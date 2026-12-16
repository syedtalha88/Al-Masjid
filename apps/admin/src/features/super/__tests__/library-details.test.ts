import { describe, expect, it } from 'vitest';

import { tagsOf } from '../components/LibraryDetailsSheet.tsx';

// Demo plan D2 (DECISIONS #196): tags typed in C8 "Edit details" become valid, unique slugs.
describe('tagsOf', () => {
  it('splits on spaces and commas, lower-cases, drops invalid and repeated tags', () => {
    expect(tagsOf('Sabr, after-fajr  sabr  ')).toEqual(['sabr', 'after-fajr']);
    expect(tagsOf('-bad ok_1 Ünicode')).toEqual(['ok_1']);
    expect(tagsOf('')).toEqual([]);
  });

  it('keeps at most 20', () => {
    expect(tagsOf(Array.from({ length: 25 }, (_, index) => `t${String(index)}`).join(' '))).toHaveLength(20);
  });
});
