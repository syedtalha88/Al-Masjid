// Demo plan D5a (DECISIONS #199) — e-mail sign-in state as the real `mc_admin` user (api-admin): an admin sets a
// proved address (encrypted + peppered hash, unique), signs in with it (session + `auth.login` audit with
// `method: 'email'` and no address), and removes it only while a passkey remains. The Super Admin, a disabled or
// removed admin never sign in by e-mail; the wrong scopes are refused. Addresses here are fake hashes / ciphertexts.
import { randomBytes } from 'node:crypto';

import { Binary, Long, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, publicScope, superScope } from '../src/scope.ts';
import {
  acceptInviteWithEmail,
  completeEmailLogin,
  completeEmailStepUp,
  createAdmin,
  createAdminForMasjid,
  createInvite,
  createMasjid,
  emailStepUpTarget,
  findEmailSignIn,
  readInvite,
  removeAdminFromMasjid,
  removeSignInEmail,
  revokeAdminPasskeys,
  revokeAdminSessions,
  setSignInEmail as setAddress,
  signInAlertTarget,
  signInMethods,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

const NOW = new Date('2026-12-17T06:30:00Z');
const CIPHER = 'v1:k1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBB';

let test: TestDatabase | undefined;
let asAdmin: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let superId: UUID;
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

/** An active masjid admin (as after registration) and their admin scope. */
async function activeAdmin() {
  const adminId = await createAdmin(h(), superScope(superId, NOW), { displayName: 'Test Admin', uiLocale: 'hi' });
  await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'active' } });
  return { adminId, scope: adminScope({ adminId, masjids: [] }) };
}
/** `setSignInEmail` from a live session of the scope's admin (it checks one — DECISIONS #232). */
async function setSignInEmail(
  handle: Parameters<typeof setAddress>[0],
  scope: Parameters<typeof setAddress>[1],
  input: Omit<Parameters<typeof setAddress>[2], 'sessionId'>,
): Promise<void> {
  const sessionId = newId();
  if (scope.kind === 'admin') {
    await raw('admin_sessions').insertOne({
      _id: sessionId,
      admin_id: scope.adminId,
      token_hash: new Binary(randomBytes(32)),
      created_at: NOW,
      last_seen_at: NOW,
      idle_expires_at: new Date(NOW.getTime() + 60_000),
      absolute_expires_at: new Date(NOW.getTime() + 60_000),
    });
  }
  await setAddress(handle, scope, { ...input, sessionId });
}
const addPasskey = (adminId: UUID) =>
  raw('webauthn_credentials').insertOne({
    _id: newId(),
    admin_id: adminId,
    credential_id: new Binary(randomBytes(32)),
    public_key: new Binary(randomBytes(77)),
    sign_count: Long.fromNumber(0),
    transports: ['internal'],
    backed_up: true,
    device_type: 'multiDevice',
    label: 'Test phone',
    created_at: NOW,
  });

beforeAll(async () => {
  test = await createTestDatabase('email_auth');
  await runMigrations(t().db, MIGRATIONS);
  asAdmin = await processUserHandle(t(), 'mc_admin');
  superId = (
    await raw('admin_users').insertOne({
      _id: newId(),
      display_name: 'Test Super',
      role: 'super_admin',
      status: 'active',
      ui_locale: 'en',
      user_handle: new Binary(randomBytes(32)),
      undertaking_history: [],
      created_at: NOW,
      updated_at: NOW,
    })
  ).insertedId;
});

afterAll(async () => {
  await asAdmin?.dispose();
  await test?.dispose();
});

describe('setSignInEmail / findEmailSignIn / completeEmailLogin', () => {
  it('sets a proved address, finds the admin by its hash and opens a session (audited without the address)', async () => {
    const { adminId, scope } = await activeAdmin();
    const hash = randomBytes(32);
    expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
    await setSignInEmail(h(), scope, { emailHash: hash, emailEnc: CIPHER, now: NOW, requestId: 'r1' });
    expect(await signInMethods(h(), scope)).toEqual({ email: true, emailEnc: CIPHER, passkeys: 0 });
    expect(await findEmailSignIn(h(), publicScope(), hash)).toEqual({
      adminId,
      displayName: 'Test Admin',
      uiLocale: 'hi',
    });

    const tokenHash = randomBytes(32);
    const result = await completeEmailLogin(h(), publicScope(), {
      adminId,
      emailHash: hash,
      sessionTokenHash: tokenHash,
      uaSummary: 'Chrome on Android',
      now: NOW,
    });
    expect(result.role).toBe('masjid_admin');
    const session = await raw('admin_sessions').findOne({ _id: result.sessionId });
    expect(session?.['admin_id']).toEqual(adminId);
    expect(Buffer.from((session?.['token_hash'] as Binary).buffer)).toEqual(tokenHash); // BSON binary by schema
    const audits = await raw('audit_log').find({ target_id: adminId.toHexString() }).toArray();
    expect(audits.map((entry) => entry['action']).sort()).toEqual(['admin.create', 'auth.email_set', 'auth.login']);
    const login = audits.find((entry) => entry['action'] === 'auth.login');
    expect(login?.['meta']).toEqual({ method: 'email' });
    expect(JSON.stringify(audits)).not.toContain(CIPHER);
  });

  it('one admin per address; a second admin is refused (EMAIL_TAKEN) and the first keeps it', async () => {
    const first = await activeAdmin();
    const second = await activeAdmin();
    const hash = randomBytes(32);
    await setSignInEmail(h(), first.scope, { emailHash: hash, emailEnc: CIPHER, now: NOW });
    expect(await code(setSignInEmail(h(), second.scope, { emailHash: hash, emailEnc: CIPHER, now: NOW }))).toBe(
      'EMAIL_TAKEN',
    );
    expect((await findEmailSignIn(h(), publicScope(), hash))?.adminId).toEqual(first.adminId);
    // The same admin may set it again (a new proof), and replace it with another address.
    await setSignInEmail(h(), first.scope, { emailHash: hash, emailEnc: CIPHER, now: NOW });
    const other = randomBytes(32);
    await setSignInEmail(h(), first.scope, { emailHash: other, emailEnc: CIPHER, now: NOW });
    expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
    expect((await findEmailSignIn(h(), publicScope(), other))?.adminId).toEqual(first.adminId);
  });

  it('never for the Super Admin, a disabled or a removed admin; a code sent before a change opens nothing', async () => {
    const superHash = randomBytes(32);
    await raw('admin_users').updateOne(
      { _id: superId },
      { $set: { email_hash: new Binary(superHash), email_enc: CIPHER } },
    );
    expect(await findEmailSignIn(h(), publicScope(), superHash)).toBeNull();
    const login = (adminId: UUID, emailHash: Buffer) =>
      completeEmailLogin(h(), publicScope(), { adminId, emailHash, sessionTokenHash: randomBytes(32), now: NOW });
    expect(await code(login(superId, superHash))).toBe('SIGN_IN_INVALID');
    expect(
      await code(setSignInEmail(h(), superScope(superId, NOW), { emailHash: superHash, emailEnc: CIPHER, now: NOW })),
    ).toBe('FORBIDDEN');

    const { adminId, scope } = await activeAdmin();
    const hash = randomBytes(32);
    await setSignInEmail(h(), scope, { emailHash: hash, emailEnc: CIPHER, now: NOW });
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'disabled' } });
    expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
    expect(await code(login(adminId, hash))).toBe('SIGN_IN_INVALID');
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'active', removed_at: NOW } });
    expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
    await raw('admin_users').updateOne({ _id: adminId }, { $unset: { removed_at: '' } });
    expect(await code(login(adminId, randomBytes(32)))).toBe('SIGN_IN_INVALID'); // the address changed meanwhile
    expect(await code(login(adminId, hash))).toBe('ok');
  });

  it('refuses the wrong scopes', async () => {
    const { adminId, scope } = await activeAdmin();
    const hash = randomBytes(32);
    expect(await code(findEmailSignIn(h(), scope, hash))).toBe('FORBIDDEN');
    expect(
      await code(completeEmailLogin(h(), scope, { adminId, emailHash: hash, sessionTokenHash: hash, now: NOW })),
    ).toBe('FORBIDDEN');
    expect(await code(setSignInEmail(h(), publicScope(), { emailHash: hash, emailEnc: CIPHER, now: NOW }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(removeSignInEmail(h(), publicScope(), { now: NOW }))).toBe('FORBIDDEN');
    expect(await code(signInMethods(h(), publicScope()))).toBe('FORBIDDEN');
  });
});

describe('removeSignInEmail', () => {
  it('is refused while the address is the only way in; with a passkey it removes it (audited)', async () => {
    const { adminId, scope } = await activeAdmin();
    expect(await removeSignInEmail(h(), scope, { now: NOW })).toBe(false); // nothing to remove
    const hash = randomBytes(32);
    await setSignInEmail(h(), scope, { emailHash: hash, emailEnc: CIPHER, now: NOW });
    expect(await code(removeSignInEmail(h(), scope, { now: NOW }))).toBe('LAST_SIGN_IN_METHOD');
    await addPasskey(adminId);
    expect(await removeSignInEmail(h(), scope, { now: NOW })).toBe(true);
    expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
    expect(await signInMethods(h(), scope)).toEqual({ email: false, passkeys: 1 });
    const doc = await raw('admin_users').findOne({ _id: adminId });
    expect(doc && ('email_enc' in doc || 'email_verified_at' in doc)).toBe(false);
    expect(
      await raw('audit_log').countDocuments({ action: 'auth.email_remove', target_id: adminId.toHexString() }),
    ).toBe(1);
  });
});

describe('Super Admin revokes (review D7 H1)', () => {
  it('revoking passkeys or sessions also drops the sign-in e-mail: no e-mail / Google login after it (audited)', async () => {
    for (const revoke of [revokeAdminPasskeys, revokeAdminSessions]) {
      const { adminId, scope } = await activeAdmin();
      await addPasskey(adminId);
      const hash = randomBytes(32);
      await setSignInEmail(h(), scope, { emailHash: hash, emailEnc: CIPHER, now: NOW });
      expect(await findEmailSignIn(h(), publicScope(), hash)).not.toBeNull();

      await revoke(h(), superScope(superId, NOW), { adminId, now: NOW, requestId: 'r-h1' });
      expect(await findEmailSignIn(h(), publicScope(), hash)).toBeNull();
      expect(
        await code(
          completeEmailLogin(h(), publicScope(), {
            adminId,
            emailHash: hash,
            sessionTokenHash: randomBytes(32),
            uaSummary: 'Chrome on Android',
            now: NOW,
          }),
        ),
      ).not.toBe('ok');
      const user = await raw('admin_users').findOne({ _id: adminId });
      expect(user).not.toHaveProperty('email_hash');
      expect(user).not.toHaveProperty('email_enc');
      const removed = await raw('audit_log').findOne({ target_id: adminId.toHexString(), action: 'auth.email_remove' });
      expect(removed?.['meta']).toEqual({ reason: 'revoked_by_super_admin' });
      expect(JSON.stringify(removed)).not.toContain(CIPHER);
    }
  });

  it('an admin without an address: the revoke works as before and audits no e-mail removal', async () => {
    const { adminId } = await activeAdmin();
    await revokeAdminSessions(h(), superScope(superId, NOW), { adminId, now: NOW });
    expect(
      await raw('audit_log').countDocuments({ target_id: adminId.toHexString(), action: 'auth.email_remove' }),
    ).toBe(0);
  });
});

describe('acceptInviteWithEmail (D5b)', () => {
  /** An invited masjid admin with an open invite of `purpose`. */
  async function invited(purpose: 'register' | 'add_device' | 'recovery' = 'register') {
    const adminId = await createAdmin(h(), superScope(superId, NOW), { displayName: 'Test Invitee', uiLocale: 'ur' });
    const inviteTokenHash = randomBytes(32);
    await createInvite(h(), superScope(superId, NOW), { adminId, purpose, tokenHash: inviteTokenHash, now: NOW });
    return { adminId, inviteTokenHash };
  }
  const accept = (input: { adminId: UUID; inviteTokenHash: Buffer }, emailHash = randomBytes(32)) =>
    acceptInviteWithEmail(h(), publicScope(), {
      ...input,
      emailHash,
      emailEnc: CIPHER,
      sessionTokenHash: randomBytes(32),
      requestId: 'r-invite',
      now: NOW,
    });

  it('consumes a register invite, sets the address, activates the admin and opens a session', async () => {
    const invite = await invited();
    expect((await readInvite(h(), publicScope(), { tokenHash: invite.inviteTokenHash, now: NOW }))?.role).toBe(
      'masjid_admin',
    );
    const emailHash = randomBytes(32);
    const result = await accept(invite, emailHash);
    expect(result).toMatchObject({ adminId: invite.adminId, role: 'masjid_admin' });
    const admin = await raw('admin_users').findOne({ _id: invite.adminId });
    expect(admin).toMatchObject({ status: 'active', email_enc: CIPHER, email_verified_at: NOW, last_login_at: NOW });
    expect(await findEmailSignIn(h(), publicScope(), emailHash)).toMatchObject({ adminId: invite.adminId });
    expect(await raw('admin_sessions').countDocuments({ _id: result.sessionId, admin_id: invite.adminId })).toBe(1);
    const audits = await raw('audit_log')
      .find({ target_id: invite.adminId.toHexString(), action: { $in: ['invite.consume', 'auth.email_set'] } })
      .toArray();
    expect(audits.map((a) => a['action']).sort()).toEqual(['auth.email_set', 'invite.consume']);
    expect(JSON.stringify(audits)).not.toContain(CIPHER);
    // Used once.
    expect(await code(accept(invite))).toBe('INVITE_INVALID');
  });

  it('a recovery invite also ends the old sessions and alert subscriptions', async () => {
    const invite = await invited();
    const first = await accept(invite);
    await raw('admin_push_subscriptions').insertOne(
      {
        _id: newId(),
        admin_id: invite.adminId,
        endpoint: `https://fcm.googleapis.com/fcm/send/lost-${invite.adminId.toHexString()}`,
        created_at: NOW,
      },
      { bypassDocumentValidation: true },
    );
    const recoveryHash = randomBytes(32);
    await createInvite(h(), superScope(superId, NOW), {
      adminId: invite.adminId,
      purpose: 'recovery',
      tokenHash: recoveryHash,
      now: NOW,
    });
    const second = await accept({ adminId: invite.adminId, inviteTokenHash: recoveryHash });
    expect(await raw('admin_sessions').findOne({ _id: first.sessionId })).toMatchObject({ revoked_reason: 'recovery' });
    expect(await raw('admin_sessions').findOne({ _id: second.sessionId })).not.toHaveProperty('revoked_at');
    expect(await raw('admin_push_subscriptions').countDocuments({ admin_id: invite.adminId })).toBe(0);
  });

  it('refuses add-device invites, the Super Admin, another admin’s claim, disabled admins and wrong scopes', async () => {
    expect(await code(accept(await invited('add_device')))).toBe('INVITE_INVALID');

    // `createInvite` makes no link for a Super Admin (DECISIONS #232); the bootstrap's own link is refused here too.
    const superHash = randomBytes(32);
    await raw('admin_invites').insertOne({
      _id: newId(),
      admin_id: superId,
      purpose: 'recovery',
      token_hash: new Binary(superHash),
      expires_at: new Date(NOW.getTime() + 60_000),
      open: true,
      created_by: superId,
      created_at: NOW,
    });
    expect(await code(accept({ adminId: superId, inviteTokenHash: superHash }))).toBe('INVITE_INVALID');

    const invite = await invited();
    const other = await invited();
    expect(await code(accept({ adminId: other.adminId, inviteTokenHash: invite.inviteTokenHash }))).toBe(
      'INVITE_INVALID',
    );

    const disabled = await invited();
    await raw('admin_users').updateOne({ _id: disabled.adminId }, { $set: { status: 'disabled' } });
    expect(await code(accept(disabled))).toBe('INVITE_INVALID');

    const { scope } = await activeAdmin();
    expect(
      await code(
        acceptInviteWithEmail(h(), scope, {
          ...invite,
          emailHash: randomBytes(32),
          emailEnc: CIPHER,
          sessionTokenHash: randomBytes(32),
          now: NOW,
        }),
      ),
    ).toBe('FORBIDDEN');
    // None of the refusals used the invite.
    expect(await readInvite(h(), publicScope(), { tokenHash: invite.inviteTokenHash, now: NOW })).not.toBeNull();
  });

  // A known limit, not a wish (F119, DECISIONS #253): the way to change a role is to remove and invite again, and the
  // removed record keeps its address. When "change role" is built, this test changes with it.
  it('removed from the last masjid and invited again: the old address is still taken, another one works', async () => {
    const boss = superScope(superId, NOW);
    const { id: masjidId } = await createMasjid(h(), boss, {
      name: 'Test Masjid Role',
      area: 'Test Area',
      city: 'Hyderabad',
      state: 'Telangana',
      address: 'Test address 1',
      lat: 17.385,
      lng: 78.4867,
    });
    const invite = async (role: 'owner' | 'member') => {
      const inviteTokenHash = randomBytes(32);
      const { adminId } = await createAdminForMasjid(h(), boss, {
        displayName: 'Test Admin',
        uiLocale: 'en',
        masjidId,
        role,
        inviteTokenHash,
        now: NOW,
      });
      return { adminId, inviteTokenHash };
    };
    const address = randomBytes(32);
    const owner = await invite('owner');
    await accept(owner, address);
    await removeAdminFromMasjid(h(), boss, { masjidId, adminId: owner.adminId, now: NOW });
    expect(await raw('admin_users').findOne({ _id: owner.adminId })).toHaveProperty('email_hash');
    const member = await invite('member');
    expect(await code(accept(member, address))).toBe('EMAIL_TAKEN');
    expect(await code(accept(member))).toBe('ok'); // the invite was not used up
  });

  it('a taken address changes nothing (the invite stays usable)', async () => {
    const { scope } = await activeAdmin();
    const takenHash = randomBytes(32);
    await setSignInEmail(h(), scope, { emailHash: takenHash, emailEnc: CIPHER, now: NOW });
    const invite = await invited();
    expect(await code(accept(invite, takenHash))).toBe('EMAIL_TAKEN');
    expect(await raw('admin_users').findOne({ _id: invite.adminId })).toMatchObject({ status: 'invited' });
    expect(await readInvite(h(), publicScope(), { tokenHash: invite.inviteTokenHash, now: NOW })).not.toBeNull();
    expect(await accept(invite)).toMatchObject({ adminId: invite.adminId });
  });
});

describe('emailStepUpTarget / completeEmailStepUp (D5c)', () => {
  /** An active masjid admin with a proved address and one open session; returns ids. */
  async function signedIn() {
    const { adminId, scope } = await activeAdmin();
    const emailHash = randomBytes(32);
    await setSignInEmail(h(), scope, { emailHash, emailEnc: CIPHER, now: NOW });
    const { sessionId } = await completeEmailLogin(h(), publicScope(), {
      adminId,
      emailHash,
      sessionTokenHash: randomBytes(32),
      now: NOW,
    });
    return { adminId, sessionId };
  }
  const stepUp = (adminId: UUID, sessionId: UUID, now = new Date(NOW.getTime() + 60_000)) =>
    completeEmailStepUp(h(), publicScope(), {
      adminId,
      sessionId,
      sessionTokenHash: randomBytes(32),
      requestId: 'r-step',
      now,
    });

  it('an admin without a passkey: target found; the step-up rotates the session and opens the window', async () => {
    const { adminId, sessionId } = await signedIn();
    expect(await emailStepUpTarget(h(), publicScope(), adminId)).toEqual({
      emailEnc: CIPHER,
      displayName: 'Test Admin',
      uiLocale: 'hi',
    });
    const before = await raw('admin_sessions').findOne({ _id: sessionId });
    const at = new Date(NOW.getTime() + 60_000);
    expect(await stepUp(adminId, sessionId, at)).toEqual({ sessionId, role: 'masjid_admin' });
    const after = await raw('admin_sessions').findOne({ _id: sessionId });
    expect(after).toMatchObject({ step_up_at: at, last_seen_at: at });
    expect(after?.['token_hash']).not.toEqual(before?.['token_hash']);
    const audit = await raw('audit_log').findOne({ action: 'auth.step_up', target_id: adminId.toHexString() });
    expect(audit?.['meta']).toEqual({ method: 'email' });
  });

  it('a passkey holder, an admin without an address, the Super Admin and other sessions are refused', async () => {
    const withPasskey = await signedIn();
    await addPasskey(withPasskey.adminId);
    expect(await emailStepUpTarget(h(), publicScope(), withPasskey.adminId)).toBeNull();
    expect(await code(stepUp(withPasskey.adminId, withPasskey.sessionId))).toBe('FORBIDDEN');

    const { adminId: noAddress } = await activeAdmin();
    expect(await emailStepUpTarget(h(), publicScope(), noAddress)).toBeNull();
    expect(await emailStepUpTarget(h(), publicScope(), superId)).toBeNull();

    const a = await signedIn();
    const b = await signedIn();
    expect(await code(stepUp(a.adminId, b.sessionId))).toBe('SESSION_INVALID');
    await raw('admin_sessions').updateOne({ _id: a.sessionId }, { $set: { revoked_at: NOW } });
    expect(await code(stepUp(a.adminId, a.sessionId))).toBe('SESSION_INVALID');

    const { scope } = await activeAdmin();
    expect(await code(emailStepUpTarget(h(), scope, a.adminId))).toBe('FORBIDDEN');
    expect(
      await code(
        completeEmailStepUp(h(), scope, {
          adminId: a.adminId,
          sessionId: a.sessionId,
          sessionTokenHash: randomBytes(32),
          now: NOW,
        }),
      ),
    ).toBe('FORBIDDEN');
  });
});

describe('signInAlertTarget (D5f)', () => {
  it('an active masjid admin with an address (passkey or not); nobody else', async () => {
    const { adminId, scope } = await activeAdmin();
    expect(await signInAlertTarget(h(), publicScope(), adminId)).toBeNull();
    await setSignInEmail(h(), scope, { emailHash: randomBytes(32), emailEnc: CIPHER, now: NOW });
    await addPasskey(adminId);
    expect(await signInAlertTarget(h(), publicScope(), adminId)).toEqual({
      emailEnc: CIPHER,
      displayName: 'Test Admin',
      uiLocale: 'hi',
    });
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'disabled' } });
    expect(await signInAlertTarget(h(), publicScope(), adminId)).toBeNull();
    expect(await signInAlertTarget(h(), publicScope(), superId)).toBeNull();
    expect(await code(signInAlertTarget(h(), scope, adminId))).toBe('FORBIDDEN');
  });
});
