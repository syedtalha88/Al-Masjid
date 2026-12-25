// Review of DECISIONS #232, AM2 — the person who was locked out, or lost a login or a phone, really hears of it. End to end over the
// real parts: the route as api-admin's own database user, the alert service, and the worker's `alert-send` against a mock push
// service — so what counts here is which PHONES rang and which ADDRESS got a mail, not that something was raised.
import { createECDH, randomBytes } from 'node:crypto';

import { parseId } from '@mc/db';
import { processUserHandle } from '@mc/db/testing';
import { ManualClock } from '@mc/shared/clock';
import { creationOptionsSchema } from '@mc/shared/contracts';
import { adminAlertPayloadSchema } from '@mc/shared/contracts/push';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateVAPIDKeys } from 'web-push';

import { memoryChallengeStore } from '../src/auth/challenges.ts';
import { memoryEmailCodeStore } from '../src/auth/email-codes.ts';
import { encryptField, hashToken } from '../src/crypto/field.ts';
import { processAlertSend } from '../src/jobs/alerts/send.ts';
import { bootstrapSuperAdminInvite } from '../src/jobs/bootstrap-super-admin.ts';
import { createMailHold } from '../src/mail/mail-hold.ts';
import type { Mailer, OutgoingMail } from '../src/mail/mailer.ts';
import { createPushSender } from '../src/push/sender.ts';
import { alertService } from '../src/queue/alerts.ts';
import { type JobPayload, parseJobPayload } from '../src/queue/jobs.ts';
import type { JobQueues } from '../src/queue/queues.ts';
import { EMAIL_CONTEXT } from '../src/routes/admin-email.ts';
import { createMockPushService } from '../src/testing/mock-push.ts';
import { captureLogger } from './helpers.ts';
import { SoftAuthenticator } from './soft-authenticator.ts';
import { CSRF, ORIGIN, superHarness } from './super-harness.ts';

const NOW = new Date('2026-12-23T08:00:00Z');
const push = createMockPushService();
const log = captureLogger();
const browser = createECDH('prime256v1');
browser.generateKeys();
const KEYS = { p256dh: browser.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };

const jobs: JobPayload<'alert-send'>[] = [];
const options: unknown[] = [];
const queues: JobQueues = {
  enqueue: (name, payload, given) => {
    if (name === 'alert-send') jobs.push(parseJobPayload('alert-send', payload));
    options.push(given);
    return Promise.resolve();
  },
  queue: () => {
    throw new Error('not used');
  },
  close: () => Promise.resolve(),
};
const mails: OutgoingMail[] = [];
let mailFails = false;
const mailer: Mailer = {
  send: (mail) => {
    if (mailFails) return Promise.reject(new TypeError(`550 refused ${mail.to}`));
    mails.push(mail);
    return Promise.resolve();
  },
};
const mailHold = createMailHold();
const codes = memoryEmailCodeStore(new ManualClock(NOW), randomBytes(32));
const harness = superHarness(
  'access-ended',
  NOW,
  {
    alerts: alertService(queues, log.logger),
    mailer,
    mailHold,
    emailCodes: codes,
    challenges: memoryChallengeStore(new ManualClock(NOW)),
  },
  { logger: log.logger },
);
const { app, asSuper, asSuperOnAdmin, clock, db, register, stepUp } = harness;

let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
beforeAll(async () => {
  asSystem = await processUserHandle(harness.testDatabase(), 'mc_system');
});
afterAll(async () => {
  await asSystem?.dispose();
});

/** The worker's part: sends what was enqueued; returns what each phone showed. */
async function rang(): Promise<Record<string, string[]>> {
  const deps = {
    db: asSystem?.handle ?? harness.handle(),
    sender: createPushSender({
      vapid: { subject: 'mailto:alerts@example.test', ...generateVAPIDKeys() },
      transport: push.transport,
    }),
    clock,
    logger: log.logger,
  };
  for (const job of jobs.splice(0)) await processAlertSend(deps, job, { final: true });
  const shown: Record<string, string[]> = {};
  for (const entry of push.delivered()) {
    const label = entry.endpoint.split('/').at(-1) ?? '';
    (shown[label] ??= []).push(adminAlertPayloadSchema.parse(JSON.parse(entry.payload)).type);
  }
  push.reset();
  return shown;
}
/** Who got a mail; also ends every hold, so that the next change is mailed at once again (the merging has its own test). */
const mailedTo = () => {
  void mailHold.flush();
  return mails.splice(0).map((mail) => mail.to);
};

const as = (cookie: string, method: 'get' | 'post' | 'put' | 'delete', path: string) => {
  const call = request(app())[method](`/api/admin${path}`).set('Cookie', cookie);
  return method === 'get' ? call : call.set(CSRF);
};
const subscribe = async (cookie: string, label: string) => {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${label}`;
  expect((await as(cookie, 'put', '/auth/push').send({ endpoint, keys: KEYS })).status).toBe(204);
};
const idText = (text: string) => {
  const id = parseId(text);
  if (!id) throw new Error('bad id');
  return id;
};
const confirm = (adminId: string) =>
  db()
    .collection('admin_sessions')
    .updateMany({ admin_id: idText(adminId) }, { $set: { step_up_at: clock.now() } });
const passkeysOf = async (cookie: string) =>
  ((await as(cookie, 'get', '/auth/passkeys')).body as { passkeys: { id: string }[] }).passkeys.map((p) => p.id);

/** A second phone through "Add another phone", with alerts on; returns its cookie and its passkey. */
async function addPhone(owner: { cookie: string; adminId: string }, label: string) {
  const before = await passkeysOf(owner.cookie);
  await confirm(owner.adminId);
  const { inviteUrl } = (await as(owner.cookie, 'post', '/auth/passkeys/invite')).body as { inviteUrl: string };
  const cookie = await register(inviteUrl);
  await subscribe(cookie, label);
  const passkey = (await passkeysOf(owner.cookie)).find((id) => !before.includes(id));
  if (!passkey) throw new Error('no new passkey');
  return { cookie, passkey };
}

const authenticator = new SoftAuthenticator(ORIGIN);
/** Uses a login link as the app does, through both requests; returns the new phone's cookie. */
async function openLink(inviteUrl: string): Promise<string> {
  const inviteToken = new URL(inviteUrl).hash.slice(1);
  const post = (path: string, body: object) =>
    request(app()).post(`/api/admin/auth/register/${path}`).set(CSRF).send(body);
  const { response } = authenticator.create(creationOptionsSchema.parse((await post('options', { inviteToken })).body));
  const res = await post('verify', { inviteToken, response, label: 'Test phone' });
  expect(res.status).toBe(204);
  return String((res.headers['set-cookie'] as unknown as string[])[0]).split(';')[0] ?? '';
}

/** A Super Admin with alerts on one phone. */
async function superAdmin(label: string) {
  const { inviteUrl } = await bootstrapSuperAdminInvite(harness.handle(), {
    displayName: 'Test Super Two',
    uiLocale: 'ur',
    force: true,
    adminOrigin: ORIGIN,
    pepper: harness.pepper,
    now: clock.now(),
  });
  const cookie = await register(inviteUrl);
  const { admin } = (await as(cookie, 'get', '/auth/me')).body as { admin: { id: string } };
  await subscribe(cookie, label);
  return { cookie, adminId: admin.id };
}

/** A masjid admin with a sign-in address and alerts on one phone. */
async function masjidAdmin(label: string) {
  const masjid = await asSuper('post', '/masjids').send({
    name: 'Test Masjid Told',
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.4,
    lng: 78.5,
  });
  const masjidId = (masjid.body as { id: string }).id;
  await stepUp(true);
  const created = await asSuper('post', '/admins').send({
    displayName: 'Test Admin',
    uiLocale: 'hi',
    masjidId,
    role: 'owner',
  });
  const { adminId, inviteUrl } = created.body as { adminId: string; inviteUrl: string };
  const cookie = await register(inviteUrl);
  await subscribe(cookie, label);
  const address = `${label}@example.com`;
  const id = idText(adminId);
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
  return { adminId, masjidId, cookie, address };
}

beforeEach(async () => {
  jobs.length = 0;
  mails.length = 0;
  options.length = 0;
  mailFails = false;
  void mailHold.flush();
  mails.length = 0;
  push.reset();
  await db().collection('admin_push_subscriptions').deleteMany({});
  await stepUp(true);
});

describe('a Super Admin (no address on file)', () => {
  it('a passkey removed from the only account that has alerts: the phone that lost it rings', async () => {
    const thief = await superAdmin('stolen-phone');
    const real = await addPhone(thief, 'real-phone');
    await confirm(thief.adminId);
    expect((await as(thief.cookie, 'delete', `/auth/passkeys/${real.passkey}`)).status).toBe(200);
    expect(await rang()).toEqual({ 'real-phone': ['super_login_ended'], 'stolen-phone': ['super_passkey_removed'] });
    expect(mailedTo()).toEqual([]);
  });

  it('locked out by the other one of two: both hear of it', async () => {
    const other = await superAdmin('locked-phone');
    expect(
      (
        await asSuperOnAdmin('put', '/auth/push').send({
          endpoint: 'https://fcm.googleapis.com/fcm/send/caller-phone',
          keys: KEYS,
        })
      ).status,
    ).toBe(204);
    expect((await asSuper('post', `/super-admins/${other.adminId}/lock`)).status).toBe(204);
    expect(await rang()).toEqual({ 'caller-phone': ['super_admin_locked'], 'locked-phone': ['super_login_ended'] });
    expect(await db().collection('admin_push_subscriptions').countDocuments({})).toBe(1); // the caller's
  });
});

describe('a masjid admin: every phone that was logged in, and the address from before', () => {
  it.each([
    ['revoke-sessions', 'post'],
    ['revoke-passkeys', 'post'],
    ['last masjid', 'delete'],
  ] as const)('ended by the Super Admin (%s)', async (action, method) => {
    const label = `phone-${action.replace(' ', '-')}`;
    const admin = await masjidAdmin(label);
    const path = method === 'delete' ? `/masjids/${admin.masjidId}` : `/${action}`;
    expect((await asSuper(method, `/admins/${admin.adminId}${path}`)).status).toBeLessThan(300);
    expect(await rang()).toEqual({ [label]: ['login_ended'] });
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe(admin.address);
    expect(mails[0]?.text).toContain('2026-12-23 13:30 IST');
    expect(mails[0]?.subject).toMatch(/[\u0900-\u097f]/); // in the admin's language
  });

  it('a recovery link used (perhaps by somebody who intercepted it)', async () => {
    const admin = await masjidAdmin('before-recovery');
    const { inviteUrl } = (await asSuper('post', `/admins/${admin.adminId}/invites`).send({ purpose: 'recovery' }))
      .body as { inviteUrl: string };
    const inviteToken = new URL(inviteUrl).hash.slice(1);
    const post = (path: string, body: object) =>
      request(app()).post(`/api/admin/auth/invite/email/${path}`).set(CSRF).send(body);
    expect((await post('start', { inviteToken, email: 'someone.else@example.com' })).status).toBe(204);
    mails.length = 0; // the code
    expect((await post('verify', { inviteToken, code: codes.last() ?? '' })).status).toBe(204);
    expect(await rang()).toEqual({ 'before-recovery': ['login_ended'] });
    expect(mailedTo()).toEqual([admin.address]);
  });

  it('ended from an own phone: the others ring, the phone in hand does not; a plain logout is no news', async () => {
    const admin = await masjidAdmin('in-hand');
    const second = await addPhone(admin, 'second');
    const third = await addPhone(admin, 'third');
    const sessions = (await as(second.cookie, 'get', '/auth/sessions')).body as {
      sessions: { id: string; current: boolean }[];
    };
    const secondId = sessions.sessions.find((s) => s.current)?.id ?? '';
    // One device from the list.
    expect((await as(admin.cookie, 'delete', `/auth/sessions/${secondId}`)).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{ second: ['login_ended'] }, [admin.address]]);
    // The same again, an unknown one, somebody else's: nothing ended, nobody told.
    for (const id of [secondId, '8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70'])
      expect((await as(admin.cookie, 'delete', `/auth/sessions/${id}`)).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{}, []]);
    // A login removed: refused without the step-up, then done.
    await db()
      .collection('admin_sessions')
      .updateMany({ admin_id: idText(admin.adminId) }, { $unset: { step_up_at: '' } });
    expect((await as(admin.cookie, 'delete', `/auth/passkeys/${third.passkey}`)).status).toBe(403);
    expect([await rang(), mailedTo()]).toEqual([{}, []]);
    await confirm(admin.adminId);
    expect((await as(admin.cookie, 'delete', `/auth/passkeys/${third.passkey}`)).body).toMatchObject({
      emailLogin: 'removed',
    });
    expect([await rang(), mailedTo()]).toEqual([{ third: ['login_ended'] }, [admin.address]]);
    // "Log out all devices": the address is gone by now, the other phone still rings.
    await addPhone(admin, 'fourth');
    expect((await as(admin.cookie, 'delete', '/auth/sessions')).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{ fourth: ['login_ended'] }, []]);

    const leaving = await masjidAdmin('leaving');
    await addPhone(leaving, 'stays');
    expect((await as(leaving.cookie, 'post', '/auth/logout')).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{}, []]);
  });

  it('the e-mail login replaced or removed: the old address hears of it, so a thief can’t first set their own', async () => {
    const admin = await masjidAdmin('mail-change');
    await addPhone(admin, 'other-phone');
    await confirm(admin.adminId);
    const email = (path: string, body: object) => as(admin.cookie, 'post', `/auth/email/add/${path}`).send(body);
    expect((await email('start', { email: 'thief@example.com' })).status).toBe(204);
    mails.length = 0; // the code
    expect((await email('verify', { code: codes.last() ?? '' })).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{ 'other-phone': ['login_ended'] }, [admin.address]]);
    expect((await as(admin.cookie, 'delete', '/auth/email')).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{ 'other-phone': ['login_ended'] }, ['thief@example.com']]);
    // The first address of an account ends nothing, but it is a new way in: the other phone hears of it (AN4).
    expect((await email('start', { email: 'again@example.com' })).status).toBe(204);
    mails.length = 0;
    expect((await email('verify', { code: codes.last() ?? '' })).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([{ 'other-phone': ['email_login_added'] }, []]);
  });

  it('AP3: "Add another phone" is a new way in: the other phones and the address hear of it', async () => {
    const admin = await masjidAdmin('has-login');
    await confirm(admin.adminId);
    const { inviteUrl } = (await as(admin.cookie, 'post', '/auth/passkeys/invite')).body as { inviteUrl: string };
    const added = await openLink(inviteUrl);
    expect(await rang()).toEqual({ 'has-login': ['phone_added'] });
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe(admin.address);
    expect(mails[0]?.text).toContain('2026-12-23 13:30 IST');
    mailedTo();
    // The same with any other login link for an account that is in use; the first link of a new account is nobody's news.
    await subscribe(added, 'added');
    const link = async (adminId: string) =>
      (
        (await asSuper('post', `/admins/${adminId}/invites`).send({ purpose: 'register' })).body as {
          inviteUrl: string;
        }
      ).inviteUrl;
    await openLink(await link(admin.adminId));
    expect([await rang(), mailedTo()]).toEqual([
      { 'has-login': ['phone_added'], added: ['phone_added'] },
      [admin.address],
    ]);
    await stepUp(true);
    const created = await asSuper('post', '/admins').send({
      displayName: 'Test New',
      uiLocale: 'te',
      masjidId: admin.masjidId,
      role: 'editor',
    });
    await openLink((created.body as { inviteUrl: string }).inviteUrl);
    expect([await rang(), mailedTo()]).toEqual([{}, []]);
    // An e-mail login proved through such a link replaces the address: the old one hears of it.
    const inviteToken = new URL(await link(admin.adminId)).hash.slice(1);
    const post = (path: string, body: object) =>
      request(app()).post(`/api/admin/auth/invite/email/${path}`).set(CSRF).send(body);
    expect((await post('start', { inviteToken, email: 'other.mail@example.com' })).status).toBe(204);
    mails.length = 0; // the code
    expect((await post('verify', { inviteToken, code: codes.last() ?? '' })).status).toBe(204);
    expect([await rang(), mailedTo()]).toEqual([
      { 'has-login': ['login_ended'], added: ['login_ended'] },
      [admin.address],
    ]);
  });

  it.each([
    ['the address replaced', 'thief@example.com'],
    ['the address removed', null],
    ['a login removed', 'passkey'],
  ])('AP5: a harmless mail just before does not hold back: %s', async (_name, change) => {
    const admin = await masjidAdmin(`held-${String(change).slice(0, 5)}`);
    const other = await addPhone(admin, 'other');
    const { sessions } = (await as(other.cookie, 'get', '/auth/sessions')).body as {
      sessions: { id: string; current: boolean }[];
    };
    const otherId = sessions.find((s) => s.current)?.id ?? '';
    expect((await as(admin.cookie, 'delete', `/auth/sessions/${otherId}`)).status).toBe(204);
    expect(mails.splice(0)).toHaveLength(1); // the harmless one: its hold runs now
    await confirm(admin.adminId);
    if (change === null) expect((await as(admin.cookie, 'delete', '/auth/email')).status).toBe(204);
    else if (change === 'passkey')
      expect((await as(admin.cookie, 'delete', `/auth/passkeys/${other.passkey}`)).status).toBe(200);
    else {
      expect((await as(admin.cookie, 'post', '/auth/email/add/start').send({ email: change })).status).toBe(204);
      mails.length = 0; // the code
      const code = codes.last() ?? '';
      expect((await as(admin.cookie, 'post', '/auth/email/add/verify').send({ code })).status).toBe(204);
    }
    expect(mails.map((mail) => mail.to)).toEqual([admin.address]);
  });

  it('AN2: made-up phones from one stolen session silence nobody; a phone that loses its place is told', async () => {
    const admin = await masjidAdmin('real');
    await addPhone(admin, 'second');
    const stolen = await addPhone(admin, 'stolen');
    for (let n = 0; n < 6; n += 1) await subscribe(stolen.cookie, `made-up-${String(n)}`);
    const shown = await rang();
    expect(shown['stolen']).toEqual(['alerts_moved']); // the phone whose session it is
    expect(shown).not.toHaveProperty('real');
    expect(options.every((given) => (given as { keepNothing?: boolean }).keepNothing)).toBe(true);
    // The lock-out that follows still reaches the real phones.
    expect((await asSuper('post', `/admins/${admin.adminId}/revoke-sessions`)).status).toBe(200);
    expect(await rang()).toMatchObject({ real: ['login_ended'], second: ['login_ended'] });
  });

  it('AN5: logging out again and again rings the phone each time, but the mails are merged', async () => {
    const admin = await masjidAdmin('looping');
    const seen: number[] = [];
    for (let round = 0; round < 7; round += 1) {
      const other = await addPhone(admin, `loop-${String(round)}`);
      const { sessions } = (await as(other.cookie, 'get', '/auth/sessions')).body as {
        sessions: { id: string; current: boolean }[];
      };
      const id = sessions.find((s) => s.current)?.id ?? '';
      expect((await as(admin.cookie, 'delete', `/auth/sessions/${id}`)).status).toBe(204);
      expect(await rang()).toMatchObject({ [`loop-${String(round)}`]: ['login_ended'] });
      seen.push(mails.length);
    }
    expect(seen).toEqual([1, 1, 1, 1, 1, 1, 1]);
    await mailHold.flush();
    expect(mails.map((mail) => mail.to)).toEqual([admin.address, admin.address]);
    expect(mails[1]?.text.match(/2026-12-23 13:30 IST/g)).toHaveLength(5);
    expect(mails[1]?.text).toContain('…\n2026-12-23');
  });

  it('a refused mail or an unreachable phone changes nothing; no address or push key is logged or kept in Redis', async () => {
    const admin = await masjidAdmin('quiet');
    push.answer('https://fcm.googleapis.com/fcm/send/quiet', 410);
    mailFails = true;
    expect((await asSuper('post', `/admins/${admin.adminId}/revoke-passkeys`)).status).toBe(200);
    expect(options.at(-1)).toMatchObject({ keepNothing: true });
    expect(await rang()).toEqual({});
    await expect
      .poll(() => log.lines().filter((l) => l['event'] === 'mail.failed' && l['kind'] === 'loginEnded'))
      .toMatchObject([{ err: 'TypeError' }]);
    const logged = JSON.stringify(log.lines());
    for (const secret of [admin.address, KEYS.auth, KEYS.p256dh, 'fcm.googleapis.com'])
      expect(logged).not.toContain(secret);
  });
});
