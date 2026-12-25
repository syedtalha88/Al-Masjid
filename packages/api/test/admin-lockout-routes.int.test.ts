// DECISIONS #232 — shutting an admin out, over HTTP and as api-admin's own database user: login links end with a lock-out, no login link
// for a Super Admin, removing one's own passkey, and one Super Admin locking another one out (F81). The data layer's rules
// and races are in packages/db/test/admin-lockout.int.test.ts.
import { idText, parseId } from '@mc/db';
import { superAdminAccountsSchema } from '@mc/shared/contracts';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { encryptField, hashToken } from '../src/crypto/field.ts';
import { bootstrapSuperAdminInvite } from '../src/jobs/bootstrap-super-admin.ts';
import type { AlertService } from '../src/queue/alerts.ts';
import { EMAIL_CONTEXT } from '../src/routes/admin-email.ts';
import { CSRF, ORIGIN, superHarness } from './super-harness.ts';

type Raised = Parameters<AlertService['raise']>[0];
const raised: Raised[] = [];
const alerts: AlertService = {
  raise: (input) => {
    raised.push(input);
    return Promise.resolve(true);
  },
};
const harness = superHarness('admin-lockout-routes', new Date('2026-12-23T08:00:00Z'), { alerts });
const { app, asSuper, clock, db, register, stepUp } = harness;

const MASJID = {
  name: 'Test Masjid Lock',
  area: 'Test Area',
  city: 'Hyderabad',
  state: 'Telangana',
  address: 'Test address',
  lat: 17.4,
  lng: 78.5,
};
const as = (cookie: string, method: 'get' | 'post' | 'patch' | 'delete', path: string) => {
  const call = request(app())[method](path).set('Cookie', cookie);
  return method === 'get' ? call : call.set(CSRF);
};
const inviteStatus = async (url: string) =>
  (await request(app()).get(`/api/admin/auth/invite/${new URL(url).hash.slice(1)}`)).status;
const idOf = async (cookie: string) =>
  ((await as(cookie, 'get', '/api/admin/auth/me')).body as { admin: { id: string } }).admin.id;
const passkeysOf = async (cookie: string) =>
  ((await as(cookie, 'get', '/api/admin/auth/passkeys')).body as { passkeys: { id: string }[] }).passkeys.map(
    (p) => p.id,
  );
/** A fresh step-up on every live session of this admin (the real one needs a passkey — admin-passkeys.int). */
const confirm = async (adminId: string, at: Date | null = clock.now()) => {
  const id = parseId(adminId);
  if (!id) throw new Error('bad id');
  await db()
    .collection('admin_sessions')
    .updateMany({ admin_id: id }, at ? { $set: { step_up_at: at } } : { $unset: { step_up_at: '' } });
};

async function masjidAdmin() {
  const masjid = await asSuper('post', '/masjids').send(MASJID);
  const masjidId = (masjid.body as { id: string }).id;
  await stepUp(true);
  const created = await asSuper('post', '/admins').send({
    displayName: 'Test Admin',
    uiLocale: 'en',
    masjidId,
    role: 'owner',
  });
  const { adminId, inviteUrl } = created.body as { adminId: string; inviteUrl: string };
  return { adminId, masjidId, cookie: await register(inviteUrl) };
}
async function anotherSuper() {
  const { inviteUrl } = await bootstrapSuperAdminInvite(harness.handle(), {
    displayName: 'Test Super Two',
    uiLocale: 'en',
    force: true,
    adminOrigin: ORIGIN,
    pepper: harness.pepper,
    now: clock.now(),
  });
  const cookie = await register(inviteUrl);
  return { cookie, adminId: await idOf(cookie) };
}
/** The signed-in admin's own "Add another phone" link. */
const addPhone = async (admin: { cookie: string; adminId: string }) => {
  await confirm(admin.adminId);
  const link = await as(admin.cookie, 'post', '/api/admin/auth/passkeys/invite');
  expect(link.status).toBe(201);
  return (link.body as { inviteUrl: string }).inviteUrl;
};

beforeEach(async () => {
  raised.length = 0;
  await stepUp(true);
});

describe('login links end with the lock-out', () => {
  it('“Remove all logins” and “Lost phone: new login” kill the thief’s own link', async () => {
    for (const action of ['revoke-passkeys', 'revoke-sessions', 'invites'] as const) {
      const admin = await masjidAdmin();
      const thief = await addPhone(admin);
      expect(await inviteStatus(thief)).toBe(200);
      const done = await asSuper('post', `/admins/${admin.adminId}/${action}`).send(
        action === 'invites' ? { purpose: 'recovery' } : undefined,
      );
      expect(done.status).toBe(action === 'invites' ? 201 : 200);
      expect(await inviteStatus(thief), action).toBe(404);
      if (action === 'invites') expect(await inviteStatus((done.body as { inviteUrl: string }).inviteUrl)).toBe(200);
    }
  });
});

describe('a Super Admin is never the target of the masjid-admin actions', () => {
  it('403 for a login link, revoke-sessions and revoke-passkeys — for another one and for oneself', async () => {
    const other = await anotherSuper();
    const mine = superAdminAccountsSchema
      .parse((await asSuper('get', '/super-admins')).body)
      .superAdmins.find((row) => row.you);
    if (!mine) throw new Error('the caller is not listed');
    for (const id of [other.adminId, mine.id]) {
      for (const purpose of ['register', 'add_device', 'recovery']) {
        const link = await asSuper('post', `/admins/${id}/invites`).send({ purpose });
        expect(link.body, purpose).toMatchObject({ status: 403, code: 'FORBIDDEN' });
      }
      for (const action of ['revoke-sessions', 'revoke-passkeys']) {
        expect((await asSuper('post', `/admins/${id}/${action}`)).body).toMatchObject({ code: 'FORBIDDEN' });
      }
    }
    expect((await as(other.cookie, 'get', '/api/admin/auth/me')).status).toBe(200);
  });

  it('a login link for a masjid admin still needs the step-up', async () => {
    const admin = await masjidAdmin();
    await stepUp(false);
    expect(
      (await asSuper('post', `/admins/${admin.adminId}/invites`).send({ purpose: 'recovery' })).body,
    ).toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });
});

describe('DELETE /auth/passkeys/:id (F81)', () => {
  it('step-up, own passkeys only, never the last one; the other phone is logged out and its passkey gone', async () => {
    const admin = await masjidAdmin();
    const remove = (cookie: string, id: string) => as(cookie, 'delete', `/api/admin/auth/passkeys/${id}`);
    const [first] = await passkeysOf(admin.cookie);
    if (!first) throw new Error('no passkey');
    expect((await request(app()).delete(`/api/admin/auth/passkeys/${first}`).set(CSRF)).status).toBe(401);
    expect((await remove(admin.cookie, first)).body).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    await confirm(admin.adminId, new Date(clock.now().getTime() - 6 * 60_000));
    expect((await remove(admin.cookie, first)).body).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await confirm(admin.adminId);
    expect((await remove(admin.cookie, first)).body).toMatchObject({ status: 409, code: 'LAST_SIGN_IN_METHOD' });

    const lost = await register(await addPhone(admin));
    const lostKey = (await passkeysOf(admin.cookie)).find((id) => id !== first);
    if (!lostKey) throw new Error('no second passkey');
    const stranger = await masjidAdmin();
    await confirm(stranger.adminId);
    for (const id of [lostKey, 'not-an-id', '8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70']) {
      expect((await remove(stranger.cookie, id)).body).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    }
    const open = await addPhone(admin);
    const removed = await remove(admin.cookie, lostKey);
    expect([removed.status, removed.body]).toEqual([200, { signedOut: false, emailLogin: 'none' }]);
    expect(removed.headers['set-cookie']).toBeUndefined();
    expect((await as(lost, 'get', '/api/admin/auth/me')).status).toBe(401);
    expect((await as(admin.cookie, 'get', '/api/admin/auth/me')).status).toBe(200);
    expect(await passkeysOf(admin.cookie)).toEqual([first]);
    expect(await inviteStatus(open)).toBe(404);
    expect(raised).toEqual([]); // a masjid admin's own business
  });

  it('works in read-only mode and before the undertaking; removing this phone’s own login logs it out', async () => {
    const admin = await masjidAdmin(); // has not accepted the undertaking
    const [own] = await passkeysOf(admin.cookie);
    await register(await addPhone(admin));
    await confirm(admin.adminId);
    expect((await asSuper('post', '/settings/read-only').send({ readOnly: true })).status).toBe(200);
    try {
      const removed = await as(admin.cookie, 'delete', `/api/admin/auth/passkeys/${String(own)}`);
      expect([removed.status, removed.body]).toEqual([200, { signedOut: true, emailLogin: 'none' }]);
      expect(String(removed.headers['set-cookie'])).toContain('__Host-mc_sess=; Max-Age=0');
      expect((await as(admin.cookie, 'get', '/api/admin/auth/me')).status).toBe(401);
    } finally {
      await asSuper('post', '/settings/read-only').send({ readOnly: false });
    }
  });

  it('the e-mail login ends with it while another passkey is left; as the only way in it stays (AM1)', async () => {
    const admin = await masjidAdmin();
    const [first] = await passkeysOf(admin.cookie);
    await register(await addPhone(admin));
    const lost = (await passkeysOf(admin.cookie)).find((id) => id !== first);
    const setEmail = async (adminId = admin.adminId, address = 'imam.lost@example.com') => {
      const id = parseId(adminId);
      if (!id) throw new Error('bad id');
      await db()
        .collection<{ _id: typeof id }>('admin_users')
        .updateOne(
          { _id: id },
          {
            $set: {
              email_enc: encryptField(harness.keyRing, address, EMAIL_CONTEXT),
              email_hash: hashToken(`email:${address}`, harness.pepper),
              email_verified_at: clock.now(),
            },
          },
        );
    };
    const email = async () =>
      ((await as(admin.cookie, 'get', '/api/admin/auth/sign-in-methods')).body as { email: string | null }).email;
    await setEmail();
    await confirm(admin.adminId);
    expect(await email()).toBe('imam.lost@example.com');
    expect((await as(admin.cookie, 'delete', `/api/admin/auth/passkeys/${String(lost)}`)).body).toEqual({
      signedOut: false,
      emailLogin: 'removed',
    });
    expect(await email()).toBeNull();
    await setEmail();
    expect((await as(admin.cookie, 'delete', `/api/admin/auth/passkeys/${String(first)}`)).body).toEqual({
      signedOut: true,
      emailLogin: 'kept',
    });

    // AP2: the login of the phone in hand, with "Switch off the e-mail login too".
    const synced = await masjidAdmin();
    await register(await addPhone(synced));
    await setEmail(synced.adminId, 'imam.synced@example.com');
    await confirm(synced.adminId);
    const [own] = await passkeysOf(synced.cookie);
    const path = `/api/admin/auth/passkeys/${String(own)}`;
    expect((await as(synced.cookie, 'delete', `${path}?email=keep`)).status).toBe(400);
    expect((await as(synced.cookie, 'delete', `${path}?email=remove`)).body).toEqual({
      signedOut: true,
      emailLogin: 'removed',
    });
  });

  it('a Super Admin removing a passkey alerts every Super Admin', async () => {
    const other = await anotherSuper();
    const [first] = await passkeysOf(other.cookie);
    await register(await addPhone(other));
    const added = (await passkeysOf(other.cookie)).find((id) => id !== first);
    await confirm(other.adminId);
    expect((await as(other.cookie, 'delete', `/api/admin/auth/passkeys/${String(added)}`)).status).toBe(200);
    expect(raised.filter((alert) => alert.type === 'super_passkey_removed')).toEqual([
      { type: 'super_passkey_removed', to: { kind: 'super' }, key: added },
    ]);
  });
});

describe('Super Admin accounts (C10, F81)', () => {
  it('lists every account with “you”; no session → 401, a masjid admin → 403', async () => {
    const other = await anotherSuper();
    const admin = await masjidAdmin();
    const { superAdmins } = superAdminAccountsSchema.parse((await asSuper('get', '/super-admins')).body);
    expect(superAdmins.filter((row) => row.you)).toHaveLength(1);
    expect(superAdmins.find((row) => row.id === other.adminId)).toMatchObject({
      displayName: 'Test Super Two',
      status: 'active',
      you: false,
    });
    expect(JSON.stringify(superAdmins)).not.toMatch(/user_handle|email|phone/);
    const lock = `/api/super/super-admins/${other.adminId}/lock`;
    expect((await request(app()).get('/api/super/super-admins')).status).toBe(401);
    expect((await request(app()).post(lock).set(CSRF)).status).toBe(401);
    expect((await as(admin.cookie, 'get', '/api/super/super-admins')).status).toBe(403);
    await confirm(admin.adminId);
    expect((await as(admin.cookie, 'post', lock)).body).toMatchObject({ code: 'FORBIDDEN' });
    expect((await as(other.cookie, 'get', '/api/admin/auth/me')).status).toBe(200);
  });

  it('locking: ★, never oneself or a masjid admin; the locked one is out at once and the others are alerted', async () => {
    const other = await anotherSuper();
    const open = await addPhone(other);
    const admin = await masjidAdmin();
    const lock = (id: string) => asSuper('post', `/super-admins/${id}/lock`);
    await stepUp(false);
    expect((await lock(other.adminId)).body).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    await stepUp(true);
    const { superAdmins } = superAdminAccountsSchema.parse((await asSuper('get', '/super-admins')).body);
    const you = superAdmins.find((row) => row.you);
    expect((await lock(String(you?.id))).body).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    for (const id of [admin.adminId, 'not-an-id', '8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70']) {
      expect((await lock(id)).body).toMatchObject({ status: 404, code: 'ADMIN_NOT_FOUND' });
    }
    expect(raised).toEqual([]);

    expect((await lock(other.adminId)).status).toBe(204);
    expect((await as(other.cookie, 'get', '/api/admin/auth/me')).status).toBe(401);
    expect(await inviteStatus(open)).toBe(404);
    expect(raised).toEqual([{ type: 'super_admin_locked', to: { kind: 'super' }, key: other.adminId }]);
    expect((await lock(other.adminId)).status).toBe(404); // once
    const id = parseId(other.adminId);
    const entry = await db().collection('audit_log').findOne({ action: 'admin.lock', target_id: id?.toHexString() });
    expect(entry).toMatchObject({ actor_type: 'super_admin' });
    expect(idText(entry?.['actor_id'] as Parameters<typeof idText>[0])).toBe(you?.id);
  });
});
