// After data was repaired behind the app's back (a break-in, a restored backup; round C, H1): `raiseContentVersions`, as
// mc_system. Every masjid gets a content version no phone can have seen; nothing is ever lowered; values the stranger
// may have written (absurdly high, no number at all, below zero) are handled or named.
import { Decimal128, Double, Long, type UUID } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { getMasjidVersions } from '../src/repos/index.ts';
import { publicScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import { HIGHEST_RAISED_VERSION, raiseContentVersions, VERSION_JUMP } from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText } from '../src/values.ts';

/** The validator's upper limit. */
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const NOW = new Date('2026-12-23T06:30:00Z');
const ALPHA = seedId('masjid-alpha');
const BETA = seedId('masjid-beta');

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let asPublic: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const system = () => {
  if (!asSystem) throw new Error('no mc_system handle');
  return asSystem.handle;
};
const raise = () => raiseContentVersions(system(), systemScope(), NOW);
const masjids = () => t().db.collection<{ _id: UUID; content_version?: unknown; address?: unknown }>('masjids');
/** Writes past the validator, as somebody with every database password could. */
const plant = async (id: UUID, value: unknown) => {
  await masjids().updateOne(
    { _id: id },
    value === undefined ? { $unset: { content_version: '' } } : { $set: { content_version: value } },
    { bypassDocumentValidation: true },
  );
};
const stored = async (id: UUID) =>
  (await masjids().findOne({ _id: id }, { promoteLongs: false }))?.content_version as Long | undefined;
const all = async () =>
  new Map((await masjids().find().toArray()).map((doc) => [doc._id.toString(), Number(doc.content_version)]));

beforeAll(async () => {
  test = await createTestDatabase('versions');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  asPublic = await processUserHandle(t(), 'mc_public');
  await writeDevSeed(system(), systemScope(), buildDevSeed({ now: NOW, today: '2026-12-23' }));
});
beforeEach(async () => {
  await masjids().updateMany({}, { $set: { content_version: Long.fromNumber(7) } });
});
afterAll(async () => {
  await asPublic?.dispose();
  await asSystem?.dispose();
  await test?.dispose();
});

describe('raiseContentVersions', () => {
  it('is for the system only', async () => {
    await expect(raiseContentVersions(system(), publicScope(), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('raises every masjid, whatever its status, far above anything a phone has seen', async () => {
    const before = await all();
    expect(before.size).toBeGreaterThan(2); // the seed also has pending and suspended ones
    expect(await raise()).toEqual({ masjids: before.size, raised: before.size, repaired: 0, tooHigh: [], refused: [] });
    for (const [id, version] of await all()) {
      expect(version - (before.get(id) ?? 0)).toBeGreaterThanOrEqual(VERSION_JUMP);
      expect(version - (before.get(id) ?? 0)).toBeLessThan(2 * VERSION_JUMP);
    }
    expect(await stored(ALPHA)).toBeInstanceOf(Long); // the validator wants an int64
    const audit = await t().db.collection('audit_log').findOne({ action: 'content.versions_raise' });
    expect(audit).toMatchObject({ actor_type: 'system', meta: { raised: before.size, repaired: 0, too_high: 0 } });
  });

  it('phones get the new number from the versions answer', async () => {
    if (!asPublic) throw new Error('no mc_public handle');
    await raise();
    const answer = (await getMasjidVersions(asPublic.handle, [ALPHA])).get(idText(ALPHA));
    expect(answer).toEqual({ v: Number(await stored(ALPHA)), status: 'active' });
    expect(answer?.v).toBeGreaterThan(VERSION_JUMP);
  });

  it('can run twice: higher again, never lower', async () => {
    await raise();
    const first = await all();
    expect((await raise()).raised).toBe(first.size);
    for (const [id, version] of await all()) expect(version).toBeGreaterThan(first.get(id) ?? Infinity);
  });

  it('jumps by a number nobody can know beforehand', async () => {
    await raise();
    const first = Number(await stored(ALPHA));
    await masjids().updateMany({}, { $set: { content_version: Long.fromNumber(7) } });
    await raise();
    expect(Number(await stored(ALPHA))).not.toBe(first); // 1 in 1,000,000,000
  });

  it.each([
    ['a text', '999'],
    ['missing', undefined],
    ['null', null],
    ['a list', [5]],
    ['not a number (NaN)', new Double(Number.NaN)],
    ['below zero', Long.fromNumber(-5_000_000_000)],
    ['minus infinity', new Double(Number.NEGATIVE_INFINITY)],
  ])('puts a value right that is no version: %s', async (_name, value) => {
    await plant(ALPHA, value);
    expect(await raise()).toMatchObject({ repaired: 1, tooHigh: [], refused: [] });
    expect(await stored(ALPHA)).toBeInstanceOf(Long);
    expect(Number(await stored(ALPHA))).toBeGreaterThan(VERSION_JUMP);
  });

  it.each([
    ['a fraction', new Double(41.9)],
    ['a decimal', Decimal128.fromString('41.9')],
  ])('makes a whole number of %s', async (_name, value) => {
    await plant(ALPHA, value);
    expect(await raise()).toMatchObject({ tooHigh: [], refused: [] });
    expect(await stored(ALPHA)).toBeInstanceOf(Long);
    expect(Number(await stored(ALPHA))).toBeGreaterThanOrEqual(VERSION_JUMP + 41);
  });

  it('raises a very high value as long as there is room', async () => {
    await plant(ALPHA, Long.fromNumber(HIGHEST_RAISED_VERSION));
    expect(await raise()).toMatchObject({ tooHigh: [] });
    expect(Number(await stored(ALPHA))).toBeGreaterThan(HIGHEST_RAISED_VERSION);
    expect(Number(await stored(ALPHA))).toBeLessThan(MAX_SAFE - VERSION_JUMP); // room for the app's own +1
  });

  it.each([
    ['just too high', Long.fromNumber(HIGHEST_RAISED_VERSION + 1)],
    ['the highest safe number', Long.fromNumber(MAX_SAFE)],
    ['the highest int64', Long.MAX_VALUE],
    ['infinity', new Double(Number.POSITIVE_INFINITY)],
  ])('never lowers, but names, a value without room above it: %s', async (_name, value) => {
    await plant(ALPHA, value);
    const before = await stored(ALPHA);
    const { size } = await all();
    expect(await raise()).toMatchObject({ raised: size - 1, tooHigh: [idText(ALPHA)] });
    expect(await stored(ALPHA)).toEqual(before);
    expect(Number(await stored(BETA))).toBeGreaterThan(VERSION_JUMP); // the others are done
  });

  it('goes on after a masjid that MongoDB refuses to change, and names it', async () => {
    await masjids().updateOne({ _id: ALPHA }, { $set: { address: 5 } }, { bypassDocumentValidation: true });
    const { size } = await all();
    expect(await raise()).toMatchObject({ raised: size - 1, refused: [idText(ALPHA)] });
  });
});
