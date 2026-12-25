// "Change role" (F119, DECISIONS #253) as the api-admin process: its own MongoDB user on a migrated database. The person keeps
// their account and logins, the masjid keeps an owner who can log in, and who is no longer owner has no open UPI request.
import { randomBytes } from 'node:crypto';

import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, publicScope, superScope, systemScope } from '../src/scope.ts';
import { buildDevSeed } from '../src/seed/index.ts';
import {
  activateDuePaymentProfiles,
  approvePaymentChange,
  changeMasjidRole,
  changeMasjidStatus,
  createAdminForMasjid,
  createMasjid,
  PAYMENT_NOTICE_TEMPLATE,
  registerCredential,
  removeAdminFromMasjid,
  requestAccountDeletion,
  requestPaymentChange,
  resolveSession,
  revokeAdminPasskeys,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

type Role = 'owner' | 'editor' | 'member';
type Raw = { _id: UUID } & Record<string, unknown>;

let test: TestDatabase | undefined;
let user: Awaited<ReturnType<typeof processUserHandle>> | undefined;
/** The worker's own database user: only it makes an approved UPI change live. */
let worker: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const h = (): DbHandle => {
  if (!user) throw new Error('no handle');
  return user.handle;
};
const raw = (name: string) => {
  if (!test) throw new Error('no test database');
  return test.db.collection<Raw>(name);
};
const superId = newId();
const boss = () => superScope(superId, new Date());

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};

async function masjid(): Promise<UUID> {
  const { id } = await createMasjid(h(), boss(), {
    name: 'Test Masjid Alpha',
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
  return id;
}

/** An invited admin who has not used their link yet. */
async function invited(masjidId: UUID, role: Role) {
  const inviteTokenHash = randomBytes(32);
  const { adminId } = await createAdminForMasjid(h(), boss(), {
    displayName: 'Test Admin',
    uiLocale: 'en',
    masjidId,
    role,
    inviteTokenHash,
  });
  return { adminId, inviteTokenHash };
}
/** They use the link: a passkey and a session. */
async function join(inviteTokenHash: Buffer) {
  const sessionTokenHash = randomBytes(32);
  const { sessionId } = await registerCredential(h(), publicScope(), {
    inviteTokenHash,
    credential: {
      id: randomBytes(32),
      publicKey: randomBytes(77),
      counter: 0,
      transports: ['internal'],
      backedUp: true,
      deviceType: 'multiDevice',
      label: 'Test phone',
    },
    sessionTokenHash,
  });
  return { sessionId, sessionTokenHash };
}
/** An admin with a passkey and a session. */
async function admin(masjidId: UUID, role: Role) {
  const { adminId, inviteTokenHash } = await invited(masjidId, role);
  return { adminId, ...(await join(inviteTokenHash)) };
}
const change = (masjidId: UUID, adminId: UUID, role: Role, requestId?: string) =>
  changeMasjidRole(h(), boss(), { masjidId, adminId, role, ...(requestId ? { requestId } : {}) });
const roleOf = async (masjidId: UUID, adminId: UUID) =>
  (await raw('masjid_admins').findOne({ masjid_id: masjidId, admin_id: adminId }))?.['role'];
const changes = (masjidId: UUID) =>
  raw('audit_log').find({ action: 'admin.change_role', masjid_id: masjidId }).sort({ _id: 1 }).toArray();
/** What the next request of this phone may do. */
const rolesNow = async (sessionTokenHash: Buffer) =>
  (await resolveSession(h(), publicScope(), { tokenHash: sessionTokenHash }))?.masjids.map((entry) => entry.role);

beforeAll(async () => {
  test = await createTestDatabase('masjid-role');
  await runMigrations(test.db, MIGRATIONS);
  user = await processUserHandle(test, 'mc_admin');
  worker = await processUserHandle(test, 'mc_system');
  // A UPI change is approved and goes live only with its notice (DECISIONS #160).
  const notice = buildDevSeed({ now: new Date(), today: '2026-12-26' }).templates.find(
    (template) => template['_id'] === PAYMENT_NOTICE_TEMPLATE,
  );
  if (!notice) throw new Error('no payment notice in the seed');
  await test.db
    .collection<{ _id: string }>('notice_templates')
    .replaceOne({ _id: PAYMENT_NOTICE_TEMPLATE }, { ...notice, status: 'active' }, { upsert: true });
});
afterAll(async () => {
  await user?.dispose();
  await worker?.dispose();
  await test?.dispose();
});

describe('changeMasjidRole (F119)', () => {
  it('changes the role for the next request; login, alert phone and account stay; audited with both roles', async () => {
    const masjidId = await masjid();
    await admin(masjidId, 'owner');
    const person = await admin(masjidId, 'member');
    const phone = {
      _id: newId(),
      admin_id: person.adminId,
      session_id: person.sessionId,
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-role',
      p256dh: 'BTestTestTestTest',
      auth: 'TestAuthTest',
      created_at: new Date(),
    };
    await raw('admin_push_subscriptions').insertOne(phone, { bypassDocumentValidation: true });
    const account = await raw('admin_users').findOne({ _id: person.adminId });

    await change(masjidId, person.adminId, 'owner', 'req-role-1');
    expect(await rolesNow(person.sessionTokenHash)).toEqual(['owner']);
    await change(masjidId, person.adminId, 'editor');
    expect(await rolesNow(person.sessionTokenHash)).toEqual(['editor']);
    await change(masjidId, person.adminId, 'member');
    expect(await rolesNow(person.sessionTokenHash)).toEqual(['member']);

    expect(await changes(masjidId)).toMatchObject([
      {
        actor_type: 'super_admin',
        actor_id: superId,
        target_type: 'admin',
        target_id: person.adminId.toHexString(),
        request_id: 'req-role-1',
        meta: { from: 'member', to: 'owner' },
      },
      { meta: { from: 'owner', to: 'editor' } },
      { meta: { from: 'editor', to: 'member' } },
    ]);
    const after = await raw('admin_users').findOne({ _id: person.adminId });
    expect({ ...after, updated_at: null }).toEqual({ ...account, updated_at: null });
    expect(await raw('admin_push_subscriptions').countDocuments({ _id: phone._id })).toBe(1);
    expect(await raw('masjids').findOne({ _id: masjidId })).toMatchObject({ admin_count: 2 });
  });

  it('the role they already have: nothing changes or is audited, also for the only owner', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId, 'owner');
    expect(await code(change(masjidId, owner.adminId, 'owner'))).toBe('ok');
    expect(await changes(masjidId)).toEqual([]);
  });

  it('only a Super Admin with a fresh step-up', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId, 'owner');
    const editor = await admin(masjidId, 'editor');
    const input = { masjidId, adminId: editor.adminId, role: 'owner' } as const;
    const stale = superScope(superId, new Date(Date.now() - 6 * 60 * 1000));
    const asOwner = adminScope({ adminId: owner.adminId, masjids: [{ id: masjidId, role: 'owner' }] });
    expect(await code(changeMasjidRole(h(), stale, input))).toBe('STEP_UP_REQUIRED');
    expect(await code(changeMasjidRole(h(), superScope(superId), input))).toBe('STEP_UP_REQUIRED');
    expect(await code(changeMasjidRole(h(), asOwner, input))).toBe('FORBIDDEN');
    expect(await code(changeMasjidRole(h(), systemScope(), input))).toBe('FORBIDDEN');
    expect(await roleOf(masjidId, editor.adminId)).toBe('editor');
  });

  it('only in this masjid, and only for somebody who belongs to it; a deleted masjid stays as it is', async () => {
    const [here, there] = [await masjid(), await masjid()];
    const owner = await admin(here, 'owner');
    const other = await admin(there, 'editor');
    expect(await code(change(here, other.adminId, 'owner'))).toBe('NOT_MEMBER');
    expect(await code(change(here, newId(), 'owner'))).toBe('NOT_MEMBER');
    expect(await code(change(newId(), owner.adminId, 'editor'))).toBe('MASJID_NOT_FOUND');
    expect(await roleOf(there, other.adminId)).toBe('editor');
    await changeMasjidStatus(h(), boss(), { masjidId: there, transition: 'delete' });
    expect(await code(change(there, other.adminId, 'owner'))).toBe('MASJID_NOT_FOUND');
    expect(await roleOf(there, other.adminId)).toBe('editor');
  });

  it('never the last owner: another one must be owner and able to log in', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId, 'owner');
    const editor = await admin(masjidId, 'editor');
    await invited(masjidId, 'owner'); // never logged in
    for (const role of ['editor', 'member'] as const) {
      expect(await code(change(masjidId, owner.adminId, role))).toBe('LAST_OWNER');
    }
    expect(await roleOf(masjidId, owner.adminId)).toBe('owner');
    expect(await changes(masjidId)).toEqual([]);

    // The handover: the editor becomes owner, then the first one steps down.
    await change(masjidId, editor.adminId, 'owner');
    await change(masjidId, owner.adminId, 'member');
    expect(await code(change(masjidId, editor.adminId, 'editor'))).toBe('LAST_OWNER');

    // An owner without any login left does not count.
    await change(masjidId, owner.adminId, 'owner');
    await revokeAdminPasskeys(h(), boss(), { adminId: owner.adminId });
    expect(await code(change(masjidId, editor.adminId, 'editor'))).toBe('LAST_OWNER');
  });

  it('an admin who never logged in: the link they have still works, with the new role', async () => {
    const masjidId = await masjid();
    await admin(masjidId, 'owner');
    const person = await invited(masjidId, 'owner');
    await change(masjidId, person.adminId, 'member');
    const { sessionTokenHash } = await join(person.inviteTokenHash);
    expect(await rolesNow(sessionTokenHash)).toEqual(['member']);
  });

  it('who stops being owner has no open UPI request here any more; a request elsewhere and of others stays', async () => {
    const [here, there] = [await masjid(), await masjid()];
    const [first, second] = [await admin(here, 'owner'), await admin(here, 'owner')];
    await admin(there, 'owner');
    await raw('masjid_admins').insertOne({
      _id: newId(),
      masjid_id: there,
      admin_id: first.adminId,
      role: 'owner',
      added_by: superId,
      created_at: new Date(),
    });
    for (const id of [here, there]) await raw('masjids').updateOne({ _id: id }, { $set: { status: 'active' } });
    const ask = (who: typeof first, masjidId: UUID) =>
      requestPaymentChange(h(), adminScope({ adminId: who.adminId, masjids: [{ id: masjidId, role: 'owner' }] }), {
        masjidId,
        vpa: 'test.masjid@okexample',
        payeeName: 'Test Committee',
        sessionId: who.sessionId,
      });
    const request = (masjidId: UUID) => raw('payment_profiles').findOne({ masjid_id: masjidId }, { sort: { _id: -1 } });
    await ask(first, here);
    await ask(first, there);
    await change(here, second.adminId, 'editor'); // not theirs
    expect(await request(here)).toMatchObject({ status: 'pending', open: true });
    await change(here, second.adminId, 'owner');

    await change(here, first.adminId, 'editor', 'req-role-upi');
    expect(await request(here)).toMatchObject({ status: 'rejected', open: false, reject_code: 'requester_removed' });
    expect(await request(there)).toMatchObject({ status: 'pending', open: true });
    expect(await raw('audit_log').findOne({ action: 'payment.reject', masjid_id: here })).toMatchObject({
      request_id: 'req-role-upi',
      meta: { from: 'pending', code: 'requester_removed' },
    });
    // The masjid is free for a new request.
    expect(await code(ask(second, here))).toBe('ok');
  });

  it('a step down during the 24 hour hold: the approved UPI change is closed and never goes live', async () => {
    if (!worker) throw new Error('no worker handle');
    /** A masjid with two owners and an approved change of the first one, on hold. */
    const onHold = async () => {
      const masjidId = await masjid();
      const owner = await admin(masjidId, 'owner');
      await admin(masjidId, 'owner');
      await raw('masjids').updateOne({ _id: masjidId }, { $set: { status: 'active' } });
      const scope = adminScope({ adminId: owner.adminId, masjids: [{ id: masjidId, role: 'owner' }] });
      await requestPaymentChange(h(), scope, {
        masjidId,
        vpa: 'test.masjid@okexample',
        payeeName: 'Test Committee',
        sessionId: owner.sessionId,
      });
      const asked = await raw('payment_profiles').findOne({ masjid_id: masjidId });
      if (!asked) throw new Error('no request');
      await approvePaymentChange(h(), boss(), { profileId: asked._id, holdMinutes: 24 * 60 });
      return { masjidId, owner };
    };
    const profiles = (masjidId: UUID) => raw('payment_profiles').find({ masjid_id: masjidId }).toArray();
    const [stepped, control] = [await onHold(), await onHold()];
    const [held] = await profiles(stepped.masjidId);
    expect(held).toMatchObject({ status: 'approved_on_hold', open: true });

    await change(stepped.masjidId, stepped.owner.adminId, 'member');
    const closed = { status: 'rejected', open: false, reject_code: 'requester_removed' };
    expect(await profiles(stepped.masjidId)).toMatchObject([closed]);
    expect(await raw('audit_log').findOne({ action: 'payment.reject', masjid_id: stepped.masjidId })).toMatchObject({
      meta: { from: 'approved_on_hold', code: 'requester_removed' },
    });

    // The worker's run after the hold: only the masjid whose owner stayed gets its new details.
    const due = held?.['effective_at'];
    if (!(due instanceof Date)) throw new Error('no end of the hold');
    const now = new Date(due.getTime() + 60 * 60_000);
    const { activated } = await activateDuePaymentProfiles(worker.handle, systemScope(), { now });
    expect(activated.map((entry) => entry.masjidId.toHexString())).toEqual([control.masjidId.toHexString()]);
    expect(await profiles(stepped.masjidId)).toMatchObject([closed]);
    expect(await profiles(control.masjidId)).toMatchObject([{ status: 'active' }]);
  });
});

describe('at the same moment', () => {
  const ROUNDS = 5;

  it('two owners step down: one stays', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const masjidId = await masjid();
      const [a, b] = [await admin(masjidId, 'owner'), await admin(masjidId, 'owner')];
      const now = new Date(); // the same time in both must not hide that they meet
      const down = (adminId: UUID) =>
        code(changeMasjidRole(h(), superScope(superId, now), { masjidId, adminId, role: 'editor', now }));
      expect((await Promise.all([down(a.adminId), down(b.adminId)])).sort(), `round ${String(round)}`).toEqual([
        'LAST_OWNER',
        'ok',
      ]);
      expect(await raw('masjid_admins').countDocuments({ masjid_id: masjidId, role: 'owner' })).toBe(1);
    }
  });

  it('one owner steps down while the other, who asked for the deletion of the account, is removed: one stays', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const masjidId = await masjid();
      const [a, b] = [await admin(masjidId, 'owner'), await admin(masjidId, 'owner')];
      await raw('admin_sessions').updateOne({ _id: b.sessionId }, { $set: { step_up_at: new Date() } });
      await requestAccountDeletion(h(), adminScope({ adminId: b.adminId, masjids: [] }), { sessionId: b.sessionId });
      const results = await Promise.all([
        code(change(masjidId, a.adminId, 'member')),
        code(removeAdminFromMasjid(h(), boss(), { masjidId, adminId: b.adminId })),
      ]);
      expect(results.sort(), `round ${String(round)}`).toEqual(['LAST_OWNER', 'ok']);
      expect(await raw('masjid_admins').countDocuments({ masjid_id: masjidId, role: 'owner' })).toBe(1);
    }
  });

  it('two changes for one person: one after the other, the log shows which came last', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const masjidId = await masjid();
      await admin(masjidId, 'owner');
      const person = await admin(masjidId, 'editor');
      await Promise.all([change(masjidId, person.adminId, 'member'), change(masjidId, person.adminId, 'owner')]);
      const log = (await changes(masjidId)).map((entry) => entry['meta'] as { from: Role; to: Role });
      expect(log).toHaveLength(2);
      const last = await roleOf(masjidId, person.adminId);
      const first = log.find((entry) => entry.from === 'editor');
      expect(log.find((entry) => entry.from !== 'editor')).toEqual({ from: first?.to, to: last });
    }
  });

  it('a change and the removal of the same person: gone in the end, never back', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const masjidId = await masjid();
      await admin(masjidId, 'owner');
      const person = await admin(masjidId, 'editor');
      const [changed, removed] = await Promise.all([
        code(change(masjidId, person.adminId, 'owner')),
        code(removeAdminFromMasjid(h(), boss(), { masjidId, adminId: person.adminId })),
      ]);
      expect(['ok', 'NOT_MEMBER']).toContain(changed);
      expect(removed).toBe('ok');
      expect(await roleOf(masjidId, person.adminId)).toBeUndefined();
    }
  });
});
