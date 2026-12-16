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
  completeEmailLogin,
  createAdmin,
  findEmailSignIn,
  removeSignInEmail,
  setSignInEmail,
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
