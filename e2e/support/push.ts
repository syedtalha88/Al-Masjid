// Push in e2e (PHASE_04 T4.9). Headless browsers cannot subscribe at a real push service, so a test registers a fake
// FCM subscription (a real P-256 key pair: the worker encrypts for it) — through the API, or through the app with
// `stubPushManager`. The runtime-test worker never sends: it captures each push (test hooks), `capturedPushes` reads
// them, and `deliverPush` hands one to the musalli app's service worker through CDP, as a push service would.
import { createECDH, randomBytes } from 'node:crypto';

import { expect } from '@mc/config/playwright';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import { storedDevice } from './device.ts';

export interface FakeSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

/** A subscription on an allow-listed push host with real keys; nothing is ever sent to it (captured instead). */
export function fakeSubscription(): FakeSubscription {
  const browser = createECDH('prime256v1');
  browser.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomBytes(12).toString('hex')}`,
    keys: { p256dh: browser.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  };
}

/** Stores `subscription` for this page's registered device (`PUT /devices/me/push`) — push on for it. */
export async function subscribeDevice(page: Page, subscription: FakeSubscription): Promise<void> {
  const credentials = (await storedDevice(page))?.['credentials'] as { deviceId: string; secret: string } | undefined;
  if (!credentials) throw new Error('subscribeDevice: the device is not registered');
  const response = await page.request.put(`${APP_URL}/api/v1/devices/me/push`, {
    headers: { Authorization: `Device ${credentials.deviceId}.${credentials.secret}` },
    data: subscription,
  });
  expect(response.status()).toBe(204);
}

/**
 * The app's `PushManager` answers with `subscription` (the browser itself cannot subscribe headless); the app then
 * stores it at the server as it would a real one. Survives reloads (the stub remembers it in localStorage).
 */
export async function stubPushManager(context: BrowserContext, subscription: FakeSubscription): Promise<void> {
  await context.addInitScript((sub: FakeSubscription) => {
    const KEY = 'e2e-push-subscription';
    const make = () => ({
      endpoint: sub.endpoint,
      options: { applicationServerKey: null },
      toJSON: () => ({ endpoint: sub.endpoint, keys: sub.keys }),
      unsubscribe: () => {
        localStorage.removeItem(KEY);
        return Promise.resolve(true);
      },
    });
    // The parts of PushSubscription the app uses (apps/app/src/lib/push.ts SubscriptionLike).
    PushManager.prototype.subscribe = function subscribe() {
      localStorage.setItem(KEY, '1');
      return Promise.resolve(make() as unknown as PushSubscription);
    };
    PushManager.prototype.getSubscription = function getSubscription() {
      return Promise.resolve((localStorage.getItem(KEY) ? make() : null) as unknown as PushSubscription | null);
    };
  }, subscription);
}

export interface CapturedPush {
  readonly endpoint: string;
  /** The JSON payload the service worker would decrypt (pushPayloadSchema). */
  readonly payload: string;
  readonly ttl?: string;
  readonly urgency?: string;
  readonly topic?: string;
}

/** The pushes the runtime-test worker captured for `endpoint`, oldest first. */
export async function capturedPushes(request: APIRequestContext, endpoint: string): Promise<CapturedPush[]> {
  const response = await request.get(
    `${ADMIN_URL}/api/admin/test/push-captured?endpoint=${encodeURIComponent(endpoint)}`,
  );
  expect(response.status()).toBe(200);
  return ((await response.json()) as { pushes: CapturedPush[] }).pushes;
}

/** Waits (up to `timeout` ms) until `count` pushes were captured for `endpoint`; returns them (oldest first). */
export async function awaitPushes(
  request: APIRequestContext,
  endpoint: string,
  count: number,
  timeout = 30_000,
): Promise<CapturedPush[]> {
  await expect
    .poll(async () => (await capturedPushes(request, endpoint)).length, { timeout })
    .toBeGreaterThanOrEqual(count);
  return capturedPushes(request, endpoint);
}

export interface NotificationJob {
  readonly id: string;
  readonly status: 'pending' | 'running' | 'completed' | 'failed';
  readonly audience: 'everyone' | 'brothers' | 'sisters';
  readonly targeted: number;
  readonly sent: number;
  readonly failed: number;
}

/** The masjid's notification history, newest first (B3 → Notifications), with the admin's session. */
export async function notificationJobs(request: APIRequestContext, masjidId: string): Promise<NotificationJob[]> {
  const response = await request.get(`${ADMIN_URL}/api/admin/masjids/${masjidId}/notifications/jobs`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { jobs: NotificationJob[] }).jobs;
}

/** Waits until the newest of the masjid's notifications has `status`; returns it. */
export async function awaitNewestJob(
  request: APIRequestContext,
  masjidId: string,
  status: NotificationJob['status'] = 'completed',
): Promise<NotificationJob> {
  await expect
    .poll(async () => (await notificationJobs(request, masjidId))[0]?.status, { timeout: 30_000 })
    .toBe(status);
  const [newest] = await notificationJobs(request, masjidId);
  if (!newest) throw new Error('no notification job');
  return newest;
}

/**
 * Delivers each of `pushes` to the service worker of the app that `page` shows as a push message (CDP — Chromium only), the way a
 * browser does: one after the other, each only when the event of the one before has ended. CDP itself knows no such
 * order: `deliverPushMessage` returns at once and several calls overlap, which no browser does (F109). The end of an event
 * is read from what DevTools shows under "Push messaging" (CDP `BackgroundService`). Fails when an event fails.
 */
export async function deliverPush(page: Page, ...pushes: string[]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { origin } = new URL(page.url());
  const registrationId = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const own = registrations.find((entry) => entry.scopeURL === `${origin}/` && !entry.isDeleted);
      if (own) resolve(own.registrationId);
    });
  });
  const ended: string[] = [];
  cdp.on('BackgroundService.backgroundServiceEventReceived', ({ backgroundServiceEvent: event }) => {
    if (event.eventName !== 'Push event completed') return;
    ended.push(event.eventMetadata.find(({ key }) => key === 'Status')?.value ?? 'no status');
  });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('BackgroundService.clearEvents', { service: 'pushMessaging' }); // else the old ones come again
  await cdp.send('BackgroundService.startObserving', { service: 'pushMessaging' });
  await cdp.send('BackgroundService.setRecording', { service: 'pushMessaging', shouldRecord: true });
  const target = { origin, registrationId: await registrationId };
  for (const [index, data] of pushes.entries()) {
    await cdp.send('ServiceWorker.deliverPushMessage', { ...target, data });
    await expect.poll(() => ended.length, { intervals: [20] }).toBe(index + 1);
  }
  expect(ended).toEqual(pushes.map(() => 'Success'));
  await cdp.send('BackgroundService.setRecording', { service: 'pushMessaging', shouldRecord: false });
  await cdp.detach();
}

export interface ShownNotification {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly lang: string;
  readonly dir: string;
  readonly data: unknown;
}

/**
 * The notifications the service worker shows now. Only after {@link deliverPush} has returned, never in a poll while a
 * push is on its way: Chromium forgets a notification that is stored but not yet on the screen when somebody asks for the
 * list, so a test that polls it can remove what it waits for (F109).
 */
export async function shownNotifications(page: Page): Promise<ShownNotification[]> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.getNotifications()).map((entry) => ({
      title: entry.title,
      body: entry.body,
      tag: entry.tag,
      lang: entry.lang,
      dir: entry.dir,
      data: entry.data as unknown,
    }));
  });
}

/**
 * Taps the notification `tag` in the tray: the service worker's own `notificationclick` code runs with the real
 * notification (its data comes from the push) and tells the open app where to go. A headless browser has no tray to
 * click, and an event made by a script may neither extend the worker's life nor bring a window to the front, so those two
 * calls are stood in for; everything else is the app's. Needs an open window of the app, which may still be starting.
 */
export async function tapNotification(page: Page, tag: string): Promise<void> {
  const worker = page
    .context()
    .serviceWorkers()
    .find((entry) => new URL(entry.url()).origin === new URL(page.url()).origin);
  if (!worker) throw new Error('tapNotification: no service worker of this app');
  await worker.evaluate(async (wanted) => {
    // The worker's globals, as much of them as used here (this file is typed for pages).
    const scope = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
      WindowClient: { prototype: { focus: () => Promise<unknown> } };
      NotificationEvent: new (type: string, init: { notification: Notification }) => Event;
      dispatchEvent(event: Event): boolean;
    };
    const [notification] = await scope.registration.getNotifications({ tag: wanted });
    if (!notification) throw new Error(`no notification ${wanted}`);
    const event = new scope.NotificationEvent('notificationclick', { notification });
    let done: Promise<unknown> | undefined;
    Object.defineProperty(event, 'waitUntil', {
      value: (work: Promise<unknown>) => {
        done = work;
      },
    });
    const { prototype } = scope.WindowClient;
    const focus = Object.getOwnPropertyDescriptor(prototype, 'focus');
    prototype.focus = () => Promise.resolve();
    try {
      scope.dispatchEvent(event);
      if (!done) throw new Error('the worker did not handle the tap');
      await done;
    } finally {
      if (focus) Object.defineProperty(prototype, 'focus', focus);
    }
  }, tag);
}
