// Takedown of what is not a post (04 R14, 05 §3, F83, DECISIONS #270): the Super Admin removes a Ruqyah entry or an Ilm
// contact (★). It becomes a deleted record with a reason: gone for everyone at once, final for the masjid as every deleted
// record is, and kept 180 days instead of 30 (`retention`). A needy person is hidden with their UPI ID
// (`stopBeneficiaryUpi`); a masjid's name and photo are changed by the Super Admin.
import type { UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { contentWrite, StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { idText } from '../values.ts';
import { requireSuper } from './guards.ts';
import { linkRemovalToLegalOrder } from './legal-orders.ts';

export type SectionKind = 'ruqyah' | 'contact';

const SECTIONS = {
  ruqyah: { collection: 'ruqyah_entries', action: 'ruqyah.remove', missing: 'RUQYAH_NOT_FOUND', name: 'Ruqyah entry' },
  contact: { collection: 'masjid_contacts', action: 'contact.remove', missing: 'CONTACT_NOT_FOUND', name: 'Contact' },
} as const;

export interface RemovedSectionEntry {
  readonly masjidId: UUID;
  /** The masjid's owners and editors, to be told. */
  readonly adminIds: readonly UUID[];
  /** It had been removed before: nothing changed. The caller repeats only the purge. */
  readonly already: boolean;
}

/**
 * ★ Removes one active Ruqyah entry or Ilm contact for good: hidden for everyone now, the masjid's version bumped, audited
 * as `ruqyah.remove` / `contact.remove` (the category, never the note or whose name it was). The caller purges the CDN,
 * restricts the recording and tells the admins. Removing it a second time changes nothing.
 *
 * @param input.category - the reason the masjid sees (`MODERATION_CATEGORIES`, validated by the API).
 * @param input.note - the Super Admin's private note (≤ 500), kept with the record.
 * @param input.legalOrderId - logged on the order; a `received` order becomes `actioned`, and the record
 *   is kept while the order is open.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, RUQYAH_NOT_FOUND / CONTACT_NOT_FOUND (unknown, or deleted by the masjid),
 *   LEGAL_ORDER_NOT_FOUND, LEGAL_ORDER_LOG_FULL.
 */
export async function removeSectionEntry(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly kind: SectionKind;
    readonly id: UUID;
    readonly category: string;
    readonly note?: string | undefined;
    readonly legalOrderId?: UUID | undefined;
    readonly now: Date;
    readonly requestId?: string | undefined;
  },
): Promise<RemovedSectionEntry> {
  const actor = requireSuper(scope, { stepUp: true, now: input.now });
  const section = SECTIONS[input.kind];
  return withTransaction(handle, scope, async (ctx) => {
    const entry = await scoped(ctx, section.collection).findOne({ _id: input.id });
    if (!entry) throw new StateError(section.missing);
    const masjidId = entry['masjid_id'] as UUID; // a UUID by schema
    if (entry['removed_at'] !== undefined) return { masjidId, adminIds: [], already: true };
    await contentWrite(ctx, masjidId, async (content) => {
      const matched = await scoped(content, section.collection).updateOne(
        { _id: input.id, status: 'active' },
        {
          $set: {
            status: 'deleted',
            deleted_at: input.now,
            removed_at: input.now,
            removed_reason: input.category,
            ...(input.note ? { removed_note: input.note } : {}),
            ...(input.legalOrderId ? { legal_order_id: input.legalOrderId } : {}),
            updated_at: input.now,
          },
        },
      );
      if (matched !== 1) throw new StateError(section.missing);
    });
    if (input.legalOrderId) {
      await linkRemovalToLegalOrder(ctx, {
        orderId: input.legalOrderId,
        adminId: actor.adminId,
        what: `${section.name} ${idText(input.id)}`,
        now: input.now,
      });
    }
    const admins = await scoped(ctx, 'masjid_admins').find({
      masjid_id: masjidId,
      role: { $in: ['owner', 'editor'] },
    });
    await writeAudit(ctx, {
      action: section.action,
      masjidId,
      targetType: section.collection,
      targetId: idText(input.id),
      meta: {
        category: input.category,
        ...(input.legalOrderId ? { legal_order: idText(input.legalOrderId) } : {}),
      },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return { masjidId, adminIds: admins.map((row) => row['admin_id'] as UUID), already: false }; // a UUID by schema
  });
}
