import type { FeedItem } from '@mc/shared/contracts/public';
import { describe, expect, it } from 'vitest';

import { type DailyKind, dailyOfKind, firstDailyKind } from '../daily-kinds.ts';

// F122: the Hadith & Quran page opens on a tab that has something. Only the fields that decide; no religious text.
type Item = Pick<FeedItem, 'daily' | 'voice'>;
const voice = { key: 'm/test/a', durationS: 3, peaks: [1] };
const spoken = (kind: DailyKind): Item => ({ daily: { kind }, voice }); // a post that is a voice note alone
const empty = (kind: DailyKind): Item => ({ daily: { kind } }); // its library entry was withdrawn: no tab shows it

describe('the tabs of Hadith & Quran', () => {
  it('opens on the first tab that has something', () => {
    expect(firstDailyKind([spoken('dua')])).toBe('dua');
    expect(firstDailyKind([spoken('dua'), spoken('ayah')])).toBe('ayah');
    expect(firstDailyKind([spoken('dua'), spoken('ayah'), spoken('hadith')])).toBe('hadith');
  });

  it('a post without text and voice does not count; with nothing at all it is Hadith', () => {
    expect(firstDailyKind([empty('hadith'), spoken('ayah')])).toBe('ayah');
    expect(firstDailyKind([empty('dua')])).toBe('hadith');
    expect(firstDailyKind([])).toBe('hadith');
  });

  it('lists the posts of one tab', () => {
    const items = [spoken('dua'), spoken('ayah'), empty('dua')];
    expect(dailyOfKind(items, 'dua')).toEqual([items[0]]);
  });
});
