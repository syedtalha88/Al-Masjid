// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useWhatsNewDue } from '../hooks/use-whats-new.ts';
import { markWhatsNewSeen, WHATS_NEW_RELEASE } from '../release.ts';

const KEY = 'mc.admin.whatsNew';
const due = () => renderHook(() => useWhatsNewDue()).result.current;

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

// T9.8 "What's new" (DECISIONS #218): once per release and browser, never on the first use of a phone.
describe('useWhatsNewDue', () => {
  it('first use of this phone: not shown, the current release is stored', () => {
    expect(due()).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBe(String(WHATS_NEW_RELEASE));
  });

  it('after an update: due until the notes were seen', () => {
    window.localStorage.setItem(KEY, String(WHATS_NEW_RELEASE - 1));
    expect(due()).toBe(true);
    expect(due()).toBe(true);
    markWhatsNewSeen();
    expect(due()).toBe(false);
  });

  it('a value that is not a release number counts as a first use', () => {
    window.localStorage.setItem(KEY, '{"release":0}');
    expect(due()).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBe(String(WHATS_NEW_RELEASE));
  });

  it('storage blocked: never shown, nothing breaks', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(due()).toBe(false);
  });
});
