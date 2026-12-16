// The demo masjid job (demo plan D6, DECISIONS #200): writes "Masjid-e-Noor (Demo)" with every module (`@mc/db/seed/demo`)
// on staging and — by script — locally. The photo (`assets/demo/masjid.jpg`, CC BY-SA 4.0, see assets/demo/CREDITS.md)
// goes through the normal image pipeline once; later runs keep the stored key, so no new file is uploaded per day.
// Refuses production outright, like the dev seed.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type DbHandle, idText, scoped, systemScope } from '@mc/db';
import { DEMO_MASJID_ID, type DemoPhoto, writeDemoSeed } from '@mc/db/seed/demo';
import { calendarDateInZone } from '@mc/domain/time';

import { sanitizeImage } from '../media/image.ts';
import { type MediaStore, newImageKey } from '../media/store.ts';

/** The demo is refreshed when it is older than this, so its "3 hours ago" posts and upcoming dates stay current. */
export const DEMO_REFRESH_MS = 24 * 60 * 60 * 1000;
/** Where the photo is: the repository root locally, `/app` in the server image (both the working directory). */
export const DEMO_PHOTO_PATH = join('assets', 'demo', 'masjid.jpg');

const allowed = (appEnv: string) => appEnv === 'local' || appEnv === 'staging';

/**
 * Writes or refreshes the demo masjid when it is missing or older than a day.
 *
 * @param input.media - image storage; without it (or without the photo file) the masjid has no photo.
 * @param input.force - write even when fresh (the local script).
 * @param input.photoPath - the photo file (tests); default {@link DEMO_PHOTO_PATH}.
 * @returns `written` or `fresh`.
 * @throws Error outside local / staging.
 */
export async function ensureDemoMasjid(
  handle: DbHandle,
  appEnv: string,
  now: Date,
  input: { readonly media?: MediaStore | undefined; readonly force?: boolean; readonly photoPath?: string } = {},
): Promise<'written' | 'fresh'> {
  if (!allowed(appEnv)) throw new Error(`the demo masjid never runs in ${appEnv}`);
  const scope = systemScope();
  const masjid = await scoped({ scope, db: await handle.db() }, 'masjids').findOne({ _id: DEMO_MASJID_ID });
  const updated: unknown = masjid?.['updated_at'];
  if (!input.force && updated instanceof Date && now.getTime() - updated.getTime() < DEMO_REFRESH_MS) return 'fresh';

  let photo: DemoPhoto | undefined;
  const key: unknown = masjid?.['photo_key'];
  const thumbhash: unknown = masjid?.['photo_thumbhash'];
  if (typeof key === 'string' && typeof thumbhash === 'string') {
    photo = { key, thumbhash }; // keep the stored photo (also one the owner replaced in C3)
  } else if (input.media) {
    const bytes = await readFile(input.photoPath ?? DEMO_PHOTO_PATH).catch(() => null);
    if (bytes) {
      const image = await sanitizeImage(bytes);
      const stored = newImageKey(idText(DEMO_MASJID_ID));
      await input.media.putImage(stored, image.master);
      photo = { key: stored, thumbhash: image.thumbhash };
    }
  }
  await writeDemoSeed(handle, scope, { now, today: calendarDateInZone(now), ...(photo ? { photo } : {}) });
  return 'written';
}
