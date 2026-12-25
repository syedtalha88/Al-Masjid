// Shutting an admin out must end EVERY way back in (DECISIONS #232): sessions, passkeys, the sign-in e-mail, alert phones, open UPI
// requests and — the gap found while writing the runbooks — every open login link. Against a migrated MongoDB.
import { randomBytes } from 'node:crypto';

import { Binary, Long, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { createDbHandle, type DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { listSuperAdmins } from '../src/repos/index.ts';
import { adminScope, publicScope, superScope } from '../src/scope.ts';
import {
  acceptInviteWithEmail,
  type AccessEnded,
  addAdminToMasjid,
  completeAssertion,
  completeEmailLogin,
  createAddDeviceInvite,
  createAdmin,
  createInvite,
  createMasjid,
  findLoginCredential,
  type InvitePurpose,
  listPasskeys,
  lockSuperAdmin,
  type NewCredential,
  readInvite,
  registerCredential,
  removeAdminFromMasjid,
  removePasskey,
  removeSignInEmail,
  revokeAdminPasskeys,
  revokeAdminSessions,
  revokeSessions,
  setSignInEmail,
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
const CIPHER = 'v1:k1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBB';
let superId: UUID;
const fresh = (id = superId) => superScope(id, new Date());

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};

const credential = (overrides: Partial<NewCredential> = {}): NewCredential => ({
  id: randomBytes(32),
  publicKey: randomBytes(77),
  counter: 0,
  transports: ['internal'],
  backedUp: true,
  deviceType: 'multiDevice',
  label: 'Test phone',
  ...overrides,
});

async function insertSuper(status: 'invited' | 'active' | 'disabled' = 'active'): Promise<UUID> {
  const id = newId();
  await raw('admin_users').insertOne({
    _id: id,
    display_name: 'Test Super',
    role: 'super_admin',
    status,
    ui_locale: 'en',
    user_handle: new Binary(randomBytes(32)),
    undertaking_history: [],
    created_at: new Date(),
    updated_at: new Date(),
  });
  return id;
}

async function masjid(): Promise<UUID> {
  const { id } = await createMasjid(h(), fresh(), {
    name: 'Test Masjid Beta',
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
  return id;
}

/** An open login link of `adminId`, written straight into the collection (whoever made it). */
async function link(adminId: UUID, purpose: InvitePurpose): Promise<Buffer> {
  const tokenHash = randomBytes(32);
  await raw('admin_invites').insertOne({
    _id: newId(),
    admin_id: adminId,
    purpose,
    token_hash: new Binary(tokenHash),
    expires_at: new Date(Date.now() + 60 * 60_000),
    open: true,
    created_by: adminId,
    created_at: new Date(),
  });
  return tokenHash;
}
const register = (inviteTokenHash: Buffer, cred = credential()) =>
  registerCredential(h(), publicScope(), {
    inviteTokenHash,
    credential: cred,
    sessionTokenHash: randomBytes(32),
  });

/** An active masjid admin: one masjid, one passkey, one session with a fresh step-up. */
async function activeAdmin() {
  const adminId = await createAdmin(h(), fresh(), { displayName: 'Test Admin', uiLocale: 'en' });
  const masjidId = await masjid();
  await addAdminToMasjid(h(), fresh(), { masjidId, adminId, role: 'owner' });
  const cred = credential();
  const { sessionId } = await register(await link(adminId, 'register'), cred);
  await raw('admin_sessions').updateOne({ _id: sessionId }, { $set: { step_up_at: new Date() } });
  const me = adminScope({ adminId, masjids: [{ id: masjidId, role: 'owner' }] });
  return { adminId, masjidId, sessionId, cred, me };
}

const openLinks = (adminId: UUID) => raw('admin_invites').countDocuments({ admin_id: adminId, open: true });
const live = (name: string, adminId: UUID) =>
  raw(name).countDocuments({ admin_id: adminId, revoked_at: { $exists: false } });
const audits = (adminId: UUID, action: string) =>
  raw('audit_log').find({ action, target_id: adminId.toHexString() }).toArray();

beforeAll(async () => {
  test = await createTestDatabase('admin_lockout');
  await runMigrations(t().db, MIGRATIONS);
  handle = createDbHandle({ uri: testMongoUri(), database: t().name, process: 'script', local: true });
  superId = await insertSuper();
});

afterAll(async () => {
  await handle?.close();
  await test?.dispose();
});

describe('login links end with the lock-out', () => {
  it('“Remove all logins” and “Log out everywhere” close every open link of the admin, audited', async () => {
    for (const revoke of [revokeAdminPasskeys, revokeAdminSessions]) {
      const admin = await activeAdmin();
      const bystander = await activeAdmin();
      const othersLink = await link(bystander.adminId, 'add_device');
      const links = [await link(admin.adminId, 'add_device'), await link(admin.adminId, 'recovery')];
      await revoke(h(), fresh(), { adminId: admin.adminId, requestId: 'r-links' });
      for (const tokenHash of links) {
        expect(await readInvite(h(), publicScope(), { tokenHash })).toBeNull();
        expect(await code(register(tokenHash))).toBe('INVITE_INVALID');
      }
      expect(await openLinks(admin.adminId)).toBe(0);
      expect(await audits(admin.adminId, 'invite.close')).toMatchObject([
        {
          actor_type: 'super_admin',
          actor_id: superId,
          meta: { reason: 'revoked_by_super_admin', count: 2 },
          request_id: 'r-links',
        },
      ]);
      expect(await readInvite(h(), publicScope(), { tokenHash: othersLink })).not.toBeNull();
      // Nothing left to close: no second entry.
      await revoke(h(), fresh(), { adminId: admin.adminId });
      expect(await audits(admin.adminId, 'invite.close')).toHaveLength(1);
    }
  });

  it('a new “lost phone” link closes every other link; only the new one works', async () => {
    const admin = await activeAdmin();
    const old = [await link(admin.adminId, 'add_device'), await link(admin.adminId, 'recovery')];
    const recovery = randomBytes(32);
    await createInvite(h(), fresh(), { adminId: admin.adminId, purpose: 'recovery', tokenHash: recovery });
    for (const tokenHash of old) expect(await code(register(tokenHash))).toBe('INVITE_INVALID');
    expect(await audits(admin.adminId, 'invite.close')).toMatchObject([{ meta: { reason: 'recovery', count: 2 } }]);
    expect(await code(register(recovery))).toBe('ok');
    // The everyday links keep the other purposes open (one open link per purpose, as before).
    const more = await activeAdmin();
    const pending = await link(more.adminId, 'recovery');
    await createInvite(h(), fresh(), { adminId: more.adminId, purpose: 'add_device', tokenHash: randomBytes(32) });
    expect(await readInvite(h(), publicScope(), { tokenHash: pending })).not.toBeNull();
  });

  it('using the recovery link ends the lost phone completely: its passkey, sessions and links made meanwhile', async () => {
    const admin = await activeAdmin();
    const recovery = randomBytes(32);
    await createInvite(h(), fresh(), { adminId: admin.adminId, purpose: 'recovery', tokenHash: recovery });
    // The thief, still logged in on the lost phone, makes a link before the admin uses theirs.
    const thiefLink = randomBytes(32);
    await createAddDeviceInvite(h(), admin.me, { tokenHash: thiefLink, sessionId: admin.sessionId });
    // The phone in the admin's hand may be the one that holds the old passkey: it is not excluded.
    expect((await readInvite(h(), publicScope(), { tokenHash: recovery }))?.existingCredentials).toEqual([]);
    const next = credential();
    const { sessionId } = await register(recovery, next);
    expect(await findLoginCredential(h(), publicScope(), admin.cred.id)).toBeNull();
    expect(await findLoginCredential(h(), publicScope(), next.id)).not.toBeNull();
    expect(await code(register(thiefLink))).toBe('INVITE_INVALID');
    expect(await live('webauthn_credentials', admin.adminId)).toBe(1);
    expect(
      (
        await raw('admin_sessions')
          .find({ admin_id: admin.adminId, revoked_at: { $exists: false } })
          .toArray()
      ).map((s) => s._id.toHexString()),
    ).toEqual([sessionId.toHexString()]);
    expect(await audits(admin.adminId, 'credential.revoke')).toMatchObject([
      { actor_type: 'admin', actor_id: admin.adminId, meta: { reason: 'recovery' } },
    ]);
  });

  it('a recovery link accepted with an e-mail code ends the old passkey and links too', async () => {
    const admin = await activeAdmin();
    const recovery = randomBytes(32);
    await createInvite(h(), fresh(), { adminId: admin.adminId, purpose: 'recovery', tokenHash: recovery });
    const thiefLink = randomBytes(32);
    await createAddDeviceInvite(h(), admin.me, { tokenHash: thiefLink, sessionId: admin.sessionId });
    const emailHash = randomBytes(32);
    await acceptInviteWithEmail(h(), publicScope(), {
      inviteTokenHash: recovery,
      adminId: admin.adminId,
      emailHash,
      emailEnc: CIPHER,
      sessionTokenHash: randomBytes(32),
      now: new Date(),
    });
    expect(await live('webauthn_credentials', admin.adminId)).toBe(0);
    expect(await live('admin_sessions', admin.adminId)).toBe(1);
    expect(await code(register(thiefLink))).toBe('INVITE_INVALID');
    expect(await raw('admin_users').findOne({ _id: admin.adminId })).toMatchObject({ email_enc: CIPHER });
  });

  it('“Log out all devices” closes the admin’s own open links; logging out one device does not', async () => {
    const admin = await activeAdmin();
    const own = await link(admin.adminId, 'add_device');
    await revokeSessions(h(), admin.me, { sessionId: admin.sessionId, reason: 'logout' });
    expect(await readInvite(h(), publicScope(), { tokenHash: own })).not.toBeNull();
    await revokeSessions(h(), admin.me, { reason: 'revoked_by_admin' });
    expect(await readInvite(h(), publicScope(), { tokenHash: own })).toBeNull();
    expect(await audits(admin.adminId, 'invite.close')).toMatchObject([
      { actor_type: 'admin', meta: { reason: 'revoked_by_admin', count: 1 } },
    ]);
  });

  it('a possibly copied passkey (sign counter) also closes the links it could have made, not a recovery link', async () => {
    const admin = await activeAdmin();
    const counted = credential({ counter: 9 });
    await register(await link(admin.adminId, 'add_device'), counted);
    const made = await link(admin.adminId, 'add_device');
    const recovery = await link(admin.adminId, 'recovery');
    const found = await findLoginCredential(h(), publicScope(), counted.id);
    if (!found) throw new Error('credential not found');
    expect(
      await code(
        completeAssertion(h(), publicScope(), {
          credentialDocId: found.credentialDocId,
          newCounter: 9,
          sessionTokenHash: randomBytes(32),
        }),
      ),
    ).toBe('COUNTER_REGRESSION');
    expect(await readInvite(h(), publicScope(), { tokenHash: made })).toBeNull();
    expect(await readInvite(h(), publicScope(), { tokenHash: recovery })).not.toBeNull();
  });
});

describe('removing an admin from a masjid', () => {
  it('from the last one: sessions, alert phones and links end; from one of two: they stay', async () => {
    const admin = await activeAdmin();
    const second = await masjid();
    await addAdminToMasjid(h(), fresh(), { masjidId: second, adminId: admin.adminId, role: 'editor' });
    await raw('admin_push_subscriptions').insertOne(
      {
        _id: newId(),
        admin_id: admin.adminId,
        endpoint: `https://fcm.googleapis.com/fcm/send/removed-${admin.adminId.toHexString()}`,
        created_at: new Date(),
      },
      { bypassDocumentValidation: true },
    );
    const open = await link(admin.adminId, 'add_device');
    await removeAdminFromMasjid(h(), fresh(), { masjidId: admin.masjidId, adminId: admin.adminId });
    expect(await live('admin_sessions', admin.adminId)).toBe(1);
    expect(await readInvite(h(), publicScope(), { tokenHash: open })).not.toBeNull();

    await removeAdminFromMasjid(h(), fresh(), { masjidId: second, adminId: admin.adminId });
    expect(await live('admin_sessions', admin.adminId)).toBe(0);
    expect(await raw('admin_push_subscriptions').countDocuments({ admin_id: admin.adminId })).toBe(0);
    expect(await code(register(open))).toBe('INVITE_INVALID');
    expect(await audits(admin.adminId, 'invite.close')).toMatchObject([
      { meta: { reason: 'removed_from_masjid', count: 1 } },
    ]);
    expect(await audits(admin.adminId, 'session.revoke')).toMatchObject([
      { meta: { reason: 'removed_from_masjid', count: 1 } },
    ]);
  });

  it('no new login while they are removed: no link is made, and an open one opens nothing; the kept passkey logs in', async () => {
    const admin = await activeAdmin();
    await removeAdminFromMasjid(h(), fresh(), { masjidId: admin.masjidId, adminId: admin.adminId });
    for (const purpose of ['register', 'add_device', 'recovery'] as const)
      expect(
        await code(createInvite(h(), fresh(), { adminId: admin.adminId, purpose, tokenHash: randomBytes(32) })),
        purpose,
      ).toBe('NOT_MEMBER');
    expect(await openLinks(admin.adminId)).toBe(0);
    // A link that is open all the same: invalid like any other, not used up, and nothing is stored or ended.
    for (const purpose of ['register', 'add_device', 'recovery'] as const) {
      const left = await link(admin.adminId, purpose);
      expect(await readInvite(h(), publicScope(), { tokenHash: left }), purpose).toBeNull();
      expect(await code(register(left)), purpose).toBe('INVITE_INVALID');
    }
    expect(await openLinks(admin.adminId)).toBe(3);
    expect(await live('webauthn_credentials', admin.adminId)).toBe(1);
    // On purpose (DECISIONS #232, #249): who did not ask for a deletion keeps the passkey, without a masjid. It opens a
    // session, from which no further phone can be added.
    const found = await findLoginCredential(h(), publicScope(), admin.cred.id);
    if (!found) throw new Error('the passkey was refused');
    const { sessionId } = await completeAssertion(h(), publicScope(), {
      credentialDocId: found.credentialDocId,
      newCounter: 0,
      sessionTokenHash: randomBytes(32),
    });
    await raw('admin_sessions').updateOne({ _id: sessionId }, { $set: { step_up_at: new Date() } });
    const me = adminScope({ adminId: admin.adminId, masjids: [] });
    expect(await code(createAddDeviceInvite(h(), me, { tokenHash: randomBytes(32), sessionId }))).toBe('FORBIDDEN');
  });

  it('coming back works: added to a masjid again, they get a link and register a passkey with it', async () => {
    const admin = await activeAdmin();
    await removeAdminFromMasjid(h(), fresh(), { masjidId: admin.masjidId, adminId: admin.adminId });
    await addAdminToMasjid(h(), fresh(), { masjidId: admin.masjidId, adminId: admin.adminId, role: 'member' });
    const tokenHash = randomBytes(32);
    await createInvite(h(), fresh(), { adminId: admin.adminId, purpose: 'add_device', tokenHash });
    expect(await readInvite(h(), publicScope(), { tokenHash })).toMatchObject({ adminId: admin.adminId });
    const cred = credential();
    expect(await register(tokenHash, cred)).toMatchObject({ adminId: admin.adminId, role: 'masjid_admin' });
    expect(await findLoginCredential(h(), publicScope(), cred.id)).toMatchObject({ adminId: admin.adminId });
    expect(await live('webauthn_credentials', admin.adminId)).toBe(2);
  });
});

describe('a request already on its way when the lock-out commits', () => {
  it('cannot leave a link or a sign-in address behind', async () => {
    for (let round = 0; round < 6; round += 1) {
      const admin = await activeAdmin();
      const thiefLink = randomBytes(32);
      await Promise.all([
        revokeAdminPasskeys(h(), fresh(), { adminId: admin.adminId }),
        code(createAddDeviceInvite(h(), admin.me, { tokenHash: thiefLink, sessionId: admin.sessionId })),
        code(
          setSignInEmail(h(), admin.me, {
            sessionId: admin.sessionId,
            emailHash: randomBytes(32),
            emailEnc: CIPHER,
            now: new Date(),
          }),
        ),
      ]);
      expect(await openLinks(admin.adminId), `round ${String(round)}`).toBe(0);
      expect(await raw('admin_users').findOne({ _id: admin.adminId })).not.toHaveProperty('email_hash');
    }
  });

  it('a session that has ended cannot set a sign-in address any more', async () => {
    const admin = await activeAdmin();
    await revokeAdminSessions(h(), fresh(), { adminId: admin.adminId });
    expect(
      await code(
        setSignInEmail(h(), admin.me, {
          sessionId: admin.sessionId,
          emailHash: randomBytes(32),
          emailEnc: CIPHER,
          now: new Date(),
        }),
      ),
    ).toBe('SESSION_INVALID');
  });
});

describe('the masjid-admin actions never touch a Super Admin', () => {
  it('no login link, no revoke of logins or sessions for another Super Admin or oneself', async () => {
    const other = await insertSuper();
    await register(await link(other, 'register'));
    for (const adminId of [other, superId]) {
      for (const purpose of ['register', 'add_device', 'recovery'] as const) {
        expect(await code(createInvite(h(), fresh(), { adminId, purpose, tokenHash: randomBytes(32) }))).toBe(
          'FORBIDDEN',
        );
      }
      expect(await code(revokeAdminPasskeys(h(), fresh(), { adminId }))).toBe('FORBIDDEN');
      expect(await code(revokeAdminSessions(h(), fresh(), { adminId }))).toBe('FORBIDDEN');
      expect(await openLinks(adminId)).toBe(0);
    }
    expect(await live('webauthn_credentials', other)).toBe(1);
    expect(await live('admin_sessions', other)).toBe(1);
  });
});

/** Adds a passkey + session to the admin; returns the session and the credential's document id. */
async function secondPhone(adminId: UUID) {
  const cred = credential();
  const { sessionId } = await register(await link(adminId, 'add_device'), cred);
  const doc = await raw('webauthn_credentials').findOne({ admin_id: adminId, credential_id: new Binary(cred.id) });
  if (!doc) throw new Error('credential not stored');
  return { sessionId, passkeyId: doc._id, cred };
}
const passkeyOf = async (admin: { cred: NewCredential }) => {
  const found = await findLoginCredential(h(), publicScope(), admin.cred.id);
  if (!found) throw new Error('credential not found');
  return found.credentialDocId;
};
const stepUp = (sessionId: UUID, at = new Date()) =>
  raw('admin_sessions').updateOne({ _id: sessionId }, { $set: { step_up_at: at } });

describe('removePasskey (F81)', () => {
  it('removes the lost phone: its passkey, every other session, alert phones and links; this phone stays', async () => {
    const admin = await activeAdmin(); // this phone
    const lost = await secondPhone(admin.adminId);
    for (const [label, session_id] of [
      ['this', admin.sessionId],
      ['lost', lost.sessionId],
    ] as const) {
      await raw('admin_push_subscriptions').insertOne(
        {
          _id: newId(),
          admin_id: admin.adminId,
          session_id,
          endpoint: `https://fcm.googleapis.com/fcm/send/${label}-${admin.adminId.toHexString()}`,
          created_at: new Date(),
        },
        { bypassDocumentValidation: true },
      );
    }
    const open = await link(admin.adminId, 'add_device');
    const result = await removePasskey(h(), admin.me, {
      passkeyId: lost.passkeyId,
      sessionId: admin.sessionId,
      requestId: 'r-remove',
    });
    expect(result).toEqual({ signedOut: false, emailLogin: 'none', role: 'masjid_admin' });
    expect(await findLoginCredential(h(), publicScope(), lost.cred.id)).toBeNull();
    expect(await findLoginCredential(h(), publicScope(), admin.cred.id)).not.toBeNull();
    expect(await raw('admin_sessions').findOne({ _id: lost.sessionId })).toMatchObject({
      revoked_reason: 'credential_revoked',
    });
    expect(await raw('admin_sessions').findOne({ _id: admin.sessionId })).not.toHaveProperty('revoked_at');
    expect(
      (await raw('admin_push_subscriptions').find({ admin_id: admin.adminId }).toArray()).map((s) => s['session_id']),
    ).toEqual([admin.sessionId]);
    expect(await code(register(open))).toBe('INVITE_INVALID');
    expect(await audits(admin.adminId, 'credential.revoke')).toMatchObject([
      { actor_type: 'admin', actor_id: admin.adminId, meta: { reason: 'revoked_by_admin' }, request_id: 'r-remove' },
    ]);
    expect(await audits(admin.adminId, 'session.revoke')).toMatchObject([
      { meta: { reason: 'credential_revoked', count: 1 } },
    ]);
    // Again, or a made-up id: not there.
    expect(await removePasskey(h(), admin.me, { passkeyId: lost.passkeyId, sessionId: admin.sessionId })).toBeNull();
  });

  it('removing the passkey of the phone in hand ends this session too — also when it only confirmed the step-up', async () => {
    const admin = await activeAdmin();
    await secondPhone(admin.adminId);
    expect(
      await removePasskey(h(), admin.me, { passkeyId: await passkeyOf(admin), sessionId: admin.sessionId }),
    ).toMatchObject({ signedOut: true });
    expect(await live('admin_sessions', admin.adminId)).toBe(0);

    const other = await activeAdmin();
    const phone = await secondPhone(other.adminId);
    await completeAssertion(h(), publicScope(), {
      credentialDocId: phone.passkeyId,
      newCounter: 0,
      sessionTokenHash: randomBytes(32),
      stepUpSessionId: other.sessionId,
    });
    expect(
      await removePasskey(h(), other.me, { passkeyId: phone.passkeyId, sessionId: other.sessionId }),
    ).toMatchObject({ signedOut: true });
  });

  it('AN3: the list says which passkey this session uses: removing that one logs this phone out', async () => {
    const admin = await activeAdmin();
    const phone = await secondPhone(admin.adminId);
    const current = async (sessionId: UUID) =>
      (await listPasskeys(h(), admin.me, sessionId)).filter((p) => p.current).map((p) => p.id.toHexString());
    expect(await current(admin.sessionId)).toEqual([(await passkeyOf(admin)).toHexString()]);
    expect(await current(phone.sessionId)).toEqual([phone.passkeyId.toHexString()]);
    expect(await current((await activeAdmin()).sessionId)).toEqual([]); // somebody else's session
  });

  it('never the last way in; a masjid admin’s e-mail login counts, unless it was removed', async () => {
    const admin = await activeAdmin();
    const only = { passkeyId: await passkeyOf(admin), sessionId: admin.sessionId };
    expect(await code(removePasskey(h(), admin.me, only))).toBe('LAST_SIGN_IN_METHOD');
    expect(await live('webauthn_credentials', admin.adminId)).toBe(1);
    await setSignInEmail(h(), admin.me, {
      sessionId: admin.sessionId,
      emailHash: randomBytes(32),
      emailEnc: CIPHER,
      now: new Date(),
    });
    expect(await removePasskey(h(), admin.me, only)).toMatchObject({ signedOut: true });

    const superAdmin = await insertSuper('invited');
    const { sessionId } = await register(await link(superAdmin, 'register'));
    await stepUp(sessionId);
    const [key] = await raw('webauthn_credentials').find({ admin_id: superAdmin }).toArray();
    if (!key) throw new Error('no passkey');
    expect(await code(removePasskey(h(), superScope(superAdmin), { passkeyId: key._id, sessionId }))).toBe(
      'LAST_SIGN_IN_METHOD',
    );
  });

  it('needs a fresh step-up on the caller’s own live session; another admin’s passkey is “not there”', async () => {
    const admin = await activeAdmin();
    const phone = await secondPhone(admin.adminId);
    const other = await activeAdmin();
    await secondPhone(other.adminId);
    const remove = (sessionId: UUID, passkeyId = phone.passkeyId) =>
      code(removePasskey(h(), admin.me, { passkeyId, sessionId }));
    await raw('admin_sessions').updateOne({ _id: admin.sessionId }, { $unset: { step_up_at: '' } });
    expect(await remove(admin.sessionId)).toBe('STEP_UP_REQUIRED');
    await stepUp(admin.sessionId, new Date(Date.now() - 6 * 60_000));
    expect(await remove(admin.sessionId)).toBe('STEP_UP_REQUIRED');
    expect(await remove(other.sessionId)).toBe('STEP_UP_REQUIRED'); // someone else's stepped-up session
    await stepUp(admin.sessionId);
    expect(
      await removePasskey(h(), admin.me, { passkeyId: await passkeyOf(other), sessionId: admin.sessionId }),
    ).toBeNull();
    expect(await live('webauthn_credentials', other.adminId)).toBe(2);
    expect(await code(removePasskey(h(), publicScope(), { passkeyId: newId(), sessionId: newId() }))).toBe('FORBIDDEN');
    await raw('admin_users').updateOne({ _id: admin.adminId }, { $set: { status: 'disabled' } });
    expect(await remove(admin.sessionId)).toBe('FORBIDDEN');
  });

  it('two removals at once (or one with “Remove e-mail login”) always leave one way in', async () => {
    for (let round = 0; round < 6; round += 1) {
      const admin = await activeAdmin();
      const phone = await secondPhone(admin.adminId);
      await stepUp(phone.sessionId);
      let told = 0;
      const onAccessEnded = () => (told += 1);
      const results = await Promise.all([
        code(removePasskey(h(), admin.me, { passkeyId: phone.passkeyId, sessionId: admin.sessionId, onAccessEnded })),
        code(
          removePasskey(h(), admin.me, {
            passkeyId: await passkeyOf(admin),
            sessionId: phone.sessionId,
            onAccessEnded,
          }),
        ),
      ]);
      expect(told).toBe(1); // once for the one that was committed: not for the refused one, nor for a retry
      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(await live('webauthn_credentials', admin.adminId)).toBe(1);

      const mailed = await activeAdmin();
      await setSignInEmail(h(), mailed.me, {
        sessionId: mailed.sessionId,
        emailHash: randomBytes(32),
        emailEnc: CIPHER,
        now: new Date(),
      });
      const passkeyId = await passkeyOf(mailed);
      await Promise.all([
        code(removePasskey(h(), mailed.me, { passkeyId, sessionId: mailed.sessionId })),
        code(removeSignInEmail(h(), mailed.me, { now: new Date() })),
      ]);
      const user = await raw('admin_users').findOne({ _id: mailed.adminId });
      const ways = (await live('webauthn_credentials', mailed.adminId)) + (user?.['email_hash'] ? 1 : 0);
      expect(ways, `round ${String(round)}`).toBe(1);
    }
  });
});

/** Proves a sign-in address for the admin on this session; returns what a login with it needs. */
async function withEmail(admin: { adminId: UUID; me: ReturnType<typeof adminScope>; sessionId: UUID }) {
  const emailHash = randomBytes(32);
  await setSignInEmail(h(), admin.me, { sessionId: admin.sessionId, emailHash, emailEnc: CIPHER, now: new Date() });
  return emailHash;
}
const emailLogin = (adminId: UUID, emailHash: Buffer) =>
  code(
    completeEmailLogin(h(), publicScope(), {
      adminId,
      emailHash,
      sessionTokenHash: randomBytes(32),
      now: new Date(),
    }),
  );
/** A login with a sign counter that went backwards (04 §3). */
const regress = (credentialDocId: UUID) =>
  code(completeAssertion(h(), publicScope(), { credentialDocId, newCounter: 9, sessionTokenHash: randomBytes(32) }));

describe('the sign-in e-mail of a lost phone (review of #232, AM1)', () => {
  it('ends with the removed passkey while another passkey is left — also a code already mailed', async () => {
    const admin = await activeAdmin();
    const lost = await secondPhone(admin.adminId);
    const emailHash = await withEmail(admin);
    expect(await removePasskey(h(), admin.me, { passkeyId: lost.passkeyId, sessionId: admin.sessionId })).toMatchObject(
      { signedOut: false, emailLogin: 'removed' },
    );
    expect(await emailLogin(admin.adminId, emailHash)).toBe('SIGN_IN_INVALID');
    const user = await raw('admin_users').findOne({ _id: admin.adminId });
    for (const field of ['email_enc', 'email_hash', 'email_verified_at']) expect(user).not.toHaveProperty(field);
    expect(await audits(admin.adminId, 'auth.email_remove')).toMatchObject([
      { actor_type: 'admin', meta: { reason: 'credential_revoked' } },
    ]);
    expect(await findLoginCredential(h(), publicScope(), admin.cred.id)).not.toBeNull();
  });

  it('stays when it is the only way in left', async () => {
    const admin = await activeAdmin();
    const emailHash = await withEmail(admin);
    expect(
      await removePasskey(h(), admin.me, { passkeyId: await passkeyOf(admin), sessionId: admin.sessionId }),
    ).toMatchObject({ signedOut: true, emailLogin: 'kept' });
    expect(await emailLogin(admin.adminId, emailHash)).toBe('ok');
  });

  it('AN3: stays when the login of the phone in hand goes: the passkey that is left may be a phone long gone', async () => {
    const admin = await activeAdmin();
    await secondPhone(admin.adminId); // the old phone, not usable any more; the server can't know
    const emailHash = await withEmail(admin);
    expect(
      await removePasskey(h(), admin.me, { passkeyId: await passkeyOf(admin), sessionId: admin.sessionId }),
    ).toMatchObject({ signedOut: true, emailLogin: 'kept' });
    expect(await emailLogin(admin.adminId, emailHash)).toBe('ok');
    expect(await audits(admin.adminId, 'auth.email_remove')).toHaveLength(0);
  });

  it('AP2: ends with the phone in hand when asked to (a lost phone may share that login), but never as the last way in', async () => {
    for (const another of [true, false]) {
      const admin = await activeAdmin();
      if (another) await secondPhone(admin.adminId);
      const emailHash = await withEmail(admin);
      const passkeyId = await passkeyOf(admin);
      expect(
        await removePasskey(h(), admin.me, { passkeyId, sessionId: admin.sessionId, endEmailLogin: true }),
      ).toMatchObject({ signedOut: true, emailLogin: another ? 'removed' : 'kept' });
      expect(await emailLogin(admin.adminId, emailHash)).toBe(another ? 'SIGN_IN_INVALID' : 'ok');
    }
  });

  it('a possibly copied passkey: the address ends too, unless it is the only way in left', async () => {
    for (const another of [true, false]) {
      const admin = await activeAdmin();
      const emailHash = await withEmail(admin);
      const passkeyId = await passkeyOf(admin);
      if (another) await secondPhone(admin.adminId);
      await raw('webauthn_credentials').updateOne({ _id: passkeyId }, { $set: { sign_count: Long.fromNumber(9) } });
      expect(await regress(passkeyId)).toBe('COUNTER_REGRESSION');
      expect(await emailLogin(admin.adminId, emailHash)).toBe(another ? 'SIGN_IN_INVALID' : 'ok');
    }
  });
});

describe('a recovery link is the Super Admin’s to close (review of #232, AL1)', () => {
  it('“Log out all devices” and removing a passkey leave it open: a thief can’t cut off the way back', async () => {
    const admin = await activeAdmin();
    const phone = await secondPhone(admin.adminId);
    const recovery = await link(admin.adminId, 'recovery');
    const added = await link(admin.adminId, 'add_device');
    await removePasskey(h(), admin.me, { passkeyId: phone.passkeyId, sessionId: admin.sessionId });
    expect(await readInvite(h(), publicScope(), { tokenHash: added })).toBeNull();
    expect(await readInvite(h(), publicScope(), { tokenHash: recovery })).not.toBeNull();
    await revokeSessions(h(), admin.me, { reason: 'revoked_by_admin' });
    expect(await readInvite(h(), publicScope(), { tokenHash: recovery })).not.toBeNull();
  });
});

describe('at the same moment (review of #232, AL2, AL3)', () => {
  it('removed from the last two masjids at once: out altogether', async () => {
    for (let round = 0; round < 6; round += 1) {
      const admin = await activeAdmin();
      const second = await masjid();
      await addAdminToMasjid(h(), fresh(), { masjidId: second, adminId: admin.adminId, role: 'editor' });
      const { adminId } = admin;
      await Promise.all(
        [admin.masjidId, second].map((masjidId) => removeAdminFromMasjid(h(), fresh(), { masjidId, adminId })),
      );
      expect(await live('admin_sessions', adminId), `round ${String(round)}`).toBe(0);
      expect(await raw('admin_users').findOne({ _id: adminId })).toHaveProperty('removed_at');
    }
  });

  it('added to one masjid while removed from the only other one: never “removed” with a masjid', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { adminId, masjidId } = await activeAdmin();
      const next = await masjid();
      await Promise.all([
        removeAdminFromMasjid(h(), fresh(), { masjidId, adminId }),
        addAdminToMasjid(h(), fresh(), { masjidId: next, adminId, role: 'editor' }),
      ]);
      expect(await raw('admin_users').findOne({ _id: adminId }), `round ${String(round)}`).not.toHaveProperty(
        'removed_at',
      );
    }
  });

  it('a link made while a copied passkey is found out does not survive', async () => {
    for (let round = 0; round < 12; round += 1) {
      const admin = await activeAdmin();
      const passkeyId = await passkeyOf(admin);
      await raw('webauthn_credentials').updateOne({ _id: passkeyId }, { $set: { sign_count: Long.fromNumber(9) } });
      const [found] = await Promise.all([
        regress(passkeyId),
        code(createAddDeviceInvite(h(), admin.me, { tokenHash: randomBytes(32), sessionId: admin.sessionId })),
      ]);
      expect(found).toBe('COUNTER_REGRESSION');
      expect(await openLinks(admin.adminId), `round ${String(round)}`).toBe(0);
    }
  });
});

describe('whom to tell when access ends (review of #232, AM2)', () => {
  const phone = (adminId: UUID, sessionId: UUID | null, label: string) =>
    raw('admin_push_subscriptions').insertOne(
      {
        _id: newId(),
        admin_id: adminId,
        ...(sessionId ? { session_id: sessionId } : {}),
        endpoint: `https://fcm.googleapis.com/fcm/send/${label}-${adminId.toHexString()}`,
        p256dh: 'A'.repeat(87),
        auth: 'B'.repeat(22),
        created_at: new Date(),
      },
      { bypassDocumentValidation: true },
    );
  it('the phones that had alerts until now, and the address from before; not a phone whose session was over', async () => {
    const admin = await activeAdmin();
    const [expired, revoked] = [await secondPhone(admin.adminId), await secondPhone(admin.adminId)];
    await raw('admin_sessions').updateOne({ _id: expired.sessionId }, { $set: { idle_expires_at: new Date(0) } });
    await raw('admin_sessions').updateOne({ _id: revoked.sessionId }, { $set: { revoked_at: new Date() } });
    await phone(admin.adminId, admin.sessionId, 'live');
    await phone(admin.adminId, expired.sessionId, 'expired');
    await phone(admin.adminId, revoked.sessionId, 'revoked');
    await phone(admin.adminId, null, 'unlinked');
    await withEmail(admin);
    const ended: AccessEnded[] = [];
    const onAccessEnded = (value: AccessEnded) => ended.push(value);
    expect(await code(revokeAdminPasskeys(h(), superScope(superId), { adminId: admin.adminId, onAccessEnded }))).toBe(
      'STEP_UP_REQUIRED',
    );
    expect(ended).toEqual([]);
    await revokeAdminPasskeys(h(), fresh(), { adminId: admin.adminId, onAccessEnded });
    expect(ended).toEqual([
      {
        role: 'masjid_admin',
        displayName: 'Test Admin',
        uiLocale: 'en',
        emailEnc: CIPHER,
        phones: [
          {
            endpoint: `https://fcm.googleapis.com/fcm/send/live-${admin.adminId.toHexString()}`,
            p256dh: 'A'.repeat(87),
            auth: 'B'.repeat(22),
          },
        ],
      },
    ]);
  });
});

describe('lockSuperAdmin (F81)', () => {
  /** An active Super Admin with one passkey and one session. */
  async function superWithLogin() {
    const adminId = await insertSuper('invited');
    const cred = credential();
    await register(await link(adminId, 'register'), cred);
    return { adminId, cred };
  }

  it('ends everything the other Super Admin has, for good; audited; listed as locked', async () => {
    const other = await superWithLogin();
    const open = await link(other.adminId, 'add_device');
    await lockSuperAdmin(h(), fresh(), { adminId: other.adminId, requestId: 'r-lock' });
    expect(await raw('admin_users').findOne({ _id: other.adminId })).toMatchObject({ status: 'disabled' });
    expect(await findLoginCredential(h(), publicScope(), other.cred.id)).toBeNull();
    expect(await live('webauthn_credentials', other.adminId)).toBe(0);
    expect(await live('admin_sessions', other.adminId)).toBe(0);
    expect(await code(register(open))).toBe('INVITE_INVALID');
    expect(await audits(other.adminId, 'admin.lock')).toMatchObject([
      { actor_type: 'super_admin', actor_id: superId, meta: { role: 'super_admin' }, request_id: 'r-lock' },
    ]);
    const listed = await listSuperAdmins(h(), fresh());
    expect(listed.find((row) => row.id.equals(other.adminId))).toMatchObject({
      displayName: 'Test Super',
      status: 'disabled',
    });
    expect(await code(lockSuperAdmin(h(), fresh(), { adminId: other.adminId }))).toBe('ADMIN_NOT_FOUND');
  });

  it('refuses oneself, a masjid admin, no step-up, other scopes, and a caller who is locked already', async () => {
    const other = await superWithLogin();
    const admin = await activeAdmin();
    const lock = (scope: Parameters<typeof lockSuperAdmin>[1], adminId = other.adminId) =>
      code(lockSuperAdmin(h(), scope, { adminId }));
    expect(await lock(fresh(), superId)).toBe('CANNOT_LOCK_SELF');
    expect(await lock(fresh(), admin.adminId)).toBe('ADMIN_NOT_FOUND');
    expect(await lock(fresh(), newId())).toBe('ADMIN_NOT_FOUND');
    expect(await lock(superScope(superId))).toBe('STEP_UP_REQUIRED');
    expect(await lock(superScope(superId, new Date(Date.now() - 6 * 60_000)))).toBe('STEP_UP_REQUIRED');
    expect(await lock(admin.me)).toBe('FORBIDDEN');
    expect(await lock(fresh(await insertSuper('disabled')))).toBe('FORBIDDEN');
    expect(await code(listSuperAdmins(h(), admin.me))).toBe('FORBIDDEN');
    expect(await raw('admin_users').findOne({ _id: other.adminId })).toMatchObject({ status: 'active' });
  });

  it('two Super Admins locking each other at once: exactly one stays active', async () => {
    for (let round = 0; round < 6; round += 1) {
      const a = await superWithLogin();
      const b = await superWithLogin();
      const results = await Promise.all([
        code(lockSuperAdmin(h(), fresh(a.adminId), { adminId: b.adminId })),
        code(lockSuperAdmin(h(), fresh(b.adminId), { adminId: a.adminId })),
      ]);
      expect(results.slice().sort(), `round ${String(round)}`).toEqual(['FORBIDDEN', 'ok']);
      expect(await raw('admin_users').countDocuments({ _id: { $in: [a.adminId, b.adminId] }, status: 'active' })).toBe(
        1,
      );
    }
  });
});
