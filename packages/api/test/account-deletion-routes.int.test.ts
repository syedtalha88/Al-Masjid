// "My data" and "Request account deletion" over HTTP (05 §4, F84, DECISIONS #249), as api-admin's own database user. The data
// layer's rules (only owner, races, policy) are in packages/db/test/account-deletion.int.test.ts.
import { parseId } from '@mc/db';
import {
  myDataSchema,
  superDashboardSchema,
  superDeletionRequestsSchema,
  superMasjidDetailSchema,
} from '@mc/shared/contracts';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { encryptField } from '../src/crypto/field.ts';
import type { AlertService } from '../src/queue/alerts.ts';
import { EMAIL_CONTEXT } from '../src/routes/admin-email.ts';
import { captureLogger } from './helpers.ts';
import { CSRF, superHarness } from './super-harness.ts';

type Raised = Parameters<AlertService['raise']>[0];
const raised: Raised[] = [];
const alerts: AlertService = {
  raise: (input) => {
    raised.push(input);
    return Promise.resolve(true);
  },
};
const { logger, lines } = captureLogger();
const harness = superHarness('account-deletion-routes', new Date('2026-12-25T08:00:00Z'), { alerts }, { logger });
const { app, asSuper, clock, db, register, stepUp } = harness;

const PHONE = '+919800000001';
const EMAIL = 'test.owner@example.invalid';
const MY_DATA = '/api/admin/auth/my-data';
const REQUEST = '/api/admin/auth/deletion-request';
const as = (cookie: string, method: 'get' | 'post' | 'delete', path: string) => {
  const call = request(app())[method](path).set('Cookie', cookie);
  return method === 'get' ? call : call.set(CSRF);
};
const idOf = (text: string) => {
  const id = parseId(text);
  if (!id) throw new Error('bad id');
  return id;
};
/** A fresh step-up on every live session of this admin (the real one needs a passkey — admin-passkeys.int). */
const confirm = (adminId: string) =>
  db()
    .collection('admin_sessions')
    .updateMany({ admin_id: idOf(adminId) }, { $set: { step_up_at: clock.now() } });

async function masjid(name = 'Test Masjid Delete') {
  const created = await asSuper('post', '/masjids').send({
    name,
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
  return (created.body as { id: string }).id;
}
async function admin(masjidId: string, role: 'owner' | 'editor' = 'owner', displayName = 'Test Admin') {
  await stepUp(true);
  const created = await asSuper('post', '/admins').send({ displayName, uiLocale: 'ur', masjidId, role, phone: PHONE });
  expect(created.status).toBe(201);
  const { adminId, inviteUrl } = created.body as { adminId: string; inviteUrl: string };
  return { adminId, masjidId, cookie: await register(inviteUrl) };
}
const myData = async (cookie: string) => myDataSchema.parse((await as(cookie, 'get', MY_DATA)).body);

beforeEach(async () => {
  raised.length = 0;
  await stepUp(true);
});

describe('GET /auth/my-data', () => {
  it('shows an admin their own data, in clear and before the undertaking; no ids, tokens or keys of logins', async () => {
    const masjidId = await masjid('Test Masjid Alpha');
    const owner = await admin(masjidId, 'owner', 'Test Owner');
    const editor = await admin(masjidId, 'editor', 'Test Editor');
    await db()
      .collection<{ _id: ReturnType<typeof idOf> }>('admin_users')
      .updateOne(
        { _id: idOf(owner.adminId) },
        {
          $set: {
            email_enc: encryptField(harness.keyRing, EMAIL, EMAIL_CONTEXT),
            undertaking_history: [{ version: 'draft-1', accepted_at: clock.now() }],
          },
        },
      );
    const response = await as(owner.cookie, 'get', MY_DATA);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    const data = myDataSchema.strict().parse(response.body);
    expect(data).toMatchObject({
      profile: { displayName: 'Test Owner', role: 'masjid_admin', uiLocale: 'ur', phone: PHONE, email: EMAIL },
      masjids: [{ id: masjidId, name: 'Test Masjid Alpha', role: 'owner' }],
      undertakings: [{ version: 'draft-1' }],
    });
    expect(data.sessions).toHaveLength(1);
    expect(data.passkeys).toHaveLength(1);
    expect(data).not.toHaveProperty('deletionRequestedAt');
    expect(JSON.stringify(response.body)).not.toMatch(/hash|token|key"|credential|endpoint|v1:/iu);

    const other = await myData(editor.cookie);
    expect(other.profile).toMatchObject({ displayName: 'Test Editor', email: null });
    expect(JSON.stringify(other)).not.toContain('Test Owner');
    expect((await request(app()).get(MY_DATA)).status).toBe(401);
  });

  it('works for a Super Admin too', async () => {
    const response = await harness.asSuperOnAdmin('get', '/auth/my-data');
    expect(myDataSchema.parse(response.body)).toMatchObject({ profile: { role: 'super_admin' }, masjids: [] });
  });
});

describe('POST and DELETE /auth/deletion-request', () => {
  it('needs a login, the CSRF header and a step-up; then it waits for the Super Admin, who is told once', async () => {
    const owner = await admin(await masjid());
    expect((await request(app()).post(REQUEST).set(CSRF)).status).toBe(401);
    await confirm(owner.adminId);
    expect((await request(app()).post(REQUEST).set('Cookie', owner.cookie)).status).toBe(403);
    clock.advance(6 * 60_000);
    expect((await as(owner.cookie, 'post', REQUEST)).body).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    expect(await myData(owner.cookie)).not.toHaveProperty('deletionRequestedAt');
    expect(raised).toEqual([]);

    await confirm(owner.adminId);
    const asked = await as(owner.cookie, 'post', REQUEST);
    expect(asked).toMatchObject({ status: 200, body: { requestedAt: clock.now().toISOString() } });
    clock.advance(60_000);
    expect((await as(owner.cookie, 'post', REQUEST)).body).toEqual(asked.body);
    expect(raised).toEqual([
      {
        type: 'account_deletion_requested',
        to: { kind: 'super' },
        key: `${owner.adminId}.${clock.now().toISOString().slice(0, 10)}`,
      },
    ]);
    // Nothing is deleted and nobody is logged out.
    expect(await myData(owner.cookie)).toMatchObject({
      profile: { phone: PHONE },
      masjids: [{ id: owner.masjidId }],
      deletionRequestedAt: (asked.body as { requestedAt: string }).requestedAt,
    });

    expect((await as(owner.cookie, 'delete', REQUEST)).status).toBe(204);
    expect((await as(owner.cookie, 'delete', REQUEST)).status).toBe(204);
    expect(await myData(owner.cookie)).not.toHaveProperty('deletionRequestedAt');
  });

  it('409 once removed from the last masjid; My data says since when', async () => {
    const owner = await admin(await masjid());
    const removedAt = clock.now();
    // A login that is still there after the removal (who did not ask keeps the passkey).
    await db()
      .collection<{ _id: ReturnType<typeof idOf> }>('admin_users')
      .updateOne({ _id: idOf(owner.adminId) }, { $set: { removed_at: removedAt } });
    await confirm(owner.adminId);
    expect(await myData(owner.cookie)).toMatchObject({ removedAt: removedAt.toISOString() });
    for (const method of ['post', 'delete'] as const)
      expect((await as(owner.cookie, method, REQUEST)).body).toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
    expect(raised).toEqual([]);
  });

  it('403 for a Super Admin', async () => {
    const post = await harness.asSuperOnAdmin('post', '/auth/deletion-request');
    expect(post.body).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    const remove = await harness.asSuperOnAdmin('delete', '/auth/deletion-request');
    expect(remove.body).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});

describe('the Super Admin’s list', () => {
  it('shows who asked; the only owner can be removed when another owner has logged in, then the task is done', async () => {
    const masjidId = await masjid('Test Masjid Handover');
    const owner = await admin(masjidId, 'owner', 'Test Leaving Owner');
    await confirm(owner.adminId);
    await as(owner.cookie, 'post', REQUEST);
    const list = async () => {
      const { requests } = superDeletionRequestsSchema.parse((await asSuper('get', '/deletion-requests')).body);
      return requests.find((r) => r.adminId === owner.adminId);
    };
    const open = async () =>
      superDashboardSchema.parse((await asSuper('get', '/dashboard')).body).attention.deletionRequests;
    expect(await list()).toMatchObject({
      displayName: 'Test Leaving Owner',
      masjids: [{ id: masjidId, name: 'Test Masjid Handover', role: 'owner', onlyOwner: true }],
    });
    expect(JSON.stringify(await list())).not.toContain(PHONE);
    const before = await open();
    const remove = () => asSuper('delete', `/admins/${owner.adminId}/masjids/${masjidId}`);
    expect((await remove()).body).toMatchObject({ status: 409, code: 'LAST_OWNER' });

    await admin(masjidId, 'owner', 'Test New Owner');
    expect((await list())?.masjids[0]?.onlyOwner).toBe(false);
    expect((await remove()).status).toBe(204);
    expect(await list()).toMatchObject({ masjids: [], removedAt: expect.any(String) as string });
    expect(await open()).toBe(before - 1);
    expect((await as(owner.cookie, 'get', MY_DATA)).status).toBe(401); // logged out with the removal
  });

  it('a request taken back while the Super Admin had the old list open: 409, nobody is removed', async () => {
    const masjidId = await masjid();
    const editor = await admin(masjidId, 'editor');
    await confirm(editor.adminId);
    const asked = (await as(editor.cookie, 'post', REQUEST)).body as { requestedAt: string };
    const row = async () =>
      superMasjidDetailSchema.parse((await asSuper('get', `/masjids/${masjidId}`)).body).admins[0];
    expect(await row()).toMatchObject({ id: editor.adminId, deletionRequestedAt: asked.requestedAt });
    await as(editor.cookie, 'delete', REQUEST);
    const path = `/admins/${editor.adminId}/masjids/${masjidId}`;
    expect((await asSuper('delete', `${path}?deletionRequested=true`)).body).toMatchObject({
      status: 409,
      code: 'DELETION_REQUEST_WITHDRAWN',
    });
    expect(await row()).toMatchObject({ id: editor.adminId });
    expect(await row()).not.toHaveProperty('deletionRequestedAt');
    expect((await asSuper('delete', `${path}?deletionRequested=maybe`)).status).toBe(400);
    expect((await asSuper('delete', path)).status).toBe(204);
  });

  it('is closed to masjid admins and without a login', async () => {
    const owner = await admin(await masjid());
    expect((await as(owner.cookie, 'get', '/api/super/deletion-requests')).status).toBe(403);
    expect((await request(app()).get('/api/super/deletion-requests')).status).toBe(401);
  });
});

it('no name, phone number or address of an admin is in the logs', () => {
  const log = JSON.stringify(lines());
  expect(log).toContain('/auth/my-data');
  for (const secret of [PHONE, PHONE.slice(3), EMAIL, 'Test Owner', 'Test Leaving Owner'])
    expect(log, secret).not.toContain(secret);
});
