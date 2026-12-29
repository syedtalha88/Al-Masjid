// PHASE_01 T1.10/T1.11 data layer against a migrated MongoDB: Super Admin masjid edits (version bump, allow-list),
// ★ revocations and the audited phone view, undertaking acceptance (current version only), settings, and the read
// repositories (search, cursors, hidden fields, dashboard).
import { randomBytes } from 'node:crypto';

import { Binary, Long, ObjectId, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { createDbHandle, type DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import {
  getDashboard,
  getMasjidDetail,
  getPushStats,
  getSettings,
  listAudit,
  listChangeRequests,
  listMasjids,
  listPilotMasjidIds,
} from '../src/repos/index.ts';
import { adminScope, publicScope, superScope } from '../src/scope.ts';
import {
  acceptUndertaking,
  addAdminToMasjid,
  createAdmin,
  createAdminForMasjid,
  createMasjid,
  readAdminPhone,
  requestMasjidChange,
  resolveSession,
  revokeAdminPasskeys,
  revokeAdminSessions,
  setMasjidPilot,
  updateMasjid,
  updateSettings,
} from '../src/state/index.ts';
import { createTestDatabase, type TestDatabase, testMongoUri } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

let test: TestDatabase | undefined;
let handle: DbHandle | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const h = () => {
  if (!handle) throw new Error('no handle');
  return handle;
};
type Raw = { _id: UUID } & Record<string, unknown>;
const raw = (name: string) => t().db.collection<Raw>(name);
const SUPER_ID = newId();
/** A well-formed ciphertext shape (the validator checks the format; this one is never decrypted). */
const PHONE_ENC = `v1:k1:${'A'.repeat(16)}:${'B'.repeat(40)}`;
const fresh = () => superScope(SUPER_ID, new Date());
const stale = () => superScope(SUPER_ID);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};
const masjid = (name = 'Test Masjid Delta', city = 'Hyderabad') =>
  createMasjid(h(), fresh(), {
    name,
    area: 'Test Area',
    city,
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
const version = async (id: UUID) =>
  ((await raw('masjids').findOne({ _id: id }, { promoteLongs: false }))?.['content_version'] as Long).toNumber();

/** An admin with a credential and two live sessions. */
async function adminWithSessions() {
  const adminId = await createAdmin(h(), fresh(), { displayName: 'Test Admin', uiLocale: 'en' });
  await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'active' } });
  await raw('webauthn_credentials').insertOne({
    _id: newId(),
    admin_id: adminId,
    credential_id: new Binary(randomBytes(32)),
    public_key: new Binary(randomBytes(64)),
    sign_count: Long.fromNumber(0),
    transports: ['internal'],
    backed_up: true,
    device_type: 'multiDevice',
    label: 'Test phone',
    created_at: new Date(),
  });
  const tokens = [randomBytes(32), randomBytes(32)];
  for (const token of tokens) {
    await raw('admin_sessions').insertOne(
      {
        _id: newId(),
        admin_id: adminId,
        token_hash: new Binary(token),
        created_at: new Date(),
        last_seen_at: new Date(),
        idle_expires_at: new Date(Date.now() + 3_600_000),
        absolute_expires_at: new Date(Date.now() + 7_200_000),
      },
      { bypassDocumentValidation: true },
    );
  }
  return { adminId, tokens };
}

beforeAll(async () => {
  test = await createTestDatabase('super');
  await runMigrations(t().db, MIGRATIONS);
  handle = createDbHandle({ uri: testMongoUri(), database: t().name, process: 'script', local: true });
});

afterAll(async () => {
  await handle?.close();
  await test?.dispose();
});

describe('updateMasjid', () => {
  it('edits allowed fields, bumps the content version once, audits the field names; null offset removes it', async () => {
    const { id } = await masjid();
    const before = await version(id);
    const fields = await updateMasjid(h(), fresh(), {
      masjidId: id,
      patch: {
        name: 'Test Masjid Delta 2',
        nameI18n: { ur: 'ٹیسٹ' },
        lat: 17.1234567,
        hijriOffset: 1,
        pushDailyQuota: 12,
      },
    });
    expect(fields).toEqual(['name', 'name_i18n', 'lat', 'hijri_offset', 'push_daily_quota']);
    expect(await version(id)).toBe(before + 1);
    expect(await raw('masjids').findOne({ _id: id })).toMatchObject({
      name: 'Test Masjid Delta 2',
      name_i18n: { ur: 'ٹیسٹ' },
      lat: 17.123457,
      hijri_offset: 1,
      push_daily_quota: 12,
      status: 'pending',
    });
    await updateMasjid(h(), fresh(), { masjidId: id, patch: { hijriOffset: null } });
    expect(await raw('masjids').findOne({ _id: id })).not.toHaveProperty('hijri_offset');
    expect(
      await raw('audit_log').findOne({ action: 'masjid.update', masjid_id: id }, { sort: { _id: 1 } }),
    ).toMatchObject({
      actor_type: 'super_admin',
      meta: { fields: ['name', 'name_i18n', 'lat', 'hijri_offset', 'push_daily_quota'] },
    });
  });

  it('refuses: empty patch, unknown masjid, outside India (validator), non-super scope', async () => {
    const { id } = await masjid();
    expect(await code(updateMasjid(h(), fresh(), { masjidId: id, patch: {} }))).toBe('NOTHING_TO_UPDATE');
    expect(await code(updateMasjid(h(), fresh(), { masjidId: newId(), patch: { name: 'x' } }))).toBe(
      'MASJID_NOT_FOUND',
    );
    await expect(updateMasjid(h(), fresh(), { masjidId: id, patch: { lat: 51.5 } })).rejects.toThrow(/validation/i);
    const admin = adminScope({ adminId: newId(), masjids: [{ id, role: 'owner' }] });
    expect(await code(updateMasjid(h(), admin, { masjidId: id, patch: { name: 'x' } }))).toBe('FORBIDDEN');
  });
});

describe('pilot masjids (T9.8, DECISIONS #220)', () => {
  const pilotActions = (id: UUID) => raw('audit_log').countDocuments({ action: 'masjid.pilot', masjid_id: id });

  it('setMasjidPilot: marks and unmarks with an audit entry each, no version bump; the same again changes nothing', async () => {
    const { id } = await masjid('Test Masjid Pilot');
    const before = await version(id);
    expect(await setMasjidPilot(h(), stale(), { masjidId: id, pilot: false })).toBe(false); // never marked
    expect(await setMasjidPilot(h(), stale(), { masjidId: id, pilot: true, requestId: 'pilot-1' })).toBe(true);
    expect(await setMasjidPilot(h(), stale(), { masjidId: id, pilot: true })).toBe(false);
    expect(await raw('masjids').findOne({ _id: id })).toMatchObject({ pilot: true });
    expect(await raw('audit_log').findOne({ action: 'masjid.pilot', request_id: 'pilot-1' })).toMatchObject({
      actor_type: 'super_admin',
      actor_id: SUPER_ID,
      target_id: id.toHexString(),
      meta: { pilot: true },
    });
    expect(await setMasjidPilot(h(), stale(), { masjidId: id, pilot: false })).toBe(true);
    expect(await raw('masjids').findOne({ _id: id })).not.toHaveProperty('pilot');
    expect(await pilotActions(id)).toBe(2);
    expect(await version(id)).toBe(before);
  });

  it('refuses masjid admins, the public, unknown and deleted masjids', async () => {
    const { id } = await masjid('Test Masjid Pilot Refused');
    const owner = adminScope({ adminId: newId(), masjids: [{ id, role: 'owner' }] });
    for (const scope of [owner, publicScope()]) {
      expect(await code(setMasjidPilot(h(), scope, { masjidId: id, pilot: true }))).toBe('FORBIDDEN');
      expect(await code(listPilotMasjidIds(h(), scope))).toBe('FORBIDDEN');
    }
    expect(await code(setMasjidPilot(h(), stale(), { masjidId: newId(), pilot: true }))).toBe('MASJID_NOT_FOUND');
    await raw('masjids').updateOne({ _id: id }, { $set: { status: 'deleted', deleted_at: new Date() } });
    expect(await code(setMasjidPilot(h(), stale(), { masjidId: id, pilot: true }))).toBe('MASJID_NOT_FOUND');
    expect(await pilotActions(id)).toBe(0);
  });

  it('the list filter and the dashboard figures cover the marked masjids only; what waits is never filtered', async () => {
    const now = new Date();
    // None marked: zeros, not every masjid.
    expect(await listPilotMasjidIds(h(), stale())).toEqual([]);
    expect(await getDashboard(h(), stale(), { masjidIds: [] })).toMatchObject({
      pending: [],
      counts: { pending: 0, active: 0, suspended: 0, deleted: 0 },
      activeCampaigns: 0,
      recentAudit: [],
    });

    const { id: pilot } = await masjid('Test Masjid In Pilot', 'Karimnagar');
    const { id: other } = await masjid('Test Masjid Not In Pilot', 'Karimnagar');
    await setMasjidPilot(h(), stale(), { masjidId: pilot, pilot: true });
    const listed = (await listMasjids(h(), stale(), { q: 'karimnagar' })).rows;
    expect(listed.map((row) => [row.id.toHexString(), row.pilot]).sort()).toEqual(
      [
        [pilot.toHexString(), true],
        [other.toHexString(), false],
      ].sort(),
    );
    const only = (await listMasjids(h(), stale(), { q: 'karimnagar', status: 'pending', pilotOnly: true })).rows;
    expect(only.map((row) => row.id.toHexString())).toEqual([pilot.toHexString()]);

    for (const id of [pilot, other]) {
      await requestMasjidChange(h(), adminScope({ adminId: newId(), masjids: [{ id, role: 'owner' }] }), {
        masjidId: id,
        note: 'Test note',
      });
      await raw('notification_jobs').insertOne(
        { _id: newId(), masjid_id: id, status: 'done', sent: 3, failed: 0, pruned: 0, created_at: now },
        { bypassDocumentValidation: true },
      );
    }
    await raw('grievances').insertOne({ _id: newId(), status: 'open' }, { bypassDocumentValidation: true });

    const masjidIds = await listPilotMasjidIds(h(), stale());
    expect(masjidIds.map((id) => id.toHexString())).toEqual([pilot.toHexString()]);
    const all = await getDashboard(h(), stale());
    const dashboard = await getDashboard(h(), stale(), { masjidIds });
    expect(dashboard.counts).toEqual({ pending: 1, active: 0, suspended: 0, deleted: 0 });
    expect(all.counts.pending).toBeGreaterThan(1);
    expect(dashboard.pending.map((row) => row.id.toHexString())).toEqual([pilot.toHexString()]);
    expect(dashboard.recentAudit.map((entry) => entry.masjidId?.toHexString())).toEqual(
      dashboard.recentAudit.map(() => pilot.toHexString()),
    );
    expect(dashboard.attention).toEqual(all.attention);
    expect(dashboard.attention.grievances).toBeGreaterThanOrEqual(1);

    const requests = await listChangeRequests(h(), stale(), { now: new Date(), masjidIds });
    expect(requests.map((row) => row.masjidName)).toEqual(['Test Masjid In Pilot']);
    const since = new Date(now.getTime() - 60_000);
    expect(await getPushStats(h(), stale(), since, masjidIds)).toMatchObject({ jobs: 1, sent: 3 });
    expect((await getPushStats(h(), stale(), since)).jobs).toBeGreaterThanOrEqual(2);

    // The mark does not close the masjid's open change request (a `masjid.update` entry would).
    await setMasjidPilot(h(), stale(), { masjidId: other, pilot: true });
    expect(
      (await listChangeRequests(h(), stale(), { now: new Date() })).filter((row) => row.note === 'Test note'),
    ).toHaveLength(2);
  });
});

describe('★ admin actions', () => {
  it('revokeAdminSessions: needs a fresh step-up; every session dies; audited with the count', async () => {
    const { adminId, tokens } = await adminWithSessions();
    expect(await code(revokeAdminSessions(h(), stale(), { adminId }))).toBe('STEP_UP_REQUIRED');
    expect(await revokeAdminSessions(h(), fresh(), { adminId })).toBe(2);
    for (const token of tokens) expect(await resolveSession(h(), publicScope(), { tokenHash: token })).toBeNull();
    expect(
      await raw('audit_log').findOne({ action: 'session.revoke', target_id: adminId.toHexString() }),
    ).toMatchObject({
      actor_type: 'super_admin',
      meta: { reason: 'revoked_by_super_admin', count: 2 },
    });
    expect(await code(revokeAdminSessions(h(), fresh(), { adminId: newId() }))).toBe('ADMIN_NOT_FOUND');
  });

  it('revokeAdminPasskeys: credentials and sessions revoked together', async () => {
    const { adminId } = await adminWithSessions();
    expect(await revokeAdminPasskeys(h(), fresh(), { adminId })).toBe(1);
    expect(
      await raw('webauthn_credentials').countDocuments({ admin_id: adminId, revoked_at: { $exists: false } }),
    ).toBe(0);
    expect(await raw('admin_sessions').countDocuments({ admin_id: adminId, revoked_at: { $exists: false } })).toBe(0);
    expect(await code(revokeAdminPasskeys(h(), stale(), { adminId }))).toBe('STEP_UP_REQUIRED');
  });

  it('readAdminPhone: returns the ciphertext only with a fresh step-up, and every view is audited', async () => {
    const adminId = await createAdmin(h(), fresh(), {
      displayName: 'Test Admin',
      uiLocale: 'en',
      phoneEnc: PHONE_ENC,
    });
    expect(await code(readAdminPhone(h(), stale(), { adminId }))).toBe('STEP_UP_REQUIRED');
    expect(await readAdminPhone(h(), fresh(), { adminId, requestId: 'phone-1' })).toBe(PHONE_ENC);
    expect(await raw('audit_log').findOne({ action: 'admin.phone_view', request_id: 'phone-1' })).toMatchObject({
      actor_type: 'super_admin',
      actor_id: SUPER_ID,
      target_id: adminId.toHexString(),
    });
    const noPhone = await createAdmin(h(), fresh(), { displayName: 'Test Admin', uiLocale: 'en' });
    expect(await readAdminPhone(h(), fresh(), { adminId: noPhone })).toBeNull();
  });
});

describe('createAdminForMasjid (one transaction)', () => {
  it('admin + membership + invite + 3 audits; at the limit nothing is left behind', async () => {
    const { id } = await masjid();
    const create = (name: string) =>
      createAdminForMasjid(h(), fresh(), {
        displayName: name,
        uiLocale: 'hi',
        phoneEnc: PHONE_ENC,
        masjidId: id,
        role: 'editor',
        inviteTokenHash: randomBytes(32),
      });
    const { adminId } = await create('Test Admin 0');
    expect(await raw('admin_users').findOne({ _id: adminId })).toMatchObject({
      status: 'invited',
      phone_enc: PHONE_ENC,
    });
    expect(await raw('admin_invites').findOne({ admin_id: adminId })).toMatchObject({
      purpose: 'register',
      open: true,
    });
    expect(
      (await raw('audit_log').find({ target_id: adminId.toHexString() }).toArray()).map((a) => a['action']).sort(),
    ).toEqual(['admin.add_to_masjid', 'admin.create', 'admin.invite']);
    for (let i = 1; i < 5; i += 1) await create(`Test Admin ${String(i)}`);
    const before = await raw('admin_users').countDocuments({});
    expect(await code(create('Test Admin 5'))).toBe('ADMIN_LIMIT_REACHED');
    expect(await raw('admin_users').countDocuments({})).toBe(before);
    expect(
      await code(
        createAdminForMasjid(h(), fresh(), {
          displayName: 'x',
          uiLocale: 'en',
          masjidId: newId(),
          role: 'owner',
          inviteTokenHash: randomBytes(32),
        }),
      ),
    ).toBe('MASJID_NOT_FOUND');
    expect(await raw('admin_users').countDocuments({})).toBe(before);
  });

  it('needs a fresh step-up, whatever the role: nothing is created without one', async () => {
    const { id } = await masjid();
    const before = await raw('admin_users').countDocuments({});
    const stale = superScope(newId(), new Date(Date.now() - 6 * 60_000));
    for (const scope of [superScope(newId()), stale]) {
      for (const role of ['owner', 'editor', 'member'] as const) {
        const input = {
          displayName: 'x',
          uiLocale: 'en',
          masjidId: id,
          role,
          inviteTokenHash: randomBytes(32),
        } as const;
        expect(await code(createAdminForMasjid(h(), scope, input)), role).toBe('STEP_UP_REQUIRED');
      }
    }
    expect(await raw('admin_users').countDocuments({})).toBe(before);
  });
});

describe('undertaking and settings', () => {
  it('acceptUndertaking: current version only; history kept; audited', async () => {
    const adminId = await createAdmin(h(), fresh(), { displayName: 'Test Admin', uiLocale: 'en' });
    const me = adminScope({ adminId, masjids: [] });
    const current = String((await getSettings(h(), fresh()))['undertaking_version']);
    expect(await code(acceptUndertaking(h(), me, { version: 'old-version' }))).toBe('UNDERTAKING_VERSION_MISMATCH');
    await acceptUndertaking(h(), me, { version: current });
    expect(await raw('admin_users').findOne({ _id: adminId })).toMatchObject({
      undertaking_version: current,
      undertaking_history: [{ version: current }],
    });
    expect(await raw('audit_log').findOne({ action: 'admin.undertaking_accept', actor_id: adminId })).toMatchObject({
      meta: { version: current },
    });
    expect(await code(acceptUndertaking(h(), publicScope(), { version: current }))).toBe('FORBIDDEN');
  });

  it('updateSettings: allow-listed fields, updated_by recorded, audited; non-super refused', async () => {
    const fields = await updateSettings(h(), fresh(), {
      patch: { globalHijriOffset: -1, defaultPushQuota: 6, supportWhatsapp: '+919999999999' },
    });
    expect(fields).toEqual(['global_hijri_offset', 'default_push_quota', 'support_whatsapp']);
    expect(await getSettings(h(), fresh())).toMatchObject({
      global_hijri_offset: -1,
      default_push_quota: 6,
      support_whatsapp: '+919999999999',
      updated_by: SUPER_ID,
    });
    await updateSettings(h(), fresh(), { patch: { supportWhatsapp: null } });
    expect(await getSettings(h(), fresh())).not.toHaveProperty('support_whatsapp');
    expect(
      await code(
        updateSettings(h(), adminScope({ adminId: newId(), masjids: [] }), { patch: { defaultPushQuota: 1 } }),
      ),
    ).toBe('FORBIDDEN');
    expect(await code(updateSettings(h(), fresh(), { patch: {} }))).toBe('NOTHING_TO_UPDATE');
    const audited = await raw('audit_log')
      .find({ action: 'settings.update', actor_id: SUPER_ID })
      .sort({ _id: 1 })
      .toArray();
    expect(audited.map((a) => a['meta'])).toEqual([
      { fields: ['global_hijri_offset', 'default_push_quota', 'support_whatsapp'] },
      { fields: ['support_whatsapp'] },
    ]);
    for (const entry of audited) expect(entry).toMatchObject({ target_type: 'settings', target_id: 'global' });
  });
});

describe('the support number is ★ (everybody reads it on Login)', () => {
  const NOW = new Date('2026-12-26T06:00:00Z');
  const notFresh = [
    ['none', undefined],
    ['one from 5 minutes and a second ago', new Date(NOW.getTime() - 301_000)],
    ['one from the future', new Date(NOW.getTime() + 1_000)],
  ] as const;

  it.each(notFresh)('refuses a new number with this step-up: %s; nothing is written', async (_name, at) => {
    const before = await getSettings(h(), fresh());
    const patch = { supportWhatsapp: '+919876500001', defaultPushQuota: 3 };
    expect(await code(updateSettings(h(), superScope(SUPER_ID, at), { patch, now: NOW }))).toBe('STEP_UP_REQUIRED');
    expect(await getSettings(h(), fresh())).toEqual(before);
  });

  it('takes it with a fresh one; removing it needs none', async () => {
    const scope = superScope(SUPER_ID, new Date(NOW.getTime() - 299_000));
    await updateSettings(h(), scope, { patch: { supportWhatsapp: '+919876500001' }, now: NOW });
    expect(await getSettings(h(), fresh())).toMatchObject({ support_whatsapp: '+919876500001' });
    await updateSettings(h(), superScope(SUPER_ID), { patch: { supportWhatsapp: null }, now: NOW });
    expect(await getSettings(h(), fresh())).not.toHaveProperty('support_whatsapp');
  });
});

describe('the grievance officer and the legal versions are ★ (everybody is sent to them or asked to accept them)', () => {
  const NOW = new Date('2026-12-26T06:00:00Z');
  const changes = [
    [
      'grievance_officer',
      {
        grievanceOfficer: {
          name: 'Test Officer',
          email: 'officer@example.invalid',
          address: 'Test Address',
          city: 'Test City',
        },
      },
    ],
    ['undertaking_version', { undertakingVersion: 'test-2' }],
    ['privacy_version', { privacyVersion: 'test-2' }],
    ['terms_version', { termsVersion: 'test-2' }],
  ] as const;

  it.each(changes)(
    '%s: refused without a fresh step-up and nothing is written; taken with one',
    async (field, change) => {
      const before = await getSettings(h(), fresh());
      const patch = { ...change, defaultPushQuota: 3 };
      for (const at of [undefined, new Date(NOW.getTime() - 301_000), new Date(NOW.getTime() + 1_000)]) {
        expect(await code(updateSettings(h(), superScope(SUPER_ID, at), { patch, now: NOW }))).toBe('STEP_UP_REQUIRED');
      }
      expect(await getSettings(h(), fresh())).toEqual(before);
      try {
        const scope = superScope(SUPER_ID, new Date(NOW.getTime() - 299_000));
        expect(await updateSettings(h(), scope, { patch: change, now: NOW })).toEqual([field]);
        expect((await getSettings(h(), fresh()))[field]).toEqual(Object.values(change)[0]);
      } finally {
        await raw('app_settings').updateOne({ _id: 'global' as never }, { $set: { [field]: before[field] } });
      }
    },
  );
});

describe('read repositories', () => {
  it('listMasjids: search (literal, case-insensitive), status filter, stable cursor pages', async () => {
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push((await masjid(`Searchable Masjid ${String(i)}`, 'Warangal')).id);
    // Three of them in the same millisecond, over a page's end: the id decides.
    await raw('masjids').updateMany({ _id: { $in: ids.slice(1, 4) } }, { $set: { created_at: new Date() } });
    const first = await listMasjids(h(), fresh(), { q: 'searchable', limit: 2 });
    expect(first.rows).toHaveLength(2);
    const second = await listMasjids(h(), fresh(), {
      q: 'SEARCHABLE',
      limit: 2,
      ...(first.next ? { cursor: first.next } : {}),
    });
    const third = await listMasjids(h(), fresh(), {
      q: 'searchable',
      limit: 2,
      ...(second.next ? { cursor: second.next } : {}),
    });
    const seen = [...first.rows, ...second.rows, ...third.rows].map((r) => r.id.toHexString());
    expect(new Set(seen).size).toBe(5);
    expect(third.next).toBeUndefined();
    expect((await listMasjids(h(), fresh(), { q: 'Searchable.*' })).rows).toHaveLength(0); // regex is literal
    expect((await listMasjids(h(), fresh(), { q: 'warangal', status: 'active' })).rows).toHaveLength(0);
    const noId = Buffer.from(JSON.stringify([new Date().toISOString(), 'x'])).toString('base64url');
    for (const cursor of ['not-a-cursor', noId]) {
      await expect(listMasjids(h(), fresh(), { cursor })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    }
    expect(await code(listMasjids(h(), adminScope({ adminId: newId(), masjids: [] }), {}))).toBe('FORBIDDEN');
  });

  it('getMasjidDetail: admins with role/status and phone presence, never the phone itself', async () => {
    const { id } = await masjid();
    const adminId = await createAdmin(h(), fresh(), {
      displayName: 'Test Admin',
      uiLocale: 'te',
      phoneEnc: PHONE_ENC,
    });
    await addAdminToMasjid(h(), fresh(), { masjidId: id, adminId, role: 'owner' });
    const detail = await getMasjidDetail(h(), fresh(), id);
    expect(detail?.admins).toEqual([
      expect.objectContaining({
        displayName: 'Test Admin',
        role: 'owner',
        status: 'invited',
        uiLocale: 'te',
        hasPhone: true,
      }),
    ]);
    expect(JSON.stringify(detail)).not.toContain(PHONE_ENC);
    expect(await getMasjidDetail(h(), fresh(), newId())).toBeNull();
  });

  it('listAudit refuses an actor_type outside the enum instead of relabelling it (drift is loud)', async () => {
    const id = (await masjid('Test Masjid Drift', 'Nizamabad')).id;
    await t()
      .db.collection('audit_log')
      .insertOne(
        { _id: new ObjectId(), at: new Date(), actor_type: 'robot', action: 'masjid.update', masjid_id: id },
        { bypassDocumentValidation: true },
      );
    await expect(listAudit(h(), fresh(), { masjidId: id, limit: 5 })).rejects.toThrow(/schema drift/);
  });

  it('listAudit: filters and cursor pages; dashboard counts pending masjids', async () => {
    const { id } = await masjid('Audit Masjid');
    await updateMasjid(h(), fresh(), { masjidId: id, patch: { area: 'A1' } });
    await updateMasjid(h(), fresh(), { masjidId: id, patch: { area: 'A2' } });
    const page1 = await listAudit(h(), fresh(), { masjidId: id, limit: 2 });
    expect(page1.rows.map((r) => r.action)).toEqual(['masjid.update', 'masjid.update']);
    const page2 = await listAudit(h(), fresh(), {
      masjidId: id,
      limit: 2,
      ...(page1.next ? { cursor: page1.next } : {}),
    });
    expect(page2.rows.map((r) => r.action)).toEqual(['masjid.create']);
    expect((await listAudit(h(), fresh(), { action: 'masjid.update', masjidId: id })).rows).toHaveLength(2);
    expect((await listAudit(h(), fresh(), { masjidId: id, to: new Date(0) })).rows).toHaveLength(0);
    const dashboard = await getDashboard(h(), fresh());
    expect(dashboard.counts.pending).toBeGreaterThanOrEqual(1);
    expect(dashboard.pending.length).toBeGreaterThanOrEqual(1);
  });

  it('dashboard: passkeys revoked as possible clones in the last 30 days (04 §3), nothing else counted', async () => {
    const now = new Date('2026-10-20T12:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    const before = (await getDashboard(h(), fresh(), { now })).passkeyAlerts;
    const entry = (at: Date, reason: string, action = 'credential.revoke') => ({
      _id: new ObjectId(),
      at,
      actor_type: 'system',
      action,
      target_type: 'admin',
      target_id: 'x',
      meta: { reason, credential: 'abcdefghijklmnop' },
    });
    await t()
      .db.collection('audit_log')
      .insertMany([
        entry(new Date(now.getTime() - day), 'counter_regression'),
        entry(new Date(now.getTime() - 29 * day), 'counter_regression'),
        entry(new Date(now.getTime() - 31 * day), 'counter_regression'), // too old
        entry(new Date(now.getTime() - day), 'revoked_by_super'), // a deliberate revocation, not an alert
        entry(new Date(now.getTime() - day), 'counter_regression', 'session.revoke'),
      ]);
    expect((await getDashboard(h(), fresh(), { now })).passkeyAlerts).toBe(before + 2);
  });

  it('dashboard: counts active donation campaigns that followers can see (T5.6)', async () => {
    const before = (await getDashboard(h(), fresh())).activeCampaigns;
    const { id } = await masjid('Campaign Count Masjid');
    const now = new Date();
    const campaign = (
      campaignStatus: 'active' | 'completed' | 'closed',
      overrides: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      _id: newId(),
      public_id: `cc${newId().toHexString().slice(0, 10)}`,
      masjid_id: id,
      type: 'campaign',
      status: 'published',
      audience: 'everyone',
      title: 'Test count drive',
      is_important: false,
      notify: false,
      masjid_visible: true,
      published_at: now,
      published_version: Long.fromNumber(1),
      created_by: newId(),
      created_at: now,
      updated_at: now,
      campaign: {
        purpose: 'other',
        target_paise: Long.fromNumber(100_000),
        received_paise: Long.fromNumber(0),
        starts_on: '2026-11-01',
        status: campaignStatus,
        payment_profile_id: newId(),
      },
      ...overrides,
    });
    await t()
      .db.collection('items')
      .insertMany([
        campaign('active'),
        campaign('active'),
        campaign('completed'), // not running any more
        campaign('closed'),
        campaign('active', { status: 'deleted' }), // taken down by the masjid
        campaign('active', { masjid_visible: false }), // its masjid is not shown
      ]);
    expect((await getDashboard(h(), fresh())).activeCampaigns).toBe(before + 2);
  });
});
