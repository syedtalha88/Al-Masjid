// Unread counts (07 A13, DECISIONS #212): an item is unseen when it is newer than the last Updates visit and was not
// opened since. The opened items are kept on this device only (the device document), newest last, at most 300.
import type { FeedItem } from '@mc/shared/contracts/public';

import { MAX_READ_ITEMS } from './device/store.ts';

/** No item opened yet. */
export const NO_READ: ReadonlySet<string> = new Set();

/**
 * Whether `item` counts as unseen.
 *
 * @param since - the last Updates visit (or a later follow); `undefined` = never visited.
 * @param read - the items opened on this device.
 */
export function isUnseen(
  item: Pick<FeedItem, 'publicId' | 'publishedAt'>,
  since: string | undefined,
  read: ReadonlySet<string>,
): boolean {
  return (since === undefined || item.publishedAt > since) && !read.has(item.publicId);
}

/**
 * The opened-items list with `publicId` added (moved to the end when already there), the oldest dropped beyond the cap.
 *
 * @returns the same array when `publicId` is already the newest (no write needed).
 */
export function withRead(list: readonly string[] | undefined, publicId: string): readonly string[] {
  const current = list ?? [];
  if (current.at(-1) === publicId) return current;
  return [...current.filter((id) => id !== publicId), publicId].slice(-MAX_READ_ITEMS);
}
