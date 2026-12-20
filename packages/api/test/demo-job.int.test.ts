// Demo plan D6 (DECISIONS #200) — the demo masjid job: never in production; fresh within a day; the photo goes through
// the image pipeline ONCE (later runs and a photo the Super Admin replaced keep the stored key); without a media store
// or without the file the masjid simply has no photo. DECISIONS #203: the bundled library files are loaded and switched on
// for the demo, marked "scholar review pending" (fixtures below are fake placeholders, CLAUDE.md §2.3).
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { DEMO_BAYANS, DEMO_BOOKS_DRIVE, DEMO_MASJID_ID } from '@mc/db/seed/demo';
import { DEMO_LIBRARY_VERIFIER } from '@mc/db/state';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { LIBRARY_IMPORT_FORMAT } from '@mc/shared/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_REFRESH_MS, ensureDemoMasjid, readLibraryFiles } from '../src/jobs/demo.ts';
import { fileMediaStore, type MediaStore } from '../src/media/store.ts';

type UUID = ReturnType<typeof newId>;
const NOW = new Date('2026-12-17T06:30:00Z');
const PHOTO = fileURLToPath(new URL('../../../assets/demo/masjid.jpg', import.meta.url));
const BOOKS = fileURLToPath(new URL('../../../assets/demo/books.jpg', import.meta.url));
const ASSETS = fileURLToPath(new URL('../../../assets/demo', import.meta.url));

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let mediaDir = '';
const uploaded: string[] = [];
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const handle = () => {
  if (!asSystem) throw new Error('no mc_system handle');
  return asSystem.handle;
};
const store = (): MediaStore => {
  const files = fileMediaStore(mediaDir);
  return {
    ...files,
    async putImage(key, master) {
      uploaded.push(key);
      await files.putImage(key, master);
    },
  };
};
const masjid = () =>
  t().db.collection<{ _id: UUID } & Record<string, unknown>>('masjids').findOne({ _id: DEMO_MASJID_ID });

beforeAll(async () => {
  test = await createTestDatabase('demo-job');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  mediaDir = await mkdtemp(join(tmpdir(), 'mc-demo-'));
});

afterAll(async () => {
  await asSystem?.dispose();
  await test?.dispose();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
});

describe('ensureDemoMasjid', () => {
  it('never runs in production (nothing written)', async () => {
    await expect(ensureDemoMasjid(handle(), 'production', NOW, { force: true })).rejects.toThrow(/never runs/);
    expect(await masjid()).toBeNull();
  });

  it('without a media store writes the masjid without a photo', async () => {
    expect(await ensureDemoMasjid(handle(), 'local', NOW, { photoPath: PHOTO })).toBe('written');
    const doc = await masjid();
    expect(doc?.['name']).toBe('Masjid-e-Noor (Demo)');
    expect(doc?.['photo_key']).toBeUndefined();
  });

  it('uploads the photo once, then keeps the stored key; fresh within a day', async () => {
    const later = new Date(NOW.getTime() + DEMO_REFRESH_MS + 1);
    expect(await ensureDemoMasjid(handle(), 'staging', later, { media: store(), photoPath: PHOTO })).toBe('written');
    expect(uploaded).toHaveLength(1);
    const doc = await masjid();
    expect(doc?.['photo_key']).toBe(uploaded[0]);
    expect(typeof doc?.['photo_thumbhash']).toBe('string');

    const soon = new Date(later.getTime() + 60_000);
    expect(await ensureDemoMasjid(handle(), 'staging', soon, { media: store(), photoPath: PHOTO })).toBe('fresh');
    const next = new Date(later.getTime() + DEMO_REFRESH_MS + 1);
    expect(await ensureDemoMasjid(handle(), 'staging', next, { media: store(), photoPath: PHOTO })).toBe('written');
    expect(uploaded).toHaveLength(1); // no new file per day
    expect((await masjid())?.['photo_key']).toBe(uploaded[0]);
  });

  it('D8: both drives get a cover — the roof the masjid photo, the books drive its own, uploaded once', async () => {
    const items = t().db.collection<{ _id: UUID } & Record<string, unknown>>('items');
    const cover = async (title: string) =>
      ((await items.findOne({ masjid_id: DEMO_MASJID_ID, type: 'campaign', title }))?.['campaign'] ?? {}) as Record<
        string,
        unknown
      >; // test read of a validator-checked document
    const before = uploaded.length;
    const opts = { media: store(), force: true, photoPath: PHOTO, booksPath: BOOKS };
    expect(await ensureDemoMasjid(handle(), 'staging', NOW, opts)).toBe('written');
    expect(uploaded).toHaveLength(before + 1);
    const books = await cover(DEMO_BOOKS_DRIVE);
    expect(books['cover_key']).toBe(uploaded.at(-1));
    expect(typeof books['cover_thumbhash']).toBe('string');
    expect((await cover('Roof repair before the monsoon'))['cover_key']).toBe((await masjid())?.['photo_key']);

    await ensureDemoMasjid(handle(), 'staging', NOW, opts);
    expect(uploaded).toHaveLength(before + 1); // kept, not uploaded again
    expect((await cover(DEMO_BOOKS_DRIVE))['cover_key']).toBe(books['cover_key']);
  });

  it('O64: the owner’s three bayans with their thumbnails (uploaded once); none without a media store', async () => {
    const items = t().db.collection<{ _id: UUID } & Record<string, unknown>>('items');
    const bayans = () => items.find({ masjid_id: DEMO_MASJID_ID, type: 'video' }).toArray();
    expect(await bayans()).toHaveLength(0); // the earlier runs had no thumbnail files: left out, never half-written
    const before = uploaded.length;
    const opts = { media: store(), force: true, photoPath: PHOTO, booksPath: BOOKS, bayanDir: ASSETS };
    expect(await ensureDemoMasjid(handle(), 'staging', NOW, opts)).toBe('written');
    expect(uploaded).toHaveLength(before + DEMO_BAYANS.length);
    const written = await bayans();
    // test read of validator-checked documents
    const video = (item: Record<string, unknown>) => item['video'] as { youtube_id: string; thumb_key: string };
    expect(written.map((item) => `${video(item).youtube_id} ${String(item['audience'])}`).sort()).toEqual(
      DEMO_BAYANS.map((bayan) => `${bayan.youtubeId} ${bayan.audience}`).sort(),
    );
    for (const item of written) expect(uploaded).toContain(video(item).thumb_key);

    await ensureDemoMasjid(handle(), 'staging', NOW, opts);
    expect(uploaded).toHaveLength(before + DEMO_BAYANS.length); // kept, not uploaded again
    // Bayans added after the last write appear at the next check, not a day later; then the demo is fresh again.
    await items.deleteMany({ masjid_id: DEMO_MASJID_ID, type: 'video' });
    const soon = { media: store(), photoPath: PHOTO, booksPath: BOOKS, bayanDir: ASSETS };
    expect(await ensureDemoMasjid(handle(), 'staging', NOW, soon)).toBe('written');
    expect(await ensureDemoMasjid(handle(), 'staging', NOW, soon)).toBe('fresh');
    expect(await bayans()).toHaveLength(DEMO_BAYANS.length);
  });

  it('keeps a photo the Super Admin replaced; a missing file means no upload', async () => {
    const before = uploaded.length;
    await t()
      .db.collection<{ _id: UUID } & Record<string, unknown>>('masjids')
      .updateOne({ _id: DEMO_MASJID_ID }, { $set: { photo_key: 'owner-photo', photo_thumbhash: 'owner-hash' } });
    await ensureDemoMasjid(handle(), 'staging', NOW, { media: store(), force: true, photoPath: PHOTO });
    expect(await masjid()).toMatchObject({ photo_key: 'owner-photo', photo_thumbhash: 'owner-hash' });

    await t()
      .db.collection<{ _id: UUID } & Record<string, unknown>>('masjids')
      .updateOne({ _id: DEMO_MASJID_ID }, { $unset: { photo_key: '', photo_thumbhash: '' } });
    const missing = join(mediaDir, 'none.jpg');
    await ensureDemoMasjid(handle(), 'staging', NOW, { media: store(), force: true, photoPath: missing });
    expect(uploaded).toHaveLength(before);
    expect((await masjid())?.['photo_key']).toBeUndefined();
  });
});

describe('demo library (DECISIONS #203)', () => {
  const row = (reference: string, kind = 'hadith') => ({
    kind,
    arabic: 'نَصٌّ تجريبي للعرض فقط',
    translation: { en: 'Sample translation text for development. Not a real hadith.' },
    reference,
    source_name: 'Development fixture',
    source_license: 'N/A — not for production',
  });
  const library = () => t().db.collection<{ _id: UUID } & Record<string, unknown>>('content_library');

  it('imports the missing entries, switches drafts on (marked as pending review) and rewrites the demo once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mc-demo-lib-'));
    try {
      await writeFile(
        join(dir, 'fixture.json'),
        JSON.stringify({
          format: LIBRARY_IMPORT_FORMAT,
          version: 1,
          entries: [row('DEV-DEMO-1'), row('DEV-DEMO-2'), row('DEV-DEMO-3', 'dhikr')],
        }),
      );
      await writeFile(join(dir, 'README.md'), 'not an import file');
      const later = new Date(NOW.getTime() + 5 * DEMO_REFRESH_MS);
      expect(
        await ensureDemoMasjid(handle(), 'staging', later, { libraryDir: dir, photoPath: join(dir, 'none.jpg') }),
      ).toBe('written');
      const fresh = new Date(later.getTime() + 60_000);

      const docs = await library()
        .find({ reference: { $regex: '^DEV-DEMO-' } })
        .toArray();
      expect(docs).toHaveLength(3);
      for (const doc of docs) {
        expect(doc).toMatchObject({ status: 'verified', verified_by: DEMO_LIBRARY_VERIFIER });
      }
      expect(await t().db.collection('audit_log').findOne({ action: 'library.demo_enable' })).toMatchObject({
        actor_type: 'system',
        meta: { entries: 3 },
      });
      // The demo now quotes the switched-on entries (daily hadith, adhkar).
      const hadith = docs.filter((doc) => doc['kind'] === 'hadith').map((doc) => doc._id);
      const items = t().db.collection('items');
      const daily = await items.countDocuments({ masjid_id: DEMO_MASJID_ID, 'daily.kind': 'hadith' });
      expect(daily).toBeGreaterThan(0);
      expect(await items.countDocuments({ masjid_id: DEMO_MASJID_ID, 'daily.library_id': { $in: hadith } })).toBe(
        daily,
      );

      // Repeat run: nothing new, nothing switched on, the masjid is fresh again.
      expect(await ensureDemoMasjid(handle(), 'staging', fresh, { libraryDir: dir })).toBe('fresh');
      expect(await library().countDocuments({ reference: { $regex: '^DEV-DEMO-' } })).toBe(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('the bundled library files (content/library) all parse as import files', async () => {
    const entries = await readLibraryFiles(fileURLToPath(new URL('../../../content/library', import.meta.url)));
    // Small on purpose (DECISIONS #214): 40 ayat, 50 hadith, the duas and adhkar.
    expect(entries.filter((entry) => entry.kind === 'ayah')).toHaveLength(40);
    expect(entries.filter((entry) => entry.kind === 'hadith')).toHaveLength(50);
    expect(new Set(entries.map((entry) => entry.kind))).toEqual(new Set(['ayah', 'hadith', 'dua', 'dhikr']));
  });
});
