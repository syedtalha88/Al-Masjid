// Which version of a masjid's content the server itself last confirmed, and when (F82, DECISIONS #233, note of the review
// U2). Kept apart from the versions query: that one also holds what the service worker answers from its cache when the
// network is slow, and what this phone kept from last time. Good enough to show timings, never to show a UPI ID.
// In memory only: after a restart nothing is confirmed until the server answers.
import type { MasjidVersions } from '@mc/shared/contracts/public';
import { useSyncExternalStore } from 'react';

export interface ConfirmedVersion {
  readonly v: number;
  /** On the phone's clock (ms): the answer is not older than this. */
  readonly at: number;
}

const confirmed = new Map<string, ConfirmedVersion>();
const listeners = new Set<() => void>();

/**
 * Called by the API client with every answer the server (or the CDN) gave, never with a cached one of the worker.
 *
 * @param asked - the masjids asked for: one that is missing in the answer, or not active, is no longer confirmed.
 * @param at - how old the answer can be at most (ms, phone clock). An answer older than the last one is ignored.
 */
export function confirmVersions(asked: readonly string[], versions: MasjidVersions, at: number): void {
  if (!Number.isFinite(at)) return;
  for (const id of asked) {
    const known = confirmed.get(id);
    if (known && known.at > at) continue;
    const answer = versions[id];
    // Versions only go up: a lower one comes from a cache that is behind, and must not bring old details back.
    if (answer?.status === 'active') confirmed.set(id, { v: Math.max(answer.v, known?.v ?? 0), at });
    else confirmed.delete(id);
  }
  for (const listener of listeners) listener();
}

/** Test helper. */
export function resetConfirmations(): void {
  confirmed.clear();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** React: the masjid's version as the server last confirmed it since the app was opened; `undefined` when it did not. */
export function useConfirmedVersion(masjidId: string): ConfirmedVersion | undefined {
  return useSyncExternalStore(
    subscribe,
    () => confirmed.get(masjidId),
    () => undefined,
  );
}
