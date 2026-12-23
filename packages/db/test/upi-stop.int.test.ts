// F82 (DECISIONS #233) — "Stop showing this UPI ID" as the real `mc_admin` / `mc_system` / `mc_public` users: the Super
// Admin, with a fresh step-up and a reason, switches off a masjid's live UPI details or a needy person's UPI ID. It
// leaves every public view in the same transaction, without a worker run; an approved change waiting out its hold needs
// a new approval; the change-lock is untouched; nobody in the masjid can lift it. Fake UPI IDs only.
import { randomBytes } from 'node:crypto';

import { type Long, UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { PolicyDeniedError } from '../src/policy.ts';
import {
  countPublicBeneficiaries,
  getAdminPayment,
  getMasjidBundle,
  getMasjidUpi,
  listBeneficiariesForAdmin,
  listOpenPayments,
  listPublicBeneficiaries,
} from '../src/repos/index.ts';
import { adminScope, type Scope, superScope, systemScope } from '../src/scope.ts';
import { scoped } from '../src/scoped.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import {
  activateDuePaymentProfiles,
  allowBeneficiaryUpi,
  approvePaymentChange,
  type BeneficiaryInput,
  createAdminForMasjid,
  createBeneficiary,
  endBeneficiary,
  rejectPaymentChange,
  requestPaymentChange,
  restoreBeneficiaryUpi,
  restorePaymentProfile,
  setBeneficiaryReceived,
  stopBeneficiaryUpi,
  stopPaymentProfile,
  updateBeneficiary,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText, newId, parseId } from '../src/values.ts';

const NOW = new Date('2026-11-10T06:30:00Z');
const TODAY = '2026-11-10';
const HOLD = 1440;
const MINUTE = 60_000;
const DAY = HOLD * MINUTE;
const ALPHA = seedId('masjid-alpha');
const BETA = seedId('masjid-beta');
const GAMMA = seedId('masjid-gamma');

let test: TestDatabase | undefined;
const handles: Partial<Record<'admin' | 'public' | 'system', Awaited<ReturnType<typeof processUserHandle>>>> = {};
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const as = (user: 'admin' | 'public' | 'system'): DbHandle => {
  const entry = handles[user];
  if (!entry) throw new Error(`no ${user} handle`);
  return entry.handle;
};
const raw = (name: string) => t().db.collection<{ _id: UUID } & Record<string, unknown>>(name);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    if (error instanceof PolicyDeniedError) return 'POLICY_DENIED';
    throw error;
  }
};
const idOf = (text: string) => {
  const id = parseId(text);
  if (!id) throw new Error(`not an id: ${text}`);
  return id;
};
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const SUPER = newId();
const fresh = (now = NOW) => superScope(SUPER, new Date(now.getTime() - MINUTE));
const owners = new Map<string, Extract<Scope, { kind: 'admin' }>>();
const ownerOf = (masjid: UUID) => {
  const owner = owners.get(idText(masjid));
  if (!owner) throw new Error('no owner');
  return owner;
};
const version = async (id: UUID) =>
  ((await raw('masjids').findOne({ _id: id }, { promoteLongs: false }))?.['content_version'] as Long).toNumber(); // int64
const profile = (id: UUID) => raw('payment_profiles').findOne({ _id: id });
const person = (id: UUID) => raw('beneficiaries').findOne({ _id: id });
const audits = (action: string, id: UUID) =>
  raw('audit_log')
    .find({ action, target_id: idText(id) })
    .toArray();

const request = async (masjid: UUID, vpa: string, now = NOW) =>
  idOf(
    (
      await requestPaymentChange(as('admin'), ownerOf(masjid), {
        masjidId: masjid,
        vpa,
        payeeName: 'Test Masjid Committee',
        now,
      })
    ).id,
  );
const approve = (profileId: UUID, now = NOW) =>
  approvePaymentChange(as('admin'), fresh(now), { profileId, holdMinutes: HOLD, now });
const run = (now: Date) => activateDuePaymentProfiles(as('system'), systemScope(), { now });
const stop = (profileId: UUID, now = NOW, reason = 'The committee reported a wrong account') =>
  stopPaymentProfile(as('admin'), fresh(now), { profileId, reason, now, requestId: 'req-stop-1' });
const restore = (profileId: UUID, now = NOW) =>
  restorePaymentProfile(as('admin'), fresh(now), { profileId, now, requestId: 'req-restore-1' });
/** What a donor gets for the masjid's own UPI ID. */
const shown = async (masjid: UUID) => {
  const bundle = await getMasjidBundle(as('public'), masjid, TODAY);
  return bundle?.status === 'active' ? (bundle.payment?.vpa ?? null) : 'not public';
};
/** Requests, approves and activates details. The hold ends one day after `now`. */
const makeLive = async (masjid: UUID, vpa: string, now: Date) => {
  const id = await request(masjid, vpa, now);
  await approve(id, now);
  await run(new Date(now.getTime() + DAY));
  expect((await profile(id))?.['status']).toBe('active');
  return id;
};

const input = (over: Partial<BeneficiaryInput> = {}): BeneficiaryInput => ({
  displayName: 'Test Person',
  category: 'widow',
  reason: 'Placeholder reason for a test',
  reasonLocale: 'en',
  vpa: 'person.one@okexample',
  payeeName: 'Test Payee',
  capPaise: 100_000,
  zakatEligible: false,
  consentConfirmed: true,
  ...over,
});
const addPerson = async (masjid: UUID, over: Partial<BeneficiaryInput> = {}) =>
  idOf((await createBeneficiary(as('admin'), ownerOf(masjid), { masjidId: masjid, person: input(over), now: NOW })).id);
const save = (masjid: UUID, id: UUID, over: Partial<BeneficiaryInput> = {}) =>
  updateBeneficiary(as('admin'), ownerOf(masjid), { masjidId: masjid, id, person: input(over), now: NOW });
/** `shownVpa`: what the Super Admin saw; by default what is stored now. */
const stopPerson = async (id: UUID, reason = 'A donor reported this UPI ID', shownVpa?: string) => {
  const stored: unknown = (await person(id))?.['vpa'];
  const seen = shownVpa ?? (typeof stored === 'string' ? stored : 'unknown.person@okexample');
  return stopBeneficiaryUpi(as('admin'), fresh(), { id, shownVpa: seen, reason, now: NOW, requestId: 'req-stop-2' });
};
const restorePerson = (id: UUID, expectedVpa: string) =>
  restoreBeneficiaryUpi(as('admin'), fresh(), { id, expectedVpa, now: NOW });
const publicVpas = async (masjid: UUID) => (await listPublicBeneficiaries(as('public'), masjid)).map((row) => row.vpa);

beforeAll(async () => {
  test = await createTestDatabase('upi-stop');
  await runMigrations(t().db, MIGRATIONS);
  handles.admin = await processUserHandle(t(), 'mc_admin');
  handles.public = await processUserHandle(t(), 'mc_public');
  handles.system = await processUserHandle(t(), 'mc_system');
  await writeDevSeed(as('system'), systemScope(), buildDevSeed({ now: NOW, today: TODAY }));
  await raw('beneficiaries').deleteMany({});
  for (const masjid of [ALPHA, BETA, GAMMA]) {
    const { adminId } = await createAdminForMasjid(as('admin'), superScope(SUPER), {
      displayName: 'Test owner',
      uiLocale: 'en',
      masjidId: masjid,
      role: 'owner',
      inviteTokenHash: randomBytes(32),
      now: NOW,
    });
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'active' } });
    owners.set(idText(masjid), adminScope({ adminId, masjids: [{ id: masjid, role: 'owner' }] }));
  }
});

afterAll(async () => {
  for (const entry of Object.values(handles)) await entry.dispose();
  await test?.dispose();
});

describe("a masjid's UPI ID", () => {
  it('only the Super Admin with a fresh step-up and a reason; only the details that are live', async () => {
    const live = await makeLive(ALPHA, 'alpha.first@okbank', at(0));
    const call = (scope: Scope, reason = 'Wrong account') =>
      code(stopPaymentProfile(as('admin'), scope, { profileId: live, reason, now: NOW }));
    expect(await call(ownerOf(ALPHA))).toBe('FORBIDDEN');
    expect(await call(systemScope())).toBe('FORBIDDEN');
    expect(await call(superScope(SUPER))).toBe('STEP_UP_REQUIRED');
    expect(await call(superScope(SUPER, new Date(NOW.getTime() - 6 * MINUTE)))).toBe('STEP_UP_REQUIRED');
    expect(await call(fresh(), '  ')).toBe('PAYMENT_INVALID');
    expect(await call(fresh(), 'x'.repeat(301))).toBe('PAYMENT_INVALID');
    expect(await call(fresh(), 'Use other.person@okbank instead')).toBe('PAYMENT_DETAILS_IN_TEXT');
    expect(await code(stop(newId()))).toBe('PAYMENT_NOT_FOUND');
    // Already shown, never switched off: nothing to do and nothing to tell.
    expect(await restore(live)).toMatchObject({ changed: false, switchId: null });
    expect(await audits('payment.restore', live)).toHaveLength(0);
    expect(await shown(ALPHA)).toBe('alpha.first@okbank');

    const restoreAs = (scope: Scope) => code(restorePaymentProfile(as('admin'), scope, { profileId: live, now: NOW }));
    expect(await restoreAs(ownerOf(ALPHA))).toBe('FORBIDDEN');
    expect(await restoreAs(superScope(SUPER))).toBe('STEP_UP_REQUIRED');
  });

  it('leaves every public view at once, bumps the version, is audited without the UPI ID, and can be shown again', async () => {
    const live = (await raw('payment_profiles').findOne({ masjid_id: ALPHA, status: 'active' }))?._id ?? newId();
    const before = await version(ALPHA);
    const result = await stop(live);
    expect(result).toEqual({
      masjidId: ALPHA,
      ownerIds: [ownerOf(ALPHA).adminId],
      changed: true,
      switchId: expect.stringMatching(/^[0-9a-f]{24}$/) as string,
    });
    expect(await shown(ALPHA)).toBeNull(); // no worker run in between
    expect(await version(ALPHA)).toBe(before + 1);
    const db = await as('public').db();
    expect(await db.collection('v_pub_payment_profiles').countDocuments({ masjid_id: ALPHA })).toBe(0);
    expect(await profile(live)).toMatchObject({ status: 'stopped', stopped_at: NOW, stopped_by: SUPER });
    const [entry] = await audits('payment.stop', live);
    expect(entry).toMatchObject({
      actor_id: SUPER,
      masjid_id: ALPHA,
      request_id: 'req-stop-1',
      meta: { reason: 'The committee reported a wrong account' },
    });
    expect(JSON.stringify(entry)).not.toMatch(/okbank|Committee\b/);
    // The masjid sees what happened and why; the Super Admin sees the same row.
    expect(await getAdminPayment(as('admin'), ownerOf(ALPHA), ALPHA)).toMatchObject({
      active: null,
      stopped: { vpa: 'alpha.first@okbank', reason: 'The committee reported a wrong account' },
    });
    expect((await getMasjidUpi(as('admin'), fresh(), ALPHA)).payment).toMatchObject({
      id: idText(live),
      vpa: 'alpha.first@okbank',
      stopped: { reason: 'The committee reported a wrong account' },
    });
    // Again: nothing is written twice.
    expect(await stop(live, NOW, 'Another reason')).toMatchObject({ changed: false, switchId: result.switchId });
    expect(await version(ALPHA)).toBe(before + 1);
    expect(await audits('payment.stop', live)).toHaveLength(1);

    expect(await restore(live)).toMatchObject({ changed: true });
    expect(await shown(ALPHA)).toBe('alpha.first@okbank');
    expect(await version(ALPHA)).toBe(before + 2);
    expect(await profile(live)).not.toHaveProperty('stop_reason');
    expect(await audits('payment.restore', live)).toHaveLength(1);
  });

  it('works for a suspended masjid: lifting the suspension does not bring the UPI ID back', async () => {
    const live = (await raw('payment_profiles').findOne({ masjid_id: ALPHA, status: 'active' }))?._id ?? newId();
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { status: 'suspended' } });
    expect(await code(stop(live))).toBe('ok');
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { status: 'active' } });
    expect(await shown(ALPHA)).toBeNull();
  });

  it('the masjid cannot lift it; a new approved change does, after the full hold', async () => {
    const old = (await raw('payment_profiles').findOne({ masjid_id: ALPHA, status: 'stopped' }))?._id ?? newId();
    expect(
      await code(
        scoped({ scope: ownerOf(ALPHA), db: t().db }, 'payment_profiles').updateOne(
          { _id: old },
          { $set: { status: 'active' } },
        ),
      ),
    ).toBe('POLICY_DENIED');
    // The same ID may be asked for again — it takes the whole way (the live details are not "unchanged").
    const next = await request(ALPHA, 'alpha.first@okbank', at(2));
    expect(await shown(ALPHA)).toBeNull();
    await approve(next, at(2));
    expect((await run(new Date(at(3).getTime() - MINUTE))).activated).toEqual([]);
    expect(await shown(ALPHA)).toBeNull();
    expect((await run(at(3))).activated).toHaveLength(1);
    expect(await shown(ALPHA)).toBe('alpha.first@okbank');
    expect((await profile(old))?.['status']).toBe('superseded');
    // The replaced one can be neither shown again nor stopped; it stays in the history as switched off.
    expect(await code(restore(old, at(3)))).toBe('PAYMENT_NOT_STOPPED');
    expect(await code(stop(old, at(3)))).toBe('PAYMENT_NOT_LIVE');
    expect(await shown(ALPHA)).toBe('alpha.first@okbank');
    const pending = await request(ALPHA, 'alpha.third@okbank', at(4));
    const row = (await listOpenPayments(as('admin'), fresh())).requests.find((entry) => entry.id === idText(pending));
    expect(row?.history.map((entry) => entry.status)).toContain('stopped');
    await rejectPaymentChange(as('admin'), fresh(at(4)), { profileId: pending, reason: 'Test', now: at(4) });
  });

  it('a pending or refused request cannot be stopped or shown', async () => {
    const pending = await request(GAMMA, 'gamma.pending@okbank');
    expect(await code(stop(pending))).toBe('PAYMENT_NOT_LIVE');
    expect(await code(restore(pending))).toBe('PAYMENT_NOT_STOPPED');
    expect((await profile(pending))?.['status']).toBe('pending');
    await rejectPaymentChange(as('admin'), fresh(), { profileId: pending, reason: 'Test', now: NOW });
  });
});

describe('a switch-off while an approved change waits out its hold', () => {
  it('the approved change goes back to pending and never goes live on the old approval', async () => {
    const live = await makeLive(BETA, 'beta.first@okbank', at(0));
    const next = await request(BETA, 'beta.second@okbank', at(2));
    await approve(next, at(2));
    await stop(live, at(2));
    const doc = await profile(next);
    expect(doc).toMatchObject({ status: 'pending', open: true });
    for (const field of ['effective_at', 'reviewed_at', 'reviewed_by']) expect(doc).not.toHaveProperty(field);
    expect((await audits('payment.stop', live))[0]).toMatchObject({ meta: { request_back_to_pending: true } });
    expect(await run(at(10))).toEqual({ activated: [], heldBack: [], stopped: [] });
    expect(await shown(BETA)).toBeNull();
    // Nothing is lost: approved again, it goes live after a new full hold.
    await approve(next, at(10));
    expect((await run(new Date(at(11).getTime() - MINUTE))).activated).toEqual([]);
    expect((await run(at(11))).activated).toHaveLength(1);
    expect(await shown(BETA)).toBe('beta.second@okbank');
  });

  it('racing the activation: either the stop holds, or the newer approved details are live — never the stopped ones', async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round += 1) {
      const day = 20 + round * 4;
      const live = (await raw('payment_profiles').findOne({ masjid_id: BETA, status: 'active' }))?._id ?? newId();
      const oldVpa = await shown(BETA);
      const next = await request(BETA, `beta.race${String(round)}@okbank`, at(day));
      await approve(next, at(day));
      const [stopped] = await Promise.all([code(stop(live, at(day + 1))), run(at(day + 1))]);
      outcomes.add(stopped);
      expect(['ok', 'PAYMENT_NOT_LIVE']).toContain(stopped);
      expect(await shown(BETA)).not.toBe(oldVpa);
      if (stopped === 'ok') {
        expect(await shown(BETA)).toBeNull();
        expect((await profile(next))?.['status']).toBe('pending');
        await approve(next, at(day + 2));
        await run(at(day + 3));
      }
      expect(await shown(BETA)).toBe(`beta.race${String(round)}@okbank`);
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });

  it('racing an approval: an approval that counted before the stop does not survive it', async () => {
    for (let round = 0; round < 5; round += 1) {
      const day = 60 + round * 4;
      const live = (await raw('payment_profiles').findOne({ masjid_id: BETA, status: 'active' }))?._id ?? newId();
      const next = await request(BETA, `beta.approve${String(round)}@okbank`, at(day));
      const [, stopped] = await Promise.all([code(approve(next, at(day))), code(stop(live, at(day)))]);
      expect(stopped).toBe('ok');
      expect(await shown(BETA)).toBeNull();
      const [doc, entry] = [await profile(next), (await audits('payment.stop', live))[0]];
      const approvals = await audits('payment.approve', next);
      // On hold only when the approval was decided after the stop; decided before, it went back to pending.
      const sentBack = (entry?.['meta'] as Record<string, unknown> | undefined)?.['request_back_to_pending'] === true;
      if (approvals.length === 1) expect(doc?.['status']).toBe(sentBack ? 'pending' : 'approved_on_hold');
      if (doc?.['status'] === 'pending') await approve(next, at(day));
      await run(at(day + 1));
      expect(await shown(BETA)).toBe(`beta.approve${String(round)}@okbank`);
    }
  });
});

describe("a needy person's UPI ID", () => {
  it('only the Super Admin with a fresh step-up and a reason; leaves the public list at once', async () => {
    const id = await addPerson(GAMMA);
    const call = (scope: Scope, reason = 'Reported') =>
      code(stopBeneficiaryUpi(as('admin'), scope, { id, shownVpa: 'person.one@okexample', reason, now: NOW }));
    expect(await call(ownerOf(GAMMA))).toBe('FORBIDDEN');
    expect(await call(superScope(SUPER))).toBe('STEP_UP_REQUIRED');
    expect(await call(fresh(), ' ')).toBe('BENEFICIARY_INVALID');
    expect(await call(fresh(), 'Belongs to someone@okexample')).toBe('PAYMENT_DETAILS_IN_TEXT');
    expect(await code(stopPerson(newId()))).toBe('BENEFICIARY_NOT_FOUND');
    expect(await publicVpas(GAMMA)).toEqual(['person.one@okexample']);

    const before = await version(GAMMA);
    expect(await stopPerson(id)).toEqual({
      masjidId: GAMMA,
      ownerIds: [ownerOf(GAMMA).adminId],
      status: 'upi_stopped',
      changed: true,
      switchId: expect.any(String) as string,
    });
    expect(await publicVpas(GAMMA)).toEqual([]);
    expect(await countPublicBeneficiaries(as('public'), GAMMA)).toBe(0);
    expect(await version(GAMMA)).toBe(before + 1);
    expect(await stopPerson(id)).toMatchObject({ changed: false });
    // The reason is about a person: on their record (purged with them), not in the audit log.
    const entries = await audits('beneficiary.upi_stop', id);
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toMatch(/okexample|reported|Test Person/);
    expect((await listBeneficiariesForAdmin(as('admin'), ownerOf(GAMMA), GAMMA)).people).toEqual([
      expect.objectContaining({ status: 'upi_stopped', upiStopReason: 'A donor reported this UPI ID' }),
    ]);
    expect((await getMasjidUpi(as('admin'), fresh(), GAMMA)).people).toEqual([
      expect.objectContaining({
        id: idText(id),
        vpa: 'person.one@okexample',
        stopped: expect.objectContaining({ vpa: 'person.one@okexample' }) as unknown,
      }),
    ]);
  });

  it('nothing the masjid does lists the person again', async () => {
    const [doc] = await raw('beneficiaries').find({ masjid_id: GAMMA, status: 'upi_stopped' }).toArray();
    const id = doc?._id ?? newId();
    const received = (receivedPaise: number) =>
      setBeneficiaryReceived(as('admin'), ownerOf(GAMMA), { masjidId: GAMMA, id, receivedPaise, now: NOW });
    // Past the cap and back — the way a fulfilled person is listed again.
    expect(await received(200_000)).toMatchObject({ status: 'upi_stopped' });
    expect(await received(0)).toMatchObject({ status: 'upi_stopped' });
    expect(await save(GAMMA, id, { displayName: 'Test P.' })).toEqual({ status: 'upi_stopped' });
    expect(await save(GAMMA, id, { vpa: 'person.two@okexample' })).toEqual({ status: 'upi_stopped' });
    expect(await publicVpas(GAMMA)).toEqual([]);
    // Nor a direct write through the policy layer: the stop fields are not the masjid's, and the validator wants them gone.
    // `contentMasjidId`: as inside a content write.
    const content = { scope: ownerOf(GAMMA), db: await as('admin').db(), contentMasjidId: GAMMA };
    const direct = scoped(content, 'beneficiaries');
    expect(await code(direct.updateOne({ _id: id }, { $unset: { upi_stopped_at: '' } }))).toBe('POLICY_DENIED');
    await expect(direct.updateOne({ _id: id }, { $set: { status: 'active' } })).rejects.toThrow(/validation/i);
    // The switched-off ID is not typed in again, for this person or a new one, whatever the case.
    expect(await code(save(GAMMA, id, { vpa: 'Person.One@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
    expect(await code(addPerson(GAMMA, { vpa: 'PERSON.one@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
    expect(await code(addPerson(ALPHA, { vpa: 'person.one@okexample' }))).toBe('ok'); // another masjid is separate
  });

  it('the Super Admin lists the person again — only with the UPI ID they were shown', async () => {
    const [doc] = await raw('beneficiaries').find({ masjid_id: GAMMA, status: 'upi_stopped' }).toArray();
    const id = doc?._id ?? newId();
    const call = (scope: Scope) =>
      code(restoreBeneficiaryUpi(as('admin'), scope, { id, expectedVpa: 'person.two@okexample', now: NOW }));
    expect(await call(ownerOf(GAMMA))).toBe('FORBIDDEN');
    expect(await call(superScope(SUPER))).toBe('STEP_UP_REQUIRED');
    expect(await code(restorePerson(id, 'person.one@okexample'))).toBe('BENEFICIARY_UPI_CHANGED');
    expect(await publicVpas(GAMMA)).toEqual([]);
    expect(await restorePerson(id, 'person.two@okexample')).toMatchObject({ status: 'active', changed: true });
    expect(await publicVpas(GAMMA)).toEqual(['person.two@okexample']);
    const listed = await person(id);
    for (const field of ['upi_stopped_at', 'upi_stopped_by', 'upi_stopped_vpa', 'upi_stop_reason']) {
      expect(listed).not.toHaveProperty(field);
    }
    expect(await restorePerson(id, 'person.two@okexample')).toMatchObject({ changed: false });
    expect(await audits('beneficiary.upi_restore', id)).toHaveLength(1);
  });

  it('shown again after the need was met: fulfilled, not listed; an ended person stays ended', async () => {
    const met = await addPerson(GAMMA, { vpa: 'person.three@okexample' });
    await stopPerson(met);
    await setBeneficiaryReceived(as('admin'), ownerOf(GAMMA), {
      masjidId: GAMMA,
      id: met,
      receivedPaise: 100_000,
      now: NOW,
    });
    expect(await restorePerson(met, 'person.three@okexample')).toMatchObject({ status: 'fulfilled' });
    expect(await person(met)).toHaveProperty('purge_after');
    expect(await code(stopPerson(met))).toBe('BENEFICIARY_NOT_LISTED');

    const gone = await addPerson(GAMMA, { vpa: 'person.four@okexample' });
    await stopPerson(gone);
    await endBeneficiary(as('admin'), ownerOf(GAMMA), { masjidId: GAMMA, id: gone, as: 'closed', now: NOW });
    expect(await person(gone)).toMatchObject({ status: 'closed', upi_stopped_vpa: 'person.four@okexample' });
    expect(await code(restorePerson(gone, 'person.four@okexample'))).toBe('BENEFICIARY_UPI_NOT_STOPPED');
    await endBeneficiary(as('admin'), ownerOf(GAMMA), { masjidId: GAMMA, id: met, as: 'deleted', now: NOW });
    expect(await code(restorePerson(met, 'person.three@okexample'))).toBe('BENEFICIARY_NOT_FOUND');
  });

  it("the masjid's own switched-off UPI ID is not usable for a person either", async () => {
    const live = (await raw('payment_profiles').findOne({ masjid_id: ALPHA, status: 'active' }))?._id ?? newId();
    await stop(live);
    expect(await code(addPerson(ALPHA, { vpa: 'alpha.first@okbank' }))).toBe('BENEFICIARY_UPI_STOPPED');
    await restore(live);
    expect(await code(addPerson(ALPHA, { vpa: 'alpha.first@okbank' }))).toBe('ok');
  });

  it('racing an edit by the masjid: the person is off the list whichever came first', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = await addPerson(BETA, { vpa: `beta.p${String(round)}@okexample` });
      const [stopped] = await Promise.all([
        code(stopPerson(id)),
        code(save(BETA, id, { vpa: `beta.q${String(round)}@okexample` })),
        code(
          setBeneficiaryReceived(as('admin'), ownerOf(BETA), {
            masjidId: BETA,
            id,
            receivedPaise: 10,
            now: NOW,
          }),
        ),
      ]);
      expect(stopped).toBe('ok');
      expect(await publicVpas(BETA)).toEqual([]);
    }
  });
});

describe('a switched-off UPI ID does not come back without the Super Admin (review U1)', () => {
  const close = (masjid: UUID, id: UUID, how: 'closed' | 'deleted') =>
    endBeneficiary(as('admin'), ownerOf(masjid), { masjidId: masjid, id, as: how, now: NOW });

  it.each(['closed', 'deleted'] as const)(
    'the stopped person was %s: the ID is not used for another one',
    async (how) => {
      const vpa = `ended.${how}@okexample`;
      const id = await addPerson(GAMMA, { vpa });
      await stopPerson(id);
      await close(GAMMA, id, how);
      expect(await code(addPerson(GAMMA, { vpa }))).toBe('BENEFICIARY_UPI_STOPPED');
      expect(await code(addPerson(GAMMA, { vpa: `Ended.${how.toUpperCase()}@OKexample` }))).toBe(
        'BENEFICIARY_UPI_STOPPED',
      );
      expect(await code(addPerson(GAMMA, { vpa: `${vpa}.` }))).toBe('BENEFICIARY_UPI_STOPPED'); // read as the same ID
      const other = await addPerson(GAMMA, { vpa: `other.${how}@okexample` });
      expect(await code(save(GAMMA, other, { vpa }))).toBe('BENEFICIARY_UPI_STOPPED');
      expect(await publicVpas(GAMMA)).not.toContain(vpa);
    },
  );

  it('the Super Admin allowed a corrected ID: the wrong one stays off, for this person and others', async () => {
    const id = await addPerson(GAMMA, { vpa: 'wrong.one@okexample' });
    await stopPerson(id);
    await save(GAMMA, id, { vpa: 'right.one@okexample' });
    await restorePerson(id, 'right.one@okexample');
    expect(await code(save(GAMMA, id, { vpa: 'wrong.one@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
    expect(await code(addPerson(GAMMA, { vpa: 'Wrong.one@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
    // A second wrong ID on the same person: both stay off.
    await save(GAMMA, id, { vpa: 'wrong.two@okexample' });
    await stopPerson(id);
    await save(GAMMA, id, { vpa: 'right.one@okexample' });
    await restorePerson(id, 'right.one@okexample');
    for (const vpa of ['wrong.one@okexample', 'wrong.two@okexample']) {
      expect(await code(addPerson(GAMMA, { vpa }))).toBe('BENEFICIARY_UPI_STOPPED');
    }
  });

  it('a fulfilled person with the same ID is not listed again by a corrected amount', async () => {
    const received = (id: UUID, receivedPaise: number) =>
      setBeneficiaryReceived(as('admin'), ownerOf(GAMMA), { masjidId: GAMMA, id, receivedPaise, now: NOW });
    const waiting = await addPerson(GAMMA, { vpa: 'shared.id@okexample' });
    const other = await addPerson(GAMMA, { vpa: 'shared.id@okexample' });
    await received(waiting, 100_000);
    await stopPerson(other);
    await close(GAMMA, other, 'closed');
    expect(await code(received(waiting, 0))).toBe('BENEFICIARY_UPI_STOPPED');
    expect(await publicVpas(GAMMA)).not.toContain('shared.id@okexample');
  });

  it("the masjid's own switched-off ID stays off for people after a newer change replaced it", async () => {
    const old = await makeLive(GAMMA, 'gamma.old@okbank', at(100));
    await stop(old, at(101));
    await makeLive(GAMMA, 'gamma.new@okbank', at(102));
    expect(await shown(GAMMA)).toBe('gamma.new@okbank');
    expect(await code(addPerson(GAMMA, { vpa: 'gamma.old@okbank' }))).toBe('BENEFICIARY_UPI_STOPPED');
    // The Super Admin's newer decision counts: approved again through the whole path, it is allowed.
    await makeLive(GAMMA, 'gamma.old@okbank', at(104));
    expect(await code(addPerson(GAMMA, { vpa: 'gamma.old@okbank' }))).toBe('ok');
  });

  it("a person's ID that is also the approved change on hold: that approval does not survive the switch-off", async () => {
    const next = await request(GAMMA, 'person.hold@okexample', at(110));
    await approve(next, at(110));
    const other = await addPerson(GAMMA, { vpa: 'unrelated.id@okexample' });
    await stopPerson(other);
    expect((await profile(next))?.['status']).toBe('approved_on_hold'); // another ID: untouched
    const id = await addPerson(GAMMA, { vpa: 'Person.Hold@okexample' });
    await stopPerson(id);
    expect((await profile(next))?.['status']).toBe('pending');
    expect((await audits('beneficiary.upi_stop', id))[0]).toMatchObject({ meta: { request_back_to_pending: true } });
    expect(await run(at(112))).toEqual({ activated: [], heldBack: [], stopped: [] });
    expect(await shown(GAMMA)).not.toBe('person.hold@okexample');
    await rejectPaymentChange(as('admin'), fresh(at(112)), { profileId: next, reason: 'Test', now: at(112) });
  });

  it('the masjid changed the ID in the moment it was switched off: hidden, and both IDs are off', async () => {
    const id = await addPerson(GAMMA, { vpa: 'seen.id@okexample' });
    await save(GAMMA, id, { vpa: 'moved.id@okexample' });
    await stopPerson(id, 'A donor reported this UPI ID', 'seen.id@okexample');
    expect(await publicVpas(GAMMA)).not.toContain('moved.id@okexample');
    for (const vpa of ['seen.id@okexample', 'moved.id@okexample']) {
      expect(await code(addPerson(GAMMA, { vpa }))).toBe('BENEFICIARY_UPI_STOPPED');
    }
    expect(await code(stopPerson(id, 'Reported', 'not a upi id'))).toBe('BENEFICIARY_INVALID');
    // Shown again with the ID the masjid moved to: the one that was reported stays off.
    await restorePerson(id, 'moved.id@okexample');
    expect(await code(addPerson(GAMMA, { vpa: 'seen.id@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
  });

  it('a payee name cannot carry a UPI ID', async () => {
    expect(await code(addPerson(GAMMA, { payeeName: 'Pay wrong.one@okexample' }))).toBe('PAYMENT_DETAILS_IN_TEXT');
  });

  it('only the Super Admin lets an ID be used again; the masjid may then type it in', async () => {
    const blocked = async () => (await getMasjidUpi(as('admin'), fresh(), GAMMA)).blocked;
    const id = await addPerson(GAMMA, { vpa: 'mistake.id@okexample' });
    await stopPerson(id);
    const allow = (scope: Scope, vpa = 'Mistake.id@okexample', target = id) =>
      code(allowBeneficiaryUpi(as('admin'), scope, { id: target, vpa, now: NOW, requestId: 'req-allow' }));
    expect(await allow(fresh())).toBe('BENEFICIARY_UPI_NOT_STOPPED'); // still off on the person: that is "show again"
    expect(await blocked()).not.toContainEqual(expect.objectContaining({ personId: idText(id) }));
    await close(GAMMA, id, 'deleted');
    expect(await blocked()).toContainEqual({
      personId: idText(id),
      vpa: 'mistake.id@okexample',
      at: NOW.toISOString(),
    });
    expect(await allow(ownerOf(GAMMA))).toBe('FORBIDDEN');
    expect(await allow(superScope(SUPER))).toBe('STEP_UP_REQUIRED');
    expect(await allow(fresh(), 'another.id@okexample')).toBe('BENEFICIARY_UPI_NOT_STOPPED');
    expect(await allow(fresh(), 'mistake.id@okexample', newId())).toBe('BENEFICIARY_NOT_FOUND');
    expect(await allow(fresh())).toBe('ok');
    expect(await person(id)).toMatchObject({ status: 'deleted' });
    expect(await person(id)).toHaveProperty('purge_after');
    expect(await blocked()).not.toContainEqual(expect.objectContaining({ personId: idText(id) }));
    const [entry] = await audits('beneficiary.upi_allow', id);
    expect(entry).toMatchObject({ actor_id: SUPER, masjid_id: GAMMA, request_id: 'req-allow' });
    expect(JSON.stringify(entry)).not.toMatch(/okexample/);
    expect(await code(addPerson(GAMMA, { vpa: 'mistake.id@okexample' }))).toBe('ok');

    // An earlier ID of somebody who is listed with another one: only that one entry goes.
    const listed = await addPerson(GAMMA, { vpa: 'first.off@okexample' });
    await stopPerson(listed);
    await save(GAMMA, listed, { vpa: 'second.off@okexample' });
    await restorePerson(listed, 'second.off@okexample');
    await stopPerson(listed);
    await save(GAMMA, listed, { vpa: 'fine.id@okexample' });
    await restorePerson(listed, 'fine.id@okexample');
    expect(await allow(fresh(), 'first.off@okexample', listed)).toBe('ok');
    expect(await code(addPerson(GAMMA, { vpa: 'first.off@okexample' }))).toBe('ok');
    expect(await code(addPerson(GAMMA, { vpa: 'second.off@okexample' }))).toBe('BENEFICIARY_UPI_STOPPED');
    expect(await publicVpas(GAMMA)).toContain('fine.id@okexample');
  });

  it.each(['reached later', 'reached while it was off'])(
    'an earlier ID of a person who got what they need can be allowed again: cap %s (AP8)',
    async (way) => {
      const [off, fine] =
        way === 'reached later' ? ['met.a@okexample', 'met.b@okexample'] : ['met.c@okexample', 'met.d@okexample'];
      const id = await addPerson(GAMMA, { vpa: off });
      const reachCap = () =>
        setBeneficiaryReceived(as('admin'), ownerOf(GAMMA), { masjidId: GAMMA, id, receivedPaise: 100_000, now: NOW });
      await stopPerson(id);
      await save(GAMMA, id, { vpa: fine });
      if (way !== 'reached later') await reachCap();
      await restorePerson(id, fine);
      if (way === 'reached later') await reachCap();
      expect(await person(id)).toMatchObject({ status: 'fulfilled', upi_refused: [{ vpa: off }] });
      expect(await code(addPerson(GAMMA, { vpa: off }))).toBe('BENEFICIARY_UPI_STOPPED');
      expect(await code(allowBeneficiaryUpi(as('admin'), fresh(), { id, vpa: off, now: NOW }))).toBe('ok');
      expect(await person(id)).toMatchObject({ status: 'fulfilled', vpa: fine });
      expect(await person(id)).not.toHaveProperty('upi_refused');
      expect(await publicVpas(GAMMA)).not.toContain(fine);
      expect(await code(addPerson(GAMMA, { vpa: off }))).toBe('ok');
    },
  );

  it('"Try again" after a restore that ended in fulfilled answers like the first time (AP8)', async () => {
    const id = await addPerson(GAMMA, { vpa: 'met.again@okexample' });
    await stopPerson(id);
    await setBeneficiaryReceived(as('admin'), ownerOf(GAMMA), {
      masjidId: GAMMA,
      id,
      receivedPaise: 100_000,
      now: NOW,
    });
    const first = await restorePerson(id, 'met.again@okexample');
    expect(first).toMatchObject({ status: 'fulfilled', changed: true });
    expect(await restorePerson(id, 'met.again@okexample')).toEqual({ ...first, changed: false });
    expect(await audits('beneficiary.upi_restore', id)).toHaveLength(1);
  });

  it('a closed person cannot be listed again through the switch', async () => {
    const id = await addPerson(GAMMA, { vpa: 'closed.id@okexample' });
    await stopPerson(id);
    await close(GAMMA, id, 'closed');
    expect(await code(restorePerson(id, 'closed.id@okexample'))).toBe('BENEFICIARY_UPI_NOT_STOPPED');
    const content = { scope: fresh(), db: await as('admin').db(), contentMasjidId: GAMMA };
    const stop = { upi_stopped_at: '', upi_stopped_by: '', upi_stopped_vpa: '', upi_stop_reason: '', purge_after: '' };
    await expect(
      scoped(content, 'beneficiaries').updateOne({ _id: id }, { $set: { status: 'active' }, $unset: stop }),
    ).rejects.toThrow(/validation/i);
  });

  it('the Super Admin sees it: the same ID in other places, and a request for a switched-off one', async () => {
    const vpa = 'twice.used@okexample';
    const first = await addPerson(GAMMA, { vpa, displayName: 'First P.' });
    const second = await addPerson(GAMMA, { vpa: 'Twice.used@okexample', displayName: 'Second P.' });
    const elsewhere = await addPerson(ALPHA, { vpa, displayName: 'Third P.' });
    await stopPerson(first);
    const upi = await getMasjidUpi(as('admin'), fresh(), GAMMA);
    const names = (id: UUID) =>
      upi.people.find((row) => row.id === idText(id))?.alsoShown.map((use) => [use.masjidId, use.personName]);
    expect(names(first)?.sort()).toEqual(
      [
        [idText(GAMMA), 'Second P.'],
        [idText(ALPHA), 'Third P.'],
      ].sort(),
    );
    expect(names(second)).toEqual([[idText(ALPHA), 'Third P.']]); // not itself, and not the one that is off
    // The masjid corrected the stopped person: still about the ID that was switched off.
    await save(GAMMA, first, { vpa: 'corrected.id@okexample' });
    const after = (await getMasjidUpi(as('admin'), fresh(), GAMMA)).people.find((row) => row.id === idText(first));
    expect(after?.alsoShown).toHaveLength(2);
    await close(ALPHA, elsewhere, 'closed');

    const asked = await request(GAMMA, vpa, at(120));
    const other = await request(ALPHA, 'never.off@okbank', at(120));
    const open = (await listOpenPayments(as('admin'), fresh())).requests;
    expect(open.find((row) => row.id === idText(asked))?.switchedOff).toBe(true);
    expect(open.find((row) => row.id === idText(other))?.switchedOff).toBe(false);
    for (const id of [asked, other]) {
      await rejectPaymentChange(as('admin'), fresh(at(120)), { profileId: id, reason: 'Test', now: at(120) });
    }
  });

  it('racing: adding the ID for another person while it is switched off and the person is closed', async () => {
    for (let round = 0; round < 5; round += 1) {
      const vpa = `race.off${String(round)}@okexample`;
      const id = await addPerson(BETA, { vpa });
      await stopPerson(id);
      await Promise.all([close(BETA, id, 'closed'), code(addPerson(BETA, { vpa }))]);
      expect(await publicVpas(BETA)).not.toContain(vpa);
    }
  });
});

describe('who may read the list of UPI IDs', () => {
  it('only the Super Admin; an unknown masjid is not found', async () => {
    expect(await code(getMasjidUpi(as('admin'), ownerOf(ALPHA), ALPHA))).toBe('FORBIDDEN');
    expect(await code(getMasjidUpi(as('admin'), fresh(), new UUID()))).toBe('MASJID_NOT_FOUND');
  });
});
