// PHASE_09 T9.5 — the counter check behind `counters-reconcile` and the restore drill (02 §5 "Reconciliation"), as
// mc_system: follows made through the state functions leave no drift; every wrong counter and every dangling reference
// is counted; an Ameen counter above the existing Ameens is normal (deleted devices). And the drill's own guards: this
// machine only, only drill databases are dropped, a restored copy is compared by content.
import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { runMigrations } from '../src/migrate/index.ts';
import {
  assertLocalMongo,
  compareRestore,
  type DatabasePrint,
  drillDatabaseName,
  dropDrillDatabase,
  fingerprintDatabase,
} from '../src/restore-drill.ts';
import { deviceScope, publicScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import { checkCounters, followMasjid, registerDevice } from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase, testMongoUri } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

const NOW = new Date('2026-12-23T06:30:00Z');
const ALPHA = seedId('masjid-alpha');

/** The fields this file writes. */
interface Doc {
  _id: UUID;
  followers?: number;
  admin_count?: number;
  follow_count?: number;
  count?: number;
  dua_item_id?: UUID;
  masjid_id?: UUID;
  device_id?: UUID;
  created_at?: Date;
  updated_at?: Date;
}

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let asPublic: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const check = () => {
  if (!asSystem) throw new Error('no mc_system handle');
  return checkCounters(asSystem.handle, systemScope());
};
const col = (name: string) => t().db.collection<Doc>(name);

beforeAll(async () => {
  test = await createTestDatabase('reconcile');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  asPublic = await processUserHandle(t(), 'mc_public');
  await writeDevSeed(asSystem.handle, systemScope(), buildDevSeed({ now: NOW, today: '2026-12-23' }));
});

afterAll(async () => {
  await asPublic?.dispose();
  await asSystem?.dispose();
  await test?.dispose();
});

describe('checkCounters', () => {
  it('is for the system only', async () => {
    if (!asSystem) throw new Error('no handle');
    await expect(checkCounters(asSystem.handle, publicScope())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('finds nothing after follows made by the app', async () => {
    if (!asPublic) throw new Error('no handle');
    const deviceId = await registerDevice(asPublic.handle, publicScope(), {
      secretHash: Buffer.alloc(32, 1),
      platform: 'android',
      locale: 'en',
      audiencePref: 'brothers',
      privacyVersion: 'test',
      now: NOW,
    });
    expect(await followMasjid(asPublic.handle, deviceScope(deviceId), ALPHA)).toBe('followed');
    expect(await check()).toMatchObject({
      drift: { followers: 0, followCount: 0, adminCount: 0, ameenCounters: 0 },
      total: 0,
    });
  });

  it('counts each wrong counter', async () => {
    await col('masjid_stats').updateOne({ _id: ALPHA }, { $inc: { followers: 1 } });
    await col('masjids').updateOne({ _id: ALPHA }, { $inc: { admin_count: 1 } });
    await col('devices').updateOne({ follow_count: 1 }, { $inc: { follow_count: 1 } });
    const result = await check();
    expect(result.drift).toEqual({ followers: 1, followCount: 1, adminCount: 1, ameenCounters: 0 });
    expect(result.total).toBe(3);
    await col('masjid_stats').updateOne({ _id: ALPHA }, { $inc: { followers: -1 } });
    await col('masjids').updateOne({ _id: ALPHA }, { $inc: { admin_count: -1 } });
    await col('devices').updateOne({ follow_count: 2 }, { $inc: { follow_count: -1 } });
    expect((await check()).total).toBe(0);
  });

  it('an Ameen counter may be above the Ameens that exist, never below; dangling references are counted', async () => {
    const duaId = newId();
    const counter = { _id: duaId, count: 5, updated_at: NOW };
    await col('ameen_counters').insertOne(counter);
    expect((await check()).total).toBe(0);
    await col('ameen_counters').updateOne({ _id: duaId }, { $set: { count: 0 } });
    await col('ameens').insertOne({
      _id: newId(),
      dua_item_id: duaId,
      masjid_id: ALPHA,
      device_id: newId(),
      created_at: NOW,
    });
    const result = await check();
    expect(result.drift.ameenCounters).toBe(1);
    expect(result.orphans).toMatchObject({
      'ameens.device_id': 1,
      'ameens.dua_item_id': 1,
      'device_follows.device_id': 0,
      'items.masjid_id': 0,
    });
    expect(result.total).toBe(3);
  });
});

describe('restore drill helpers', () => {
  it('refuses every address but this machine, without printing credentials', () => {
    for (const uri of [
      'mongodb+srv://root:pw-secret@mc-prod.example.mongodb.net/',
      'mongodb://root:pw-secret@10.0.0.5:27017/',
      'mongodb+srv://root:pw-secret@localhost/',
    ]) {
      expect(() => {
        assertLocalMongo(uri);
      }).toThrow(/refuses non-local host (?!.*pw-secret)/);
    }
    expect(() => {
      assertLocalMongo('mongodb://root:x@localhost:27018/?directConnection=true');
    }).not.toThrow();
  });

  it('drops only a drill database', async () => {
    await expect(dropDrillDatabase(testMongoUri(), t().name)).rejects.toThrow(/not a drill database/);
    await expect(dropDrillDatabase(testMongoUri(), 'masjid_connect_dev')).rejects.toThrow(/not a drill database/);
    const name = drillDatabaseName(new Date());
    expect(name).toMatch(/^mc_restore_drill_\d{14}$/);
    await t().client.db(name).collection('x').insertOne({ a: 1 });
    await dropDrillDatabase(testMongoUri(), name);
    expect(await t().client.db(name).listCollections().toArray()).toEqual([]);
  });

  it('fingerprints collections by content and views by definition', async () => {
    const before = await fingerprintDatabase(testMongoUri(), t().name);
    expect(before.collections['masjids']?.count).toBeGreaterThan(0);
    expect(before.collections['masjids']?.md5).toMatch(/^[0-9a-f]{32}$/);
    expect(before.views['v_pub_masjids']).toContain('masjids');
    await col('masjids').updateOne({ _id: ALPHA }, { $set: { updated_at: new Date(0) } });
    const after = await fingerprintDatabase(testMongoUri(), t().name);
    expect(after.collections['masjids']?.md5).not.toBe(before.collections['masjids']?.md5);
    expect(after.collections['items']).toEqual(before.collections['items']);
  });

  it('tells a failed restore from a collection the app wrote to meanwhile', () => {
    const print = (md5s: Record<string, string>, views: Record<string, string> = { v: 'def' }): DatabasePrint => ({
      collections: Object.fromEntries(Object.entries(md5s).map(([name, md5]) => [name, { count: 1, md5 }])),
      views,
    });
    const before = print({ same: 'a', busy: 'b1', lost: 'c', wrong: 'd' });
    const after = print({ same: 'a', busy: 'b2', lost: 'c', wrong: 'd' });
    expect(compareRestore(before, after, print({ same: 'a', busy: 'b1', wrong: 'x', extra: 'e' }, {}))).toEqual({
      equal: ['same'],
      changedMeanwhile: ['busy'],
      different: ['extra', 'lost', 'wrong', 'v'],
    });
    expect(compareRestore(before, before, before).different).toEqual([]);
  });
});
