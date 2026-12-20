// The items opened on this device (DECISIONS #212): the unread counts skip them, and opening one marks it read and
// takes its notification out of the tray.
import { useEffect, useMemo } from 'react';

import { useAppData, useDeviceSelector } from './data.tsx';
import { closeNotifications } from './notifications-tray.ts';
import { NO_READ, withRead } from './read-items.ts';

/** The items opened on this device, as a set (stable while the list does not change). */
export function useReadItems(): ReadonlySet<string> {
  const list = useDeviceSelector((state) => state.readItems);
  return useMemo(() => (list && list.length > 0 ? new Set(list) : NO_READ), [list]);
}

/** Marks `publicId` read once it is shown (`null` while loading) and closes its notification. */
export function useMarkItemRead(publicId: string | null): void {
  const { store } = useAppData();
  useEffect(() => {
    if (publicId === null) return;
    if (store.current().readItems?.at(-1) !== publicId) {
      store
        .update((current) => ({ ...current, readItems: [...withRead(current.readItems, publicId)] }))
        .catch(() => undefined); // not saved: the item only counts as unseen once more
    }
    void closeNotifications((url) => url === `/items/${publicId}`);
  }, [publicId, store]);
}
