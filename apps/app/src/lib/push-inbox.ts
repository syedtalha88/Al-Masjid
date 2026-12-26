// What the service worker tells the page about notifications, kept until the app can act on it (F124, DECISIONS #262).
// A browser holds a worker's messages back only until the document is parsed; the navigator comes later: after the stored
// device, the strings, and on a new phone the whole onboarding. A notification tapped in between must still open its post.
import { PUSH_OPEN, type PushMessage, pushMessageOf } from './sw-protocol.ts';

type Handler = (message: PushMessage) => void;

let handler: Handler | null = null;
/** In memory only: a reload starts without it, so an old tap is never repeated. */
let kept: PushMessage | null = null;

/**
 * Starts listening. Called once by the first script (main.tsx), before the document is parsed, so nothing is lost. What
 * is no valid message is ignored ({@link pushMessageOf}: only the app's own item paths and Updates).
 */
export function listenForPushMessages(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const message = pushMessageOf(event.data);
    if (!message) return;
    if (handler) handler(message);
    // The last tap counts, and a push that only arrived never takes its place.
    else if (message.type === PUSH_OPEN || kept?.type !== PUSH_OPEN) kept = message;
  });
}

/**
 * From now on `next` gets every message, and the kept one, once.
 *
 * @returns stops it (messages are kept again).
 */
export function onPushMessage(next: Handler): () => void {
  handler = next;
  // Not at once: this runs in an effect of the tab bar, and the navigator around it starts to follow the history only
  // in its own effect, right after. An address pushed before that would change the URL and leave Home on the screen.
  queueMicrotask(() => {
    if (handler !== next || !kept) return;
    const message = kept;
    kept = null;
    next(message);
  });
  return () => {
    if (handler === next) handler = null;
  };
}
