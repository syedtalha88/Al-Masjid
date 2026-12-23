// Counter and reference check (02 §5 "Reconciliation", PHASE_09 T9.5) for the weekly `counters-reconcile` job and the
// restore drill: stored counters against the documents they count, and references to documents that are gone. Reads only,
// and returns numbers, never ids. Each comparison is one snapshot read, so a follow written meanwhile is no difference.
import type { Document } from 'mongodb';

import type { DbHandle } from '../client.ts';
import type { CollectionName } from '../collections.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';

/** How many documents carry a wrong counter. */
export interface CounterDrift {
  /** `masjid_stats.followers` ≠ the masjid's follows. */
  readonly followers: number;
  /** `devices.follow_count` ≠ the device's follows. */
  readonly followCount: number;
  /** `masjids.admin_count` ≠ the masjid's admins. */
  readonly adminCount: number;
  /** `ameen_counters.count` below the Ameens that exist. Above is normal: a deleted device's Ameens stay counted (02 §5). */
  readonly ameenCounters: number;
}

export interface CounterCheck {
  readonly drift: CounterDrift;
  /** Documents per reference (`collection.field`) whose target no longer exists. */
  readonly orphans: Readonly<Record<string, number>>;
  /** Everything above together; 0 = all is well. */
  readonly total: number;
}

/** References that go together with their target (02 §5 "Reference & delete rules"). */
const REFERENCES: readonly { from: CollectionName; field: string; to: CollectionName }[] = [
  { from: 'items', field: 'masjid_id', to: 'masjids' },
  { from: 'masjid_admins', field: 'masjid_id', to: 'masjids' },
  { from: 'masjid_admins', field: 'admin_id', to: 'admin_users' },
  { from: 'device_follows', field: 'masjid_id', to: 'masjids' },
  { from: 'device_follows', field: 'device_id', to: 'devices' },
  { from: 'ameens', field: 'device_id', to: 'devices' },
  { from: 'ameens', field: 'dua_item_id', to: 'items' },
];

/** The whole check may take this long; what is left of it goes to MongoDB with each query, which stops there itself. */
export const COUNTER_CHECK_MAX_MS = 240_000;

/** Stages that put the number of `from` documents pointing at this one into `actual`. */
const countOf = (from: CollectionName, foreignField: string): Document[] => [
  { $lookup: { from, localField: '_id', foreignField, pipeline: [{ $count: 'n' }], as: 'counted' } },
  { $set: { actual: { $ifNull: [{ $first: '$counted.n' }, 0] } } },
];

/**
 * Compares every stored counter with what it counts, and looks for dangling references.
 *
 * @returns counts only; `total` 0 when nothing is wrong.
 * @throws StateError FORBIDDEN unless the system; MongoDB's MaxTimeMSExpired after {@link COUNTER_CHECK_MAX_MS} in all.
 */
export async function checkCounters(handle: DbHandle, scope: Scope): Promise<CounterCheck> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const endsAt = performance.now() + COUNTER_CHECK_MAX_MS;
  const count = async (collection: CollectionName, pipeline: Document[]): Promise<number> => {
    const [row] = await db
      .collection(collection)
      .aggregate([...pipeline, { $count: 'n' }], {
        readConcern: { level: 'snapshot' },
        maxTimeMS: Math.max(1, Math.floor(endsAt - performance.now())), // 0 would mean "no limit"
      })
      .toArray();
    return Number(row?.['n'] ?? 0);
  };

  const drift: CounterDrift = {
    followers: await count('masjids', [
      ...countOf('device_follows', 'masjid_id'),
      { $lookup: { from: 'masjid_stats', localField: '_id', foreignField: '_id', as: 'stats' } },
      { $match: { $expr: { $ne: ['$actual', { $ifNull: [{ $first: '$stats.followers' }, 0] }] } } },
    ]),
    followCount: await count('devices', [
      ...countOf('device_follows', 'device_id'),
      { $match: { $expr: { $ne: ['$actual', '$follow_count'] } } },
    ]),
    adminCount: await count('masjids', [
      ...countOf('masjid_admins', 'masjid_id'),
      { $match: { $expr: { $ne: ['$actual', '$admin_count'] } } },
    ]),
    ameenCounters: await count('ameen_counters', [
      ...countOf('ameens', 'dua_item_id'),
      { $match: { $expr: { $gt: ['$actual', '$count'] } } },
    ]),
  };

  const orphans: Record<string, number> = {};
  for (const { from, field, to } of REFERENCES) {
    orphans[`${from}.${field}`] = await count(from, [
      { $match: { [field]: { $exists: true } } },
      { $lookup: { from: to, localField: field, foreignField: '_id', pipeline: [{ $project: { _id: 1 } }], as: 't' } },
      { $match: { t: { $size: 0 } } },
    ]);
  }
  const total =
    Object.values(orphans).reduce((sum, n) => sum + n, 0) +
    drift.followers +
    drift.followCount +
    drift.adminCount +
    drift.ameenCounters;
  return { drift, orphans, total };
}
