// @vitest-environment jsdom
// F82 (DECISIONS #233): when this phone may show a UPI ID — only the current version, confirmed by the server minutes
// ago, while online. In doubt: no UPI ID.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportReachability, resetReachability } from '../reachability.ts';
import { UPI_CHECK_WAIT_MS, UPI_CONFIRMED_MS, upiCheck, useUpiCheck } from '../upi-check.ts';

interface Versions {
  versions: Record<string, { v: number; status: 'active' }>;
  checkedAt: number;
}
const versions = vi.hoisted((): { current: Versions } => ({ current: { versions: {}, checkedAt: 0 } }));
vi.mock('../versions.ts', () => ({ useMasjidVersions: () => versions.current }));

const NOW = 1_800_000_000_000;
const base = { offline: false, shownVersion: 7, currentVersion: 7, confirmedAt: NOW - 1000, now: NOW };

describe('upiCheck', () => {
  it('ready: the current version, just confirmed', () => {
    expect(upiCheck(base)).toBe('ready');
    expect(upiCheck({ ...base, shownVersion: 8 })).toBe('ready'); // a bundle newer than the last poll
  });

  it('an older version, no version, or no answer yet: not shown', () => {
    expect(upiCheck({ ...base, currentVersion: 8 })).toBe('checking');
    expect(upiCheck({ ...base, shownVersion: undefined })).toBe('checking');
    expect(upiCheck({ ...base, currentVersion: undefined })).toBe('checking');
    expect(upiCheck({ ...base, confirmedAt: 0 })).toBe('checking');
  });

  it('a confirmation runs out, also when the phone clock was changed', () => {
    expect(upiCheck({ ...base, confirmedAt: NOW - UPI_CONFIRMED_MS + 1 })).toBe('ready');
    expect(upiCheck({ ...base, confirmedAt: NOW - UPI_CONFIRMED_MS })).toBe('checking');
    expect(upiCheck({ ...base, confirmedAt: NOW + UPI_CONFIRMED_MS })).toBe('checking');
  });

  it('offline: never, however fresh', () => {
    expect(upiCheck({ ...base, offline: true })).toBe('unconfirmed');
  });
});

describe('useUpiCheck', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    versions.current = { versions: { m1: { v: 7, status: 'active' } }, checkedAt: NOW };
  });
  afterEach(() => {
    resetReachability();
    vi.useRealTimers();
  });

  it('ready → runs out by itself → unconfirmed after the wait → ready with the next answer', () => {
    const { result, rerender } = renderHook(() => useUpiCheck('m1', 7));
    expect(result.current).toBe('ready');
    act(() => {
      vi.advanceTimersByTime(UPI_CONFIRMED_MS + 1000);
    });
    expect(result.current).toBe('checking');
    act(() => {
      vi.advanceTimersByTime(UPI_CHECK_WAIT_MS);
    });
    expect(result.current).toBe('unconfirmed');
    versions.current = { ...versions.current, checkedAt: Date.now() };
    rerender();
    expect(result.current).toBe('ready');
  });

  it('a request without an answer hides the UPI ID at once; the next answer brings it back', () => {
    const { result } = renderHook(() => useUpiCheck('m1', 7));
    act(() => {
      reportReachability(false);
    });
    expect(result.current).toBe('unconfirmed');
    act(() => {
      reportReachability(true);
    });
    expect(result.current).toBe('ready');
  });

  it('a newer version (the UPI ID may be switched off): not shown until the new details are here', () => {
    const { result, rerender } = renderHook(({ shown }) => useUpiCheck('m1', shown), { initialProps: { shown: 7 } });
    versions.current = { versions: { m1: { v: 8, status: 'active' } }, checkedAt: NOW };
    rerender({ shown: 7 });
    expect(result.current).toBe('checking');
    rerender({ shown: 8 });
    expect(result.current).toBe('ready');
  });
});
