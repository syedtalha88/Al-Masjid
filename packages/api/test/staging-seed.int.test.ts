// Demo plan D8 (DECISIONS #204) — the staging seed profile, as the worker's own mc_system user: `demo` takes the dev
// seed out (the seed masjids with every row of theirs and the placeholder library), keeps everything else (the demo
// masjid, its admin, the notice templates) and leaves nothing that quotes a placeholder; `test` writes it back.
import { newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { buildDevSeed } from '@mc/db/seed';
import { DEMO_MASJID_ID } from '@mc/db/seed/demo';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ensureDemoMasjid } from '../src/jobs/demo.ts';
import { applyStagingSeed, runDevSeed } from '../src/jobs/seed.ts';

type UUID = ReturnType<typeof newId>;
type Doc = { _id: UUID } & Record<string, unknown>;
const NOW = new Date('2026-12-18T06:30:00Z');
const SEED = buildDevSeed({ now: NOW, today: '2026-12-18' });
const ids = (docs: readonly { _id?: unknown }[]) => docs.map((doc) => doc._id as UUID); // seed ids are UUIDs
const SEED_MASJIDS = ids(SEED.masjids);
const PLACEHOLDERS = ids(SEED.library);

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const handle = () => {
  if (!asSystem) throw new Error('no mc_system handle');
  return asSystem.handle;
};
const col = (name: string) => t().db.collection<Doc>(name);
const membership = (masjid: UUID) => ({
  _id: newId(),
  masjid_id: masjid,
  admin_id: newId(),
  role: 'owner',
  added_by: newId(),
  created_at: NOW,
});
const quoting = {
  $or: [{ 'daily.library_id': { $in: PLACEHOLDERS } }, { 'dua.library_id': { $in: PLACEHOLDERS } }],
};
const version = async () => {
  const value: unknown = (await col('masjids').findOne({ _id: DEMO_MASJID_ID }))?.['content_version'];
  return Number(value);
};

beforeAll(async () => {
  test = await createTestDatabase('staging-seed');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  await runDevSeed(handle(), 'staging', NOW);
  // The demo masjid written while the placeholders were still in the library: it quotes them.
  await ensureDemoMasjid(handle(), 'staging', NOW, { force: true, libraryDir: null });
  await col('masjid_admins').insertMany([membership(SEED_MASJIDS[0] as UUID), membership(DEMO_MASJID_ID)]);
}, 120_000); // the whole dev seed + demo masjid: ~9 s alone, > 30 s next to the other suites (D7)

afterAll(async () => {
  await asSystem?.dispose();
  await test?.dispose();
});

describe('applyStagingSeed', () => {
  it('never runs in production', async () => {
    await expect(applyStagingSeed(handle(), 'production', NOW, 'demo')).rejects.toThrow(/never runs/);
    expect(await col('masjids').countDocuments({ _id: { $in: SEED_MASJIDS } })).toBe(SEED_MASJIDS.length);
  });

  it('demo: the seed masjids, their rows and the placeholder library are gone', async () => {
    expect(await col('items').countDocuments({ masjid_id: DEMO_MASJID_ID, ...quoting })).toBeGreaterThan(0);
    const templates = await col('notice_templates').countDocuments();
    const before = await version();

    expect(await applyStagingSeed(handle(), 'staging', NOW, 'demo')).toBe('removed');

    const bySeedMasjid = { masjid_id: { $in: SEED_MASJIDS } };
    expect(await col('masjids').countDocuments({ _id: { $in: SEED_MASJIDS } })).toBe(0);
    expect(await col('masjid_stats').countDocuments({ _id: { $in: SEED_MASJIDS } })).toBe(0);
    for (const name of [
      'items',
      'masjid_timings',
      'special_timings',
      'chanda_weeks',
      'payment_profiles',
      'payment_live',
      'ruqyah_entries',
      'masjid_contacts',
      'beneficiaries',
      'masjid_admins',
    ]) {
      expect(await col(name).countDocuments(bySeedMasjid), name).toBe(0);
    }
    expect(await col('content_library').countDocuments({ _id: { $in: PLACEHOLDERS } })).toBe(0);
    // Nothing left quotes a placeholder; the demo masjid stays, with its admin, and its version moved on.
    expect(await col('items').countDocuments(quoting)).toBe(0);
    expect(await col('ruqyah_entries').countDocuments({ library_id: { $in: PLACEHOLDERS } })).toBe(0);
    expect(await col('masjids').countDocuments({ 'adhkar.library_ids': { $in: PLACEHOLDERS } })).toBe(0);
    expect(await col('masjids').countDocuments({ _id: DEMO_MASJID_ID })).toBe(1);
    expect(await col('masjid_admins').countDocuments({ masjid_id: DEMO_MASJID_ID })).toBe(1);
    expect(await version()).toBeGreaterThan(before);
    expect(await col('notice_templates').countDocuments()).toBe(templates);
  });

  it('demo again: nothing left to remove; the demo masjid can be rewritten without placeholders', async () => {
    expect(await applyStagingSeed(handle(), 'staging', NOW, 'demo')).toBe('absent');
    expect(await ensureDemoMasjid(handle(), 'staging', NOW, { force: true, libraryDir: null })).toBe('written');
    expect(await col('items').countDocuments(quoting)).toBe(0);
  });

  it('test: the dev seed is written back', async () => {
    expect(await applyStagingSeed(handle(), 'staging', NOW, 'test')).toBe('written');
    expect(await col('masjids').countDocuments({ _id: { $in: SEED_MASJIDS } })).toBe(SEED_MASJIDS.length);
    expect(await col('content_library').countDocuments({ _id: { $in: PLACEHOLDERS } })).toBe(PLACEHOLDERS.length);
  });
});
