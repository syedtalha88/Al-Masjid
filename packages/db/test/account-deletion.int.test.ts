// "My data" and "Request account deletion" (05 §4, F84, DECISIONS #249) as the api-admin process: its own MongoDB user on a
// migrated database. A request deletes nothing; it waits for the Super Admin, who hands the ownership over first.
import { randomBytes } from 'node:crypto';

import { Binary, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { PolicyDeniedError } from '../src/policy.ts';
import { getDashboard, getMasjidDetail, listDeletionRequests } from '../src/repos/index.ts';
import { MAX_DELETION_REQUESTS } from '../src/repos/super.ts';
import { adminScope, deviceScope, publicScope, superScope, systemScope } from '../src/scope.ts';
import { scoped } from '../src/scoped.ts';
import {
  addAdminToMasjid,
  cancelAccountDeletion,
  changeMasjidStatus,
  completeAssertion,
  createAdmin,
  createInvite,
  createMasjid,
  findLoginCredential,
  readOwnAccount,
  registerCredential,
  removeAdminFromMasjid,
  requestAccountDeletion,
  revokeAdminPasskeys,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

let test: TestDatabase | undefined;
let user: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const h = (): DbHandle => {
  if (!user) throw new Error('no handle');
  return user.handle;
};
type Raw = { _id: UUID } & Record<string, unknown>;
const raw = (name: string) => {
  if (!test) throw new Error('no test database');
  return test.db.collection<Raw>(name);
};
const PHONE = 'v1:k1:AAAAAAAAAAAAAAAA:CCCCCCCCCCCCCCCCCCCCCCCC';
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

async function masjid(name = 'Test Masjid Beta'): Promise<UUID> {
  const { id } = await createMasjid(h(), boss(), {
    name,
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
  return id;
}

/** An active admin of `masjidId` with one passkey and a session whose step-up is `stepUpAgoMs` old. */
async function admin(masjidId: UUID, role: 'owner' | 'editor' = 'owner', stepUpAgoMs = 1000) {
  const adminId = await createAdmin(h(), boss(), { displayName: 'Test Admin', uiLocale: 'ur', phoneEnc: PHONE });
  await addAdminToMasjid(h(), boss(), { masjidId, adminId, role });
  const inviteTokenHash = randomBytes(32);
  await createInvite(h(), boss(), { adminId, purpose: 'register', tokenHash: inviteTokenHash });
  const passkey = randomBytes(32);
  const { sessionId } = await registerCredential(h(), publicScope(), {
    inviteTokenHash,
    credential: {
      id: passkey,
      publicKey: randomBytes(77),
      counter: 0,
      transports: ['internal'],
      backedUp: true,
      deviceType: 'multiDevice',
      label: 'Test phone',
    },
    sessionTokenHash: randomBytes(32),
  });
  await stepUp(sessionId, new Date(Date.now() - stepUpAgoMs));
  return { adminId, sessionId, passkey, me: adminScope({ adminId, masjids: [{ id: masjidId, role }] }) };
}
const stepUp = (sessionId: UUID, at = new Date()) =>
  raw('admin_sessions').updateOne({ _id: sessionId }, { $set: { step_up_at: at } });
/** The person logs in with their passkey again: a new session, with a fresh step-up. `null` = the passkey is refused. */
async function logIn(who: Awaited<ReturnType<typeof admin>>): Promise<Awaited<ReturnType<typeof admin>> | null> {
  const found = await findLoginCredential(h(), publicScope(), who.passkey);
  if (!found) return null;
  const { sessionId } = await completeAssertion(h(), publicScope(), {
    credentialDocId: found.credentialDocId,
    newCounter: 0,
    sessionTokenHash: randomBytes(32),
  });
  await stepUp(sessionId);
  return { ...who, sessionId, me: adminScope({ adminId: who.adminId, masjids: [] }) };
}
const ask = (who: Awaited<ReturnType<typeof admin>>, now?: Date) =>
  requestAccountDeletion(h(), who.me, { sessionId: who.sessionId, ...(now ? { now } : {}) });
const audited = (adminId: UUID, action: string) =>
  raw('audit_log').countDocuments({ action, target_id: adminId.toHexString() });
const remove = (masjidId: UUID, adminId: UUID, deletionRequested?: boolean) =>
  removeAdminFromMasjid(h(), boss(), { masjidId, adminId, ...(deletionRequested ? { deletionRequested } : {}) });

beforeAll(async () => {
  test = await createTestDatabase('account-deletion');
  await runMigrations(test.db, MIGRATIONS);
  user = await processUserHandle(test, 'mc_admin');
});
afterAll(async () => {
  await user?.dispose();
  await test?.dispose();
});

describe('readOwnAccount', () => {
  it('returns the caller’s own record, masjids and accepted undertakings (newest first), and nobody else’s', async () => {
    const masjidId = await masjid('Test Masjid Alpha');
    const me = await admin(masjidId);
    const other = await admin(masjidId, 'editor');
    const [older, newer] = [new Date('2025-01-02T03:04:05Z'), new Date('2026-01-02T03:04:05Z')];
    await raw('admin_users').updateOne(
      { _id: me.adminId },
      {
        $set: {
          display_name: 'Test Owner',
          last_login_at: newer,
          undertaking_history: [
            { version: 'draft-1', accepted_at: older },
            { version: 'draft-2', accepted_at: newer },
          ],
        },
      },
    );
    const own = await readOwnAccount(h(), me.me);
    expect(own).toMatchObject({
      displayName: 'Test Owner',
      role: 'masjid_admin',
      uiLocale: 'ur',
      phoneEnc: PHONE,
      emailEnc: undefined,
      lastLoginAt: newer,
      masjids: [{ name: 'Test Masjid Alpha', role: 'owner' }],
      undertakings: [
        { version: 'draft-2', acceptedAt: newer },
        { version: 'draft-1', acceptedAt: older },
      ],
      deletionRequestedAt: undefined,
    });
    expect(await readOwnAccount(h(), other.me)).toMatchObject({
      displayName: 'Test Admin',
      masjids: [{ role: 'editor' }],
      undertakings: [],
    });
  });

  it('refuses every scope that is not a signed-in admin, and an unknown one', async () => {
    for (const scope of [publicScope(), systemScope(), deviceScope(newId())])
      expect(await code(readOwnAccount(h(), scope))).toBe('FORBIDDEN');
    expect(await code(readOwnAccount(h(), adminScope({ adminId: newId(), masjids: [] })))).toBe('FORBIDDEN');
  });
});

describe('requestAccountDeletion', () => {
  it('records the date once, deletes nothing, ends no login and is audited without personal data', async () => {
    const masjidId = await masjid();
    const me = await admin(masjidId);
    const before = await raw('admin_users').findOne({ _id: me.adminId });
    const first = await ask(me);
    expect(first.first).toBe(true);
    const again = await ask(me, new Date(first.requestedAt.getTime() + 60_000));
    expect(again).toEqual({ requestedAt: first.requestedAt, first: false });

    const after = await raw('admin_users').findOne({ _id: me.adminId });
    expect(after).toEqual({
      ...before,
      deletion_requested_at: first.requestedAt,
      updated_at: after?.['updated_at'],
    });
    expect(await raw('masjid_admins').countDocuments({ admin_id: me.adminId })).toBe(1);
    expect(await raw('admin_sessions').countDocuments({ admin_id: me.adminId, revoked_at: { $exists: false } })).toBe(
      1,
    );
    expect((await readOwnAccount(h(), me.me)).deletionRequestedAt).toEqual(first.requestedAt);
    const entries = await raw('audit_log').find({ action: 'admin.deletion_request', actor_id: me.adminId }).toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actor_type: 'admin', target_id: me.adminId.toHexString() });
    expect(entries[0]?.['meta'] ?? {}).toEqual({});
  });

  it('needs a fresh step-up on the caller’s own live session', async () => {
    const masjidId = await masjid();
    const stale = await admin(masjidId, 'owner', 6 * 60_000);
    const other = await admin(masjidId);
    expect(await code(ask(stale))).toBe('STEP_UP_REQUIRED');
    // Somebody else's session with a fresh step-up does not help.
    expect(await code(requestAccountDeletion(h(), stale.me, { sessionId: other.sessionId }))).toBe('STEP_UP_REQUIRED');
    await raw('admin_sessions').updateOne({ _id: other.sessionId }, { $set: { revoked_at: new Date() } });
    expect(await code(ask(other))).toBe('STEP_UP_REQUIRED');
    expect(
      await raw('admin_users').countDocuments({ deletion_requested_at: { $exists: true }, _id: stale.adminId }),
    ).toBe(0);
  });

  it('is for active masjid admins only', async () => {
    const me = await admin(await masjid());
    expect(await code(requestAccountDeletion(h(), boss(), { sessionId: me.sessionId }))).toBe('FORBIDDEN');
    expect(await code(requestAccountDeletion(h(), publicScope(), { sessionId: me.sessionId }))).toBe('FORBIDDEN');
    await raw('admin_users').updateOne({ _id: me.adminId }, { $set: { status: 'disabled' } });
    expect(await code(ask(me))).toBe('FORBIDDEN');
    await raw('admin_users').updateOne({ _id: me.adminId }, { $set: { status: 'active', role: 'super_admin' } });
    expect(await code(ask(me))).toBe('FORBIDDEN');
  });
});

describe('cancelAccountDeletion', () => {
  it('takes the own request back, once, and nobody else’s', async () => {
    const masjidId = await masjid();
    const me = await admin(masjidId);
    const other = await admin(masjidId);
    await ask(me);
    await ask(other);
    expect(await cancelAccountDeletion(h(), me.me)).toBe(true);
    expect(await cancelAccountDeletion(h(), me.me)).toBe(false);
    expect(await audited(me.adminId, 'admin.deletion_cancel')).toBe(1);
    expect((await readOwnAccount(h(), me.me)).deletionRequestedAt).toBeUndefined();
    expect((await readOwnAccount(h(), other.me)).deletionRequestedAt).toBeInstanceOf(Date);
    expect(await code(cancelAccountDeletion(h(), boss()))).toBe('FORBIDDEN');
    expect(await code(cancelAccountDeletion(h(), publicScope()))).toBe('FORBIDDEN');
  });
});

describe('the Super Admin’s side', () => {
  it('lists the requests oldest first, says who is the only owner, and counts the open ones on the dashboard', async () => {
    await raw('admin_users').updateMany({}, { $unset: { deletion_requested_at: '' } });
    const [one, two] = [await masjid('Test Masjid One'), await masjid('Test Masjid Two')];
    const owner = await admin(one);
    await addAdminToMasjid(h(), boss(), { masjidId: two, adminId: owner.adminId, role: 'owner' });
    await admin(two); // another owner of Two, in use
    const editor = await admin(one, 'editor');
    await ask(owner);
    await ask(editor);
    const list = await listDeletionRequests(h(), boss());
    expect(list.map((r) => r.adminId.toHexString())).toEqual([owner, editor].map((a) => a.adminId.toHexString()));
    expect(list[0]?.masjids).toEqual(
      expect.arrayContaining([
        { id: one, name: 'Test Masjid One', role: 'owner', onlyOwner: true },
        { id: two, name: 'Test Masjid Two', role: 'owner', onlyOwner: false },
      ]),
    );
    expect(list[1]?.masjids).toEqual([{ id: one, name: 'Test Masjid One', role: 'editor', onlyOwner: false }]);
    expect(JSON.stringify(list)).not.toContain('v1:'); // no phone, no address
    expect((await getDashboard(h(), boss())).attention.deletionRequests).toBe(2);

    // Removed: no task any more, but still on the list until the record is anonymized.
    await remove(one, editor.adminId);
    const after = await listDeletionRequests(h(), boss());
    expect(after[1]).toMatchObject({ masjids: [], removedAt: expect.any(Date) as Date });
    expect((await getDashboard(h(), boss())).attention.deletionRequests).toBe(1);
    for (const scope of [owner.me, publicScope(), systemScope()])
      expect(await code(listDeletionRequests(h(), scope))).toBe('FORBIDDEN');
  });

  it('finished requests never hide an open one: open first, then the last removed, each with its own limit', async () => {
    await raw('admin_users').updateMany({}, { $unset: { deletion_requested_at: '' } });
    const { open, done } = MAX_DELETION_REQUESTS;
    const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 24 * 60 * 60_000);
    // More finished ones than both limits together, all asked before the open ones.
    await raw('admin_users').insertMany(
      Array.from({ length: open + done + 1 }, (_, n) => ({
        _id: newId(),
        display_name: `Test Done ${String(n)}`,
        role: 'masjid_admin',
        status: 'active',
        ui_locale: 'en',
        user_handle: new Binary(randomBytes(32)),
        undertaking_history: [],
        created_at: day(0),
        updated_at: day(0),
        deletion_requested_at: day(0),
        removed_at: day(n),
      })),
    );
    const masjidId = await masjid();
    const [first, second] = [await admin(masjidId, 'editor'), await admin(masjidId, 'editor')];
    await ask(first);
    await ask(second);
    const list = await listDeletionRequests(h(), boss());
    expect(list).toHaveLength(2 + done);
    expect(list.slice(0, 2).map((r) => r.adminId)).toEqual([first.adminId, second.adminId]);
    expect(list[2]?.displayName).toBe(`Test Done ${String(open + done)}`);
    expect(list.slice(2).every((r) => r.removedAt !== undefined)).toBe(true);
    await raw('admin_users').deleteMany({ display_name: /^Test Done / });
  });

  it('the only owner stays until another owner is in use; without a request nothing changes', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId);
    await admin(masjidId, 'editor');
    await ask(owner);
    expect(await code(remove(masjidId, owner.adminId))).toBe('LAST_OWNER');
    expect(await raw('masjid_admins').countDocuments({ admin_id: owner.adminId })).toBe(1);
    // Invited, never logged in: that hands nothing over yet.
    const next = await admin(masjidId);
    await raw('admin_users').updateOne({ _id: next.adminId }, { $set: { status: 'invited' } });
    expect(await code(remove(masjidId, owner.adminId))).toBe('LAST_OWNER');
    // Shutting the account out at once stays possible.
    expect(await code(revokeAdminPasskeys(h(), boss(), { adminId: owner.adminId }))).toBe('ok');
    await raw('admin_users').updateOne({ _id: next.adminId }, { $set: { status: 'active' } });
    expect(await code(remove(masjidId, owner.adminId))).toBe('ok');
    expect(await raw('admin_users').findOne({ _id: owner.adminId })).toHaveProperty('removed_at');
    // The new owner never asked: the Super Admin removes them as before.
    expect(await code(remove(masjidId, next.adminId))).toBe('ok');
  });

  it('an owner whose logins were all removed is nobody to hand over to, until they can log in again', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId);
    const other = await admin(masjidId);
    await ask(owner);
    const onlyOwner = async () =>
      (await listDeletionRequests(h(), boss())).find((r) => r.adminId.equals(owner.adminId))?.masjids[0]?.onlyOwner;
    expect(await onlyOwner()).toBe(false);
    await revokeAdminPasskeys(h(), boss(), { adminId: other.adminId });
    expect(await onlyOwner()).toBe(true);
    expect(await code(remove(masjidId, owner.adminId))).toBe('LAST_OWNER');
    // A sign-in address is a way in too.
    await raw('admin_users').updateOne({ _id: other.adminId }, { $set: { email_hash: new Binary(randomBytes(32)) } });
    expect(await onlyOwner()).toBe(false);
    expect(await code(remove(masjidId, owner.adminId))).toBe('ok');
  });

  it('a removal because of the request is refused when it was taken back; for another reason it goes through', async () => {
    const [one, two] = [await masjid(), await masjid()];
    const editor = await admin(one, 'editor');
    await addAdminToMasjid(h(), boss(), { masjidId: two, adminId: editor.adminId, role: 'editor' });
    await ask(editor);
    const shown = (await getMasjidDetail(h(), boss(), one))?.admins[0]?.deletionRequestedAt;
    expect(shown).toBeInstanceOf(Date);
    await cancelAccountDeletion(h(), editor.me);
    expect(await code(remove(one, editor.adminId, true))).toBe('DELETION_REQUEST_WITHDRAWN');
    expect(await raw('masjid_admins').countDocuments({ admin_id: editor.adminId })).toBe(2);
    expect((await getMasjidDetail(h(), boss(), one))?.admins[0]?.deletionRequestedAt).toBeUndefined();
    expect(await code(remove(one, editor.adminId))).toBe('ok');
    await ask(editor);
    expect(await code(remove(two, editor.adminId, true))).toBe('ok');
  });

  it('a deleted masjid needs no owner', async () => {
    const masjidId = await masjid();
    const owner = await admin(masjidId);
    await ask(owner);
    await changeMasjidStatus(h(), boss(), { masjidId, transition: 'delete', reason: 'Test' });
    expect(await code(remove(masjidId, owner.adminId))).toBe('ok');
  });

  it('two owners who both asked and are removed at the same moment: one of them stays', async () => {
    for (let round = 0; round < 5; round++) {
      const masjidId = await masjid();
      const [a, b] = [await admin(masjidId), await admin(masjidId)];
      await ask(a);
      await ask(b);
      const results = await Promise.all([code(remove(masjidId, a.adminId)), code(remove(masjidId, b.adminId))]);
      expect(results.sort(), `round ${String(round)}`).toEqual(['LAST_OWNER', 'ok']);
      expect(await raw('masjid_admins').countDocuments({ masjid_id: masjidId, role: 'owner' })).toBe(1);
    }
  });

  it('somebody who comes back to a masjid is no longer waiting for the deletion', async () => {
    const [one, two] = [await masjid(), await masjid()];
    const editor = await admin(one, 'editor');
    await ask(editor);
    await remove(one, editor.adminId);
    await addAdminToMasjid(h(), boss(), { masjidId: two, adminId: editor.adminId, role: 'editor' });
    const doc = await raw('admin_users').findOne({ _id: editor.adminId });
    expect(doc).not.toHaveProperty('removed_at');
    expect(doc).not.toHaveProperty('deletion_requested_at');
  });
});

describe('after the removal from the last masjid', () => {
  it('who asked has no login left: passkey, session and links end, audited; name, number and address stay', async () => {
    const [one, two] = [await masjid(), await masjid()];
    const editor = await admin(one, 'editor');
    await addAdminToMasjid(h(), boss(), { masjidId: two, adminId: editor.adminId, role: 'editor' });
    await ask(editor);
    // One masjid is left: nothing ends yet.
    await remove(one, editor.adminId);
    expect(await logIn(editor)).not.toBeNull();
    expect(await audited(editor.adminId, 'credential.revoke')).toBe(0);

    await remove(two, editor.adminId);
    expect(await logIn(editor)).toBeNull();
    for (const name of ['webauthn_credentials', 'admin_sessions'])
      expect(await raw(name).countDocuments({ admin_id: editor.adminId, revoked_at: { $exists: false } }), name).toBe(
        0,
      );
    const entries = await raw('audit_log')
      .find({ action: 'credential.revoke', target_id: editor.adminId.toHexString() })
      .toArray();
    expect(entries).toMatchObject([{ actor_type: 'super_admin', meta: { reason: 'removed_from_masjid' } }]);
    expect(await raw('admin_users').findOne({ _id: editor.adminId })).toMatchObject({
      display_name: 'Test Admin',
      phone_enc: PHONE,
      removed_at: expect.any(Date) as Date,
      deletion_requested_at: expect.any(Date) as Date,
    });
  });

  it('who did not ask keeps the passkey, but cannot ask any more: there is no task behind it', async () => {
    const masjidId = await masjid();
    const editor = await admin(masjidId, 'editor');
    await remove(masjidId, editor.adminId);
    const back = await logIn(editor);
    if (!back) throw new Error('the passkey was refused');
    expect(await code(ask(back))).toBe('INVALID_TRANSITION');
    expect(await code(cancelAccountDeletion(h(), back.me))).toBe('INVALID_TRANSITION');
    expect(await readOwnAccount(h(), back.me)).toMatchObject({
      masjids: [],
      deletionRequestedAt: undefined,
      removedAt: expect.any(Date) as Date,
    });
    expect(await audited(editor.adminId, 'admin.deletion_request')).toBe(0);
    expect((await listDeletionRequests(h(), boss())).some((r) => r.adminId.equals(editor.adminId))).toBe(false);
  });

  it('a finished request cannot be taken back, also with a login that came later', async () => {
    const masjidId = await masjid();
    const editor = await admin(masjidId, 'editor');
    await ask(editor);
    await remove(masjidId, editor.adminId);
    // A login the removal did not end (a record from before that rule).
    await raw('webauthn_credentials').updateMany({ admin_id: editor.adminId }, { $unset: { revoked_at: '' } });
    const back = await logIn(editor);
    if (!back) throw new Error('the passkey was refused');
    const before = await readOwnAccount(h(), back.me);
    expect(before).toMatchObject({
      deletionRequestedAt: expect.any(Date) as Date,
      removedAt: expect.any(Date) as Date,
    });
    expect(await code(cancelAccountDeletion(h(), back.me))).toBe('INVALID_TRANSITION');
    expect(await code(ask(back))).toBe('INVALID_TRANSITION');
    expect((await readOwnAccount(h(), back.me)).deletionRequestedAt).toEqual(before.deletionRequestedAt);
    expect(await audited(editor.adminId, 'admin.deletion_cancel')).toBe(0);
    expect((await listDeletionRequests(h(), boss())).find((r) => r.adminId.equals(editor.adminId))?.removedAt).toEqual(
      before.removedAt,
    );
  });

  it('taking back and removing at the same moment: either the account stays asked for, or the request is gone first', async () => {
    for (let round = 0; round < 5; round++) {
      const masjidId = await masjid();
      const editor = await admin(masjidId, 'editor');
      await ask(editor);
      const [cancelled] = await Promise.all([
        code(cancelAccountDeletion(h(), editor.me)),
        remove(masjidId, editor.adminId),
      ]);
      const doc = await raw('admin_users').findOne({ _id: editor.adminId });
      expect(doc).toHaveProperty('removed_at');
      expect('deletion_requested_at' in (doc ?? {}), `round ${String(round)}: ${cancelled}`).toBe(cancelled !== 'ok');
    }
  });
});

describe('policy (02 §4.1)', () => {
  it('no admin reads, filters by or writes the request through the gateway, their own included', async () => {
    const masjidId = await masjid();
    const me = await admin(masjidId);
    const co = await admin(masjidId, 'editor');
    await ask(co);
    const users = scoped({ scope: me.me, db: await h().db() }, 'admin_users');
    const seen = await users.find({ _id: co.adminId });
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty('deletion_requested_at');
    await expect(users.count({ deletion_requested_at: { $exists: true } })).rejects.toBeInstanceOf(PolicyDeniedError);
    await expect(
      users.updateOne({ _id: me.adminId }, { $set: { deletion_requested_at: new Date() } }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
    // The Super Admin reads it, but sets or clears it only through the state functions.
    const asSuper = scoped({ scope: boss(), db: await h().db() }, 'admin_users');
    expect(await asSuper.count({ _id: co.adminId, deletion_requested_at: { $exists: true } })).toBe(1);
    await expect(
      asSuper.updateOne({ _id: co.adminId }, { $unset: { deletion_requested_at: '' } }),
    ).rejects.toBeInstanceOf(PolicyDeniedError);
  });
});
