// Demo plan D6 (DECISIONS #200) — the demo masjid job: never in production; fresh within a day; the photo goes through
// the image pipeline ONCE (later runs and a photo the Super Admin replaced keep the stored key); without a media store
// or without the file the masjid simply has no photo.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { DEMO_MASJID_ID } from '@mc/db/seed/demo';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_REFRESH_MS, ensureDemoMasjid } from '../src/jobs/demo.ts';
import { fileMediaStore, type MediaStore } from '../src/media/store.ts';

type UUID = ReturnType<typeof newId>;
const NOW = new Date('2026-12-17T06:30:00Z');
const PHOTO = fileURLToPath(new URL('../../../assets/demo/masjid.jpg', import.meta.url));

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

  it('keeps a photo the Super Admin replaced; a missing file means no upload', async () => {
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
    expect(uploaded).toHaveLength(1);
    expect((await masjid())?.['photo_key']).toBeUndefined();
  });
});
