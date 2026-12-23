// Raises every masjid's content version after data was repaired behind the app's back (scripts/raise-versions.ts,
// docs/runbooks/SERVER_LOST.md; round C, H1). Phones keep what they loaded under a version for weeks, and show a UPI ID
// only for the version the server confirms (DECISIONS #233). A repair in the database itself moves no version, so a phone
// that loaded a stranger's UPI ID would go on showing it. The same after a restored backup: old numbers come back and
// would be used a second time for other content.
import { randomInt } from 'node:crypto';

import type { Document, UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { idText } from '../values.ts';

/**
 * The smallest jump. More than any masjid's changes ever, so the new number is also above the real one when the stranger
 * had put a lower number (or none) in its place.
 */
export const VERSION_JUMP = 1_000_000_000;
/** The highest version that is still raised: room for two jumps' worth above it, and for the app's own +1 after that. */
export const HIGHEST_RAISED_VERSION = Number.MAX_SAFE_INTEGER - 4 * VERSION_JUMP;

export interface VersionsRaised {
  readonly masjids: number;
  readonly raised: number;
  /** Of those raised: the stored value was no version at all (a text, missing, below 1). */
  readonly repaired: number;
  /** Not changed: no room above the stored number. A lower one would let phones show what they kept. */
  readonly tooHigh: readonly string[];
  /** Not changed: MongoDB refused, because something else in the document breaks the schema. */
  readonly refused: readonly string[];
}

const VALIDATION_FAILED = 121;
const isCode = (error: unknown, code: number) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

/** The stored value as a whole number ≥ 0. In MongoDB's order NaN is below every number, so it counts as 0 too. */
const CURRENT: Document = {
  $cond: [
    { $and: [{ $isNumber: '$content_version' }, { $gt: ['$content_version', 0] }] },
    { $floor: '$content_version' },
    0,
  ],
};
const ROOM_ABOVE: Document = {
  $expr: { $not: { $and: [{ $isNumber: '$content_version' }, { $gt: ['$content_version', HIGHEST_RAISED_VERSION] }] } },
};

/**
 * Raises `content_version` of every masjid (any status) by 1 to 2 billion, the same step for all. The step is random:
 * the code is public, and a stranger who knew the next number could have made phones keep something under it.
 *
 * Safe to run again, also after it was cut off: a second run raises once more. Never lowers a value.
 *
 * @param now - `updated_at` of the masjids and the time of the audit entry.
 * @returns counts, and the ids of the masjids that need a person.
 * @throws StateError FORBIDDEN unless the system.
 */
export async function raiseContentVersions(handle: DbHandle, scope: Scope, now: Date): Promise<VersionsRaised> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const masjids = db.collection<{ _id: UUID }>('masjids');
  const step = VERSION_JUMP + randomInt(VERSION_JUMP);
  const rows = await masjids
    .find(
      {},
      { projection: { valid: { $and: [{ $isNumber: '$content_version' }, { $gte: ['$content_version', 1] }] } } },
    )
    .toArray();
  let raised = 0;
  let repaired = 0;
  const tooHigh: string[] = [];
  const refused: string[] = [];
  for (const row of rows) {
    try {
      // One by one, each step in MongoDB itself: a document it refuses does not stop the others.
      const { matchedCount } = await masjids.updateOne({ _id: row._id, ...ROOM_ABOVE }, [
        { $set: { content_version: { $toLong: { $add: [CURRENT, step] } }, updated_at: now } },
      ]);
      if (matchedCount === 0) tooHigh.push(idText(row._id));
      else {
        raised += 1;
        if (!('valid' in row && row.valid === true)) repaired += 1;
      }
    } catch (error) {
      if (!isCode(error, VALIDATION_FAILED)) throw error;
      refused.push(idText(row._id));
    }
  }
  await withTransaction(handle, scope, (ctx) =>
    writeAudit(ctx, {
      action: 'content.versions_raise',
      meta: { raised, repaired, too_high: tooHigh.length, refused: refused.length },
    }),
  );
  return { masjids: rows.length, raised, repaired, tooHigh, refused };
}
