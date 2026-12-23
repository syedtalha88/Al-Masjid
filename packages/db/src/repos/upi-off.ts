// Which UPI IDs are switched off in a masjid (F82, DECISIONS #233, note of the review U1). Several places can hold the
// fact: a person who is off now, was closed or deleted while off, or was listed again with another ID, and the masjid's
// own details, also after a newer change replaced them. One question over all of them, so that no way round is left:
// the Super Admin's newest decision about an ID counts, and nobody in the masjid makes one.
import { vpaKey } from '@mc/domain/upi';
import type { Document, UUID } from 'mongodb';

import type { PolicyContext } from '../policy.ts';
import { scoped } from '../scoped.ts';
import { idText } from '../values.ts';
import { text } from './read.ts';

/** One switched-off UPI ID of a masjid. */
export interface OffUpi {
  readonly vpa: string;
  /** {@link vpaKey} of it: how it is compared. */
  readonly key: string;
  readonly at: Date;
  /** The needy person whose record holds it; `null` for the masjid's own details. */
  readonly personId: UUID | null;
  /** The person is off now ("Show this UPI ID again" is on their entry). */
  readonly current: boolean;
}

const dateOf = (value: unknown): Date => (value instanceof Date ? value : new Date(0));

/** What a person's record says: the ID switched off last, and those that were off before another one was allowed. */
function offOfPerson(doc: Document): OffUpi[] {
  const personId = doc['_id'] as UUID; // a UUID by schema
  const stopped = text(doc, 'upi_stopped_vpa');
  const refused = (doc['upi_refused'] ?? []) as readonly { vpa: string; at: Date }[]; // by schema
  return [
    ...(stopped === undefined
      ? []
      : [{ vpa: stopped, at: dateOf(doc['upi_stopped_at']), current: doc['status'] === 'upi_stopped' }]),
    ...refused.map(({ vpa, at }) => ({ vpa, at, current: false })),
  ].map((entry) => ({ ...entry, key: vpaKey(entry.vpa), personId }));
}

/**
 * The UPI IDs that are switched off in each of these masjids: none of them may be shown for a needy person. An ID the
 * Super Admin approved as the masjid's own after it was switched off is not among them. No limit on the records read:
 * each one stands for an action of the Super Admin.
 *
 * @param ctx - an admin scope sees its own masjids only; the Super Admin all.
 * @returns the entries by masjid id (text); masjids without any are missing.
 */
export async function switchedOffUpi(
  ctx: PolicyContext,
  masjidIds: readonly UUID[],
): Promise<ReadonlyMap<string, readonly OffUpi[]>> {
  const masjids = { $in: [...masjidIds] };
  const people = await scoped(ctx, 'beneficiaries').find({
    masjid_id: masjids,
    $or: [{ upi_stopped_vpa: { $exists: true } }, { upi_refused: { $exists: true } }],
  });
  const own = await scoped(ctx, 'payment_profiles').find({
    masjid_id: masjids,
    status: { $in: ['active', 'stopped', 'superseded'] }, // were live once
  });
  const masjidOf = (doc: Document) => idText(doc['masjid_id'] as UUID); // a UUID by schema
  const approved = own.flatMap((doc) =>
    doc['stopped_at'] === undefined
      ? [{ masjid: masjidOf(doc), key: vpaKey(text(doc, 'vpa') ?? ''), at: dateOf(doc['reviewed_at']) }]
      : [],
  );
  const found = new Map<string, OffUpi[]>();
  const add = (doc: Document, entries: readonly OffUpi[]) => {
    const masjid = masjidOf(doc);
    const left = entries.filter(
      (off) => !approved.some((ok) => ok.masjid === masjid && ok.key === off.key && ok.at > off.at),
    );
    if (left.length > 0) found.set(masjid, [...(found.get(masjid) ?? []), ...left]);
  };
  for (const doc of people) add(doc, offOfPerson(doc));
  for (const doc of own) {
    if (doc['stopped_at'] === undefined) continue;
    const vpa = text(doc, 'vpa') ?? '';
    const at = dateOf(doc['stopped_at']);
    add(doc, [{ vpa, key: vpaKey(vpa), at, personId: null, current: doc['status'] === 'stopped' }]);
  }
  return found;
}
