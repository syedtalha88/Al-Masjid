// PHASE_01 T1.2 acceptance against a real MongoDB: migrations run AS mc_migrator (its 02 §4.3 privileges suffice),
// create every collection/validator/index/view of 02, are idempotent and lock-protected; validators reject what 02
// forbids (India bounding box, VPA, lengths, money as anything but int64, unknown fields, null for absent, mode rules);
// views hide what they must; the drift check notices hand edits.
import { randomBytes } from 'node:crypto';

import { Binary, BSON, Double, Int32, Long, MongoClient, MongoServerError, UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { indexOptions, MigrationError, runMigrations, schemaDrift } from '../src/migrate/index.ts';
import { applyLocalRoles, dropLocalRoles } from '../src/roles-local.ts';
import { ITEM_TYPE } from '../src/schema/enums.ts';
import { SCHEMAS, VIEWS } from '../src/schema/index.ts';
import { systemScope } from '../src/scope.ts';
import { buildDevSeed, writeDevSeed } from '../src/seed/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase, testMongoUri } from '../src/testing/index.ts';

const VALIDATION_FAILED = 121;
const login = `mc_migrator_m${randomBytes(3).toString('hex')}`;
const password = randomBytes(24).toString('base64url');
let test: TestDatabase | undefined;
let migrator: MongoClient | undefined;
const t = (): TestDatabase => {
  if (!test) throw new Error('no test database');
  return test;
};
const asMigrator = () => {
  if (!migrator) throw new Error('no migrator client');
  return migrator.db(t().name);
};

/** Inserts as root (validation still applies) and returns 'ok' or the server error code. */
async function insert(collection: string, doc: Record<string, unknown>): Promise<'ok' | number> {
  try {
    await t().db.collection(collection).insertOne(doc);
    return 'ok';
  } catch (error) {
    if (error instanceof MongoServerError && typeof error.code === 'number') return error.code;
    throw error;
  }
}

const now = new Date('2026-10-16T05:00:00Z');
const masjid = (overrides: Record<string, unknown> = {}) => ({
  _id: new UUID(),
  follow_code: 'K7M2Q9XA',
  name: 'Test Masjid Alpha',
  name_i18n: {},
  area: 'Test Area',
  city: 'Hyderabad',
  state: 'Telangana',
  address: 'Test address',
  lat: 17.385,
  lng: 78.4867,
  status: 'pending',
  calc_method: 'karachi',
  asr_madhab: 'hanafi',
  show_chanda: false,
  chanda_week_start: 5,
  sehri_precaution_min: 0,
  iftar_precaution_min: 0,
  push_daily_quota: 8,
  content_version: Long.fromNumber(1),
  admin_count: 0,
  created_at: now,
  updated_at: now,
  ...overrides,
});
const campaignItem = (target: unknown, extra: Record<string, unknown> = {}) => ({
  _id: new UUID(),
  public_id: 'Ab3dEf6hIj9K',
  masjid_id: new UUID(),
  type: 'campaign',
  status: 'draft',
  audience: 'everyone',
  is_important: false,
  notify: false,
  masjid_visible: false,
  created_by: new UUID(),
  campaign: {
    purpose: 'repair',
    target_paise: target,
    received_paise: Long.fromNumber(0),
    starts_on: '2026-10-16',
    status: 'active',
    payment_profile_id: new UUID(),
  },
  created_at: now,
  updated_at: now,
  ...extra,
});
const prayer = (overrides: Record<string, unknown> = {}) => ({
  adhan_mode: 'auto',
  adhan_adjust_min: 0,
  jamaat_mode: 'fixed',
  jamaat_time: '13:30',
  ...overrides,
});
const timings = (fajr: Record<string, unknown>) => ({
  _id: new UUID(),
  prayers: { fajr, dhuhr: prayer(), asr: prayer(), maghrib: prayer(), isha: prayer() },
  jumuah: [{ seq: 1, jamaat_time: '13:30' }],
  masjid_visible: true,
  rev: 0,
  updated_by: new UUID(),
  updated_at: now,
});

beforeAll(async () => {
  test = await createTestDatabase('migrations');
  await applyLocalRoles(t().client, t().name, [{ user: 'mc_migrator', login, password }]);
  const url = new URL(testMongoUri());
  url.username = login;
  url.password = password;
  migrator = new MongoClient(url.toString(), { serverSelectionTimeoutMS: 5000 });
  await migrator.connect();
  const first = await runMigrations(asMigrator(), MIGRATIONS);
  expect(first.applied).toEqual(MIGRATIONS.map((m) => m.id));
});

afterAll(async () => {
  await migrator?.close();
  if (test) {
    await dropLocalRoles(test.client, test.name, [login]);
    await test.dispose();
  }
});

describe('migrations (run as mc_migrator)', () => {
  it('create exactly the 02 schema: every collection, validator (strict/error), index and view — no drift', async () => {
    expect(await schemaDrift(t().db)).toEqual([]);
  });

  it('running them again changes nothing', async () => {
    const second = await runMigrations(asMigrator(), MIGRATIONS);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toHaveLength(MIGRATIONS.length);
    expect(await schemaDrift(t().db)).toEqual([]);
  });

  it('a live lock blocks a second runner; an expired lock does not', async () => {
    const runs = t().db.collection<{ _id: string; locked_until: Date }>('_migrations');
    await runs.insertOne({ _id: '__lock', locked_until: new Date(Date.now() + 60_000) });
    await expect(runMigrations(asMigrator(), MIGRATIONS)).rejects.toBeInstanceOf(MigrationError);
    await runs.updateOne({ _id: '__lock' }, { $set: { locked_until: new Date(Date.now() - 1000) } });
    await expect(runMigrations(asMigrator(), MIGRATIONS)).resolves.toMatchObject({ applied: [] });
    expect(await runs.countDocuments({ _id: '__lock' })).toBe(0);
  });

  it('an applied migration whose content changed is refused', async () => {
    const changed = MIGRATIONS.map((m, i) => (i === 0 ? { ...m, checksum: 'f'.repeat(64) } : m));
    await expect(runMigrations(asMigrator(), changed)).rejects.toThrow(/checksum of applied migration 0001/);
  });

  it('seeds app_settings once; v_pub_settings exposes only public fields', async () => {
    const settings = await t().db.collection('v_pub_settings').findOne({});
    expect(settings).toMatchObject({ _id: 'global', global_hijri_offset: 0, min_client_version: '0.0.0' });
    expect(settings).not.toHaveProperty('push_paused');
    expect(settings).not.toHaveProperty('admin_read_only');
  });
});

describe('validators reject what 02 forbids', () => {
  it('a complete masjid document is accepted', async () => {
    expect(await insert('masjids', masjid())).toBe('ok');
  });

  it.each([
    ['latitude outside India', { lat: 40.1 }],
    ['longitude outside India', { lng: 60 }],
    ['name longer than 120', { name: 'x'.repeat(121) }],
    ['unknown field', { owner_phone: '9999999999' }],
    ['null instead of absent', { photo_key: null }],
    ['content_version as int, not long', { content_version: new Int32(1) }],
    ['malformed follow code (O is not Crockford)', { follow_code: 'K7M2Q9XO' }],
    ['unknown status', { status: 'archived' }],
    ['pilot as text', { pilot: 'yes' }],
  ])('masjid: %s', async (_label, overrides) => {
    expect(await insert('masjids', masjid(overrides))).toBe(VALIDATION_FAILED);
  });

  it('money is int64 paise only: a double amount is rejected, a long accepted', async () => {
    expect(await insert('items', campaignItem(new Double(150000.5)))).toBe(VALIDATION_FAILED);
    expect(await insert('items', campaignItem(new Double(150000)))).toBe(VALIDATION_FAILED);
    expect(await insert('items', campaignItem(new Int32(150000)))).toBe(VALIDATION_FAILED);
    expect(await insert('items', campaignItem(Long.fromNumber(50_000)))).toBe(VALIDATION_FAILED); // < ₹1,000
    expect(await insert('items', campaignItem(Long.fromNumber(150_000)))).toBe('ok');
  });

  it('items carry exactly the detail object of their type', async () => {
    const video = { youtube_id: 'dQw4w9WgXcQ', thumb_key: 'k', thumb_thumbhash: 'h' };
    expect(await insert('items', campaignItem(Long.fromNumber(150_000), { public_id: 'Bb3dEf6hIj9K', video }))).toBe(
      VALIDATION_FAILED,
    );
    expect(
      await insert('items', campaignItem(Long.fromNumber(150_000), { public_id: 'Cb3dEf6hIj9K', type: 'video' })),
    ).toBe(VALIDATION_FAILED);
  });

  it('payment profiles: invalid VPA rejected, valid accepted', async () => {
    const profile = (vpa: string) => ({
      _id: new UUID(),
      masjid_id: new UUID(),
      vpa,
      payee_name: 'Test Masjid Trust',
      status: 'pending',
      open: true,
      requested_by: new UUID(),
      masjid_visible: false,
      created_at: now,
      updated_at: now,
    });
    expect(await insert('payment_profiles', profile('not a vpa'))).toBe(VALIDATION_FAILED);
    expect(await insert('payment_profiles', profile('a@1bank'))).toBe(VALIDATION_FAILED);
    expect(await insert('payment_profiles', profile('testmasjid@okbank'))).toBe('ok');
  });

  it('prayer modes: manual needs adhan_time, offset needs an offset and no fixed time', async () => {
    expect(await insert('masjid_timings', timings(prayer()))).toBe('ok');
    expect(await insert('masjid_timings', timings(prayer({ adhan_mode: 'manual' })))).toBe(VALIDATION_FAILED);
    expect(await insert('masjid_timings', timings(prayer({ adhan_mode: 'auto', adhan_time: '05:10' })))).toBe(
      VALIDATION_FAILED,
    );
    expect(await insert('masjid_timings', timings(prayer({ jamaat_mode: 'offset', jamaat_offset_min: 10 })))).toBe(
      VALIDATION_FAILED,
    );
    const offset = { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'offset', jamaat_offset_min: 10 };
    expect(await insert('masjid_timings', timings(offset))).toBe('ok');
    expect(await insert('masjid_timings', timings({ ...offset, jamaat_mode: 'none' }))).toBe(VALIDATION_FAILED);
  });
});

describe('0033_masjid_pilot (T9.8, DECISIONS #220)', () => {
  it('a masjid from before the migration stays valid and editable after it, without being marked', async () => {
    const old = await createTestDatabase('migrations_pilot');
    try {
      const before = MIGRATIONS.findIndex((m) => m.id === '0033_masjid_pilot');
      await runMigrations(old.db, MIGRATIONS.slice(0, before));
      const masjids = old.db.collection<{ _id: UUID } & Record<string, unknown>>('masjids');
      const doc = masjid({ follow_code: 'P1X0T000' });
      await masjids.insertOne(doc);
      await expect(masjids.updateOne({ _id: doc._id }, { $set: { pilot: true } })).rejects.toThrow(/validation/i);

      await runMigrations(old.db, MIGRATIONS);
      expect(await masjids.findOne({ _id: doc._id })).not.toHaveProperty('pilot');
      await masjids.updateOne({ _id: doc._id }, { $set: { area: 'Test Area 2' } });
      await masjids.updateOne({ _id: doc._id }, { $set: { pilot: true } });
      expect(await masjids.findOne({ _id: doc._id })).toMatchObject({ area: 'Test Area 2', pilot: true });
    } finally {
      await old.dispose();
    }
  });
});

describe('0034_session_credential (DECISIONS #232)', () => {
  it('a session from before the migration stays valid; a new one may name its passkey', async () => {
    const old = await createTestDatabase('migrations_session');
    try {
      const before = MIGRATIONS.findIndex((m) => m.id === '0034_session_credential');
      await runMigrations(old.db, MIGRATIONS.slice(0, before));
      const sessions = old.db.collection<{ _id: UUID } & Record<string, unknown>>('admin_sessions');
      const at = new Date();
      const doc = (extra: Record<string, unknown> = {}) => ({
        _id: new UUID(),
        admin_id: new UUID(),
        token_hash: new Binary(randomBytes(32)),
        created_at: at,
        last_seen_at: at,
        idle_expires_at: at,
        absolute_expires_at: at,
        ...extra,
      });
      const kept = doc();
      await sessions.insertOne(kept);
      await expect(sessions.insertOne(doc({ credential_id: new UUID() }))).rejects.toThrow(/validation/i);

      await runMigrations(old.db, MIGRATIONS);
      await sessions.updateOne({ _id: kept._id }, { $set: { step_up_at: at } });
      const linked = doc({ credential_id: new UUID() });
      await sessions.insertOne(linked);
      expect(await sessions.findOne({ _id: linked._id })).toHaveProperty('credential_id');
    } finally {
      await old.dispose();
    }
  });
});

describe('0035_upi_stop (F82, DECISIONS #233)', () => {
  it('live details and people from before the migration stay valid and public; then they can be switched off', async () => {
    const old = await createTestDatabase('migrations_upi_stop');
    try {
      const before = MIGRATIONS.findIndex((m) => m.id === '0035_upi_stop');
      await runMigrations(old.db, MIGRATIONS.slice(0, before));
      const raw = (name: string) => old.db.collection<{ _id: UUID } & Record<string, unknown>>(name);
      const home = masjid({ follow_code: 'WP1ST0P0', status: 'active' });
      await raw('masjids').insertOne(home);
      const at = new Date();
      const profile = {
        _id: new UUID(),
        masjid_id: home._id,
        vpa: 'before.stop@okexample',
        payee_name: 'Test Committee',
        status: 'active',
        open: false,
        requested_by: new UUID(),
        effective_at: at,
        masjid_visible: true,
        created_at: at,
        updated_at: at,
      };
      await raw('payment_profiles').insertOne(profile);
      await raw('payment_live').insertOne({
        _id: new UUID(),
        masjid_id: home._id,
        profile_id: profile._id,
        vpa: profile.vpa,
        payee_name: profile.payee_name,
        effective_at: at,
        updated_at: at,
      });
      const person = {
        _id: new UUID(),
        public_id: 'PersonBefore',
        masjid_id: home._id,
        display_name: 'Test P.',
        category: 'widow',
        reason: 'Placeholder reason',
        reason_locale: 'en',
        vpa: 'person.before@okexample',
        payee_name: 'Test Payee',
        cap_paise: Long.fromNumber(100_000),
        received_paise: Long.fromNumber(0),
        funded_permille: 0,
        zakat_eligible: false,
        consent_confirmed: true,
        status: 'active',
        masjid_visible: true,
        created_by: new UUID(),
        created_at: at,
        updated_at: at,
      };
      await raw('beneficiaries').insertOne(person);
      const stopProfile = () =>
        raw('payment_profiles').updateOne(
          { _id: profile._id },
          { $set: { status: 'stopped', stopped_at: at, stopped_by: new UUID(), stop_reason: 'Test' } },
        );
      const shown = () => raw('v_pub_payment_profiles').countDocuments({ masjid_id: home._id });
      await expect(stopProfile()).rejects.toThrow(/validation/i);
      expect(await shown()).toBe(1);

      await runMigrations(old.db, MIGRATIONS);
      expect(await shown()).toBe(1); // nothing changes for donors by the migration itself
      await raw('beneficiaries').updateOne({ _id: person._id }, { $set: { funded_permille: 1 } });
      await stopProfile();
      expect(await shown()).toBe(0);
      // A person's switched-off state needs its fields, and leaving it needs them gone.
      const people = raw('beneficiaries');
      const stop = {
        upi_stopped_at: at,
        upi_stopped_by: new UUID(),
        upi_stopped_vpa: person.vpa,
        upi_stop_reason: 'Test',
      };
      await expect(people.updateOne({ _id: person._id }, { $set: { status: 'upi_stopped' } })).rejects.toThrow(
        /validation/i,
      );
      await expect(people.updateOne({ _id: person._id }, { $set: stop })).rejects.toThrow(/validation/i);
      await people.updateOne({ _id: person._id }, { $set: { status: 'upi_stopped', ...stop } });
      await expect(people.updateOne({ _id: person._id }, { $set: { status: 'active' } })).rejects.toThrow(
        /validation/i,
      );
    } finally {
      await old.dispose();
    }
  });
});

describe('views hide what they must (02 §4.2)', () => {
  it('no masjid view carries the pilot mark (T9.8)', async () => {
    const pilot = masjid({ follow_code: 'P1X0T001', status: 'active', pilot: true });
    expect(await insert('masjids', pilot)).toBe('ok');
    for (const name of ['v_pub_masjids', 'v_pub_masjid_status']) {
      const doc = await t().db.collection<{ _id: UUID }>(name).findOne({ _id: pilot._id });
      expect(doc, name).not.toBeNull();
      expect(doc, name).not.toHaveProperty('pilot');
    }
  });

  it('v_pub_masjids lists only active, not deleted masjids', async () => {
    const active = masjid({ follow_code: 'ACT1VE00', status: 'active' });
    const deleted = masjid({ follow_code: 'DE1ETED0', status: 'active', deleted_at: now });
    expect(await insert('masjids', active)).toBe('ok');
    expect(await insert('masjids', deleted)).toBe('ok');
    const visible = await t().db.collection<{ follow_code: string }>('v_pub_masjids').find({}).toArray();
    const codes = visible.map((doc) => doc.follow_code);
    expect(codes).toContain('ACT1VE00');
    expect(codes).not.toContain('DE1ETED0');
    expect(codes).not.toContain('K7M2Q9XA'); // pending
    expect(visible[0]).not.toHaveProperty('admin_count');
  });

  it('v_pub_items removes private dua names and internal fields', async () => {
    const dua = (publicId: string, namePrivate: boolean) => ({
      _id: new UUID(),
      public_id: publicId,
      masjid_id: new UUID(),
      type: 'dua_request',
      status: 'published',
      audience: 'everyone',
      is_important: false,
      notify: true,
      masjid_visible: true,
      created_by: new UUID(),
      dua: { category: 'illness', person_name: 'Test Person', name_private: namePrivate, library_id: new UUID() },
      created_at: now,
      updated_at: now,
    });
    expect(await insert('items', dua('PrivateDua01', true))).toBe('ok');
    expect(await insert('items', dua('PublicDua001', false))).toBe('ok');
    const view = t().db.collection('v_pub_items');
    const hidden = await view.findOne({ public_id: 'PrivateDua01' });
    const shown = await view.findOne({ public_id: 'PublicDua001' });
    expect(hidden?.['dua']).not.toHaveProperty('person_name');
    expect(shown?.['dua']).toHaveProperty('person_name', 'Test Person');
    expect(shown).not.toHaveProperty('created_by');
    expect(shown).not.toHaveProperty('notify');
  });
});

describe('v_pub_items is an allow-list (migration 0040)', () => {
  it('shows what it showed before but for one admin id, for every type of post', async () => {
    const seed = await createTestDatabase('view-items');
    const system = await processUserHandle(seed, 'mc_system');
    try {
      await runMigrations(seed.db, MIGRATIONS);
      await writeDevSeed(system.handle, systemScope(), buildDevSeed({ now, today: now.toISOString().slice(0, 10) }));
      const pipeline = (VIEWS.find((view) => view.name === 'v_pub_items')?.pipeline ?? []).map((stage) =>
        '$project' in stage
          ? {
              $unset: [
                'created_by',
                'campaign.received_updated_by',
                'notify',
                'rights_confirmed',
                'deleted_at',
                'removed_at',
                'removed_reason',
                'purge_after',
              ],
            }
          : { ...stage },
      );
      const before = await seed.db.collection('items').aggregate(pipeline, { promoteValues: false }).toArray();
      const after = await seed.db.collection('v_pub_items').find({}, { promoteValues: false }).toArray();
      expect(BSON.EJSON.stringify(after, { relaxed: false })).toBe(BSON.EJSON.stringify(before, { relaxed: false }));
      const types = new Set(
        (await seed.db.collection('v_pub_items').find().toArray()).map((item): unknown => item['type']),
      );
      expect([...types].sort()).toEqual([...ITEM_TYPE].sort());
    } finally {
      await system.dispose();
      await seed.dispose();
    }
  });
});

describe('db:schema:check notices drift', () => {
  it('a validator changed by hand, an extra index and a changed view are all reported', async () => {
    await t().db.command({ collMod: 'grievance_seq', validator: { $jsonSchema: { bsonType: 'object' } } });
    await t().db.collection('devices').createIndex({ platform: 1 }, { name: 'sneaky' }, undefined);
    await t().db.command({ collMod: 'v_pub_library', viewOn: 'content_library', pipeline: [{ $match: {} }] });
    const drift = await schemaDrift(t().db);
    expect(drift).toEqual(
      expect.arrayContaining([
        'grievance_seq: validator differs',
        'devices: unexpected index sneaky',
        'v_pub_library: view definition differs',
      ]),
    );
    // Re-applying the migrations' snapshots repairs it (migrations are idempotent collMods).
    for (const migration of MIGRATIONS) await migration.up(asMigrator());
    await t().db.collection('devices').dropIndex('sneaky');
    expect(await schemaDrift(t().db)).toEqual([]);
  });

  // Round C, M1: with the migrator's password an index can be made again under its own name with another option. A
  // deleting (TTL) index on `audit_log.at` would empty the audit log while the check says "matches".
  describe('an index of the same name with other options (as mc_migrator)', () => {
    const at = SCHEMAS.audit_log.indexes.find((index) => index.name === 'at');
    if (!at) throw new Error('audit_log has no index `at`');
    const audit = () => asMigrator().collection('audit_log');
    const repair = async () => {
      for (const migration of MIGRATIONS) await migration.up(asMigrator());
      expect(await schemaDrift(t().db)).toEqual([]);
    };

    it.each([
      ['deletes entries after a time (TTL)', { expireAfterSeconds: 60 }],
      ['is hidden from queries', { hidden: true }],
      ['leaves out entries without the field', { sparse: true }],
      ['refuses entries', { unique: true }],
      ['covers only a part', { partialFilterExpression: { action: 'x' } }],
      ['compares in another way', { collation: { locale: 'en', strength: 2 } }],
    ])('%s: reported, and put right by the migrations', async (_name, options) => {
      await audit().dropIndex('at');
      await audit().createIndex({ ...at.key }, { name: 'at', ...options }, undefined);
      expect(await schemaDrift(t().db)).toEqual(['audit_log: index at differs']);
      await repair();
    });

    it('made a deleting one with collMod: the same', async () => {
      await asMigrator().command({ collMod: 'audit_log', index: { name: 'at', expireAfterSeconds: 60 } });
      expect(await schemaDrift(t().db)).toEqual(['audit_log: index at differs']);
      await repair();
    });
  });

  it('a view of the same definition that compares in another way (collation) is reported', async () => {
    const view = VIEWS.find(({ name }) => name === 'v_pub_library');
    if (!view) throw new Error('no such view');
    const make = (options: { collation?: { locale: string; strength: number } }) =>
      asMigrator().createCollection(view.name, { viewOn: view.viewOn, pipeline: [...view.pipeline], ...options });
    await asMigrator().dropCollection(view.name);
    await make({ collation: { locale: 'en', strength: 1 } });
    try {
      expect(await schemaDrift(t().db)).toEqual(['v_pub_library: view definition differs']);
    } finally {
      await asMigrator().dropCollection(view.name); // collMod can't change a collation
      await make({});
    }
    expect(await schemaDrift(t().db)).toEqual([]);
  });

  it('a collection made again with other options, or a rule beside the validator, is reported', async () => {
    const { jsonSchema, indexes } = SCHEMAS.grievance_seq;
    const make = async (options: Record<string, unknown>) => {
      await asMigrator().dropCollection('grievance_seq');
      await asMigrator().createCollection('grievance_seq', {
        validator: { $jsonSchema: jsonSchema },
        validationLevel: 'strict',
        validationAction: 'error',
        ...options,
      });
      for (const index of indexes) {
        await asMigrator()
          .collection('grievance_seq')
          .createIndex({ ...index.key }, { name: index.name, ...indexOptions(index) }, undefined);
      }
    };
    try {
      await make({ collation: { locale: 'en', strength: 1 } }); // ids that differ only by case or accents are one
      expect(await schemaDrift(t().db)).toEqual(['grievance_seq: collection options differ']);
      await make({ validator: { $jsonSchema: jsonSchema, _id: { $exists: false } } });
      expect(await schemaDrift(t().db)).toEqual(['grievance_seq: validator differs']);
    } finally {
      await make({});
    }
    expect(await schemaDrift(t().db)).toEqual([]);
  });
});
