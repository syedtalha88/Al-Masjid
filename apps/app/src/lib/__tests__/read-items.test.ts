// DECISIONS #212 — unread counts skip items opened on this device; the opened list keeps the newest 300.
import { describe, expect, it } from 'vitest';

import { MAX_READ_ITEMS } from '../device/store.ts';
import { isUnseen, NO_READ, withRead } from '../read-items.ts';

const item = (publicId: string, publishedAt: string) => ({ publicId, publishedAt });

describe('isUnseen', () => {
  it('newer than the last visit and not opened', () => {
    const fresh = item('AAAAAAAAAAAA', '2026-12-20T10:00:00.000Z');
    expect(isUnseen(fresh, undefined, NO_READ)).toBe(true);
    expect(isUnseen(fresh, '2026-12-20T09:00:00.000Z', NO_READ)).toBe(true);
    expect(isUnseen(fresh, '2026-12-20T11:00:00.000Z', NO_READ)).toBe(false);
    expect(isUnseen(fresh, '2026-12-20T09:00:00.000Z', new Set(['AAAAAAAAAAAA']))).toBe(false);
    expect(isUnseen(fresh, undefined, new Set(['AAAAAAAAAAAA']))).toBe(false);
  });
});

describe('withRead', () => {
  it('adds once, moves a re-opened item to the end, keeps the newest', () => {
    expect(withRead(undefined, 'A')).toEqual(['A']);
    const list = ['A', 'B'];
    expect(withRead(list, 'B')).toBe(list);
    expect(withRead(list, 'A')).toEqual(['B', 'A']);
    const full = Array.from({ length: MAX_READ_ITEMS }, (_, index) => String(index));
    const next = withRead(full, 'new');
    expect(next).toHaveLength(MAX_READ_ITEMS);
    expect(next[0]).toBe('1');
    expect(next.at(-1)).toBe('new');
  });
});
