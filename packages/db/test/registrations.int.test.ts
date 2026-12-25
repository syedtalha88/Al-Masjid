// Demo plan D5e (DECISIONS #199 / #201) — masjid self-registration state as the real `mc_admin` user (api-admin): a
// request is stored from the public scope (one open request per proved address, no address that already signs an admin
// in, a capped queue); the Super Admin lists it without phone or address, reveals the phone only as an audited ★
// action, approves (one transaction: pending masjid + active owner admin with the proved address) or rejects. Wrong
// scopes and decided requests are refused. Addresses and phones here are fake hashes / ciphertexts.
import { randomBytes } from 'node:crypto';

import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, publicScope, superScope } from '../src/scope.ts';
import {
  approveRegistration,
  countOpenRegistrations,
  findEmailSignIn,
  getRegistration,
  listRegistrations,
  MAX_OPEN_REGISTRATIONS,
  type NewRegistration,
  readRegistrationPhone,
  rejectRegistration,
  submitRegistration,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

const NOW = new Date('2026-12-17T06:30:00Z');
const EMAIL_CIPHER = 'v1:k1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBB';
const PHONE_CIPHER = 'v1:k1:CCCCCCCCCCCCCCCC:DDDDDDDDDDDDDDDDDDDDDDDD';

let test: TestDatabase | undefined;
let asAdmin: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const superId = newId();
const stepped = () => superScope(superId, NOW);
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const h = (): DbHandle => {
  if (!asAdmin) throw new Error('no mc_admin handle');
  return asAdmin.handle;
};
type Raw = { _id: UUID } & Record<string, unknown>;
const raw = (name: string) => t().db.collection<Raw>(name);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};

const request = (overrides: Partial<NewRegistration> = {}): NewRegistration => ({
  emailHash: randomBytes(32),
  emailEnc: EMAIL_CIPHER,
  phoneEnc: PHONE_CIPHER,
  masjidName: 'Test Masjid North',
  area: 'Old Town',
  city: 'Test City',
  state: 'Telangana',
  address: '1 Test Road',
  mapUrl: 'https://maps.app.goo.gl/TestPlace1',
  applicantName: 'Test Applicant',
  applicantRole: 'mutawalli',
  uiLocale: 'te',
  note: 'Placeholder note',
  now: NOW,
  ...overrides,
});
const masjidInput = {
  name: 'Test Masjid North',
  area: 'Old Town',
  city: 'Test City',
  state: 'Telangana',
  address: '1 Test Road',
  lat: 17.385,
  lng: 78.4867,
};

beforeAll(async () => {
  test = await createTestDatabase('registrations');
  await runMigrations(t().db, MIGRATIONS);
  asAdmin = await processUserHandle(t(), 'mc_admin');
});

afterAll(async () => {
  await asAdmin?.dispose();
  await test?.dispose();
});

describe('submitRegistration (public scope)', () => {
  it('stores an open request; one open request per address; a taken address and other scopes are refused', async () => {
    const input = request();
    const id = await submitRegistration(h(), publicScope(), input);
    expect(await raw('masjid_registrations').findOne({ _id: id })).toMatchObject({
      status: 'open',
      masjid_name: 'Test Masjid North',
      phone_enc: PHONE_CIPHER,
      email_enc: EMAIL_CIPHER,
      applicant_role: 'mutawalli',
      ui_locale: 'te',
    });
    expect(await code(submitRegistration(h(), publicScope(), { ...input, masjidName: 'Again' }))).toBe(
      'REGISTRATION_OPEN',
    );

    const takenHash = randomBytes(32);
    await raw('admin_users').insertOne({
      _id: newId(),
      display_name: 'Existing Admin',
      role: 'masjid_admin',
      status: 'active',
      email_hash: takenHash,
      ui_locale: 'en',
      user_handle: randomBytes(32),
      undertaking_history: [],
      created_at: NOW,
      updated_at: NOW,
    });
    expect(await code(submitRegistration(h(), publicScope(), request({ emailHash: takenHash })))).toBe('EMAIL_TAKEN');
    expect(await code(submitRegistration(h(), stepped(), request()))).toBe('FORBIDDEN');
    expect(await code(submitRegistration(h(), adminScope({ adminId: newId(), masjids: [] }), request()))).toBe(
      'FORBIDDEN',
    );
  });

  it('a map link must be an https Google Maps / OpenStreetMap link (the validator)', async () => {
    await expect(
      submitRegistration(h(), publicScope(), request({ mapUrl: 'https://evil.example/maps' })),
    ).rejects.toThrow();
    await expect(
      submitRegistration(h(), publicScope(), request({ mapUrl: 'http://maps.google.com/?q=1,2' })),
    ).rejects.toThrow();
    const ok = await submitRegistration(
      h(),
      publicScope(),
      request({ mapUrl: 'https://www.google.com/maps?q=17.38,78.48' }),
    );
    expect(ok).toBeDefined();
  });
});

describe('the Super Admin queue', () => {
  it('lists and counts open requests without phone or address; the phone is a ★ audited reveal', async () => {
    const id = await submitRegistration(h(), publicScope(), request({ masjidName: 'Queue Masjid' }));
    const rows = await listRegistrations(h(), superScope(superId), 'open');
    const row = rows.find((r) => r.id === id.toHexString());
    expect(row).toMatchObject({ masjidName: 'Queue Masjid', applicantRole: 'mutawalli', status: 'open' });
    expect(JSON.stringify(rows)).not.toContain(PHONE_CIPHER);
    expect(JSON.stringify(rows)).not.toContain(EMAIL_CIPHER);
    expect(await countOpenRegistrations(h(), superScope(superId))).toBeGreaterThanOrEqual(1);

    const detail = await getRegistration(h(), superScope(superId), id);
    expect(detail).toMatchObject({
      address: '1 Test Road',
      mapUrl: 'https://maps.app.goo.gl/TestPlace1',
      uiLocale: 'te',
    });
    expect(JSON.stringify(detail)).not.toContain('v1:');

    expect(await code(readRegistrationPhone(h(), superScope(superId), { id, now: NOW }))).toBe('STEP_UP_REQUIRED');
    expect(await readRegistrationPhone(h(), stepped(), { id, now: NOW })).toBe(PHONE_CIPHER);
    expect(
      await raw('audit_log').findOne({ action: 'registration.phone_view', target_id: id.toHexString() }),
    ).toMatchObject({ actor_type: 'super_admin' });
    expect(await code(listRegistrations(h(), publicScope(), 'open'))).toBe('FORBIDDEN');
    expect(await code(getRegistration(h(), superScope(superId), newId()))).toBe('REGISTRATION_NOT_FOUND');
  });

  it('the queue is capped', async () => {
    const open = await raw('masjid_registrations').countDocuments({ status: 'open' });
    const filler = Array.from({ length: MAX_OPEN_REGISTRATIONS - open }, () => ({
      _id: newId(),
      status: 'open',
      masjid_name: 'Filler',
      area: '',
      city: 'Test City',
      state: 'Telangana',
      address: '',
      applicant_name: 'Filler',
      applicant_role: 'other',
      phone_enc: PHONE_CIPHER,
      email_enc: EMAIL_CIPHER,
      email_hash: randomBytes(32),
      ui_locale: 'en',
      created_at: NOW,
    }));
    if (filler.length > 0) await raw('masjid_registrations').insertMany(filler);
    expect(await code(submitRegistration(h(), publicScope(), request()))).toBe('REGISTRATIONS_FULL');
    await raw('masjid_registrations').deleteMany({ masjid_name: 'Filler' });
  });
});

describe('decisions (★)', () => {
  it('approve: one transaction makes a pending masjid and its active owner admin with the proved address', async () => {
    const emailHash = randomBytes(32);
    const id = await submitRegistration(h(), publicScope(), request({ emailHash }));
    expect(await code(approveRegistration(h(), superScope(superId), { id, masjid: masjidInput, now: NOW }))).toBe(
      'STEP_UP_REQUIRED',
    );
    // The applicant wrote these texts: a UPI ID in one is refused, and nothing is made (DECISIONS #160).
    for (const bad of [{ name: 'Pay other.person@okexample' }, { address: 'Test, pay other.person @ybl' }]) {
      const masjid = { ...masjidInput, ...bad };
      expect(await code(approveRegistration(h(), stepped(), { id, masjid, now: NOW }))).toBe('PAYMENT_DETAILS_IN_TEXT');
    }
    expect(await raw('masjid_registrations').findOne({ _id: id })).toMatchObject({ status: 'open' });
    const done = await approveRegistration(h(), stepped(), { id, masjid: masjidInput, now: NOW, requestId: 'req-1' });
    expect(done).toMatchObject({ emailEnc: EMAIL_CIPHER, applicantName: 'Test Applicant', uiLocale: 'te' });

    expect(await raw('masjids').findOne({ _id: done.masjidId })).toMatchObject({
      status: 'pending',
      admin_count: 1,
      follow_code: done.followCode,
    });
    expect(await raw('admin_users').findOne({ _id: done.adminId })).toMatchObject({
      display_name: 'Test Applicant',
      role: 'masjid_admin',
      status: 'active',
      phone_enc: PHONE_CIPHER,
      email_enc: EMAIL_CIPHER,
      ui_locale: 'te',
    });
    expect(await raw('masjid_admins').findOne({ masjid_id: done.masjidId, admin_id: done.adminId })).toMatchObject({
      role: 'owner',
      added_by: superId,
    });
    expect(await raw('masjid_registrations').findOne({ _id: id })).toMatchObject({
      status: 'approved',
      decided_by: superId,
      masjid_id: done.masjidId,
      admin_id: done.adminId,
    });
    for (const action of ['masjid.create', 'registration.approve']) {
      expect(await raw('audit_log').findOne({ action, request_id: 'req-1' })).not.toBeNull();
    }
    // The new admin logs in with an e-mail code like any other.
    expect((await findEmailSignIn(h(), publicScope(), emailHash))?.adminId).toEqual(done.adminId);
    // Decided once only.
    expect(await code(approveRegistration(h(), stepped(), { id, masjid: masjidInput, now: NOW }))).toBe(
      'REGISTRATION_NOT_FOUND',
    );
    expect(await code(rejectRegistration(h(), stepped(), { id, now: NOW }))).toBe('REGISTRATION_NOT_FOUND');
  });

  it('approve refuses an address that signs another admin in since; nothing is created', async () => {
    const emailHash = randomBytes(32);
    const id = await submitRegistration(h(), publicScope(), request({ emailHash, masjidName: 'Late Taken' }));
    await raw('admin_users').insertOne({
      _id: newId(),
      display_name: 'Faster Admin',
      role: 'masjid_admin',
      status: 'active',
      email_hash: emailHash,
      ui_locale: 'en',
      user_handle: randomBytes(32),
      undertaking_history: [],
      created_at: NOW,
      updated_at: NOW,
    });
    const masjidsBefore = await raw('masjids').countDocuments();
    expect(
      await code(approveRegistration(h(), stepped(), { id, masjid: { ...masjidInput, name: 'Late Taken' }, now: NOW })),
    ).toBe('EMAIL_TAKEN');
    expect(await raw('masjids').countDocuments()).toBe(masjidsBefore);
    expect(await raw('masjid_registrations').findOne({ _id: id })).toMatchObject({ status: 'open' });
  });

  it('reject: with a reason, audited; a new request from the same address is allowed afterwards', async () => {
    const emailHash = randomBytes(32);
    const id = await submitRegistration(h(), publicScope(), request({ emailHash }));
    expect(await code(rejectRegistration(h(), superScope(superId), { id, now: NOW }))).toBe('STEP_UP_REQUIRED');
    const decision = await rejectRegistration(h(), stepped(), { id, reason: 'Placeholder reason', now: NOW });
    expect(decision).toMatchObject({ emailEnc: EMAIL_CIPHER, masjidName: 'Test Masjid North' });
    expect(await raw('masjid_registrations').findOne({ _id: id })).toMatchObject({
      status: 'rejected',
      reject_reason: 'Placeholder reason',
      decided_by: superId,
    });
    expect(
      await raw('audit_log').findOne({ action: 'registration.reject', target_id: id.toHexString() }),
    ).not.toBeNull();
    expect(await getRegistration(h(), superScope(superId), id)).toMatchObject({ rejectReason: 'Placeholder reason' });
    await expect(submitRegistration(h(), publicScope(), request({ emailHash }))).resolves.toBeDefined();
  });
});
