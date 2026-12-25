// Publishing today's hadith / ayah / dua (#254; 00 §4.3 Daily, 03 §4 `POST /items/daily-content`, 07 B6, PHASE_03 T3.7): a verified
// Content Library entry — never free text (no misattribution) — with the masjid's optional short note, the version
// bump, the audit entry and — with "Notify followers" — the quota count and the pending outbox job. One transaction.
import type { UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { contentWrite, StateError, writeAudit } from '../effects.ts';
import { requireMasjidMember } from '../repos/admin.ts';
import { numberOf } from '../repos/read.ts';
import { DAILY_KIND, type DailyKind } from '../schema/enums.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { idText } from '../values.ts';
import { refusePaymentDetails } from './free-text.ts';
import {
  enqueueNotification,
  insertPublishedItem,
  type ItemContent,
  voiceContent,
  type VoiceInput,
} from './publish.ts';

/**
 * Today's hadith / ayah as the admin publishes it (the contract checked the note's length and characters): a verified
 * library entry, or only a voice note with the kind the admin chose (DECISIONS #213).
 */
export interface DailyContentInput extends VoiceInput {
  readonly libraryId?: UUID | undefined;
  /** Without a library entry: what the recording is (with one, the entry's own kind counts). */
  readonly kind?: DailyKind | undefined;
  readonly note?: string | undefined;
  readonly notify: boolean;
}

export interface DailyContentPublished {
  readonly item: { readonly id: string; readonly publicId: string };
  readonly kind: DailyKind;
  /** Notifications left today after this publish; `null` when it did not notify. */
  readonly quotaLeft: number | null;
  /** The pending outbox job to hand to the worker after commit (01 §5.3 step 1); `null` when it did not notify. */
  readonly notificationJobId: string | null;
}

/**
 * Today's hadith / ayah content: a verified hadith or ayah (read through the admin cell in the caller's transaction) and
 * the note, or a voice note alone with its kind (DECISIONS #213 — the masjid's own recitation or reading; still no
 * typed hadith / ayah text). Shared by publishing and editing (T3.9).
 *
 * @throws StateError LIBRARY_ENTRY_NOT_FOUND (unknown, draft or retired entry, or a dhikr), VOICE_INVALID
 *   (a recording of another masjid, or neither an entry nor a voice note with its kind), PAYMENT_DETAILS_IN_TEXT (a UPI
 *   ID in the note or the voice note's title).
 */
export async function dailyContent(
  ctx: TxContext,
  daily: Omit<DailyContentInput, 'notify'>,
  masjidId: UUID,
): Promise<{ content: ItemContent; kind: DailyKind }> {
  const { libraryId, note } = daily;
  refusePaymentDetails(daily.title, note);
  if (libraryId === undefined) {
    if (!daily.voice || daily.kind === undefined) throw new StateError('VOICE_INVALID');
    return {
      kind: daily.kind,
      content: {
        isImportant: false,
        ...voiceContent(idText(masjidId), daily),
        detail: { daily: { kind: daily.kind, ...(note === undefined ? {} : { note }) } },
      },
    };
  }
  // The admin cell reads verified entries only.
  const entry = await scoped(ctx, 'content_library').findOne({
    _id: libraryId,
    kind: { $in: [...DAILY_KIND] },
  });
  const kind = DAILY_KIND.find((known) => known === entry?.['kind']);
  if (kind === undefined) throw new StateError('LIBRARY_ENTRY_NOT_FOUND');
  return {
    kind,
    content: {
      isImportant: false,
      ...voiceContent(idText(masjidId), daily),
      detail: { daily: { library_id: libraryId, kind, ...(note === undefined ? {} : { note }) } },
    },
  };
}

/**
 * Publishes a verified hadith or ayah as one of the admin's masjids' daily content. A second one of the same kind on
 * the same day is allowed — the admin is warned beforehand (B6), not refused.
 *
 * @returns the item's ids, the entry's kind and, when notifying, the notifications left today.
 * @throws StateError MASJID_NOT_FOUND (outside the scope), LIBRARY_ENTRY_NOT_FOUND (unknown, draft or retired entry, or
 *   a dhikr — not daily content), PAYMENT_DETAILS_IN_TEXT, NOTIFY_QUOTA_EXCEEDED (nothing is published).
 */
export async function publishDailyContent(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly masjidId: UUID;
    readonly daily: DailyContentInput;
    readonly requestId?: string | undefined;
    readonly now?: Date | undefined;
  },
): Promise<DailyContentPublished> {
  requireMasjidMember(scope, input.masjidId);
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  const adminId = scope.adminId;
  const now = input.now ?? new Date();
  const { notify } = input.daily;

  return withTransaction(handle, scope, async (ctx) => {
    const masjid = await scoped(ctx, 'masjids').findOne({ _id: input.masjidId });
    if (!masjid) throw new StateError('MASJID_NOT_FOUND');
    const { content, kind } = await dailyContent(ctx, input.daily, input.masjidId);
    const version = (numberOf(masjid, 'content_version') ?? 0) + 1;

    const published = await contentWrite(ctx, input.masjidId, async (store) => {
      const item = await insertPublishedItem(
        store,
        {
          type: 'daily_content',
          audience: 'everyone',
          notify,
          ...content,
          createdBy: adminId,
          masjidVisible: masjid['status'] === 'active',
          version,
        },
        now,
      );
      if (!notify) return { item, quotaLeft: null, jobId: null };
      const limit = numberOf(masjid, 'push_daily_quota') ?? 0;
      const { jobId, used } = await enqueueNotification(
        store,
        { masjidId: input.masjidId, itemId: item.itemId, audience: 'everyone', limit },
        now,
      );
      return { item, quotaLeft: Math.max(0, limit - used), jobId };
    });
    await writeAudit(ctx, {
      action: 'item.publish',
      masjidId: input.masjidId,
      targetType: 'items',
      targetId: idText(published.item.itemId),
      meta: { type: 'daily_content', template: null, notify, image: false },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return {
      item: { id: idText(published.item.itemId), publicId: published.item.publicId },
      kind,
      quotaLeft: published.quotaLeft,
      notificationJobId: published.jobId ? idText(published.jobId) : null,
    };
  });
}
