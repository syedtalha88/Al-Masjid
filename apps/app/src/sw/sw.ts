/// <reference lib="webworker" />
// Musalli service worker (01 §5.6, PHASE_00 T0.11) — built by vite-plugin-pwa (`injectManifest`).
// Precache: the app shell (JS/CSS/HTML, Inter, icons). Runtime: per-locale chunks and script fonts
// CacheFirst (only the active locale is ever downloaded — 09 §6), media images CacheFirst, versioned API
// GETs CacheFirst (immutable), the versions endpoint NetworkFirst (3 s) → cache; everything else network.
// Updates wait for the user's "Refresh" (SKIP_WAITING message) — never auto-reload mid-task.
// API answers from Cache Storage carry `X-MC-SW` (the page's offline banner and clock rely on it), and Ameens said
// offline are sent by Background Sync where the browser has it (T2.13).
import { createStore, get } from 'idb-keyval';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import type { WorkboxPlugin } from 'workbox-core/types';
import { CacheExpiration, ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { createPartialResponse } from 'workbox-range-requests';
import { NavigationRoute, registerRoute, setCatchHandler } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

import {
  AMEEN_SYNC_TAG,
  DEVICE_DB,
  DEVICE_DB_STORE,
  DEVICE_KEY,
  queuedAmeens,
  SW_CACHES,
  SW_SOURCE_HEADER,
  type SwSource,
} from '../lib/sw-protocol.ts';
import { handleNotificationClick, handlePush, handleSubscriptionChange, type PushWorker } from './push.ts';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

/** Background Sync's event (WICG; Chromium only) — not in TypeScript's WebWorker library. */
interface SyncEvent extends ExtendableEvent {
  readonly tag: string;
}
const isSyncEvent = (event: Event): event is SyncEvent => 'tag' in event && typeof event.tag === 'string';

const DAY = 24 * 60 * 60;
/** Runtime cache names (shared with the page, which empties the personal ones on "Clear all data"). */
const CACHE = SW_CACHES;

/**
 * Workbox's plugin classes declare optional callbacks as `T | undefined`, which `exactOptionalPropertyTypes`
 * rejects for Workbox's own `WorkboxPlugin` type — a mismatch inside Workbox's typings, not at runtime
 * (library boundary; the classes implement the interface).
 */
const plugins = (...items: object[]) => items as WorkboxPlugin[];

/**
 * Marks an API answer read from Cache Storage (`X-MC-SW`, see `sw-protocol.ts`). Workbox calls this only for cache
 * reads — in NetworkFirst only when the network failed or timed out. Last in the plugin list, after expiration.
 */
const markCached = (source: SwSource) => ({
  cachedResponseWillBeUsed: ({ cachedResponse }: { cachedResponse?: Response }): Response | null => {
    if (!cachedResponse) return null;
    const headers = new Headers(cachedResponse.headers);
    headers.set(SW_SOURCE_HEADER, source);
    return new Response(cachedResponse.body, {
      status: cachedResponse.status,
      statusText: cachedResponse.statusText,
      headers,
    });
  },
});

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();

// SPA navigations → the precached shell; never the API, `/.well-known/*` (the Android app's link statement) or the
// public legal pages (DECISIONS #237), which are files of their own.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//, /^\/\.well-known(?:\/|$)/, /^\/legal\//],
  }),
);

// Hashed build assets that are not precached (locale chunks, script fonts): immutable → cache on first use.
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/'),
  new CacheFirst({
    cacheName: CACHE.assets,
    plugins: plugins(new CacheableResponsePlugin({ statuses: [200] }), new ExpirationPlugin({ maxEntries: 60 })),
  }),
);

// Masjid / campaign photos from the media origin: content-hashed names → CacheFirst (01 §5.2).
// Validated at build time (parseClientEnv in vite.config.ts); absent in local dev without a media origin.
// Fetched with CORS (the media site answers `Access-Control-Allow-Origin: *`) so a failed answer is seen as one and never
// kept: an opaque no-cors response hides its status, and a cached failure left the blurred placeholder for 30 days
// (DECISIONS #210). The worker's fetch needs the media origin in the app's connect-src (Caddyfile csp-app).
const configuredMedia: unknown = import.meta.env['VITE_PUBLIC_MEDIA_ORIGIN'];
const mediaOrigin = typeof configuredMedia === 'string' && configuredMedia !== '' ? configuredMedia : null;
registerRoute(
  ({ url, request }) => request.destination === 'image' && url.origin === mediaOrigin,
  new CacheFirst({
    cacheName: CACHE.images,
    fetchOptions: { mode: 'cors', credentials: 'omit' },
    plugins: plugins(
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
    ),
  }),
);

// Voice notes (01 §5.5 Audio, T3.13): kept once played, max 30 for 30 days. The <audio> element asks for byte ranges
// (206 — not cacheable), so a miss fetches the whole file (≤ 10 min of AAC ≈ 4 MB), keeps it, and answers the range
// from it; offline, a note that was never played fails and the player says "Available when online".
const audioExpiration = new CacheExpiration(CACHE.audio, { maxEntries: 30, maxAgeSeconds: 30 * DAY });
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.origin === mediaOrigin && url.pathname.startsWith('/a/m4a/'),
  async ({ request }) => {
    const cache = await caches.open(CACHE.audio);
    let full = await cache.match(request.url);
    if (!full) {
      const response = await fetch(request.url, { mode: 'cors', credentials: 'omit' });
      if (response.status !== 200) return response;
      await cache.put(request.url, response.clone());
      full = response;
    }
    await audioExpiration.updateTimestamp(request.url);
    void audioExpiration.expireEntries();
    return request.headers.has('range') ? createPartialResponse(request, full) : full;
  },
);

// Followed masjids' versions: fresh when possible, cached when offline (01 §5.6). "Fresh" means from the network: the
// browser's HTTP cache may hold an answer that calls itself good for a year (DECISIONS #239).
registerRoute(
  ({ url, sameOrigin, request }) =>
    sameOrigin && request.method === 'GET' && url.pathname === '/api/v1/masjids/versions',
  new NetworkFirst({
    cacheName: CACHE.versions,
    fetchOptions: { cache: 'no-store' },
    networkTimeoutSeconds: 3,
    plugins: plugins(
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 20 }),
      markCached('fallback'),
    ),
  }),
);

// Versioned public API GETs (`?v=`) are immutable for that version → CacheFirst. Only the three public versioned
// resources, never a request with device credentials, and only answers the server marked `public` (security review L1).
const VERSIONED = /^\/api\/v1\/(?:masjids\/[^/]+\/(?:bundle|feed)|items\/[^/]+)$/;
const onlyPublic = {
  cacheWillUpdate: ({ response }: { response: Response }): Response | null =>
    /(?:^|[\s,])public(?:$|[\s,])/.test(response.headers.get('cache-control') ?? '') ? response : null,
};
registerRoute(
  ({ url, sameOrigin, request }) =>
    sameOrigin &&
    request.method === 'GET' &&
    VERSIONED.test(url.pathname) &&
    url.searchParams.has('v') &&
    !request.headers.has('authorization'),
  new CacheFirst({
    cacheName: CACHE.api,
    plugins: plugins(
      new CacheableResponsePlugin({ statuses: [200] }),
      onlyPublic,
      new ExpirationPlugin({ maxEntries: 500, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
      markCached('cache'),
    ),
  }),
);

// A navigation that still fails (shell missing from the cache) gets the multilingual offline page.
setCatchHandler(async ({ request }) => {
  if (request.destination === 'document') return (await matchPrecache('/offline.html')) ?? Response.error();
  return Response.error();
});

/** `VITE_PUBLIC_API_BASE` (validated at build), default `/api/v1` — as the page's client. */
const configuredApi: unknown = import.meta.env['VITE_PUBLIC_API_BASE'];
const apiBase =
  typeof configuredApi === 'string' && configuredApi !== '' ? configuredApi.replace(/\/$/, '') : '/api/v1';

/**
 * Sends the Ameens queued in the device document. Read-only: the page removes them from its queue on its next flush
 * (the server counts once per device, so that resend changes nothing — `recordAmeen`). Throws while the network or the
 * server fails, so the browser retries the sync later; any other answer (counted, item gone, device forgotten) is left
 * to the page.
 */
async function sendQueuedAmeens(): Promise<void> {
  const queued = queuedAmeens(await get<unknown>(DEVICE_KEY, createStore(DEVICE_DB, DEVICE_DB_STORE)));
  if (!queued) return;
  for (const publicId of queued.publicIds) {
    const response = await fetch(`${apiBase}/items/${encodeURIComponent(publicId)}/ameen`, {
      method: 'POST',
      headers: { Authorization: queued.authorization },
      credentials: 'omit',
    });
    if (response.status === 429 || response.status >= 500) throw new Error(`ameen ${String(response.status)}`);
  }
}

self.addEventListener('sync', (event) => {
  if (isSyncEvent(event) && event.tag === AMEEN_SYNC_TAG) event.waitUntil(sendQueuedAmeens());
});

// --- push (T4.3, 01 §5.3) ---------------------------------------------------------------------------------------------
const deviceStore = createStore(DEVICE_DB, DEVICE_DB_STORE);
const configuredVapid: unknown = import.meta.env['VITE_PUBLIC_VAPID_PUBLIC_KEY'];
const pushWorker: PushWorker = {
  origin: self.location.origin,
  showNotification: (title, options) => self.registration.showNotification(title, options),
  notificationCount: async () => (await self.registration.getNotifications()).length,
  ...('setAppBadge' in self.navigator
    ? { setBadge: (count: number) => (count > 0 ? self.navigator.setAppBadge(count) : self.navigator.clearAppBadge()) }
    : {}),
  countsLate: 'userAgentData' in self.navigator, // only Chromium browsers have it
  windows: () => self.clients.matchAll({ type: 'window', includeUncontrolled: true }),
  openWindow: (url) => self.clients.openWindow(url),
  readDevice: () => get<unknown>(DEVICE_KEY, deviceStore),
};

self.addEventListener('push', (event) => {
  event.waitUntil(handlePush(pushWorker, event.data));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(handleNotificationClick(pushWorker, event.notification.data));
});

// `pushsubscriptionchange` (Firefox; Chromium and Safari rarely): the app's check on open covers the rest.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    handleSubscriptionChange(
      { readDevice: () => pushWorker.readDevice(), fetch: (input, init) => fetch(input, init), apiBase },
      {
        newSubscription: event.newSubscription,
        resubscribe: () =>
          typeof configuredVapid === 'string' && configuredVapid !== ''
            ? self.registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: configuredVapid,
              })
            : Promise.resolve(null),
      },
    ),
  );
});

self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const data: unknown = event.data;
  if (typeof data !== 'object' || data === null || !('type' in data)) return;
  // The user tapped "Refresh" on the update toast (01 §5.6).
  if (data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }
  // First visit: the page loaded its locale chunk and fonts before this worker controlled it — cache them now
  // so the app works offline without another reload. Same-origin hashed assets only.
  if (data.type === 'CACHE_URLS' && 'urls' in data && Array.isArray(data.urls)) {
    const urls = data.urls.filter(
      (value): value is string =>
        typeof value === 'string' &&
        new URL(value, self.location.origin).origin === self.location.origin &&
        new URL(value, self.location.origin).pathname.startsWith('/assets/'),
    );
    event.waitUntil(caches.open(CACHE.assets).then((cache) => cache.addAll(urls)));
  }
});
