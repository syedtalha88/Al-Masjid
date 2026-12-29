// What moderation took away (05 §3): how often in a masjid, and which of its Ruqyah entries and contacts (DECISIONS #270).
import type { UUID } from 'mongodb';

import type { PolicyContext } from '../policy.ts';
import { scoped } from '../scoped.ts';
import { compact, idOf, iso, text } from './read.ts';

/** The masjid's screens show the newest ones only: the record is kept 180 days, the news is not. */
const SHOWN_MAX = 5;

/** A Ruqyah entry or contact the Super Admin removed, as its masjid sees it: when and why, not what it was. */
export type RemovedEntryRow = ReturnType<typeof rowOf>;
const rowOf = (doc: Parameters<typeof idOf>[0]) =>
  compact({ id: idOf(doc), removedAt: iso(doc, 'removed_at') ?? '', reason: text(doc, 'removed_reason') ?? 'other' });

/** The masjid's entries that moderation removed, newest first. */
export async function removedEntries(
  ctx: PolicyContext,
  collection: 'ruqyah_entries' | 'masjid_contacts',
  masjidId: UUID,
): Promise<RemovedEntryRow[]> {
  const docs = await scoped(ctx, collection).find(
    { masjid_id: masjidId, status: 'deleted', removed_at: { $exists: true } },
    { sort: { removed_at: -1 }, limit: SHOWN_MAX },
  );
  return docs.map(rowOf);
}

/**
 * Repeat violations (05 §3): how many posts, Ruqyah entries and contacts of each masjid moderation removed since `since`.
 *
 * @returns the counts by masjid id (text); masjids without any are missing.
 */
export async function removalsSince(
  ctx: PolicyContext,
  masjidIds: readonly UUID[],
  since: Date,
): Promise<ReadonlyMap<string, number>> {
  const removals = new Map<string, number>();
  for (const collection of ['items', 'ruqyah_entries', 'masjid_contacts'] as const) {
    const removed = await scoped(ctx, collection).find({
      masjid_id: { $in: [...masjidIds] },
      removed_at: { $gte: since },
    });
    for (const doc of removed) {
      const key = idOf(doc, 'masjid_id');
      removals.set(key, (removals.get(key) ?? 0) + 1);
    }
  }
  return removals;
}
