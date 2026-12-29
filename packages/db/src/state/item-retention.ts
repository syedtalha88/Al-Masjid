// The `retention` job's part for posts (02 §5–§6, PHASE_06 T6.4 — the items rows of PHASE_08 T8.7, built early): a post
// deleted by its masjid or removed by moderation is kept 180 days (`purge_after`, IT Rules preservation), then deleted
// for good. Two steps so nothing is stranded (security review #165 M1): the job first lists due posts with the media
// files only they use, deletes those files and purges the CDN, and only then deletes the document — a failure leaves
// the document, and the next run tries the whole post again (deleting a missing file and purging twice are harmless).
// A post named in an open legal order is held (#165 L3, IT Rules 3(1)(g) — preservation on request).
import type { UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { idText } from '../values.ts';
import { mediaInUse, mediaOf, type PurgedMedia, recordingOf } from './media-use.ts';
import { heldPhotos } from './unused-media.ts';

/** Most posts one run handles (the next run continues — 03:00 IST daily). */
export const ITEM_PURGE_BATCH = 1000;

/** A post whose 180 days are over, with the files only it still uses. */
export interface ExpiredItem {
  readonly id: UUID;
  readonly media: PurgedMedia;
}

type ItemDoc = { _id: UUID } & Record<string, unknown>;

const DUE = (now: Date) => ({ status: { $in: ['deleted', 'removed'] }, purge_after: { $lte: now } });
/** Legal orders still being handled hold their target (closed ones do not). */
export const OPEN_ORDER = { status: { $in: ['received', 'actioned', 'contested'] } };

/**
 * Posts due for purging (system scope): deleted / removed, `purge_after` passed, not named in an open legal order —
 * each with the media files no other post, masjid photo or Ruqyah recording uses (#165 L1).
 *
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function listExpiredItems(
  handle: DbHandle,
  scope: Scope,
  input: { readonly now: Date; readonly limit?: number | undefined },
): Promise<ExpiredItem[]> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const held = new Set(
    (
      await db
        .collection<{ target_id: string }>('legal_orders')
        .find({ ...OPEN_ORDER, target_type: 'items' }, { projection: { target_id: 1 } })
        .toArray()
    ).map((order) => order.target_id),
  );
  const due = (
    await db
      .collection<ItemDoc>('items')
      .find(DUE(input.now), { limit: input.limit ?? ITEM_PURGE_BATCH })
      .toArray()
  ).filter((item) => !held.has(idText(item._id)));
  if (due.length === 0) return [];

  const images = [...new Set(due.flatMap((item) => mediaOf(item).images))];
  const audio = [...new Set(due.flatMap((item) => mediaOf(item).audio))];
  // Whoever else uses these files keeps them: posts that stay (not due), masjid photos, Ruqyah recordings.
  const used = await mediaInUse(
    db,
    { images, audio },
    { exceptItems: due.map((item) => item._id), notedAfter: input.now },
  );
  // A file shared by two due posts is deleted with the first one only.
  const claimed = new Set<string>();
  const own = (key: string) => {
    if (used.has(key) || claimed.has(key)) return false;
    claimed.add(key);
    return true;
  };
  return due.map((item) => {
    const media = mediaOf(item);
    return { id: item._id, media: { images: media.images.filter(own), audio: media.audio.filter(own) } };
  });
}

/**
 * Deletes one due post for good — after its files are gone — with its Ameens and Ameen counter, its campaign amount
 * history, and unlinks its chanda week — or deletes it when moderation removed the post (02 §5 "item purged by
 * retention", #165 L2, security re-review N-M2). One transaction; it re-checks that
 * the post is still due and not held.
 *
 * @returns whether it was deleted (false: no longer due — restored, already purged, or held meanwhile).
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function deleteExpiredItem(
  handle: DbHandle,
  scope: Scope,
  input: { readonly itemId: UUID; readonly now: Date },
): Promise<boolean> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const held = await ctx.db
      .collection<{ target_id: string }>('legal_orders')
      .countDocuments({ ...OPEN_ORDER, target_type: 'items', target_id: idText(input.itemId) }, session);
    if (held > 0) return false;
    const deleted = await ctx.db
      .collection<ItemDoc>('items')
      .findOneAndDelete({ _id: input.itemId, ...DUE(input.now) }, { ...session, projection: { status: 1 } });
    if (!deleted) return false;
    await ctx.db.collection<{ dua_item_id: UUID }>('ameens').deleteMany({ dua_item_id: input.itemId }, session);
    await ctx.db.collection<{ _id: UUID }>('ameen_counters').deleteOne({ _id: input.itemId }, session);
    await ctx.db
      .collection<{ campaign_item_id: UUID }>('campaign_amount_history')
      .deleteMany({ campaign_item_id: input.itemId }, session);
    const weeks = ctx.db.collection<{ item_id?: UUID }>('chanda_weeks');
    if (deleted['status'] === 'removed') {
      // A removed chanda post's week is the removed content (figures and note): it ends with the 180-day preservation.
      // Unlinked instead, "Show chanda" or a save of that week would bring it back (security re-review N-M2).
      await weeks.deleteMany({ item_id: input.itemId }, session);
    } else {
      // Deleted by its masjid: the week stays (the admin may publish it again); only the link goes.
      await weeks.updateMany({ item_id: input.itemId }, { $unset: { item_id: '' } }, session);
    }
    return true;
  });
}

/** The files whose access follows what they belong to, and which way (see {@link mediaForTakedown}). */
export interface TakedownMedia extends PurgedMedia {
  /** `true`: no longer shown (removed / hidden / deleted) — restrict; `false`: shown — deliver again. */
  readonly restrict: boolean;
}

/**
 * The files whose access changes with a takedown or a deletion (F73, PHASE_08 T8.2; a Ruqyah recording: DECISIONS #270). The
 * direction is the CURRENT status, never the caller's wish (security review M1: a stale retry or a crafted request could
 * otherwise make a removed post's files public again): not shown → its files that nothing followers see also uses (a
 * published post, a masjid photo, an active Ruqyah entry) are restricted; shown → all of its files are delivered again.
 * For a masjid: the photos the Super Admin took away from it (`held`), only ever restricted.
 *
 * @throws StateError FORBIDDEN outside the system scope; ITEM_NOT_FOUND, RUQYAH_NOT_FOUND.
 */
export async function mediaForTakedown(
  handle: DbHandle,
  scope: Scope,
  input: { readonly itemId: UUID } | { readonly ruqyahId: UUID } | { readonly masjidId: UUID },
): Promise<TakedownMedia> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  let media: PurgedMedia;
  let restrict: boolean;
  if ('itemId' in input) {
    const item = await db
      .collection<ItemDoc>('items')
      .findOne({ _id: input.itemId }, { projection: { image_key: 1, video: 1, campaign: 1, voice: 1, status: 1 } });
    if (!item) throw new StateError('ITEM_NOT_FOUND');
    media = mediaOf(item);
    restrict = item['status'] !== 'published';
  } else if ('masjidId' in input) {
    media = { images: await heldPhotos(db, input.masjidId), audio: [] };
    restrict = true;
  } else {
    const entry = await db
      .collection<ItemDoc>('ruqyah_entries')
      .findOne({ _id: input.ruqyahId }, { projection: { audio: 1, status: 1 } });
    if (!entry) throw new StateError('RUQYAH_NOT_FOUND');
    const recording = recordingOf(entry);
    media = { images: [], audio: recording === undefined ? [] : [recording] };
    restrict = entry['status'] !== 'active';
  }
  if (!restrict) return { ...media, restrict };
  // Itself not shown any more, it is never among what is live.
  const used = await mediaInUse(db, media, { live: true });
  return {
    images: media.images.filter((key) => !used.has(key)),
    audio: media.audio.filter((key) => !used.has(key)),
    restrict,
  };
}
