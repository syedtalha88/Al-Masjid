// Files nobody may need any more (F52, DECISIONS #270). Every upload and every file that an edit takes out of a post, a
// masjid photo or a Ruqyah entry is noted on the masjid (`unused_media`); seven days later `retention` deletes those that
// nothing uses at that moment. So an upload that was never saved goes too, and a file that is used again, or belongs to a
// deleted or removed post that is still kept, stays. A photo the Super Admin takes away is a takedown: it is held for 180
// days like a removed post, and restricted at once (`media-access`).
import type { Db, UUID } from 'mongodb';

import type { DbHandle, TxContext } from '../client.ts';
import { StateError } from '../effects.ts';
import { UNUSED_MEDIA_MAX } from '../schema/index.ts';
import type { Scope } from '../scope.ts';
import { idText } from '../values.ts';
import { mediaInUse, type PurgedMedia } from './media-use.ts';

/** Time to save a form with a new upload, and to notice that the wrong photo was replaced. */
export const UNUSED_MEDIA_MS = 7 * 24 * 60 * 60 * 1000;
/** Preservation of what was taken down (05 §3, IT Rules 3(1)(g)). */
export const HELD_MEDIA_MS = 180 * 24 * 60 * 60 * 1000;
/** Most files one run settles (the next run continues — 03:00 IST daily). */
const BATCH = 1000;

interface Noted {
  readonly key: string;
  readonly due: Date;
  /** Taken away by the Super Admin. */
  readonly held?: boolean;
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
 * Notes files of a masjid to be checked in seven days (`held`: 180), in the caller's transaction; one noted before starts
 * again, but is never due earlier than it was. A data-layer effect like `markItemForPurge`: no public field, so no version
 * bump. Keys that are not the masjid's own uploads (seed placeholders) are left out; beyond `UNUSED_MEDIA_MAX` those due
 * first are forgotten and their files stay.
 */
export async function noteUnusedMedia(
  ctx: TxContext,
  masjidId: UUID,
  keys: readonly (string | undefined)[],
  now: Date,
  options: { readonly held?: boolean } = {},
): Promise<void> {
  const own = [...new Set(keys)].filter((key) => key?.startsWith(`m/${idText(masjidId)}/`));
  if (own.length === 0) return;
  const masjids = ctx.db.collection<MasjidDoc>('masjids');
  const session = { session: ctx.session };
  const masjid = await masjids.findOne({ _id: masjidId }, { projection: { unused_media: 1 }, ...session });
  const noted = new Map((masjid?.unused_media ?? []).map((note) => [note.key, note]));
  const due = new Date(now.getTime() + (options.held ? HELD_MEDIA_MS : UNUSED_MEDIA_MS));
  for (const key of own) {
    if (key === undefined) continue;
    const before = noted.get(key);
    noted.set(key, {
      key,
      due: before && before.due > due ? before.due : due,
      ...(options.held || before?.held ? { held: true } : {}),
    });
  }
  const list = [...noted.values()].sort((a, b) => a.due.getTime() - b.due.getTime()).slice(-UNUSED_MEDIA_MAX);
  await masjids.updateOne({ _id: masjidId }, { $set: { unused_media: list } }, session);
}

/** The photos the Super Admin took away from a masjid, while they are held. */
export async function heldPhotos(db: Db, masjidId: UUID): Promise<string[]> {
  const masjid = await db
    .collection<MasjidDoc>('masjids')
    .findOne({ _id: masjidId }, { projection: { unused_media: 1 } });
  return (masjid?.unused_media ?? []).filter((note) => note.held).map((note) => note.key);
}

/** A noted file whose time is over. */
export interface DueMedia {
  readonly masjidId: UUID;
  readonly key: string;
  readonly kind: keyof PurgedMedia;
}

const requireSystem = (scope: Scope) => {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
};

/**
 * The noted files that are due, not yet checked ({@link usedOf}).
 *
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function listDueMedia(
  handle: DbHandle,
  scope: Scope,
  input: { readonly now: Date },
): Promise<readonly DueMedia[]> {
  requireSystem(scope);
  const masjids = (await handle.db())
    .collection<MasjidDoc>('masjids')
    .find({ 'unused_media.due': { $lte: input.now } }, { projection: { unused_media: 1 } });
  const files: DueMedia[] = [];
  for await (const masjid of masjids) {
    for (const { key, due } of masjid.unused_media ?? []) {
      if (due <= input.now) files.push({ masjidId: masjid._id, key, kind: isRecording(key) ? 'audio' : 'images' });
    }
    if (files.length >= BATCH) break;
  }
  return files.slice(0, BATCH);
}

/**
 * Which of these files something uses now: a post (also a deleted or removed one that is still kept), a masjid photo, a
 * Ruqyah entry, or a note that is not due yet. Asked right before they are deleted.
 *
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function usedOf(
  handle: DbHandle,
  scope: Scope,
  input: { readonly files: readonly DueMedia[]; readonly now: Date },
): Promise<ReadonlySet<string>> {
  requireSystem(scope);
  const keysOf = (kind: DueMedia['kind']) => input.files.filter((file) => file.kind === kind).map((file) => file.key);
  const media = { images: keysOf('images'), audio: keysOf('audio') };
  return mediaInUse(await handle.db(), media, { notedAfter: input.now });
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
  await (
    await handle.db()
  )
    .collection<MasjidDoc>('masjids')
    .updateOne({ _id: input.masjidId }, { $pull: { unused_media: { key: input.key, due: { $lte: input.now } } } });
}
