// The look at texts stored before UPI IDs were refused (F121): `findPaymentTexts` as mc_system.
import type { UUID } from 'mongodb';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { publicScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import { findPaymentTexts } from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText } from '../src/values.ts';

const NOW = new Date('2026-12-29T06:30:00Z');
const ALPHA = seedId('masjid-alpha');

let test: TestDatabase;
let system: Awaited<ReturnType<typeof processUserHandle>>;
const find = () => findPaymentTexts(system.handle, systemScope());

beforeAll(async () => {
  test = await createTestDatabase('paytexts');
  await runMigrations(test.db, MIGRATIONS);
  system = await processUserHandle(test, 'mc_system');
  await writeDevSeed(system.handle, systemScope(), buildDevSeed({ now: NOW, today: '2026-12-29' }));
});
afterAll(async () => {
  await system.dispose();
  await test.dispose();
});

it('finds nothing in the seed, whose masjids have approved UPI IDs of their own', async () => {
  const { checked, found } = await find();
  expect(checked).toBeGreaterThan(10);
  expect(found).toEqual([]);
});

it('names the place of an old text, also one split over title and text, and never the text', async () => {
  const items = test.db.collection<{ _id: UUID; masjid_id: UUID }>('items');
  const [one, two] = await items
    .find({ masjid_id: ALPHA, status: 'published', type: 'announcement' })
    .limit(2)
    .toArray();
  if (!one || !two) throw new Error('the seed has two announcements of Alpha');
  // Past the validator and the state functions, as text saved in the past.
  await items.updateOne({ _id: one._id }, { $set: { body: 'Pay test.collector@ybl today' } });
  await items.updateOne({ _id: two._id }, { $set: { title: 'Pay test.collector@', body: 'ybl today' } });
  await test.db.collection<{ _id: UUID }>('masjids').updateOne({ _id: ALPHA }, { $set: { address: 'x test.a@ybl' } });

  const { found } = await find();
  const masjidId = idText(ALPHA);
  expect(found).toHaveLength(3);
  expect(found).toEqual(
    expect.arrayContaining([
      { view: 'v_pub_masjids', id: masjidId, masjidId, fields: ['address'] },
      { view: 'v_pub_items', id: idText(one._id), masjidId, fields: ['body'] },
      { view: 'v_pub_items', id: idText(two._id), masjidId, fields: ['title + body'] },
    ]),
  );
  expect(JSON.stringify(found)).not.toContain('collector');
});

it('is for scripts only', async () => {
  await expect(findPaymentTexts(system.handle, publicScope())).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
