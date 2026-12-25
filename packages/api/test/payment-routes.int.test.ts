// PHASE_05 T5.2 (API) — the UPI change-lock over HTTP against a migrated MongoDB as api-admin's own database user: an
// owner requests (an editor gets 403 — #161; 400 for a bad VPA, 409 for a second open request; the Super Admin and every
// owner are alerted), the Super Admin lists, approves ★ (403 without a fresh step-up; every owner is alerted; live
// after PAYMENT_HOLD_MINUTES) or rejects; the worker's `payment-activate` run puts the details live, starts the notice's
// fan-out and alerts every owner; the notice cannot be deleted (409 ITEM_LOCKED). Fake VPAs only.
import { randomUUID } from 'node:crypto';

import { parseId } from '@mc/db';
import { processUserHandle } from '@mc/db/testing';
import { adminPaymentSchema, masjidUpiSchema, superPaymentListSchema } from '@mc/shared/contracts';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import { processPaymentActivate } from '../src/jobs/payments/activate.ts';
import { createLogger } from '../src/logger.ts';
import type { AlertService } from '../src/queue/alerts.ts';
import type { JobQueues } from '../src/queue/queues.ts';
import { CSRF, superHarness } from './super-harness.ts';

const HOLD = 15; // minutes — the staging value (owner guide 5.3)
const raised: Parameters<AlertService['raise']>[0][] = [];
const purged: { tags: readonly string[]; key: string }[] = [];
let purgeWorks = true;
/** `false`: as with Redis down, nothing can be queued (the real service then answers `false`). */
let alertsWork = true;
const extra = {
  cdn: {
    purgeTags: (tags: readonly string[], key: string) => {
      purged.push({ tags, key });
      return Promise.resolve(purgeWorks);
    },
    purgeMasjidSoon: () => Promise.resolve(true),
    mediaAccess: () => Promise.resolve(true),
  },
  alerts: {
    raise: (input: Parameters<AlertService['raise']>[0]) => {
      if (!alertsWork) return Promise.resolve(false);
      // As BullMQ: the same type and key is one job.
      if (!raised.some((alert) => alert.type === input.type && alert.key === input.key)) raised.push(input);
      return Promise.resolve(true);
    },
  },
  paymentHoldMinutes: HOLD,
};
const harness = superHarness('payment_routes', new Date('2026-11-10T06:30:00Z'), extra);
const { app, asSuper, stepUp, register, testDatabase, clock, activatePaymentNotice } = harness;

let masjidId = '';
let adminCookie = '';
let adminId = '';
let secondOwnerId = '';
let editorCookie = '';
const owners = () => [adminId, secondOwnerId].sort(); // alerts list recipients in a stable order

const offset = (jamaatOffsetMin: number) => ({
  adhanMode: 'auto',
  adhanAdjustMin: 0,
  jamaatMode: 'offset',
  jamaatOffsetMin,
});
const asAdmin = (method: 'get' | 'post' | 'delete', path: string) => {
  const call = request(app())[method](`/api/admin/masjids/${masjidId}${path}`).set('Cookie', adminCookie);
  return method === 'get' ? call : call.set(CSRF);
};
const errorCode = (response: request.Response) => (response.body as { code?: string }).code;

/** Records what the worker enqueues. */
const enqueued: { name: string; payload: unknown; jobId: string | undefined }[] = [];
const queues = {
  enqueue: (name: string, payload: unknown, options?: { jobId?: string }) => {
    enqueued.push({ name, payload, jobId: options?.jobId });
    return Promise.resolve();
  },
  queue: () => {
    throw new Error('not used');
  },
  close: () => Promise.resolve(),
} as unknown as JobQueues; // only `enqueue` is called by processPaymentActivate

async function runActivation() {
  const system = await processUserHandle(testDatabase(), 'mc_system');
  try {
    return await processPaymentActivate({
      db: system.handle,
      queues,
      clock,
      logger: createLogger({ level: 'silent', process: 'worker', release: 't' }),
    });
  } finally {
    await system.dispose();
  }
}

beforeAll(async () => {
  await activatePaymentNotice(); // approval needs it (DECISIONS #160)
  const masjid = await asSuper('post', '/masjids').send({
    name: 'Test Masjid Pay',
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.385,
    lng: 78.4867,
  });
  masjidId = (masjid.body as { id: string }).id;
  await stepUp(true);
  const admin = await asSuper('post', '/admins').send({
    displayName: 'Test Imam',
    uiLocale: 'en',
    masjidId,
    role: 'owner',
  });
  adminId = (admin.body as { adminId: string }).adminId;
  adminCookie = await register((admin.body as { inviteUrl: string }).inviteUrl);
  // DECISIONS #161 (F69): a second owner (alerted, never signed in here) and an editor (refused).
  await stepUp(true);
  const second = await asSuper('post', '/admins').send({
    displayName: 'Test Mutawalli',
    uiLocale: 'en',
    masjidId,
    role: 'owner',
  });
  secondOwnerId = (second.body as { adminId: string }).adminId;
  await stepUp(true);
  const editor = await asSuper('post', '/admins').send({
    displayName: 'Test Editor',
    uiLocale: 'en',
    masjidId,
    role: 'editor',
  });
  editorCookie = await register((editor.body as { inviteUrl: string }).inviteUrl);
  const settings = await asSuper('get', '/settings');
  const version = (settings.body as { undertakingVersion: string }).undertakingVersion;
  for (const cookie of [adminCookie, editorCookie]) {
    await request(app()).post('/api/admin/auth/undertaking').set(CSRF).set('Cookie', cookie).send({ version });
  }
  const timings = await request(app())
    .put(`/api/admin/masjids/${masjidId}/timings`)
    .set('Cookie', adminCookie)
    .set(CSRF)
    .set('If-Match', '"0"')
    .send({
      prayers: { fajr: offset(20), dhuhr: offset(15), asr: offset(15), maghrib: offset(5), isha: offset(15) },
      jumuah: [{ seq: 1, jamaatTime: '13:30' }],
      notify: false,
    });
  expect(timings.status).toBe(200);
  expect((await asSuper('post', `/masjids/${masjidId}/activate`)).status).toBe(204);
});

describe('request → approve ★ → hold → live', () => {
  let requestId = '';

  it('the admin starts with nothing; a bad VPA is 400; a request is 201 and alerts the Super Admin', async () => {
    const byEditor = await request(app())
      .post(`/api/admin/masjids/${masjidId}/payment/requests`)
      .set('Cookie', editorCookie)
      .set(CSRF)
      .send({ vpa: 'editor.try@okbank', payeeName: 'Test Committee' });
    expect([byEditor.status, errorCode(byEditor)]).toEqual([403, 'PAYMENT_OWNER_ONLY']); // owners only (#161)
    const empty = await asAdmin('get', '/payment');
    expect(empty.status).toBe(200);
    expect(adminPaymentSchema.parse(empty.body)).toEqual({ active: null, stopped: null, request: null });
    const bad = await asAdmin('post', '/payment/requests').send({ vpa: 'pay me@bank', payeeName: 'Test Committee' });
    expect([bad.status, errorCode(bad)]).toEqual([400, 'PAYMENT_INVALID']);
    const extraField = await asAdmin('post', '/payment/requests').send({ vpa: 'a.b@okbank', payeeName: 'X', am: '1' });
    expect(extraField.status).toBe(400); // strict body: no amount or anything else
    const created = await asAdmin('post', '/payment/requests').send({
      vpa: 'test.masjid@OKBANK',
      payeeName: 'Test Masjid Committee',
      note: 'Committee account',
    });
    expect(created.status).toBe(201);
    requestId = (created.body as { id: string }).id;
    expect(raised.slice(-2)).toEqual([
      { type: 'payment_request', to: { kind: 'super' }, key: requestId },
      // every owner — the requester's other phones too — never the editor (#161)
      { type: 'payment_request_owner', to: { kind: 'admins', adminIds: owners() }, key: requestId, masjidId },
    ]);
    const again = await asAdmin('post', '/payment/requests').send({ vpa: 'other.vpa@okbank', payeeName: 'X' });
    expect([again.status, errorCode(again)]).toEqual([409, 'PAYMENT_REQUEST_OPEN']);
    const status = adminPaymentSchema.parse((await asAdmin('get', '/payment')).body);
    expect(status.request).toMatchObject({ id: requestId, status: 'pending', vpa: 'test.masjid@okbank' });
  });

  it('the queue is Super Admin only and shows the request with the masjid and requester', async () => {
    const list = await asSuper('get', '/payments/pending');
    expect(list.status).toBe(200);
    const row = superPaymentListSchema.parse(list.body).requests.find((entry) => entry.id === requestId);
    expect(row).toMatchObject({
      masjid: { id: masjidId, name: 'Test Masjid Pay', city: 'Hyderabad' },
      requestedBy: { id: adminId, displayName: 'Test Imam' },
      current: null,
    });
    const asAdminUser = await request(app()).get('/api/super/payments/pending').set('Cookie', adminCookie);
    expect(asAdminUser.status).toBe(403);
  });

  it('approve without a fresh step-up is 403; with it, 200 and live after the hold; the requester is alerted', async () => {
    await stepUp(false);
    const refused = await asSuper('post', `/payments/${requestId}/approve`).send({});
    expect([refused.status, errorCode(refused)]).toEqual([403, 'STEP_UP_REQUIRED']);
    await stepUp(true);
    const approved = await asSuper('post', `/payments/${requestId}/approve`).send({});
    expect(approved.status).toBe(200);
    const effectiveAt = new Date(clock.now().getTime() + HOLD * 60_000).toISOString();
    expect(approved.body).toEqual({ effectiveAt });
    expect(raised.at(-1)).toEqual({
      type: 'payment_approved',
      to: { kind: 'admins', adminIds: owners() }, // every owner (#161)
      key: requestId,
      masjidId, // tapped, the app opens this masjid (F123)
    });
    const twice = await asSuper('post', `/payments/${requestId}/approve`).send({});
    expect([twice.status, errorCode(twice)]).toEqual([409, 'PAYMENT_NOT_PENDING']);
    const unknown = await asSuper('post', `/payments/${randomUUID()}/approve`).send({});
    expect([unknown.status, errorCode(unknown)]).toEqual([404, 'PAYMENT_NOT_FOUND']);
    const status = adminPaymentSchema.parse((await asAdmin('get', '/payment')).body);
    expect(status).toMatchObject({ active: null, request: { status: 'approved_on_hold', effectiveAt } });
  });

  it('the worker run activates after the hold: fan-out + alert enqueued; the notice cannot be deleted', async () => {
    clock.set(new Date(clock.now().getTime() + (HOLD - 1) * 60_000));
    expect(await runActivation()).toEqual({ activated: 0 });
    clock.set(new Date(clock.now().getTime() + 60_000));
    expect(await runActivation()).toEqual({ activated: 1 });
    const fanout = enqueued.find((entry) => entry.name === 'push-fanout');
    expect(fanout?.jobId).toEqual((fanout?.payload as { jobId: string }).jobId);
    expect(enqueued.find((entry) => entry.name === 'alert-send')).toMatchObject({
      payload: {
        alertId: `payment_active.${requestId}`,
        to: { kind: 'admins', adminIds: owners() },
        alert: { type: 'payment_active', params: { masjid: masjidId } },
      },
    });
    const status = adminPaymentSchema.parse((await asAdmin('get', '/payment')).body);
    expect(status).toEqual({
      active: {
        vpa: 'test.masjid@okbank',
        payeeName: 'Test Masjid Committee',
        effectiveAt: expect.any(String) as string,
      },
      stopped: null,
      request: null,
    });
    const notice = await testDatabase()
      .db.collection('items')
      .findOne({ template_key: 'payment_details_updated', masjid_id: parseId(masjidId) });
    const itemId = (notice?._id as { toHexString(dashes: boolean): string } | undefined)?.toHexString(true) ?? '';
    const deleted = await asAdmin('delete', `/items/${itemId}`);
    expect([deleted.status, errorCode(deleted)]).toEqual([409, 'ITEM_LOCKED']);
  });

  it('reject is 204 with a reason; the requester is alerted and sees why (rejecting during the hold: db payment.int)', async () => {
    const created = await asAdmin('post', '/payment/requests').send({ vpa: 'second.vpa@okbank', payeeName: 'X' });
    const id = (created.body as { id: string }).id;
    const noReason = await asSuper('post', `/payments/${id}/reject`).send({});
    expect(noReason.status).toBe(400);
    const rejected = await asSuper('post', `/payments/${id}/reject`).send({ reason: 'Payee name does not match' });
    expect(rejected.status).toBe(204);
    expect(raised.at(-1)).toEqual({
      type: 'payment_rejected',
      to: { kind: 'admins', adminIds: owners() },
      key: id,
      masjidId,
    });
    const status = adminPaymentSchema.parse((await asAdmin('get', '/payment')).body);
    expect(status.request).toMatchObject({ id, status: 'rejected', rejectReason: 'Payee name does not match' });
    expect(status.active?.vpa).toBe('test.masjid@okbank');
  });
});

describe('F82: stop showing a UPI ID (DECISIONS #233)', () => {
  const upi = async () => masjidUpiSchema.parse((await asSuper('get', `/masjids/${masjidId}/upi`)).body);

  it('the masjid’s own: ★ with a reason; purged and told at once; an approved change needs a new approval', async () => {
    await stepUp(true);
    const purges = purged.length;
    const live = (await upi()).payment;
    expect(live).toMatchObject({ vpa: 'test.masjid@okbank', stopped: null });
    const path = `/payments/${live?.id ?? ''}`;
    const next = await asAdmin('post', '/payment/requests').send({ vpa: 'third.vpa@okbank', payeeName: 'X' });
    const nextId = (next.body as { id: string }).id;
    expect((await asSuper('post', `/payments/${nextId}/approve`).send({})).status).toBe(200);

    const byOwner = await request(app())
      .post(`/api/super${path}/stop`)
      .set('Cookie', adminCookie)
      .set(CSRF)
      .send({ reason: 'Wrong account' });
    expect(byOwner.status).toBe(403);
    expect((await request(app()).get(`/api/super/masjids/${masjidId}/upi`).set('Cookie', adminCookie)).status).toBe(
      403,
    );
    await stepUp(false);
    for (const [action, body] of [
      ['stop', { reason: 'Wrong account' }],
      ['restore', {}],
    ] as const) {
      const refused = await asSuper('post', `${path}/${action}`).send(body);
      expect([refused.status, errorCode(refused)]).toEqual([403, 'STEP_UP_REQUIRED']);
    }
    await stepUp(true);
    expect((await asSuper('post', `${path}/stop`).send({})).status).toBe(400);
    const withId = await asSuper('post', `${path}/stop`).send({ reason: 'Belongs to other.person@okbank' });
    expect([withId.status, errorCode(withId)]).toEqual([400, 'PAYMENT_DETAILS_IN_TEXT']);
    expect(purged).toHaveLength(purges); // every refusal above changed and purged nothing

    const before = raised.length;
    const stopped = await asSuper('post', `${path}/stop`).send({ reason: 'Wrong account' });
    expect([stopped.status, stopped.body]).toEqual([200, { changed: true, cdnPurgeQueued: true, alertsQueued: true }]);
    expect(purged.at(-1)?.tags).toEqual([`m-${masjidId}`]);
    expect(raised.slice(before)).toEqual([
      {
        type: 'payment_stopped',
        to: { kind: 'admins', adminIds: owners() },
        key: expect.any(String) as string,
        masjidId,
      },
      { type: 'super_upi_stopped', to: { kind: 'super' }, key: expect.any(String) as string },
    ]);
    const status = adminPaymentSchema.parse((await asAdmin('get', '/payment')).body);
    expect(status).toMatchObject({
      active: null,
      stopped: { vpa: 'test.masjid@okbank', reason: 'Wrong account' },
      request: { id: nextId, status: 'pending' },
    });
    clock.set(new Date(clock.now().getTime() + HOLD * 60_000));
    expect(await runActivation()).toEqual({ activated: 0 });

    // Again: nothing changes and nobody is told twice, but the cache is purged again — and a failed purge is said.
    await stepUp(true);
    purgeWorks = false;
    const again = await asSuper('post', `${path}/stop`).send({ reason: 'Wrong account' });
    purgeWorks = true;
    expect(again.body).toEqual({ changed: false, cdnPurgeQueued: false, alertsQueued: true });
    expect(raised).toHaveLength(before + 2);

    // The alerts can't be queued: said, and the same call again tells everybody, once (review U4).
    alertsWork = false;
    const untold = await asSuper('post', `${path}/restore`).send({});
    alertsWork = true;
    expect(untold.body).toEqual({ changed: true, cdnPurgeQueued: true, alertsQueued: false });
    expect(raised).toHaveLength(before + 2);
    const restored = await asSuper('post', `${path}/restore`).send({});
    expect(restored.body).toEqual({ changed: false, cdnPurgeQueued: true, alertsQueued: true });
    expect(raised.slice(before + 2).map((alert) => alert.type)).toEqual(['payment_restored', 'super_upi_restored']);
    await asSuper('post', `${path}/restore`).send({});
    expect(raised).toHaveLength(before + 4);
    // A second switch-off of the same ID is news again; details that were never switched off are none.
    await asSuper('post', `${path}/stop`).send({ reason: 'Wrong account after all' });
    await asSuper('post', `${path}/restore`).send({});
    expect(raised).toHaveLength(before + 8);
    expect((await upi()).payment).toMatchObject({ vpa: 'test.masjid@okbank', stopped: null });
    const pending = await asSuper('post', `/payments/${nextId}/stop`).send({ reason: 'Wrong account' });
    expect([pending.status, errorCode(pending)]).toEqual([409, 'PAYMENT_NOT_LIVE']);
    const unknown = await asSuper('post', `/payments/${randomUUID()}/stop`).send({ reason: 'Wrong account' });
    expect([unknown.status, errorCode(unknown)]).toEqual([404, 'PAYMENT_NOT_FOUND']);
  });

  it('a needy person’s: hidden until the Super Admin allows the UPI ID they were shown', async () => {
    const person = {
      displayName: 'Test P.',
      category: 'widow',
      reason: 'Placeholder reason',
      reasonLocale: 'en',
      vpa: 'person.one@okexample',
      payeeName: 'Test Payee',
      capPaise: 100_000,
      zakatEligible: false,
      consentConfirmed: true,
    };
    const created = await asAdmin('post', '/beneficiaries').send(person);
    expect(created.status).toBe(201);
    const id = (created.body as { id: string }).id;
    const byOwner = await request(app())
      .post(`/api/super/beneficiaries/${id}/upi-stop`)
      .set('Cookie', adminCookie)
      .set(CSRF)
      .send({ reason: 'Reported by a donor' });
    expect(byOwner.status).toBe(403);
    await stepUp(false);
    for (const [action, body] of [
      ['upi-stop', { reason: 'Reported by a donor', vpa: person.vpa }],
      ['upi-restore', { vpa: person.vpa }],
      ['upi-allow', { vpa: person.vpa }],
    ] as const) {
      const refused = await asSuper('post', `/beneficiaries/${id}/${action}`).send(body);
      expect([refused.status, errorCode(refused)]).toEqual([403, 'STEP_UP_REQUIRED']);
    }
    await stepUp(true);
    // The ID on the screen belongs to the call: the masjid may have changed it in that moment.
    const noId = await asSuper('post', `/beneficiaries/${id}/upi-stop`).send({ reason: 'Reported by a donor' });
    expect(noId.status).toBe(400);
    const stopped = await asSuper('post', `/beneficiaries/${id}/upi-stop`).send({
      reason: 'Reported by a donor',
      vpa: person.vpa,
    });
    expect([stopped.status, stopped.body]).toEqual([200, { changed: true, cdnPurgeQueued: true, alertsQueued: true }]);
    expect(purged.at(-1)?.tags).toEqual([`m-${masjidId}`]);
    expect(raised.slice(-2)).toMatchObject([
      { type: 'needy_upi_stopped', to: { kind: 'admins', adminIds: owners() }, masjidId },
      { type: 'super_upi_stopped', to: { kind: 'super' } },
    ]);
    const list = await asAdmin('get', '/beneficiaries');
    expect((list.body as { people: unknown[] }).people).toMatchObject([
      { id, status: 'upi_stopped', upiStopReason: 'Reported by a donor' },
    ]);
    const same = await asAdmin('post', '/beneficiaries').send(person);
    expect([same.status, errorCode(same)]).toEqual([409, 'BENEFICIARY_UPI_STOPPED']);
    const received = await asAdmin('post', `/beneficiaries/${id}/received`).send({ receivedPaise: 200_000 });
    expect(received.body).toMatchObject({ status: 'upi_stopped' });

    expect((await upi()).people).toMatchObject([{ id, stopped: { reason: 'Reported by a donor' } }]);
    await asAdmin('post', `/beneficiaries/${id}/received`).send({ receivedPaise: 0 });
    const wrong = await asSuper('post', `/beneficiaries/${id}/upi-restore`).send({ vpa: 'person.two@okexample' });
    expect([wrong.status, errorCode(wrong)]).toEqual([409, 'BENEFICIARY_UPI_CHANGED']);
    const restored = await asSuper('post', `/beneficiaries/${id}/upi-restore`).send({ vpa: person.vpa });
    expect([restored.status, restored.body]).toEqual([
      200,
      { changed: true, cdnPurgeQueued: true, alertsQueued: true },
    ]);
    expect(raised.slice(-2).map((alert) => alert.type)).toEqual(['needy_upi_restored', 'super_upi_restored']);
    expect((await upi()).people).toMatchObject([{ id, stopped: null }]);
  });

  it('a switched-off ID of a person who is gone stays off until the Super Admin allows it (review U1)', async () => {
    const person = {
      displayName: 'Test Q.',
      category: 'widow',
      reason: 'Placeholder reason',
      reasonLocale: 'en',
      vpa: 'person.gone@okexample',
      payeeName: 'Test Payee',
      capPaise: 100_000,
      zakatEligible: false,
      consentConfirmed: true,
    };
    await stepUp(true);
    const add = async () => asAdmin('post', '/beneficiaries').send(person);
    const id = ((await add()).body as { id: string }).id;
    await asSuper('post', `/beneficiaries/${id}/upi-stop`).send({ reason: 'Reported by a donor', vpa: person.vpa });
    expect((await asAdmin('delete', `/beneficiaries/${id}`)).status).toBe(204);
    const refused = await add();
    expect([refused.status, errorCode(refused)]).toEqual([409, 'BENEFICIARY_UPI_STOPPED']);
    expect((await upi()).blocked).toEqual([{ personId: id, vpa: person.vpa, at: expect.any(String) as string }]);

    const open = superPaymentListSchema.parse((await asSuper('get', '/payments/pending')).body).requests;
    for (const row of open) await asSuper('post', `/payments/${row.id}/reject`).send({ reason: 'Clearing the queue' });
    const asked = await asAdmin('post', '/payment/requests').send({ vpa: person.vpa, payeeName: 'X' });
    const askedId = (asked.body as { id: string }).id;
    const rows = superPaymentListSchema.parse((await asSuper('get', '/payments/pending')).body).requests;
    expect(rows.find((row) => row.id === askedId)?.switchedOff).toBe(true);
    await asSuper('post', `/payments/${askedId}/reject`).send({ reason: 'Switched off before' });

    const byOwner = await request(app())
      .post(`/api/super/beneficiaries/${id}/upi-allow`)
      .set('Cookie', adminCookie)
      .set(CSRF)
      .send({ vpa: person.vpa });
    expect(byOwner.status).toBe(403);
    const alerts = raised.length;
    expect((await asSuper('post', `/beneficiaries/${id}/upi-allow`).send({ vpa: person.vpa })).status).toBe(204);
    // Nothing became visible, so not the masjid's owners; every Super Admin (AP8).
    expect(raised.slice(alerts)).toMatchObject([{ type: 'super_upi_restored', to: { kind: 'super' } }]);
    const again = await asSuper('post', `/beneficiaries/${id}/upi-allow`).send({ vpa: person.vpa });
    expect([again.status, errorCode(again)]).toEqual([409, 'BENEFICIARY_UPI_NOT_STOPPED']);
    expect(raised).toHaveLength(alerts + 1);
    expect((await upi()).blocked).toEqual([]);
    expect((await add()).status).toBe(201);
  });
});
