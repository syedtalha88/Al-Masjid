// @vitest-environment jsdom
// F123: the masjid of a tapped alert, from the address to the selected masjid. Only one of the person's own is selected;
// anything else leaves the last choice as it was. The id waits for the login and is used once.
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSelectedMasjid } from '../../home/hooks/use-selected-masjid.ts';
import { keepLinkedMasjid, takeLinkedMasjid } from '../linked-masjid.ts';
import { readMasjidLink, withMasjid } from '../masjid-link.ts';

const A = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const B = '7f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const OTHER = '8f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const MASJIDS = [
  { id: A, name: 'Test Masjid Alpha', role: 'owner' as const },
  { id: B, name: 'Test Masjid Beta', role: 'member' as const },
];
const CHOICE = 'mc.admin.masjid';
const open = (address: string) => {
  window.history.replaceState(null, '', address);
  keepLinkedMasjid();
};
const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
const selected = () => renderHook(() => useSelectedMasjid(MASJIDS)).result.current.masjid?.id;

afterEach(() => {
  vi.restoreAllMocks();
  takeLinkedMasjid();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the address', () => {
  it('is written with an id only, and read back; the other parts stay', () => {
    expect(withMasjid('/payment', A)).toBe(`/payment?masjid=${A}`);
    for (const bad of [undefined, null, '', 'x', 7, A.toUpperCase()])
      expect(withMasjid('/payment', bad)).toBe('/payment');
    expect(readMasjidLink(`https://admin.test/payment?a=1&masjid=${A}#x`)).toEqual({
      masjidId: A,
      rest: 'https://admin.test/payment?a=1#x',
    });
    expect(readMasjidLink('https://admin.test/payment?masjid=x')).toEqual({
      masjidId: null,
      rest: 'https://admin.test/payment',
    });
    expect(readMasjidLink('https://admin.test/payment')).toEqual({ masjidId: null, rest: null });
  });
});

describe('opening the app from an alert', () => {
  it('selects the alert’s masjid instead of the last choice, and remembers it; the address is clean', () => {
    window.localStorage.setItem(CHOICE, B);
    open(`/payment?masjid=${A}`);
    expect(address()).toBe('/payment');
    expect(selected()).toBe(A);
    expect(selected()).toBe(A); // the next screen
    expect(window.localStorage.getItem(CHOICE)).toBe(A);
  });

  it('a path that looks like another site stays on this one, and the app starts', () => {
    window.history.replaceState(null, '', `${window.location.origin}//evil.example/x?masjid=${A}`);
    expect(keepLinkedMasjid).not.toThrow();
    expect(window.location.href).toBe(`${window.location.origin}//evil.example/x`);
    expect(takeLinkedMasjid()).toBe(A);
  });

  it('is used once: a masjid chosen afterwards stays', () => {
    open(`/payment?masjid=${A}`);
    const { result } = renderHook(() => useSelectedMasjid(MASJIDS));
    act(() => {
      result.current.select(B);
    });
    keepLinkedMasjid(); // a reload
    expect(selected()).toBe(B);
  });

  it.each([OTHER, 'x', ''])('a masjid that is not theirs, or no id, is ignored and forgotten: "%s"', (id) => {
    window.localStorage.setItem(CHOICE, B);
    open(`/payment?masjid=${id}`);
    expect(address()).toBe('/payment');
    expect(selected()).toBe(B);
    expect(window.localStorage.getItem(CHOICE)).toBe(B);
    expect(takeLinkedMasjid()).toBeNull();
  });

  it('waits for the login, also when that leaves the page (Google) and comes back to another address', async () => {
    window.localStorage.setItem(CHOICE, B);
    open(`/payment?masjid=${A}`); // logged out: no screen asks yet
    vi.resetModules(); // the page was left: only the browser's storage is still there
    window.history.replaceState(null, '', '/');
    const fresh = await import('../linked-masjid.ts');
    fresh.keepLinkedMasjid();
    expect(fresh.takeLinkedMasjid()).toBe(A);
    expect(fresh.takeLinkedMasjid()).toBeNull();
  });

  it('works where the browser’s storage is blocked, and refuses a changed value in it', () => {
    window.sessionStorage.setItem('mc.admin.linked-masjid', 'x');
    expect(takeLinkedMasjid()).toBeNull();
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked');
      });
    }
    open(`/payment?masjid=${B}`);
    expect(selected()).toBe(B);
    expect(takeLinkedMasjid()).toBeNull();
  });
});
