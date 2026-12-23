// DECISIONS #232 — shutting an admin out, over HTTP and as api-admin's own database user: login links end with a lock-out, no login link
// for a Super Admin, removing one's own passkey, and one Super Admin locking another one out (F81). The data layer's rules
// and races are in packages/db/test/admin-lockout.int.test.ts.
import { parseId } from '@mc/db';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AlertService } from '../src/queue/alerts.ts';
import { CSRF, superHarness } from './super-harness.ts';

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
  const created = await asSuper('post', '/admins').send({
    displayName: 'Test Admin',
    uiLocale: 'en',
    masjidId,
    role: 'owner',
  });
  const { adminId, inviteUrl } = created.body as { adminId: string; inviteUrl: string };
  return { adminId, masjidId, cookie: await register(inviteUrl) };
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
