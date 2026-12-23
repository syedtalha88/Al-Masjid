// @vitest-environment jsdom
// F82 (DECISIONS #233, note of the review U2), from the network answer to "may this phone show the UPI ID": what the
// service worker answers from its cache is never the server's word. On patchy 4G it answers so after 3 s, with a version
// that may be from before the switch-off.
import { useMockNetwork as mockNetwork } from '@mc/shared/testing/msw';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiClient } from '../api/client.ts';
import { queryKeys } from '../api/keys.ts';
import { confirmVersions, resetConfirmations } from '../confirmed-versions.ts';
import { type AppData, AppDataContext } from '../data.tsx';
import { createDeviceStore, memoryBackend } from '../device/store.ts';
import { createQueryClient } from '../query/persist.ts';
import { reportReachability, resetReachability } from '../reachability.ts';
import { useUpiCheck } from '../upi-check.ts';

const BASE = 'https://app.test/api/v1';
const A = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const server = mockNetwork();

afterEach(() => {
  cleanup();
  resetReachability();
  resetConfirmations();
});

/** What the versions endpoint answers next: version and headers. */
const answer = (v: number, headers: Record<string, string> = {}, status = 'active') => {
  server.use(http.get(`${BASE}/masjids/versions`, () => HttpResponse.json({ [A]: { v, status } }, { headers })));
};
const FALLBACK = { 'X-MC-SW': 'fallback' };

async function open(
  shownVersion: number,
  before: (client: ReturnType<typeof createQueryClient>) => void = () => undefined,
) {
  const store = createDeviceStore(memoryBackend(), 'en');
  await store.load();
  const api = createApiClient({
    base: BASE,
    credentials: () => undefined,
    backoff: () => Promise.resolve(),
    onReachability: reportReachability,
    onVersions: confirmVersions,
  });
  const queryClient = createQueryClient();
  before(queryClient);
  const data: AppData = {
    store,
    api,
    queryClient,
    sync: { store, api, turnstileToken: () => Promise.resolve('x'), platform: 'android' },
  };
  const { result } = renderHook(() => useUpiCheck(A, shownVersion), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <AppDataContext value={data}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </AppDataContext>
    ),
  });
  const settled = () =>
    waitFor(() => {
      expect(queryClient.getQueryState(queryKeys.versions([A]))?.fetchStatus).toBe('idle');
      expect(queryClient.getQueryData(queryKeys.versions([A]))).toBeDefined();
    });
  const poll = () => act(() => queryClient.refetchQueries({ queryKey: queryKeys.versions([A]) }));
  return { result, settled, poll };
}

describe('a UPI ID needs an answer of the server', () => {
  it('the worker answered from its cache, then the browser says "online": still no UPI ID', async () => {
    answer(7, FALLBACK);
    const { result, settled, poll } = await open(7);
    await settled();
    expect(result.current).toBe('unconfirmed');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).not.toBe('ready');
    // Another request that got through says nothing about this masjid's version either.
    act(() => {
      reportReachability(true);
    });
    expect(result.current).not.toBe('ready');
    answer(7);
    await poll();
    expect(result.current).toBe('ready');
  });

  it('a cached older version after a confirmed newer one does not bring the old UPI ID back', async () => {
    answer(8);
    const { result, settled, poll } = await open(7);
    await settled();
    expect(result.current).toBe('checking'); // 7 is on the screen, 8 is current
    answer(7, FALLBACK);
    await poll();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).not.toBe('ready');
  });

  it('versions kept on the phone from the last visit are no confirmation: the server is asked at once', async () => {
    let release: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => {
      server.use(
        http.get(`${BASE}/masjids/versions`, async () => {
          resolve();
          await new Promise<void>((go) => {
            release = go;
          });
          return HttpResponse.json({ [A]: { v: 7, status: 'active' } });
        }),
      );
    });
    // Seconds old: fresh enough for the poll to wait.
    const { result } = await open(7, (client) => {
      client.setQueryData(queryKeys.versions([A]), { [A]: { v: 7, status: 'active' } });
    });
    expect(result.current).toBe('checking');
    await asked;
    release();
    await waitFor(() => {
      expect(result.current).toBe('ready');
    });
  });
});
