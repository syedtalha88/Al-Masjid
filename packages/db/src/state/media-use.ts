// Who uses a stored file (F52, F73, #165 L1): asked before a file is deleted or restricted. The one place that knows every
// field holding a media key; a new one must be added here, or its files are deleted while they are in use.
import type { Db, UUID } from 'mongodb';

/** Media files by storage kind (keys as stored). */
export interface PurgedMedia {
  readonly images: readonly string[];
  readonly audio: readonly string[];
}

type Doc = { _id: UUID } & Record<string, unknown>;

const textAt = (doc: Record<string, unknown> | undefined, key: string): string | undefined => {
  const value = doc?.[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};
const objectAt = (doc: Record<string, unknown>, key: string): Record<string, unknown> | undefined => {
  const value = doc[key];
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined; // checked
};

/** The stored media keys of one post. Seed placeholders (`seed/…`) have no stored file. */
export function mediaOf(item: Record<string, unknown>): PurgedMedia {
  const stored = (key: string | undefined): key is string => key !== undefined && !key.startsWith('seed/');
  const images = [
    textAt(item, 'image_key'),
    textAt(objectAt(item, 'video'), 'thumb_key'),
    textAt(objectAt(item, 'campaign'), 'cover_key'),
  ].filter(stored);
  const audio = [textAt(objectAt(item, 'voice'), 'key')].filter(stored);
  return { images: [...new Set(images)], audio };
}

/** The key of a Ruqyah entry's recording. */
export const recordingOf = (entry: Record<string, unknown>): string | undefined =>
  textAt(objectAt(entry, 'audio'), 'key');

/**
 * Which of these files are used by a post, a masjid photo or a Ruqyah entry.
 *
 * @param options.live - count only what followers see now (for restricting); otherwise every document counts, also deleted
 *   and removed ones that are still kept (for deleting).
 * @param options.notedAfter - files that wait on a masjid's list (`unused_media`) for longer than this count too: a photo the
 *   Super Admin took away is kept, whoever else had the same file.
 * @param options.exceptItems, options.exceptRuqyah - documents that don't count: those the files are taken from.
 * @returns the keys in use.
 */
export async function mediaInUse(
  db: Db,
  media: PurgedMedia,
  options: {
    readonly live?: boolean;
    readonly notedAfter?: Date;
    readonly exceptItems?: readonly UUID[];
    readonly exceptRuqyah?: readonly UUID[];
  } = {},
): Promise<ReadonlySet<string>> {
  const images = [...media.images];
  const audio = [...media.audio];
  const used = new Set<string>();
  if (images.length + audio.length === 0) return used;
  const items = await db
    .collection<Doc>('items')
    .find(
      {
        _id: { $nin: [...(options.exceptItems ?? [])] },
        ...(options.live ? { status: 'published' } : {}),
        $or: [
          { image_key: { $in: images } },
          { 'video.thumb_key': { $in: images } },
          { 'campaign.cover_key': { $in: images } },
          { 'voice.key': { $in: audio } },
        ],
      },
      { projection: { image_key: 1, video: 1, campaign: 1, voice: 1 } },
    )
    .toArray();
  for (const item of items) {
    const { images: pictures, audio: voices } = mediaOf(item);
    for (const key of [...pictures, ...voices]) used.add(key);
  }
  const masjids = await db
    .collection<Doc>('masjids')
    .find({ photo_key: { $in: images } }, { projection: { photo_key: 1 } })
    .toArray();
  for (const masjid of masjids) used.add(String(masjid['photo_key']));
  if (options.notedAfter) {
    const waiting = await db
      .collection<{ _id: UUID; unused_media?: { key: string; due: Date }[] }>('masjids')
      .find(
        { unused_media: { $elemMatch: { key: { $in: [...images, ...audio] }, due: { $gt: options.notedAfter } } } },
        { projection: { unused_media: 1 } },
      )
      .toArray();
    const asked = new Set([...images, ...audio]);
    for (const { key, due } of waiting.flatMap((masjid) => masjid.unused_media ?? [])) {
      if (asked.has(key) && due > options.notedAfter) used.add(key);
    }
  }
  const entries = await db
    .collection<Doc>('ruqyah_entries')
    .find(
      {
        _id: { $nin: [...(options.exceptRuqyah ?? [])] },
        ...(options.live ? { status: 'active' } : {}),
        'audio.key': { $in: audio },
      },
      { projection: { audio: 1 } },
    )
    .toArray();
  for (const entry of entries) used.add(recordingOf(entry) ?? '');
  return used;
}
