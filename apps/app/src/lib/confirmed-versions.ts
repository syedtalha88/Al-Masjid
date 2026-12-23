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

/** What the last counting answer said. Kept for a masjid that is not active too, so that no older answer can undo that. */
interface LastAnswer extends ConfirmedVersion {
  readonly active: boolean;
}

/**
 * How much newer an answer with a lower version must be to count. Versions only go up, so a lower one normally comes from
 * a cache that is behind: at most 15 s (the CDN). Only a number that was never real is followed by lower ones for longer:
 * sent by somebody who had the server, it would otherwise hide the UPI ID until the app is opened anew.
 */
export const LOWER_VERSION_AFTER_MS = 60_000;

const answers = new Map<string, LastAnswer>();
const listeners = new Set<() => void>();

/**
 * Called by the API client with every answer the server (or the CDN) gave, never with a cached one of the worker.
 *
 * @param asked - the masjids asked for: one that is missing in the answer, or not active, is no longer confirmed.
 * @param at - how old the answer can be at most (ms, phone clock). An answer older than the last one is ignored, and so
 *   is a lower version that is not clearly newer ({@link LOWER_VERSION_AFTER_MS}).
 */
export function confirmVersions(asked: readonly string[], versions: MasjidVersions, at: number): void {
  if (!Number.isFinite(at)) return;
  for (const id of asked) {
    const known = answers.get(id);
    const answer = versions[id];
    const active = answer?.status === 'active';
    const v = active ? answer.v : (known?.v ?? 0);
    if (known && (at < known.at || (v < known.v && at - known.at <= LOWER_VERSION_AFTER_MS))) continue;
    answers.set(id, { v, at, active });
  }
  for (const listener of listeners) listener();
}

/** Test helper. */
export function resetConfirmations(): void {
  answers.clear();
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
    () => {
      const last = answers.get(masjidId);
      return last?.active ? last : undefined;
    },
    () => undefined,
  );
}
