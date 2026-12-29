// Settings that live on the server too (07 A15, T2.12): language and the brother/sister choice go to the device record
// (`PATCH /devices/me` — the server needs them for notifications in the right language and audience); feeds refilter
// by themselves, their query keys carry `aud`. "Clear all data" (05 §4, 10 §6 journey 12) deletes the server record and
// everything on the phone; offline, the deletion of the old record is queued.
import type { Locale } from '@mc/i18n/locales';
import { NetworkError, ProblemError } from '@mc/shared/http';

import { isAuthLost } from '../api/client.ts';
import { closeNotifications } from '../notifications-tray.ts';
import { PERSONAL_CACHES } from '../sw-protocol.ts';
import { idbBackend, QUERY_CACHE_DB } from './idb.ts';
import type { KeyValueBackend } from './store.ts';
import { handleAuthLost, type SyncDeps } from './sync.ts';

export interface PreferenceChange {
  readonly locale?: Locale;
  readonly audiencePref?: 'brothers' | 'sisters';
}

/** Offline, or a server answer a retry may fix. */
const retryLater = (error: unknown): boolean =>
  error instanceof NetworkError ||
  (error instanceof ProblemError && (error.status === 429 || error.status >= 500)) ||
  (typeof error === 'object' && error !== null && 'status' in error && Number(error.status) >= 500);

/** Sends the current language, brother/sister choice and accepted privacy notice version. */
async function send(deps: SyncDeps): Promise<'saved' | 'queued'> {
  const state = deps.store.current();
  try {
    await deps.api.updateMe({
      locale: state.locale,
      ...(state.audiencePref ? { audiencePref: state.audiencePref } : {}),
      ...(state.privacyVersion ? { privacyVersion: state.privacyVersion } : {}),
    });
    await deps.store.update((current) => {
      const { prefsPending: _sent, ...rest } = current;
      return rest;
    });
    return 'saved';
  } catch (error) {
    if (isAuthLost(error)) {
      // Registering again sends the current choices; nothing stays pending.
      await deps.store.update((current) => {
        const { prefsPending: _resent, ...rest } = current;
        return rest;
      });
      await handleAuthLost(deps);
      return 'queued';
    }
    if (retryLater(error)) return 'queued';
    throw error;
  }
}

/**
 * Changes language and/or brother/sister choice on the phone at once, then on the server.
 *
 * @returns `saved` (server updated) or `queued` (offline, server busy, or not registered yet — registration sends it).
 * @throws only for unexpected problems (a bug).
 */
export async function updatePreferences(deps: SyncDeps, change: PreferenceChange): Promise<'saved' | 'queued'> {
  const registered = deps.store.current().credentials !== undefined;
  await deps.store.update((current) => ({
    ...current,
    ...(change.locale ? { locale: change.locale } : {}),
    ...(change.audiencePref ? { audiencePref: change.audiencePref } : {}),
    ...(registered ? { prefsPending: true } : {}),
  }));
  if (!registered) return 'queued';
  return send(deps);
}

/** Sends a queued preference change (start, back online). */
export async function syncPreferences(deps: SyncDeps): Promise<'saved' | 'queued' | 'none'> {
  const state = deps.store.current();
  if (!state.prefsPending || !state.credentials) return 'none';
  return send(deps);
}

/** Workbox's own list of what its caches hold, with addresses and times (workbox-expiration 7: database, store, index). */
const CACHE_LIST = { database: 'workbox-expiration', store: 'cache-entries', index: 'cacheName' } as const;

/**
 * Takes the caches that reveal the follows out of Workbox's list: deleting a cache leaves its addresses there. Only the
 * records go, because the worker keeps the database open; one that doesn't exist yet is not created (Workbox would find it
 * without its store).
 */
function forgetCacheList(): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(CACHE_LIST.database);
    opening.onupgradeneeded = () => opening.transaction?.abort();
    opening.onerror = () => {
      resolve(); // no such database: nothing to forget
    };
    opening.onsuccess = () => {
      const db = opening.result;
      const done = (settle: () => void) => {
        db.close();
        settle();
      };
      if (!db.objectStoreNames.contains(CACHE_LIST.store)) {
        done(resolve);
        return;
      }
      const transaction = db.transaction(CACHE_LIST.store, 'readwrite');
      transaction.oncomplete = () => {
        done(resolve);
      };
      transaction.onabort = () => {
        done(() => {
          reject(transaction.error ?? new Error('cache list not emptied'));
        });
      };
      const byCache = transaction.objectStore(CACHE_LIST.store).index(CACHE_LIST.index);
      for (const name of PERSONAL_CACHES) {
        const cursor = byCache.openCursor(IDBKeyRange.only(name));
        cursor.onsuccess = () => {
          cursor.result?.delete();
          cursor.result?.continue();
        };
      }
    };
  });
}

/** Where the phone keeps copies of followed masjids' content, besides the device document. */
export interface CachedContent {
  /** Cache Storage (`undefined` where unavailable). */
  readonly caches: Pick<CacheStorage, 'delete'> | undefined;
  /** The persisted query cache. */
  readonly queryCache: KeyValueBackend;
  /** Empties the worker's list of cached addresses. */
  readonly forgetCacheList?: () => Promise<void>;
}

const defaultCachedContent = (): CachedContent => ({
  caches: typeof caches === 'undefined' ? undefined : caches,
  queryCache: idbBackend(QUERY_CACHE_DB),
  forgetCacheList,
});

/**
 * Empties the copies of followed masjids' content (05 §4 "local wipe"; security review M1): the worker's caches that
 * reveal the follows (feeds, bundles, the versions URL listing the ids, photos), Workbox's list of their addresses, and
 * every persisted query. App code and fonts stay. Never rejects — a cache that cannot be emptied is left as it is.
 */
export async function wipeCachedContent(content: CachedContent = defaultCachedContent()): Promise<void> {
  await Promise.all([
    ...PERSONAL_CACHES.map((name) => content.caches?.delete(name).catch(() => false)),
    content.queryCache
      .entries()
      .then((entries) => content.queryCache.delMany(entries.map(([key]) => key)))
      .catch(() => undefined),
  ]);
  // After the caches: the worker may still have been noting one of their addresses.
  await content.forgetCacheList?.().catch(() => undefined);
}

/** Ends this browser's push subscription (best effort: no worker, no subscription or an error is not a failure). */
export type PushUnsubscribe = () => Promise<void>;

const browserPushUnsubscribe: PushUnsubscribe = async () => {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration(); // never waits like `ready` can
    await (await registration?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    // Unsupported or already gone: nothing to end.
  }
};

/**
 * Clear all data (05 §4): deletes this device's server record (its follows and Ameens go with it — 02 §5), then wipes
 * the phone's copy back to a fresh state in the current language (the app shows onboarding), empties the cached
 * content ({@link wipeCachedContent}), closes the notifications still showing and ends the browser's push subscription, so no notification arrives even
 * while an offline deletion waits (security review L9). Offline, the phone is cleared at once and only the old
 * credentials stay, to delete the server record later ({@link finishPendingDeletion}). The caller clears the
 * in-memory query cache.
 *
 * @returns `deleted` or `queued`.
 */
export async function clearAllData(
  deps: SyncDeps,
  cached: CachedContent = defaultCachedContent(),
  unsubscribePush: PushUnsubscribe = browserPushUnsubscribe,
): Promise<'deleted' | 'queued'> {
  const credentials = deps.store.current().credentials;
  let queued = false;
  if (credentials) {
    try {
      await deps.api.deleteMe(credentials);
    } catch (error) {
      if (!isAuthLost(error)) {
        if (!retryLater(error)) throw error;
        queued = true;
      }
    }
  }
  await unsubscribePush(); // first (it never throws): a wipe that fails must not leave notifications coming
  await closeNotifications(null);
  await deps.store.clear();
  await wipeCachedContent(cached);
  if (queued && credentials) {
    await deps.store.update((current) => ({ ...current, pendingDeletion: credentials }));
  }
  return queued ? 'queued' : 'deleted';
}

/** Deletes a former device whose "Clear all data" happened offline. */
export async function finishPendingDeletion(deps: SyncDeps): Promise<'deleted' | 'pending' | 'none'> {
  const pending = deps.store.current().pendingDeletion;
  if (!pending) return 'none';
  try {
    await deps.api.deleteMe(pending);
  } catch (error) {
    if (!isAuthLost(error)) {
      if (retryLater(error)) return 'pending';
      throw error;
    }
  }
  await deps.store.update((current) => {
    const { pendingDeletion: _done, ...rest } = current;
    return rest;
  });
  return 'deleted';
}

/**
 * Accepts the privacy notice again (a changed version or the yearly reminder — T8.6): stored on the phone at once, then
 * sent with the preferences (offline or unregistered: queued like any preference change).
 *
 * @param version - the server's current version (`/config` → `legalVersions.privacy`).
 */
export async function acceptPrivacyNotice(deps: SyncDeps, version: string, now: Date): Promise<'saved' | 'queued'> {
  const registered = deps.store.current().credentials !== undefined;
  await deps.store.update((current) => ({
    ...current,
    privacyVersion: version,
    privacyAcceptedAt: now.toISOString(),
    ...(registered ? { prefsPending: true } : {}),
  }));
  if (!registered) return 'queued';
  return send(deps);
}
