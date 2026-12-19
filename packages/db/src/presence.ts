// The one raw read repositories may make (F70 / security review #160 L9, DECISIONS #189): which documents have a field
// the policy layer hides (a needy person's `private_enc`, an admin's `phone_enc`), answered with ids only — never a
// value. Everything else in `repos/` goes through `scoped()`; ESLint refuses `.collection(` there.
import { type Db, type Document, type Filter, UUID } from 'mongodb';

import type { CollectionName } from './collections.ts';

type IdDoc = { _id: UUID } & Document;

/**
 * Ids of the documents of `name` that match `filter` (projection `_id` only).
 *
 * @param filter - built by the caller from values it already resolved under its scope (e.g. its own masjid id).
 * @returns the matching UUID ids, at most `limit` (default 1,000); documents with another id type are skipped.
 */
export async function idsWhere(db: Db, name: CollectionName, filter: Filter<IdDoc>, limit = 1000): Promise<UUID[]> {
  const docs = await db
    .collection<IdDoc>(name)
    .find(filter, { projection: { _id: 1 }, limit })
    .toArray();
  return docs.flatMap((doc): UUID[] => {
    const id: unknown = doc._id;
    return id instanceof UUID ? [id] : [];
  });
}
