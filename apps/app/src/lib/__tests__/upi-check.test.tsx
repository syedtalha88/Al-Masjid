// @vitest-environment jsdom
// F82 (DECISIONS #233): when this phone may show a UPI ID — only the current version, confirmed by the server minutes
// ago, while online. In doubt: no UPI ID.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmVersions, resetConfirmations } from '../confirmed-versions.ts';
import { reportReachability, resetReachability } from '../reachability.ts';
import { UPI_ASK_AGAIN_MS, UPI_CHECK_WAIT_MS, UPI_CONFIRMED_MS, upiCheck, useUpiCheck } from '../upi-check.ts';

const ask = vi.hoisted(() => vi.fn());
vi.mock('../versions.ts', () => ({ useMasjidVersions: () => ({ ask }) }));

const NOW = 1_800_000_000_000;
const base = { offline: false, shownVersion: 7, currentVersion: 7, confirmedAt: NOW - 1000, now: NOW };

describe('upiCheck', () => {
  it('ready: the current version, just confirmed', () => {
    expect(upiCheck(base)).toBe('ready');
  });

  it('a version above the confirmed one is not confirmed either (round C, H1)', () => {
    // Details a stranger put on the phone can claim any number; after a repair the server's own number is another one.
    expect(upiCheck({ ...base, shownVersion: 8 })).toBe('checking');
    expect(upiCheck({ ...base, shownVersion: Number.MAX_SAFE_INTEGER })).toBe('checking');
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
  const confirm = (v: number, at = Date.now(), status: 'active' | 'suspended' = 'active') => {
    confirmVersions(['m1'], { m1: { v, status } }, at);
  };
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    confirm(7);
  });
  afterEach(() => {
    cleanup();
    resetReachability();
    resetConfirmations();
    ask.mockReset();
    vi.useRealTimers();
  });

  it('ready → runs out by itself → unconfirmed after the wait → ready with the next answer', () => {
    const { result } = renderHook(() => useUpiCheck('m1', 7));
    expect(result.current).toBe('ready');
    act(() => {
      vi.advanceTimersByTime(UPI_CONFIRMED_MS + 1000);
    });
    expect(result.current).toBe('checking');
    act(() => {
      vi.advanceTimersByTime(UPI_CHECK_WAIT_MS);
    });
    expect(result.current).toBe('unconfirmed');
    act(() => {
      confirm(7);
    });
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
    act(() => {
      confirm(8);
    });
    expect(result.current).toBe('checking');
    rerender({ shown: 8 });
    expect(result.current).toBe('ready');
  });

  it('details newer than the last answer: asks again until the server confirms them', () => {
    const { result } = renderHook(() => useUpiCheck('m1', 8)); // published a moment ago, the CDN still says 7
    expect(result.current).toBe('checking');
    expect(ask).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(UPI_ASK_AGAIN_MS);
    });
    expect(ask).toHaveBeenCalledTimes(2);
    act(() => {
      confirm(8);
    });
    expect(result.current).toBe('ready');
    act(() => {
      vi.advanceTimersByTime(3 * UPI_ASK_AGAIN_MS);
    });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('asks at once and every 10 s while it waits for an answer, and stops when it has one', () => {
    resetConfirmations();
    renderHook(() => useUpiCheck('m1', 7));
    expect(ask).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(2 * UPI_ASK_AGAIN_MS);
    });
    expect(ask).toHaveBeenCalledTimes(3);
    act(() => {
      confirm(7);
    });
    act(() => {
      vi.advanceTimersByTime(5 * UPI_ASK_AGAIN_MS);
    });
    expect(ask).toHaveBeenCalledTimes(3);
    // The next answer comes from the worker's cache: ask again.
    act(() => {
      reportReachability(false);
    });
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it('only a newer, active answer counts; an answer that is behind never lowers the version', () => {
    const { result, rerender } = renderHook(({ shown }) => useUpiCheck('m1', shown), { initialProps: { shown: 8 } });
    act(() => {
      confirm(8);
      confirm(7, NOW - 1000); // a slow answer to an earlier question
      confirm(7, NOW + 1); // a cache that is behind
      confirm(7, Number.NaN); // an answer that does not say how old it is
    });
    expect(result.current).toBe('ready');
    rerender({ shown: 7 });
    expect(result.current).toBe('checking');
    rerender({ shown: 8 });
    act(() => {
      confirm(8, NOW + 2, 'suspended');
    });
    expect(result.current).toBe('checking');
    act(() => {
      confirm(8, NOW + 3);
      confirmVersions(['m1'], {}, NOW + 4); // the masjid is gone
    });
    expect(result.current).toBe('checking');
  });
});
