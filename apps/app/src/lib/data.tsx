// The app's data context (T2.3): device store (IndexedDB), API client, persisted TanStack Query cache, versions
// poller, registration retry queue and follow reconciliation. Screens use the hooks; nothing here renders UI.
import { setHapticsEnabled } from '@mc/ui/motion';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { type ApiClient, createApiClient } from './api/client.ts';
import { recordServerTime } from './clock.ts';
import { confirmVersions } from './confirmed-versions.ts';
import { DEVICE_DB, idbBackend, QUERY_CACHE_DB } from './device/idb.ts';
import { createDeviceStore, type DeviceState, type DeviceStore, visibleFollows } from './device/store.ts';
import type { SyncDeps } from './device/sync.ts';
import { platformKind } from './platform.ts';
import { appRelease, CACHE_MAX_AGE_MS, createQueryClient, createQueryPersistence } from './query/persist.ts';
import { isServerUnreachable, reportReachability, subscribeReachability } from './reachability.ts';
import { requestPersistentStorage } from './storage.ts';

export interface AppData {
  readonly store: DeviceStore;
  readonly api: ApiClient;
  readonly queryClient: QueryClient;
  readonly sync: SyncDeps;
}

const DataContext = createContext<AppData | null>(null);
/** The raw context — for tests that provide a memory store and a test query client (the app uses `DataProvider`). */
export const AppDataContext = DataContext;

/** Registration / follow sync is never needed for the first paint: its code loads right after start. */
const loadSync = () => import('./device/sync.ts');

/** The API base path of this origin (`VITE_PUBLIC_API_BASE`, default `/api/v1`). */
const apiBase = (): string => {
  const configured: unknown = import.meta.env['VITE_PUBLIC_API_BASE'];
  return typeof configured === 'string' && configured !== '' ? configured.replace(/\/$/, '') : '/api/v1';
};

export interface CreateAppDataOptions {
  readonly locale: DeviceState['locale'];
  /** Turnstile token source (the widget arrives with onboarding, T2.4). */
  readonly turnstileToken: () => Promise<string>;
  readonly store?: DeviceStore;
  readonly fetch?: typeof fetch;
}

/** Builds the data layer once per app start. */
export function createAppData(options: CreateAppDataOptions): AppData {
  const store = options.store ?? createDeviceStore(idbBackend(DEVICE_DB), options.locale);
  // The client needs the sync deps (re-register on 401) and the sync deps need the client.
  const holder: { sync?: SyncDeps } = {};
  const api = createApiClient({
    base: apiBase(),
    credentials: () => store.current().credentials,
    onServerTime: recordServerTime,
    onReachability: reportReachability,
    onVersions: confirmVersions,
    onAuthLost: () => {
      const sync = holder.sync;
      if (sync)
        void loadSync()
          .then((module) => module.handleAuthLost(sync))
          .catch(() => undefined);
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const sync: SyncDeps = { store, api, turnstileToken: options.turnstileToken, platform: platformKind() };
  holder.sync = sync;
  return { store, api, queryClient: createQueryClient(), sync };
}

/**
 * Provides the data layer: loads the device document first (the app renders `fallback` until it is read), restores the
 * persisted query cache, and retries a pending registration on start and whenever the browser comes back online.
 */
export function DataProvider({
  data,
  children,
  fallback = null,
}: {
  readonly data: AppData;
  readonly children: ReactNode;
  readonly fallback?: ReactNode;
}) {
  const [loaded, setLoaded] = useState(false);
  const persistence = useMemo(
    () => createQueryPersistence(idbBackend(QUERY_CACHE_DB), { buster: appRelease(), maxAgeMs: CACHE_MAX_AGE_MS }),
    [],
  );
  // The device document and the cached queries load together before the first render (offline-first).
  useEffect(() => {
    let active = true;
    void Promise.all([data.store.load(), persistence.restore(data.queryClient)]).then(() => {
      if (active) setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [data.store, data.queryClient, persistence]);
  useEffect(() => (loaded ? persistence.start(data.queryClient) : undefined), [loaded, persistence, data.queryClient]);

  // Settings → Vibration (F16, 08 §7): the stored choice drives the haptics switch.
  useEffect(() => {
    if (!loaded) return;
    const apply = () => {
      setHapticsEnabled(data.store.current().settings.vibration);
    };
    apply();
    return data.store.subscribe(apply);
  }, [loaded, data.store]);

  useEffect(() => {
    if (!loaded) return;
    const retry = () => {
      const state = data.store.current();
      // "Clear all data" done offline: delete the old server record (05 §4), even before onboarding again.
      if (state.pendingDeletion) {
        void import('./device/preferences.ts')
          .then((module) => module.finishPendingDeletion(data.sync))
          .catch(() => undefined);
      }
      if (!state.onboardedAt) return;
      void loadSync()
        .then(async (module) => {
          if (state.credentials) await module.reconcileFollows(data.sync);
          else await module.ensureRegistered(data.sync);
          // Ameens said offline or before registration (08 §5.6 "retries later"); the code loads only when needed.
          if (data.store.current().pendingAmeens.length > 0) {
            const ameen = await import('./device/ameen.ts');
            if ((await ameen.flushAmeens(data.sync)).pending > 0) await ameen.requestBackgroundAmeens();
          }
          // A Settings change the server has not heard of (T2.12).
          if (data.store.current().prefsPending) {
            await (await import('./device/preferences.ts')).syncPreferences(data.sync);
          }
        })
        .catch(() => undefined);
    };
    retry();
    window.addEventListener('online', retry);
    // The server answers again after requests failed while the browser thought it was online (01 §5.6).
    let unreachable = isServerUnreachable();
    const unsubscribe = subscribeReachability(() => {
      const now = isServerUnreachable();
      if (unreachable && !now) retry();
      unreachable = now;
    });
    return () => {
      window.removeEventListener('online', retry);
      unsubscribe();
    };
  }, [loaded, data]);

  // 01 §5.6: ask the browser to keep this device's data once it follows a masjid (once per start).
  useEffect(() => {
    if (!loaded) return;
    let asked = false;
    const check = () => {
      if (asked || visibleFollows(data.store.current().follows).length === 0) return;
      asked = true;
      void requestPersistentStorage();
    };
    check();
    return data.store.subscribe(check);
  }, [loaded, data.store]);

  if (!loaded) return <>{fallback}</>;
  return (
    <DataContext value={data}>
      <QueryClientProvider client={data.queryClient}>{children}</QueryClientProvider>
    </DataContext>
  );
}

/** The data layer (inside `<DataProvider>`). */
export function useAppData(): AppData {
  const data = use(DataContext);
  if (!data) throw new Error('useAppData() must be used inside <DataProvider>');
  return data;
}

/** The device document, re-rendering on every change. */
/**
 * One slice of the device document; the component re-renders only when that slice changes (by identity). Select a
 * field (primitives, or arrays the store keeps when untouched) — not a new object.
 */
export function useDeviceSelector<T>(select: (state: DeviceState) => T): T {
  const { store } = useAppData();
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.current()),
    () => select(store.current()),
  );
}

/** The whole device document — re-renders on any change; prefer `useDeviceSelector` in screens. */
export function useDeviceState(): DeviceState {
  const { store } = useAppData();
  return useSyncExternalStore(store.subscribe, store.current, store.current);
}

/** Followed masjid ids in the user's order (pending unfollows hidden). */
export function useFollowedIds(): readonly string[] {
  const follows = useDeviceSelector((state) => state.follows);
  return useMemo(() => visibleFollows(follows).map((follow) => follow.masjidId), [follows]);
}
