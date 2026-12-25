// Camera, microphone and notification permissions (DECISIONS #255). A browser asks only while nobody answered; after a
// few closed questions Chrome stops asking for about a week and answers "closed" at once, so a button that only asks
// seems dead. Here: which steps fit this phone, one question that always ends, and a watch for "allowed meanwhile".

export type AskedPermission = 'camera' | 'microphone' | 'notifications';

/** Where the person changes a permission: it differs between an installed app and a browser tab. */
export type PermissionPlace = 'androidBrowser' | 'androidApp' | 'iosBrowser' | 'iosApp' | 'desktop';

/** After this long without an answer the question counts as not shown (some browsers only show a small bell), ms. */
export const ANSWER_LIMIT_MS = 8000;
/** Nobody answers a question this quickly: the browser refused without showing it, ms. */
const UNSEEN_MS = 400;
/** The service worker is ready within this time or something is wrong with it, ms. */
const WORKER_LIMIT_MS = 10_000;

/** The place for this phone, from the user agent and whether the app runs installed. */
export function permissionPlace(): PermissionPlace {
  const { userAgent, maxTouchPoints } = navigator;
  const installed = window.matchMedia('(display-mode: standalone)').matches;
  if (/Android/i.test(userAgent)) return installed ? 'androidApp' : 'androidBrowser';
  // iPadOS reports "Macintosh", with touch.
  if (/iP(hone|od|ad)/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return installed ? 'iosApp' : 'iosBrowser';
  }
  return 'desktop';
}

/** The browser's own record of a permission; `null` where it can't tell (older iPhones, Firefox). */
async function recordOf(what: AskedPermission): Promise<PermissionStatus | null> {
  try {
    return await navigator.permissions.query({ name: what });
  } catch {
    return null;
  }
}

/**
 * Calls `allowed` once when the permission is granted later — in the phone's settings (the app comes back to the
 * front) or by a late answer. Start it only after a refusal. Never asks by itself.
 *
 * @returns the function that stops watching.
 */
export function watchAllowed(what: AskedPermission, allowed: () => void): () => void {
  const watching = new AbortController();
  const { signal } = watching;
  const stop = () => {
    watching.abort();
  };
  const isAllowed = async () =>
    what === 'notifications' ? Notification.permission === 'granted' : (await recordOf(what))?.state === 'granted';
  const check = () => {
    if (document.visibilityState !== 'visible') return;
    void isAllowed().then((granted) => {
      if (!granted || signal.aborted) return;
      stop();
      allowed();
    });
  };
  document.addEventListener('visibilitychange', check, { signal });
  window.addEventListener('focus', check, { signal });
  void recordOf(what).then((record) => {
    record?.addEventListener('change', check, { signal }); // stopped already: the browser adds nothing
  });
  return stop;
}

export interface NotificationAnswer {
  readonly permission: NotificationPermission;
  /** Refused, and most likely no question was on the screen: show the steps instead of taking it as a "no". */
  readonly unseen: boolean;
}

/** Asks for notifications — from a tap only. Always ends: a question nobody was shown counts as not answered. */
export async function askForNotifications(): Promise<NotificationAnswer> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, ANSWER_LIMIT_MS);
  });
  const answer = await Promise.race([Notification.requestPermission(), tooLong]);
  clearTimeout(timer);
  const permission = answer ?? Notification.permission;
  const unseen = permission !== 'granted' && (answer === null || performance.now() - started < UNSEEN_MS);
  return { permission, unseen };
}

/**
 * The push manager of this app's service worker.
 *
 * @throws when no worker becomes ready in time (`serviceWorker.ready` itself would wait for ever).
 */
export async function readyPushManager(): Promise<PushManager> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('service worker not ready'));
    }, WORKER_LIMIT_MS);
  });
  try {
    return (await Promise.race([navigator.serviceWorker.ready, late])).pushManager;
  } finally {
    clearTimeout(timer);
  }
}
