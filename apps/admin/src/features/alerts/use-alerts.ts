// "Alerts on this phone" (PHASE_04 T4.6, 03 §4 `PUT` / `DELETE /auth/push`): an admin or the Super Admin lets this
// phone receive their alerts (a possible cloned passkey, a stuck notification job; payment and moderation alerts in
// later phases). The browser prompt follows a tap only; the subscription is sent again on every app open (the server
// keeps one per session and ≤ 5 phones per admin, and another admin signed in on this browser gets a fresh subscription — 409).
import { ProblemError } from '@mc/shared/http';
import { askForNotifications, readyPushManager, watchAllowed } from '@mc/ui/permission';
import { useEffect, useRef, useState } from 'react';

import { authApi } from '../auth/api/auth-api.ts';

export type AlertStatus = 'on' | 'off' | 'blocked' | 'install-first' | 'unsupported';

const vapidKey = (): string => {
  const value: unknown = import.meta.env['VITE_PUBLIC_VAPID_PUBLIC_KEY'];
  return typeof value === 'string' ? value : '';
};

const supported = (): boolean =>
  typeof window !== 'undefined' && 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;

const iosBrowserTab = (): boolean =>
  /iP(hone|od|ad)/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches;

const bodyOf = (subscription: PushSubscription) => {
  const json = subscription.toJSON();
  const p256dh = json.keys?.['p256dh'];
  const auth = json.keys?.['auth'];
  if (!json.endpoint || !p256dh || !auth) throw new Error('push subscription without keys');
  return { endpoint: json.endpoint, keys: { p256dh, auth } };
};

/** Was the subscription made with today's key? After a new VAPID key the old one receives nothing any more (F93). */
function madeWithOurKey(subscription: PushSubscription): boolean {
  const key = subscription.options.applicationServerKey;
  if (!key) return true; // not reported (older browsers): assume ours
  const text = btoa(String.fromCharCode(...new Uint8Array(key)));
  return text.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '') === vapidKey().replaceAll('=', '');
}

/** Kept on this phone while a subscription is being replaced: the old one is gone, the new one is not there yet. */
const RENEWING = 'mc.alerts.renewing';
const isRenewing = (): boolean => {
  try {
    return window.localStorage.getItem(RENEWING) !== null;
  } catch {
    return false; // storage blocked: alerts can still be turned on by hand
  }
};
const setRenewing = (on: boolean): void => {
  try {
    if (on) window.localStorage.setItem(RENEWING, '1');
    else window.localStorage.removeItem(RENEWING);
  } catch {
    // Storage blocked, as above.
  }
};

/**
 * This phone's subscription, made again when it belongs to an old key. The browser allows only one, so the old one ends
 * first; when the new one then fails (offline), the next app open tries again instead of leaving the alerts off for good.
 */
async function currentSubscription(manager: PushManager): Promise<PushSubscription | null> {
  const existing = await manager.getSubscription();
  if (existing && madeWithOurKey(existing)) {
    setRenewing(false);
    return existing;
  }
  if (!existing && !isRenewing()) return null;
  setRenewing(true);
  await existing?.unsubscribe();
  const fresh = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey() });
  setRenewing(false);
  return fresh;
}

/** Sends the subscription; another admin's endpoint on this browser → a fresh subscription, sent once. */
async function send(subscription: PushSubscription): Promise<void> {
  try {
    await authApi.savePush(bodyOf(subscription));
  } catch (error) {
    if (!(error instanceof ProblemError && error.problem.code === 'PUSH_ENDPOINT_IN_USE')) throw error;
    await subscription.unsubscribe();
    const fresh = await (
      await readyPushManager()
    ).subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey() });
    await authApi.savePush(bodyOf(fresh));
  }
}

async function statusNow(): Promise<AlertStatus> {
  if (!supported()) return 'unsupported';
  if (iosBrowserTab()) return 'install-first';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  const subscription = await readyPushManager()
    .then((manager) => manager.getSubscription())
    .catch(() => null);
  return subscription ? 'on' : 'off';
}

/** Re-sends an existing subscription after sign-in / on app open (never prompts). */
export async function refreshAlertSubscription(): Promise<void> {
  if (!supported() || Notification.permission !== 'granted') return;
  const subscription = await currentSubscription(await readyPushManager());
  if (subscription) await send(subscription);
}

/**
 * Stops alerts on this phone before signing out (best effort: the session is about to end). Doesn't wait for a service
 * worker that is still installing: without an active one there is no subscription, and logging out must always work.
 */
export async function stopAlertsOnSignOut(): Promise<void> {
  if (!supported()) return;
  setRenewing(false);
  const subscription = await navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.pushManager.getSubscription())
    .catch(() => null);
  if (!subscription) return;
  await authApi.removePush(subscription.endpoint).catch(() => undefined);
  await subscription.unsubscribe().catch(() => false);
}

export function useAlerts() {
  const [status, setStatus] = useState<AlertStatus>('off');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Tried here, and the phone did not allow it (or never asked): the screen shows how to allow it (DECISIONS #255).
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    let active = true;
    const read = () => {
      void statusNow().then((next) => {
        if (active) setStatus(next);
      });
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', read);
    };
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setStatus(await statusNow());
      setBusy(false);
    }
  };

  /** From a tap only: asks the browser, subscribes, sends the subscription. */
  const enable = () =>
    run(async () => {
      const permission =
        Notification.permission === 'default' ? (await askForNotifications()).permission : Notification.permission;
      setRefused(permission !== 'granted');
      if (permission !== 'granted') return;
      const pushManager = await readyPushManager();
      const subscription =
        (await currentSubscription(pushManager)) ??
        (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey() }));
      await send(subscription);
    });

  // Allowed in the phone's settings after a try here: finish turning them on without another tap.
  const enableRef = useRef(enable);
  useEffect(() => {
    enableRef.current = enable;
  });
  useEffect(() => (refused ? watchAllowed('notifications', () => void enableRef.current()) : undefined), [refused]);

  return {
    status,
    busy,
    failed,
    refused,
    enable,
    disable: () =>
      run(async () => {
        setRenewing(false);
        const subscription = await (await readyPushManager()).getSubscription();
        if (!subscription) return;
        await authApi.removePush(subscription.endpoint);
        await subscription.unsubscribe();
      }),
  };
}
