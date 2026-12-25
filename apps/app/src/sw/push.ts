// Push in the musalli service worker (PHASE_04 T4.3, 01 §5.3 step 6, 04 §11, 07 A17). Every push shows a notification
// — browsers require it, and an invalid payload gets the generic words instead of being dropped. The payload is
// validated with its Zod schema; the notification opens only a same-origin item path; one per item (`tag`), an edit
// replaces it silently. The app badge shows how many notifications are waiting. A tap focuses an open app (which
// navigates and refreshes that masjid) or opens one. A replaced subscription is sent to the server from here.
// The worker's globals are passed in, so the handlers are unit-tested without a service worker.
import { markDirection, textDirection } from '@mc/domain/text-direction';
import { pushText } from '@mc/i18n/push-text';
import { type PushPayload, pushPayloadSchema } from '@mc/shared/contracts/push';

import {
  deviceAuthorization,
  deviceLocale,
  isNotificationPath,
  PUSH_OPEN,
  PUSH_RECEIVED,
  type PushMessage,
} from '../lib/sw-protocol.ts';

type Locale = PushPayload['l'];

/** What `showNotification` gets (the fields we set). */
export interface NotificationSpec {
  readonly title: string;
  readonly options: {
    readonly body: string;
    readonly icon: string;
    readonly badge: string;
    readonly tag: string;
    readonly renotify: false;
    readonly lang: Locale;
    readonly dir: 'ltr' | 'rtl';
    readonly data: { readonly url: string; readonly masjidId?: string; readonly cv?: number };
  };
}

export const NOTIFICATION_ICON = '/icons/icon-192.png';
export const NOTIFICATION_BADGE = '/icons/badge-96.png';
/** The tag of the generic notification (an unreadable push): one at a time, opening Updates. */
export const FALLBACK_TAG = 'mc-update';

/** Parses a push's data — JSON validated against the payload schema; anything else is `null`. */
export function parsePushPayload(data: { json(): unknown } | null | undefined): PushPayload | null {
  if (!data) return null;
  let value: unknown;
  try {
    value = data.json();
  } catch {
    return null;
  }
  const result = pushPayloadSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** The notification for a push (the generic one when the payload is unreadable), in `fallbackLocale` then. */
export function notificationFor(payload: PushPayload | null, fallbackLocale: Locale): NotificationSpec {
  const locale = payload?.l ?? fallbackLocale;
  const common = {
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_BADGE,
    renotify: false,
    lang: locale,
    dir: locale === 'ur' ? 'rtl' : 'ltr',
  } as const;
  if (!payload) {
    return {
      title: pushText('fallbackTitle', locale),
      options: { ...common, body: pushText('fallbackBody', locale), tag: FALLBACK_TAG, data: { url: '/updates' } },
    };
  }
  // The masjid's own words may be in another language than the phone, and Android goes by the first letter of each line
  // instead of `dir` (F99, DECISIONS #248).
  return {
    title: markDirection(payload.t),
    options: {
      ...common,
      dir: textDirection(payload.b) ?? common.dir,
      body: markDirection(payload.b),
      tag: payload.tag,
      data: { url: payload.u, masjidId: payload.m, cv: payload.cv },
    },
  };
}

/** The window clients, as much of them as used here. */
export interface WindowClientLike {
  readonly url: string;
  readonly visibilityState: DocumentVisibilityState;
  focus(): Promise<unknown>;
  postMessage(message: PushMessage): void;
}

export interface PushWorker {
  readonly origin: string;
  showNotification(title: string, options: NotificationSpec['options']): Promise<void>;
  /** How many of our notifications are showing (for the badge). */
  notificationCount(): Promise<number>;
  /** `navigator.setAppBadge` where the platform has it. */
  setBadge?(count: number): Promise<void>;
  /**
   * The badge is counted a while after the push event, not in it (Chromium). On a computer Chromium forgets a
   * notification that is stored but not yet on the screen when `getNotifications()` is called, `showNotification` may
   * resolve before it is there, and nothing says when it is (DECISIONS #212, F109). Its idle worker lives long enough for
   * the timer. Safari may stop the worker with the event and forgets nothing, so there the event itself counts.
   */
  readonly countsLate: boolean;
  windows(): Promise<readonly WindowClientLike[]>;
  openWindow(url: string): Promise<unknown>;
  /** The stored device document (IndexedDB — the page validates it fully; the worker reads two fields). */
  readDevice(): Promise<unknown>;
}

/** How long after the last push the tray is counted for the badge in a Chromium browser ({@link PushWorker.countsLate}). */
export const BADGE_DELAY_MS = 3000;
let pushes = 0;

/**
 * `push`: show the notification, let open apps refresh that masjid, update the badge. It never waits on a timer: a
 * browser delivers the next push only when this one has ended, so a wait here would hold back every notification after it.
 */
export async function handlePush(worker: PushWorker, data: { json(): unknown } | null | undefined): Promise<void> {
  const payload = parsePushPayload(data);
  const fallbackLocale = payload ? payload.l : deviceLocale(await worker.readDevice().catch(() => null));
  const spec = notificationFor(payload, fallbackLocale);
  pushes += 1; // from here on the count of the push before is off, so this one must bring its own, also when it fails
  const own = pushes;
  try {
    await worker.showNotification(spec.title, spec.options);
    if (payload) {
      for (const client of await worker.windows()) client.postMessage({ type: PUSH_RECEIVED, masjidId: payload.m });
    }
  } finally {
    if (worker.countsLate) setTimeout(() => void updateBadge(worker, own), BADGE_DELAY_MS);
    else await updateBadge(worker, own);
  }
}

/**
 * Sets the badge to the number of notifications in the tray, unless a newer push came (it counts for both) or an app is
 * in front (it sets the badge itself). Never throws: the badge is an extra. Nothing may be awaited between the look at
 * `pushes` and the count: a push that came in between would meet it. One that comes while the count is already running
 * still can; that is a few milliseconds, only on computers, and accepted (F109).
 */
async function updateBadge(worker: PushWorker, own: number): Promise<void> {
  if (!worker.setBadge) return;
  try {
    const inFront = (await worker.windows()).some((client) => client.visibilityState === 'visible');
    if (inFront || own !== pushes) return;
    await worker.setBadge(await worker.notificationCount());
  } catch {
    // The badge stays as it was; the app sets it when it is opened.
  }
}

/**
 * `notificationclick`: the URL must be a same-origin item path (or Updates) — anything else opens Home. An open app
 * window is focused and told where to go; otherwise a new one opens there.
 */
export async function handleNotificationClick(
  worker: Pick<PushWorker, 'origin' | 'windows' | 'openWindow'>,
  data: unknown,
): Promise<void> {
  const url: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, 'url') : undefined;
  const masjidId: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, 'masjidId') : undefined;
  const path = isNotificationPath(url) ? url : '/';
  const open = (await worker.windows()).find((client) => new URL(client.url).origin === worker.origin);
  if (open) {
    await open.focus();
    open.postMessage(
      typeof masjidId === 'string' ? { type: PUSH_OPEN, url: path, masjidId } : { type: PUSH_OPEN, url: path },
    );
    return;
  }
  await worker.openWindow(path);
}

/** The parts of a `pushsubscriptionchange` used here. */
export interface SubscriptionChange {
  readonly newSubscription: { toJSON(): { endpoint?: string; keys?: Record<string, string> } } | null;
  resubscribe(): Promise<{ toJSON(): { endpoint?: string; keys?: Record<string, string> } } | null>;
}

/**
 * `pushsubscriptionchange` (T4.2): the push service replaced or expired the subscription — send the new one (making it
 * when the browser did not) with the device's credentials. Failures are left to the app's check on its next open.
 *
 * @returns whether the server accepted it.
 */
export async function handleSubscriptionChange(
  worker: Pick<PushWorker, 'readDevice'> & { fetch: typeof fetch; readonly apiBase: string },
  change: SubscriptionChange,
): Promise<boolean> {
  const authorization = deviceAuthorization(await worker.readDevice().catch(() => null));
  if (!authorization) return false;
  const subscription = change.newSubscription ?? (await change.resubscribe().catch(() => null));
  const json = subscription?.toJSON();
  const p256dh = json?.keys?.['p256dh'];
  const auth = json?.keys?.['auth'];
  if (!json?.endpoint || !p256dh || !auth) return false;
  try {
    const response = await worker.fetch(`${worker.apiBase}/devices/me/push`, {
      method: 'PUT',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh, auth } }),
      credentials: 'omit',
    });
    return response.status === 204;
  } catch {
    return false;
  }
}
