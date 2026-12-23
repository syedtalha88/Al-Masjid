// Shutting an admin out must end EVERY way back in (DECISIONS #232): sessions, passkeys, the sign-in e-mail, alert phones, open UPI
// requests and — the gap found while writing the runbooks — every open login link. Against a migrated MongoDB.
import { randomBytes } from 'node:crypto';

import { Binary, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { createDbHandle, type DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, publicScope, superScope } from '../src/scope.ts';
import {
  acceptInviteWithEmail,
  addAdminToMasjid,
  completeAssertion,
  createAddDeviceInvite,
  createAdmin,
  createInvite,
  createMasjid,
  findLoginCredential,
  type InvitePurpose,
  type NewCredential,
  readInvite,
  registerCredential,
  removeAdminFromMasjid,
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
