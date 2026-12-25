// PHASE_04 T4.6 — the `alert-send` processor on the Docker MongoDB with the mock push service: who receives an alert
// (active Super Admins, or the named active admins), in each admin's app language with the fixed path of its type;
// gone subscriptions deleted, delivered ones noted; a retryable answer retries the job until its last attempt.
// F65 (DECISIONS #159): a phone whose session was signed out, revoked or has expired gets nothing.
import { createECDH, randomBytes } from 'node:crypto';

import { type DbHandle, idText, newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { adminAlertPayloadSchema } from '@mc/shared/contracts/push';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateVAPIDKeys } from 'web-push';

import { processAlertSend } from '../src/jobs/alerts/send.ts';
import { PushRetryError } from '../src/jobs/push/send-batch.ts';
import { createPushSender } from '../src/push/sender.ts';
import type { JobPayload } from '../src/queue/jobs.ts';
import { createMockPushService } from '../src/testing/mock-push.ts';
import { silentLogger } from './helpers.ts';

const NOW = new Date('2026-11-08T06:30:00Z');
const service = createMockPushService();
const VAPID = { subject: 'mailto:alerts@example.test', ...generateVAPIDKeys() };
const browser = createECDH('prime256v1');
browser.generateKeys();
const KEYS = { p256dh: browser.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;

const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const sys = (): DbHandle => {
  if (!asSystem) throw new Error('no mc_system handle');
  return asSystem.handle;
};
type Id = ReturnType<typeof newId>;
const raw = (name: string) => t().db.collection<{ _id: Id } & Record<string, unknown>>(name);
const deps = () => ({
  db: sys(),
  sender: createPushSender({ vapid: VAPID, transport: service.transport }),
  clock: { now: () => NOW },
  logger: silentLogger(),
});

async function admin(
  role: 'super_admin' | 'masjid_admin',
  locale: 'en' | 'hi' | 'ur' | 'te',
  status: 'active' | 'disabled' = 'active',
): Promise<Id> {
  const id = newId();
  await raw('admin_users').insertOne({
    _id: id,
    display_name: 'Test Admin',
    role,
    status,
    ui_locale: locale,
    user_handle: randomBytes(32), // stored as BSON binary by the driver
    undertaking_history: [],
    created_at: NOW,
    updated_at: NOW,
  });
  return id;
}

const HOUR = 3_600_000;
/**
 * A subscription of `adminId`, saved in a session of theirs that is open at NOW (idle for one more hour) unless
 * `session` says otherwise; returns its endpoint.
 */
async function phone(adminId: Id, session: Record<string, unknown> = {}): Promise<string> {
  const endpoint = `https://fcm.googleapis.com/fcm/send/alert-${randomBytes(8).toString('hex')}`;
  const sessionId = newId();
  await raw('admin_sessions').insertOne({
    _id: sessionId,
    admin_id: adminId,
    token_hash: randomBytes(32), // stored as BSON binary by the driver
    created_at: NOW,
    last_seen_at: NOW,
    idle_expires_at: new Date(NOW.getTime() + HOUR),
    absolute_expires_at: new Date(NOW.getTime() + 2 * HOUR),
    ...session,
  });
  await raw('admin_push_subscriptions').insertOne({
    _id: newId(),
    admin_id: adminId,
    session_id: sessionId,
    endpoint,
    ...KEYS,
    created_at: NOW,
  });
  return endpoint;
}

const subscription = (endpoint: string) => raw('admin_push_subscriptions').findOne({ endpoint });
const messageTo = (endpoint: string) => {
  const [entry] = service.delivered(endpoint);
  if (!entry) throw new Error(`nothing delivered to ${endpoint}`);
  return { message: adminAlertPayloadSchema.parse(JSON.parse(entry.payload)), headers: entry.headers };
};
const alert = (
  alertId: string,
  type: JobPayload<'alert-send'>['alert']['type'],
  to: JobPayload<'alert-send'>['to'],
) => ({ alertId, to, alert: { type, params: {} } });

beforeAll(async () => {
  test = await createTestDatabase('alert-send');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
}, 60_000);

afterAll(async () => {
  await asSystem?.dispose();
  await test?.dispose();
});

beforeEach(async () => {
  service.reset();
  await raw('admin_push_subscriptions').deleteMany({});
  await raw('admin_sessions').deleteMany({});
  await raw('admin_users').deleteMany({});
});

describe('alert-send', () => {
  it('Super Admin alerts: every active Super Admin phone in its language; gone phones deleted, delivered ones noted', async () => {
    const urdu = await admin('super_admin', 'ur');
    const disabled = await admin('super_admin', 'en', 'disabled');
    const masjidAdmin = await admin('masjid_admin', 'hi');
    const kept = await phone(urdu);
    const gone = await phone(urdu);
    const notDisabled = await phone(disabled);
    const notAdmin = await phone(masjidAdmin);
    service.answer(gone, 410);

    const result = await processAlertSend(deps(), alert('push_job_stuck.1', 'push_job_stuck', { kind: 'super' }), {
      final: false,
    });

    expect(result).toEqual({ delivered: 1, pruned: 1 });
    const { message, headers } = messageTo(kept);
    expect(message).toMatchObject({
      kind: 'alert',
      type: 'push_job_stuck',
      u: '/super',
      tag: 'push_job_stuck.1',
      l: 'ur',
    });
    expect(headers).toMatchObject({ Urgency: 'high', TTL: String(4 * 60 * 60) });
    expect(await subscription(gone)).toBeNull();
    expect(await subscription(kept)).toMatchObject({ last_ok_at: NOW });
    const asked = service.requests.map((entry) => entry.endpoint);
    expect(asked).not.toContain(notDisabled);
    expect(asked).not.toContain(notAdmin);
  });

  it('named admins: only the active ones (an id that does not parse is skipped), each in its language', async () => {
    const hindi = await admin('masjid_admin', 'hi');
    const telugu = await admin('masjid_admin', 'te');
    const removed = await admin('masjid_admin', 'en', 'disabled');
    const [hi, te, off] = [await phone(hindi), await phone(telugu), await phone(removed)];

    const result = await processAlertSend(
      deps(),
      alert('test.2', 'test', { kind: 'admins', adminIds: [idText(hindi), idText(telugu), idText(removed), 'nope'] }),
      { final: false },
    );

    expect(result).toEqual({ delivered: 2, pruned: 0 });
    expect(messageTo(hi).message).toMatchObject({ type: 'test', u: '/', l: 'hi' });
    expect(messageTo(te).message).toMatchObject({ l: 'te' });
    expect(service.requests.some((entry) => entry.endpoint === off)).toBe(false);
  });

  it('carries the masjid it is about, in a field of its own; anything that is no id is left out (F123)', async () => {
    const owner = await admin('masjid_admin', 'en');
    const target = await phone(owner);
    const masjidId = idText(newId());
    const send = async (alertId: string, params: JobPayload<'alert-send'>['alert']['params']) => {
      const base = alert(alertId, 'payment_approved', { kind: 'admins', adminIds: [idText(owner)] });
      await processAlertSend(deps(), { ...base, alert: { ...base.alert, params } }, { final: false });
      return service.requests.filter((entry) => entry.endpoint === target).at(-1)?.payload ?? '{}';
    };
    expect(JSON.parse(await send('payment_approved.8', { masjid: masjidId }))).toMatchObject({
      u: '/payment',
      m: masjidId,
    });
    for (const [index, params] of [{}, { masjid: 'x' }, { masjid: 7 }].entries()) {
      expect(JSON.parse(await send(`payment_approved.9${String(index)}`, params))).not.toHaveProperty('m');
    }
  });

  it('a retryable answer retries the job until its last attempt; nobody subscribed is a quiet no-op', async () => {
    const owner = await admin('super_admin', 'en');
    const flaky = await phone(owner);
    service.answer(flaky, 503, 503);
    const payload = alert('super_passkey_added.3', 'super_passkey_added', { kind: 'super' });

    await expect(processAlertSend(deps(), payload, { final: false })).rejects.toBeInstanceOf(PushRetryError);
    expect(await processAlertSend(deps(), payload, { final: true })).toEqual({ delivered: 0, pruned: 0 });
    expect(await subscription(flaky)).not.toBeNull(); // a retryable answer never deletes the phone

    await raw('admin_push_subscriptions').deleteMany({});
    expect(await processAlertSend(deps(), payload, { final: false })).toEqual({ delivered: 0, pruned: 0 });
  });

  it('AN6: an alert that carries its phone is dropped unsent once it waited more than three days', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/waited';
    const payload = alert('login_ended.6', 'login_ended', {
      kind: 'phone',
      locale: 'en',
      subscription: { endpoint, keys: KEYS },
    });
    const [limit, sent] = [72 * HOUR, () => service.requests.filter((entry) => entry.endpoint === endpoint).length];
    expect(await processAlertSend(deps(), payload, { final: false, waitedMs: limit + 1 })).toEqual({
      delivered: 0,
      pruned: 0,
    });
    expect(sent()).toBe(0);
    expect(await processAlertSend(deps(), payload, { final: false, waitedMs: limit })).toMatchObject({ delivered: 1 });
    expect(sent()).toBe(1);
    // The others read their phones at that moment, so nothing old is in the job.
    const owner = await admin('super_admin', 'en');
    await phone(owner);
    const late = await processAlertSend(deps(), alert('test.7', 'test', { kind: 'super' }), {
      final: false,
      waitedMs: limit + 1,
    });
    expect(late.delivered).toBeGreaterThan(0);
  });

  it('F65: signed out, revoked or expired — that phone gets nothing; the Super Admin is reached after the short session', async () => {
    const masjidAdmin = await admin('masjid_admin', 'en');
    const owner = await admin('super_admin', 'en');
    const open = await phone(masjidAdmin);
    const signedOut = await phone(masjidAdmin, { revoked_at: NOW, revoked_reason: 'logout' });
    const expired = await phone(masjidAdmin, { idle_expires_at: new Date(NOW.getTime() - 1) });
    // The Super Admin's session ran out hours ago (30 minutes idle): their phone still hears alerts until a revoke (#168).
    const ownerPhone = await phone(owner, {
      last_seen_at: new Date(NOW.getTime() - 6 * HOUR),
      idle_expires_at: new Date(NOW.getTime() - 5 * HOUR),
      absolute_expires_at: new Date(NOW.getTime() - HOUR),
    });
    const ownerSignedOut = await phone(owner, { revoked_at: NOW, revoked_reason: 'logout' });

    const result = await processAlertSend(
      deps(),
      alert('test.5', 'test', { kind: 'admins', adminIds: [idText(masjidAdmin), idText(owner)] }),
      { final: false },
    );

    expect(result).toEqual({ delivered: 2, pruned: 0 });
    expect(service.requests.map((entry) => entry.endpoint).sort()).toEqual([open, ownerPhone].sort());
    for (const silent of [signedOut, expired, ownerSignedOut]) expect(service.delivered(silent)).toHaveLength(0);
  });

  it('named admins of whom none is active: nothing is read or sent', async () => {
    const removed = await admin('masjid_admin', 'en', 'disabled');
    await phone(removed);
    expect(
      await processAlertSend(deps(), alert('test.4', 'test', { kind: 'admins', adminIds: [idText(removed)] }), {
        final: false,
      }),
    ).toEqual({ delivered: 0, pruned: 0 });
    expect(service.requests).toHaveLength(0);
  });
});
