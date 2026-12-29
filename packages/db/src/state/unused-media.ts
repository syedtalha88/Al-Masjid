// Files nobody may need any more (F52, DECISIONS #270). Every upload and every file that an edit takes out of a post, a
// masjid photo or a Ruqyah entry is noted on the masjid (`unused_media`); seven days later `retention` deletes those that
// nothing uses at that moment. So an upload that was never saved goes too, and a file that is used again, or belongs to a
// deleted or removed post that is still kept, stays.
import type { UUID } from 'mongodb';

import type { DbHandle, TxContext } from '../client.ts';
import { StateError } from '../effects.ts';
import { UNUSED_MEDIA_MAX } from '../schema/index.ts';
import type { Scope } from '../scope.ts';
import { idText } from '../values.ts';
import { mediaInUse, type PurgedMedia } from './media-use.ts';

/** Time to save a form with a new upload, and to notice that the wrong photo was replaced. */
export const UNUSED_MEDIA_MS = 7 * 24 * 60 * 60 * 1000;
/** Most files one run settles (the next run continues — 03:00 IST daily). */
const BATCH = 1000;

interface Noted {
  readonly key: string;
  readonly at: Date;
}
type MasjidDoc = { _id: UUID; unused_media?: Noted[] };

/** Keys are `m/<masjid>/<image>` and `m/<masjid>/a/<recording>` (03 §4). */
const isRecording = (key: string) => key.split('/')[2] === 'a';

/** The files of `before` that `after` no longer has. */
export function replacedMedia(before: PurgedMedia, after: PurgedMedia): string[] {
  const kept = new Set([...after.images, ...after.audio]);
  return [...before.images, ...before.audio].filter((key) => !kept.has(key));
}

/**
 * Notes files of a masjid to be checked in seven days, in the caller's transaction; one noted before starts again. A
 * data-layer effect like `markItemForPurge`: no public field, so no version bump. Keys that are not the masjid's own
 * uploads (seed placeholders) are left out; beyond `UNUSED_MEDIA_MAX` the oldest are forgotten and their files stay.
 */
export async function noteUnusedMedia(
  ctx: TxContext,
  masjidId: UUID,
  keys: readonly (string | undefined)[],
  now: Date,
): Promise<void> {
  const own = [...new Set(keys)].filter((key) => key?.startsWith(`m/${idText(masjidId)}/`));
  if (own.length === 0) return;
  const noted = { $ifNull: ['$unused_media', []] };
  const others = { $filter: { input: noted, cond: { $not: [{ $in: ['$$this.key', { $literal: own }] }] } } };
  const added = { $literal: own.map((key) => ({ key, at: now })) };
  await ctx.db
    .collection<MasjidDoc>('masjids')
    .updateOne(
      { _id: masjidId },
      [{ $set: { unused_media: { $slice: [{ $concatArrays: [others, added] }, -UNUSED_MEDIA_MAX] } } }],
      { session: ctx.session },
    );
}

/** A noted file whose seven days are over. */
export interface DueMedia {
  readonly masjidId: UUID;
  readonly key: string;
  readonly kind: keyof PurgedMedia;
  /** Something uses it (also a deleted or removed post that is still kept): only the note goes. */
  readonly used: boolean;
}

const requireSystem = (scope: Scope) => {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
};
const cutoff = (now: Date) => new Date(now.getTime() - UNUSED_MEDIA_MS);

/**
 * The files noted seven days ago or earlier, each checked against everything that is stored now.
 *
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function listDueMedia(
  handle: DbHandle,
  scope: Scope,
  input: { readonly now: Date },
): Promise<readonly DueMedia[]> {
  requireSystem(scope);
  const db = await handle.db();
  const limit = cutoff(input.now);
  const masjids = db
    .collection<MasjidDoc>('masjids')
    .find({ 'unused_media.at': { $lte: limit } }, { projection: { unused_media: 1 } });
  const due: Omit<DueMedia, 'used'>[] = [];
  for await (const masjid of masjids) {
    for (const { key, at } of masjid.unused_media ?? []) {
      if (at <= limit) due.push({ masjidId: masjid._id, key, kind: isRecording(key) ? 'audio' : 'images' });
    }
    if (due.length >= BATCH) break;
  }
  const batch = due.slice(0, BATCH);
  const keysOf = (kind: DueMedia['kind']) => batch.filter((file) => file.kind === kind).map((file) => file.key);
  const used = await mediaInUse(db, { images: keysOf('images'), audio: keysOf('audio') });
  return batch.map((file) => ({ ...file, used: used.has(file.key) }));
}

/**
 * Takes a settled file off its masjid's list, unless it was noted again meanwhile.
 *
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function forgetDueMedia(
  handle: DbHandle,
  scope: Scope,
  input: { readonly masjidId: UUID; readonly key: string; readonly now: Date },
): Promise<void> {
  requireSystem(scope);
  const db = await handle.db();
  await db
    .collection<MasjidDoc>('masjids')
    .updateOne(
      { _id: input.masjidId },
      { $pull: { unused_media: { key: input.key, at: { $lte: cutoff(input.now) } } } },
    );
}
