// @vitest-environment jsdom
import type { NavigatorApi } from '@mc/ui/navigation';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApiClient } from '../api/client.ts';
import { type AppData, AppDataContext } from '../data.tsx';
import { createDeviceStore, memoryBackend } from '../device/store.ts';
import { usePushBridge } from '../push-bridge.ts';
import { listenForPushMessages, onPushMessage } from '../push-inbox.ts';
import { createQueryClient } from '../query/persist.ts';
import { PUSH_OPEN, PUSH_RECEIVED } from '../sw-protocol.ts';

// PHASE_04 T4.3 (verifier gap, DECISIONS #143): the page side of a notification — a tapped one opens its item (or the
// Updates tab), any push refreshes the masjid versions, unchecked worker messages are ignored, and the app badge
// follows the unseen count.

const MASJID = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';

let worker: EventTarget;
const badge = { set: vi.fn((_count: number) => Promise.resolve()), clear: vi.fn(() => Promise.resolve()) };

beforeEach(() => {
  worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  listenForPushMessages();
  Object.defineProperty(navigator, 'setAppBadge', { value: badge.set, configurable: true });
  Object.defineProperty(navigator, 'clearAppBadge', { value: badge.clear, configurable: true });
  badge.set.mockClear();
  badge.clear.mockClear();
});

afterEach(async () => {
  // The inbox lives as long as the page: empty it for the next test.
  const stop = onPushMessage(() => undefined);
  await Promise.resolve();
  stop();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'setAppBadge');
  Reflect.deleteProperty(navigator, 'clearAppBadge');
});

async function setup(unseen = 0) {
  const store = createDeviceStore(memoryBackend(), 'en');
  await store.load();
  const api = createApiClient({ base: 'https://app.test/api/v1', credentials: () => undefined });
  const queryClient = createQueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  const data: AppData = {
    store,
    api,
    queryClient,
    sync: { store, api, turnstileToken: () => Promise.resolve('x'), platform: 'android' },
  };
  const nav = { push: vi.fn(), selectTab: vi.fn() };
  const navigator_ = nav as unknown as NavigatorApi; // only push / selectTab are used by the bridge
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <AppDataContext value={data}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </AppDataContext>
  );
  const hook = renderHook(
    ({ count }: { count: number }) => {
      usePushBridge(navigator_, count);
    },
    { wrapper, initialProps: { count: unseen } },
  );
  await Promise.resolve(); // what was kept is handed over right after the effects
  return { hook, nav, invalidate };
}
const send = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));

describe('usePushBridge', () => {
  it('a tapped notification opens its item; one for Updates selects the tab; both refresh the versions', async () => {
    const { nav, invalidate } = await setup();
    send({ type: PUSH_OPEN, url: '/items/seedA0000001', masjidId: MASJID });
    expect(nav.push).toHaveBeenCalledWith('/items/seedA0000001');
    send({ type: PUSH_OPEN, url: '/updates' });
    expect(nav.selectTab).toHaveBeenCalledWith('updates');
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['versions'] });
  });

  it('a push that arrives only refreshes the versions; unchecked messages are ignored', async () => {
    const { nav, invalidate } = await setup();
    send({ type: PUSH_RECEIVED, masjidId: MASJID });
    expect(invalidate).toHaveBeenCalledTimes(1);
    send({ type: PUSH_OPEN, url: 'https://evil.example/items/seedA0000001' });
    send({ type: PUSH_OPEN, url: 'javascript:alert(1)' });
    send({ type: PUSH_RECEIVED, masjidId: 'not-an-id' });
    send('PUSH_OPEN');
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.selectTab).not.toHaveBeenCalled();
  });

  it('a notification tapped before the navigator is there opens its item once it is, and only once (F124)', async () => {
    send({ type: PUSH_OPEN, url: '/updates' });
    send({ type: PUSH_OPEN, url: '/items/seedA0000001', masjidId: MASJID }); // the last tap counts
    send({ type: PUSH_RECEIVED, masjidId: MASJID }); // no tap: it doesn't take the place of one
    send({ type: PUSH_OPEN, url: 'https://evil.example/items/seedA0000002' }); // refused as always
    const { hook, nav, invalidate } = await setup();
    expect(nav.push.mock.calls).toEqual([['/items/seedA0000001']]);
    expect(nav.selectTab).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(1);
    // The navigator comes again (its api changed, or another start of it): the tap is used up.
    hook.unmount();
    const again = await setup();
    expect(again.nav.push).not.toHaveBeenCalled();
    send({ type: PUSH_OPEN, url: '/items/seedA0000003' });
    expect(again.nav.push.mock.calls).toEqual([['/items/seedA0000003']]);
  });

  it('a push that arrived before the navigator refreshes the versions once it is there', async () => {
    send({ type: PUSH_RECEIVED, masjidId: MASJID });
    const { nav, invalidate } = await setup();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('hands a kept tap over only after the effects of the same render, when the navigator listens too', () => {
    send({ type: PUSH_OPEN, url: '/items/seedA0000001' });
    const got = vi.fn();
    const stop = onPushMessage(got);
    expect(got).not.toHaveBeenCalled();
    stop(); // React's strict mode mounts twice: the first, already gone, must not use it up
    const second = vi.fn();
    onPushMessage(second);
    return Promise.resolve().then(() => {
      expect(got).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  it('the app badge follows the unseen count and stops listening on unmount', async () => {
    const { hook, nav } = await setup(3);
    expect(badge.set).toHaveBeenCalledWith(3);
    hook.rerender({ count: 0 });
    expect(badge.clear).toHaveBeenCalled();
    hook.unmount();
    send({ type: PUSH_OPEN, url: '/updates' });
    expect(nav.selectTab).not.toHaveBeenCalled();
  });

  it('applies the badge again when the app comes to the front (a background push changed it — DECISIONS #212)', async () => {
    const { hook } = await setup(2);
    badge.set.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(badge.set).toHaveBeenCalledWith(2);
    hook.rerender({ count: 0 });
    // Hooks of earlier tests in this file are still mounted: compare this hook's share of the calls.
    badge.clear.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    const mounted = badge.clear.mock.calls.length;
    expect(mounted).toBeGreaterThan(0);
    hook.unmount();
    badge.clear.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(badge.clear.mock.calls.length).toBe(mounted - 1);
  });
});
