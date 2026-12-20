// @vitest-environment jsdom
// DECISIONS #211 — the C2 location field: typed coordinates and long links are read on the device; a short link
// (what a phone's Share button gives) is read by api-admin; a place-only link asks for a dropped pin.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { superApi } from '../api/super-api.ts';
import { useMapLocation } from '../hooks/use-map-location.ts';

vi.mock('../api/super-api.ts', () => ({ superApi: { resolveMapLink: vi.fn() } }));
const resolve = vi.mocked(superApi.resolveMapLink);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

afterEach(() => {
  vi.clearAllMocks();
});

describe('useMapLocation', () => {
  it('reads coordinates and long links without asking the server', () => {
    expect(renderHook(() => useMapLocation(''), { wrapper }).result.current).toEqual({ status: 'empty' });
    expect(renderHook(() => useMapLocation('17.385, 78.4867'), { wrapper }).result.current).toEqual({
      status: 'found',
      coordinates: { lat: 17.385, lng: 78.4867 },
      fromShortLink: false,
    });
    expect(renderHook(() => useMapLocation('Tolichowki'), { wrapper }).result.current).toEqual({ status: 'invalid' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('asks api-admin for a short link inside shared text', async () => {
    resolve.mockResolvedValue({ found: true, lat: 17.3616, lng: 78.4747 });
    const { result } = renderHook(() => useMapLocation('Masjid-e-Noor\nhttps://maps.app.goo.gl/AbC'), { wrapper });
    expect(result.current).toEqual({ status: 'reading' });
    await waitFor(() => {
      expect(result.current).toEqual({
        status: 'found',
        coordinates: { lat: 17.3616, lng: 78.4747 },
        fromShortLink: true,
      });
    });
    expect(resolve).toHaveBeenCalledWith('https://maps.app.goo.gl/AbC', expect.anything());
  });

  it('a place-only link and a failure each have their own state', async () => {
    resolve.mockResolvedValueOnce({ found: false, reason: 'no_coordinates' });
    const place = renderHook(() => useMapLocation('https://maps.app.goo.gl/P'), { wrapper });
    await waitFor(() => {
      expect(place.result.current).toEqual({ status: 'place_only' });
    });
    resolve.mockRejectedValue(new Error('offline'));
    const failed = renderHook(() => useMapLocation('https://maps.app.goo.gl/F'), { wrapper });
    await waitFor(
      () => {
        expect(failed.result.current).toEqual({ status: 'link_failed' });
      },
      { timeout: 4000 },
    ); // the hook retries once (≈ 1 s)
  });
});
