// Demo plan D6 (DECISIONS #200) — the demo masjid "Masjid-e-Noor (Demo)": every document passes the live validators as
// the real `mc_system` user, a re-run is idempotent and keeps the admin counter, religious content appears ONLY through
// verified library entries (none verified → none quoted, CLAUDE.md §2.3), and the public bundle shows it. The library
// rows are the dev seed's fake placeholders (10 §Fixtures).
import { toHijri } from '@mc/domain/hijri';
import { addDays } from '@mc/domain/time';
import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { getMasjidBundle } from '../src/repos/index.ts';
import { publicScope, systemScope } from '../src/scope.ts';
import {
  buildDemoSeed,
  DEMO_FOLLOW_CODE,
  DEMO_MASJID_ID,
  type DemoLibrary,
  findDemoLibrary,
  nextHijriDate,
  writeDemoSeed,
} from '../src/seed/demo.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';

const NOW = new Date('2026-12-17T06:30:00Z');
const TODAY = '2026-12-17';
const NONE: DemoLibrary = { hadith: [], ayah: [], illnessDua: null, inteqalDua: null, dhikr: [], ruqyah: [] };

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let asPublic: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const sys = (): DbHandle => {
  if (!asSystem) throw new Error('no mc_system handle');
  return asSystem.handle;
};
const pub = (): DbHandle => {
  if (!asPublic) throw new Error('no mc_public handle');
  return asPublic.handle;
};
const raw = (name: string) => t().db.collection<{ _id: UUID } & Record<string, unknown>>(name);
const demoItems = () => raw('items').find({ masjid_id: DEMO_MASJID_ID }).toArray();
const libraryIdsOf = (docs: readonly Record<string, unknown>[]) =>
  JSON.stringify(docs).match(/"library_id":\{?[^,}]*/g) ?? [];

beforeAll(async () => {
  test = await createTestDatabase('demo-seed');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  asPublic = await processUserHandle(t(), 'mc_public');
  await writeDevSeed(sys(), systemScope(), buildDevSeed({ now: NOW, today: TODAY })); // the library placeholders
});

afterAll(async () => {
  await asSystem?.dispose();
  await asPublic?.dispose();
  await test?.dispose();
});

describe('nextHijriDate', () => {
  it('finds today itself, the next 1 Ramadan and 10 Dhul Hijjah, and nothing for a month that does not exist', () => {
    const hijri = toHijri(TODAY);
    if (!hijri) throw new Error('no Hijri calendar in this runtime');
    expect(nextHijriDate(TODAY, hijri.month, hijri.day)).toBe(TODAY);
    for (const [month, day] of [
      [9, 1],
      [12, 10],
    ] as const) {
      const date = nextHijriDate(TODAY, month, day);
      if (!date) throw new Error(`no ${String(month)}/${String(day)} within a year`);
      expect(date > TODAY && date <= addDays(TODAY, 400)).toBe(true);
      expect(toHijri(date)).toMatchObject({ month, day });
      expect(toHijri(addDays(date, -1))).not.toMatchObject({ month, day }); // the FIRST such date
    }
    expect(nextHijriDate(TODAY, 13, 1)).toBeNull();
  });
});

describe('buildDemoSeed', () => {
  it('quotes nothing religious without verified library entries', () => {
    const seed = buildDemoSeed({ now: NOW, today: TODAY, library: NONE });
    expect(seed.items.filter((item) => item['type'] === 'daily_content')).toEqual([]);
    expect(libraryIdsOf([...seed.items, ...seed.masjids])).toEqual([]);
    expect(seed.masjids[0]?.['adhkar']).toBeUndefined();
    expect(seed.ruqyah).toEqual([]);
    expect(seed.library).toEqual([]); // never writes library rows of its own
    expect(seed.masjids[0]).toMatchObject({ follow_code: DEMO_FOLLOW_CODE, name: 'Masjid-e-Noor (Demo)' });
    expect(seed.masjids[0]?.['photo_key']).toBeUndefined();
  });

  it('quotes exactly the entries it is given, with the photo when there is one', () => {
    const id = (n: number) => seedId(`demo-library-${String(n)}`);
    const library: DemoLibrary = {
      hadith: [id(1), id(2)],
      ayah: [id(3)],
      illnessDua: id(4),
      inteqalDua: id(5),
      dhikr: [id(6), id(7)],
      ruqyah: [id(8)],
    };
    const seed = buildDemoSeed({ now: NOW, today: TODAY, library, photo: { key: 'k', thumbhash: 'th' } });
    const daily = seed.items.flatMap((item) => {
      const value: unknown = item['daily'];
      return value && typeof value === 'object' && 'library_id' in value ? [String(value.library_id)] : [];
    });
    expect(daily.sort()).toEqual([id(1), id(2), id(3)].map(String).sort());
    expect(seed.masjids[0]).toMatchObject({
      adhkar: { enabled: true, library_ids: [id(6), id(7)] },
      photo_key: 'k',
      photo_thumbhash: 'th',
    });
    expect(seed.ruqyah.map((entry) => String(entry['library_id']))).toEqual([String(id(8))]);
    const given = new Set(Object.values(library).flat().filter(Boolean).map(String));
    const quoted = JSON.stringify([...seed.items, ...seed.masjids, ...seed.ruqyah]);
    for (const match of quoted.matchAll(/"library_id":"([^"]+)"/g)) expect(given.has(match[1] ?? '')).toBe(true);
  });
});

describe('writeDemoSeed as mc_system', () => {
  it('refuses any scope but the system', async () => {
    await expect(writeDemoSeed(sys(), publicScope(), { now: NOW, today: TODAY })).rejects.toThrow(StateError);
    await expect(findDemoLibrary(sys(), publicScope())).rejects.toThrow(StateError);
  });

  it('with no verified entries writes the masjid (validators accept every document) and quotes nothing', async () => {
    await raw('content_library').updateMany({}, { $set: { status: 'draft' } });
    try {
      expect(await findDemoLibrary(sys(), systemScope())).toEqual(NONE);
      expect(await writeDemoSeed(sys(), systemScope(), { now: NOW, today: TODAY })).toBeGreaterThan(10);
      const items = await demoItems();
      expect(items.length).toBeGreaterThan(5);
      expect(items.filter((item) => item['type'] === 'daily_content')).toEqual([]);
      expect(libraryIdsOf(items)).toEqual([]);
      expect(await raw('ruqyah_entries').countDocuments({ masjid_id: DEMO_MASJID_ID })).toBe(0);
    } finally {
      await raw('content_library').updateMany({}, { $set: { status: 'verified' } });
    }
  });

  it('quotes only verified entries, is idempotent, moves the version on and keeps the admin counter', async () => {
    const draft = seedId('library-0'); // a hadith placeholder
    await raw('content_library').updateOne({ _id: draft }, { $set: { status: 'draft' } });
    await writeDemoSeed(sys(), systemScope(), { now: NOW, today: TODAY });
    const first = await demoItems();
    const verified = new Set(
      (await raw('content_library').find({ status: 'verified' }).toArray()).map((doc) => String(doc._id)),
    );
    const quoted = [...JSON.stringify(first).matchAll(/"library_id":"([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(quoted.length).toBeGreaterThan(0);
    for (const id of quoted) expect(verified.has(id)).toBe(true);
    expect(quoted).not.toContain(String(draft));

    await raw('masjids').updateOne({ _id: DEMO_MASJID_ID }, { $set: { admin_count: 2 } }); // the Super Admin added two
    const before = await raw('masjids').findOne({ _id: DEMO_MASJID_ID });
    await writeDemoSeed(sys(), systemScope(), { now: new Date(NOW.getTime() + 60_000), today: TODAY });
    const after = await raw('masjids').findOne({ _id: DEMO_MASJID_ID });
    expect(after?.['admin_count']).toBe(2);
    expect(Number(after?.['content_version'])).toBe(Number(before?.['content_version']) + 1);
    expect((await demoItems()).map((item) => String(item._id)).sort()).toEqual(
      first.map((item) => String(item._id)).sort(),
    );
    expect(await raw('masjids').countDocuments({ follow_code: DEMO_FOLLOW_CODE })).toBe(1);
    await raw('content_library').updateOne({ _id: draft }, { $set: { status: 'verified' } });
  });

  it('is visible in the public bundle with its upcoming special dates', async () => {
    const bundle = await getMasjidBundle(pub(), DEMO_MASJID_ID, TODAY);
    if (bundle?.status !== 'active') throw new Error('the demo masjid is not active');
    expect(bundle.masjid).toMatchObject({ name: 'Masjid-e-Noor (Demo)', calcMethod: 'karachi', asrMadhab: 'hanafi' });
    const types = bundle.specialDates.map((date) => date.type);
    for (const type of ['eid_ul_fitr', 'eid_ul_adha', 'taraweeh']) expect(types).toContain(type);
  });
});
