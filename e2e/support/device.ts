import { expect } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

/** The device document the musalli app keeps in IndexedDB (`mc-device` / `kv` / `device`). */
export async function storedDevice(page: Page): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown> | undefined>((resolve) => {
        const open = indexedDB.open('mc-device');
        open.onsuccess = () => {
          const get = open.result.transaction('kv').objectStore('kv').get('device');
          get.onsuccess = () => {
            resolve(get.result as Record<string, unknown> | undefined);
          };
        };
      }),
  );
}

/** Masjid ids followed on this device (pending unfollows excluded). */
export async function followedIds(page: Page): Promise<string[]> {
  const follows = (await storedDevice(page))?.['follows'];
  if (!Array.isArray(follows)) return [];
  return follows
    .filter((follow: { sync?: string }) => follow.sync !== 'unfollow')
    .map((follow: { masjidId: string }) => follow.masjidId);
}

/** Waits until every follow on this device reached the server (`sync: 'synced'`) — before publishing to followers. */
export async function awaitFollowsSynced(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const follows = (await storedDevice(page))?.['follows'];
        return Array.isArray(follows) && follows.every((follow: { sync?: string }) => follow.sync === 'synced');
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * Seeded masjid ids by follow code, resolved once per worker process: resolving per test counted against the API's
 * per-IP `codeResolve` limit (30/min) — CI runs one worker, so the specs got 429s (phase verifier, T2.14).
 */
const resolved = new Map<string, string>();

async function resolveCode(page: Page, appUrl: string, code: string): Promise<string> {
  const known = resolved.get(code);
  if (known) return known;
  const response = await page.request.get(`${appUrl}/api/v1/masjids/resolve/${code}`);
  if (!response.ok()) {
    throw new Error(`resolve ${code}: HTTP ${String(response.status())} — is the dev seed in the database?`);
  }
  const body = (await response.json()) as { masjid: { id: string } };
  resolved.set(code, body.masjid.id);
  return body.masjid.id;
}

/**
 * Follows seeded masjids on this device by follow code (resolved through the public API), then reloads — the app reads
 * the device document on start. The follows stay queued (`sync: 'follow'`) when the device is not registered.
 */
export async function followByCode(page: Page, appUrl: string, codes: readonly string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const code of codes) ids.push(await resolveCode(page, appUrl, code));
  await storeFollows(page, ids);
  await loadAgainIfLost(page, () => page.reload());
  // The app that was still running can save its own copy of the device document over ours just before the reload.
  const kept = await followedIds(page);
  if (!ids.every((id) => kept.includes(id))) {
    await storeFollows(page, ids);
    await loadAgainIfLost(page, () => page.reload());
  }
  return ids;
}

/** Writes the follows into the device document, waiting to be sent to the server. */
async function storeFollows(page: Page, ids: readonly string[]): Promise<void> {
  await page.evaluate(
    (masjidIds) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mc-device');
        open.onsuccess = () => {
          const store = open.result.transaction('kv', 'readwrite').objectStore('kv');
          const get = store.get('device');
          get.onsuccess = () => {
            const device = get.result as { follows: unknown[] };
            device.follows = masjidIds.map((masjidId, index) => ({
              masjidId,
              followedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
              muted: false,
              sync: 'follow',
            }));
            const put = store.put(device, 'device');
            put.onsuccess = () => {
              resolve();
            };
            put.onerror = () => {
              reject(new Error('could not store follows'));
            };
          };
        };
      }),
    ids,
  );
}

/**
 * Errors of a page load that got lost on WebKit: the app's own start or an earlier load interrupted it, or the browser's
 * network process went away under it ("internal error", with and without a service worker). Killing that process during a
 * reload gives the same message, and a page's IndexedDB goes with it.
 */
const LOST_LOAD = /Frame load interrupted|is interrupted by another navigation|WebKit encountered an internal error/;

/**
 * Runs a `goto` / `reload`. When the load got lost ({@link LOST_LOAD}): waits for the page at hand, puts the device
 * document back as it was, and loads once more; a second failure counts.
 */
async function loadAgainIfLost(page: Page, load: () => Promise<unknown>): Promise<void> {
  const device = await storedDevice(page);
  try {
    await load();
  } catch (error: unknown) {
    if (!(error instanceof Error) || !LOST_LOAD.test(error.message)) throw error;
    await page.waitForLoadState('load');
    await page.evaluate(
      (value) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('mc-device');
          open.onupgradeneeded = () => {
            open.result.createObjectStore('kv');
          };
          open.onsuccess = () => {
            const put = open.result.transaction('kv', 'readwrite').objectStore('kv').put(value, 'device');
            put.onsuccess = () => {
              resolve();
            };
            put.onerror = () => {
              reject(new Error('could not put the device document back'));
            };
          };
        }),
      device,
    );
    await load();
  }
}

/** `page.goto` right after {@link followByCode}: on WebKit the reload's own load can still be on its way and interrupt it. */
export async function gotoAfterStart(page: Page, url: string): Promise<void> {
  await loadAgainIfLost(page, () => page.goto(url));
}

/**
 * Registers this device through the app's own origin (Cloudflare's test Turnstile key locally — DECISIONS #93) and
 * stores the credentials in the device document, so follow changes reach the server. Call before `followByCode`.
 * `locale` / `audiencePref` are the server record's (the language of its notifications; default en, brothers).
 */
export async function registerDevice(
  page: Page,
  { locale = 'en', audiencePref = 'brothers' }: { locale?: string; audiencePref?: 'brothers' | 'sisters' } = {},
): Promise<string> {
  return page.evaluate(
    async ({ locale, audiencePref }) => {
      const response = await fetch('/api/v1/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locale,
          audiencePref,
          platform: 'android',
          privacyVersion: 'draft-1',
          turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
        }),
      });
      const credentials = (await response.json()) as { deviceId: string; secret: string };
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mc-device');
        open.onsuccess = () => {
          const store = open.result.transaction('kv', 'readwrite').objectStore('kv');
          const get = store.get('device');
          get.onsuccess = () => {
            const device = get.result as Record<string, unknown>;
            const put = store.put(
              { ...device, credentials, privacyVersion: 'draft-1', registrationPending: false },
              'device',
            );
            put.onsuccess = () => {
              resolve();
            };
            put.onerror = () => {
              reject(new Error('could not store credentials'));
            };
          };
        };
      });
      return credentials.deviceId;
    },
    { locale, audiencePref },
  );
}
