// Notifications already read in the app leave the tray (DECISIONS #212): on Android the launcher's count follows the
// notifications that are showing, so a read item must not stay there.

/** The `url` a notification of ours carries (`/items/<publicId>` or `/updates` — `notificationFor`). */
function urlOf(data: unknown): string | undefined {
  const url: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, 'url') : undefined;
  return typeof url === 'string' ? url : undefined;
}

/**
 * Closes the showing notifications whose URL matches (`null` = all of them). Never throws: no worker, no permission or
 * no `getNotifications` (some browsers) simply closes nothing.
 */
export async function closeNotifications(match: ((url: string | undefined) => boolean) | null): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration || typeof registration.getNotifications !== 'function') return;
    for (const notification of await registration.getNotifications()) {
      if (match === null || match(urlOf(notification.data))) notification.close();
    }
  } catch {
    // Nothing to close.
  }
}
