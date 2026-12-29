// Demo plan D5a (DECISIONS #199) — e-mail login for masjid admins against MongoDB as `mc_admin`: the methods
// endpoint, 204 for every address (no mail for unknown addresses, the Super Admin, or over the per-address limit),
// the mailed code logs in once (session cookie), wrong / reused / exhausted codes are one 400, adding an address needs
// a step-up and a code sent to that address, one admin per address, the last way in cannot be removed, an invite can be
// accepted with a mailed code instead of a passkey (D5b) — and no address or code ever reaches a log line. Addresses are example.com placeholders.
import { randomBytes } from 'node:crypto';

import { type DbHandle, newId, superScope } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { createAdmin, createInvite, revokeAdminSessions } from '@mc/db/state';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { ManualClock } from '@mc/shared/clock';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createAdminApp } from '../src/app.ts';
import { SESSION_COOKIE } from '../src/auth/cookies.ts';
import { EMAIL_CODE_MAX_TRIES, memoryEmailCodeStore } from '../src/auth/email-codes.ts';
import { sessionAuthenticator } from '../src/auth/session.ts';
import { encryptField, type FieldKeyRing, hashToken, newToken } from '../src/crypto/field.ts';
import { memoryRateLimiter } from '../src/http/rate-limit.ts';
import { createMailHold } from '../src/mail/mail-hold.ts';
import { memoryMailer } from '../src/mail/mailer.ts';
import { signInAlerter } from '../src/mail/sign-in-alert.ts';
import { adminSessionRoutes } from '../src/routes/admin-auth.ts';
import { adminEmailRoutes, EMAIL_CONTEXT, emailHash } from '../src/routes/admin-email.ts';
import { captureLogger } from './helpers.ts';

const ORIGIN = 'https://admin.test';
const CSRF = { Origin: ORIGIN, 'X-MC-CSRF': '1' };
const pepper = randomBytes(32);
const keyRing: FieldKeyRing = { currentId: 'k1', keys: new Map([['k1', randomBytes(32)]]) };
const clock = new ManualClock(new Date('2026-12-17T06:00:00Z'));
const mailer = memoryMailer();
/** D5f: the new-login alerts, kept apart so the code-mail counts above stay exact. */
const alertMailer = memoryMailer();
const codes = memoryEmailCodeStore(clock, pepper);
const log = captureLogger();

let test: TestDatabase | undefined;
let asAdmin: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const h = (): DbHandle => {
  if (!asAdmin) throw new Error('no handle');
  return asAdmin.handle;
};
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
type Id = ReturnType<typeof newId>;
const raw = (name: string) => t().db.collection<{ _id: Id } & Record<string, unknown>>(name);

const build = (withMail: boolean, limits: Parameters<typeof memoryRateLimiter>[0] = {}, db: DbHandle = h()) =>
  createAdminApp({
    logger: log.logger,
    release: 't',
    trustedProxyMode: 'none',
    adminOrigin: ORIGIN,
    clock,
    rateLimiter: memoryRateLimiter({
      adminLoginIp: { points: 10_000, durationSec: 600 },
      adminWrites: { points: 10_000, durationSec: 3600 },
      ...limits,
    }),
    authenticate: sessionAuthenticator({ db: h(), pepper, clock }),
    routes: [
      ...adminSessionRoutes({ db: h(), pepper, adminOrigin: ORIGIN }),
      ...adminEmailRoutes({
        db,
        pepper,
        keyRing,
        logger: log.logger,
        ...(withMail
          ? {
              mailer,
              emailCodes: codes,
              signInAlert: signInAlerter({ db: h(), keyRing, mailer: alertMailer, logger: log.logger }),
            }
          : {}),
      }),
    ],
  }).app;
let built: ReturnType<typeof build> | undefined;
const app = () => (built ??= build(true));

/** Waits until the background send has delivered `count` mails (the start route mails after its 204). */
async function mailsReach(count: number): Promise<void> {
  for (let i = 0; i < 300 && mailer.sent.length < count; i += 1) await new Promise((r) => setTimeout(r, 10));
}
/** Lets a background lookup finish when no mail is expected. */
const settle = () => new Promise((r) => setTimeout(r, 100));
const sessionCookie = (res: request.Response): string => {
  const header: unknown = res.headers['set-cookie'];
  const line = (Array.isArray(header) ? (header as string[]) : []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!line) throw new Error('no session cookie');
  return line.split(';')[0] ?? '';
};
const start = (email: string) => request(app()).post('/api/admin/auth/email/start').set(CSRF).send({ email });
const verify = (email: string, code: string) =>
  request(app()).post('/api/admin/auth/email/verify').set(CSRF).send({ email, code });

/** An active masjid admin whose proved sign-in address is `email`. */
async function adminWithEmail(email: string, role: 'masjid_admin' | 'super_admin' = 'masjid_admin') {
  const adminId = await createAdmin(h(), superScope(newId(), clock.now()), {
    displayName: 'Test Admin',
    uiLocale: 'ur',
  });
  await raw('admin_users').updateOne(
    { _id: adminId },
    {
      $set: {
        status: 'active',
        role,
        email_hash: emailHash(email, pepper),
        email_enc: encryptField(keyRing, email, EMAIL_CONTEXT),
        email_verified_at: clock.now(),
      },
    },
  );
  return adminId;
}
/** Logs in with a fresh code; returns the session cookie. */
async function login(email: string): Promise<string> {
  const before = mailer.sent.length;
  expect((await start(email)).status).toBe(204);
  await mailsReach(before + 1);
  const code = codes.last();
  if (!code) throw new Error('no code');
  const res = await verify(email, code);
  expect(res.status).toBe(204);
  return sessionCookie(res);
}

beforeAll(async () => {
  test = await createTestDatabase('admin_email');
  await runMigrations(t().db, MIGRATIONS);
  asAdmin = await processUserHandle(t(), 'mc_admin');
});

afterAll(async () => {
  await asAdmin?.dispose();
  await test?.dispose();
});

describe('GET /auth/methods', () => {
  it('offers e-mail only while mail is configured (otherwise the e-mail routes answer 503)', async () => {
    expect((await request(app()).get('/api/admin/auth/methods')).body).toEqual({ email: true, google: false });
    const off = build(false);
    expect((await request(off).get('/api/admin/auth/methods')).body).toEqual({ email: false, google: false });
    const res = await request(off).post('/api/admin/auth/email/start').set(CSRF).send({ email: 'a@example.com' });
    expect(res.status).toBe(503);
  });
});

describe('GET /auth/methods: the team’s WhatsApp number (F78)', () => {
  const settings = () => t().db.collection<{ _id: string }>('app_settings');
  const methods = (server: ReturnType<typeof build>) => request(server).get('/api/admin/auth/methods');
  const store = (number: string) => settings().updateOne({ _id: 'global' }, { $set: { support_whatsapp: number } });

  afterEach(async () => {
    await settings().updateOne({ _id: 'global' }, { $unset: { support_whatsapp: '' } });
  });

  it('is told without a login, and nothing else of the settings', async () => {
    await store('+919876500001');
    const res = await methods(build(false));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: false, google: false, supportWhatsapp: '+919876500001' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('gets its country code when an older entry has none; one that opens no chat is left out', async () => {
    await store('9876500001');
    expect((await methods(build(false))).body).toMatchObject({ supportWhatsapp: '+919876500001' });
    await store('12345678');
    expect((await methods(build(false))).body).toEqual({ email: false, google: false });
  });

  it('asks the database once for many visitors', async () => {
    await store('+919876500001');
    const db = vi.fn(() => h().db());
    const server = build(false, {}, { ...h(), db });
    await Promise.all(Array.from({ length: 20 }, () => methods(server)));
    expect((await methods(server)).body).toMatchObject({ supportWhatsapp: '+919876500001' });
    expect(db).toHaveBeenCalledOnce();
  });

  it.each([
    ['fails', () => Promise.reject(new Error('no server'))],
    ['never answers', () => new Promise<never>(() => undefined)],
  ])('the sign-in ways come all the same when the database %s', async (_name, db) => {
    const started = performance.now();
    const res = await methods(build(true, {}, { ...h(), db }));
    expect(res.body).toEqual({ email: true, google: false });
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe('POST /auth/email/start + /auth/email/verify', () => {
  it('204 for every address; mails a code (admin’s language) only to an active masjid admin', async () => {
    const before = mailer.sent.length;
    expect((await start('nobody@example.com')).status).toBe(204);
    await settle();
    expect(mailer.sent.length).toBe(before);

    await adminWithEmail('imam.one@example.com');
    expect((await start('  Imam.One@Example.com ')).status).toBe(204); // normalized like the stored hash
    await mailsReach(before + 1);
    const sent = mailer.sent.at(-1);
    const code = codes.last() ?? '';
    expect(sent?.to).toBe('imam.one@example.com');
    expect(sent?.subject).toContain(code);
    expect(sent?.text).toContain('السلام علیکم'); // the admin's locale (ur)

    await adminWithEmail('super.one@example.com', 'super_admin');
    expect((await start('super.one@example.com')).status).toBe(204);
    await settle();
    expect(mailer.sent.length).toBe(before + 1); // the Super Admin is passkey-only
  });

  it('the code logs in once; wrong and reused codes are one 400; the session works', async () => {
    await adminWithEmail('imam.two@example.com');
    const before = mailer.sent.length;
    await start('imam.two@example.com');
    await mailsReach(before + 1);
    const code = codes.last() ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await verify('imam.two@example.com', wrong)).body).toMatchObject({ code: 'CODE_INVALID' });
    expect((await verify('other@example.com', code)).body).toMatchObject({ code: 'CODE_INVALID' }); // other address
    const alertsBefore = alertMailer.sent.length;
    const ok = await verify('imam.two@example.com', code);
    expect(ok.status).toBe(204);
    // D5f: the new login is announced to the sign-in address (the admin's language), with the time in IST.
    for (let i = 0; i < 300 && alertMailer.sent.length === alertsBefore; i += 1) await settle();
    const alert = alertMailer.sent.at(-1);
    expect(alertMailer.sent).toHaveLength(alertsBefore + 1);
    expect(alert?.to).toBe('imam.two@example.com');
    expect(alert?.text).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} IST/);
    const me = await request(app()).get('/api/admin/auth/me').set('Cookie', sessionCookie(ok));
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ admin: { role: 'masjid_admin', uiLocale: 'ur' } });
    expect((await verify('imam.two@example.com', code)).body).toMatchObject({ code: 'CODE_INVALID' }); // used
    expect((await raw('audit_log').findOne({ action: 'auth.login', 'meta.method': 'email' }))?.['meta']).toEqual({
      method: 'email',
    });
  });

  it(`${String(EMAIL_CODE_MAX_TRIES)} wrong tries end the code; malformed input is a 400`, async () => {
    await adminWithEmail('imam.three@example.com');
    const before = mailer.sent.length;
    await start('imam.three@example.com');
    await mailsReach(before + 1);
    const code = codes.last() ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < EMAIL_CODE_MAX_TRIES; i += 1) await verify('imam.three@example.com', wrong);
    expect((await verify('imam.three@example.com', code)).body).toMatchObject({ code: 'CODE_INVALID' });
    expect((await verify('imam.three@example.com', '12345')).status).toBe(400);
    expect((await start('not-an-address')).status).toBe(400);
  });

  it('a disabled admin’s code opens nothing', async () => {
    const adminId = await adminWithEmail('imam.four@example.com');
    const before = mailer.sent.length;
    await start('imam.four@example.com');
    await mailsReach(before + 1);
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'disabled' } });
    expect((await verify('imam.four@example.com', codes.last() ?? '')).body).toMatchObject({ code: 'CODE_INVALID' });
  });

  it('per address: at most 5 codes an hour (then 204 without mail)', async () => {
    await adminWithEmail('imam.five@example.com');
    const before = mailer.sent.length;
    for (let i = 0; i < 6; i += 1) expect((await start('imam.five@example.com')).status).toBe(204);
    await mailsReach(before + 5); // the mails leave in the background (slow under load)
    await settle(); // room for a 6th that must not come
    expect(mailer.sent.length).toBe(before + 5);
  });

  it('wrong codes from a stranger never lock the admin out (review D7 M1)', async () => {
    await adminWithEmail('imam.locked@example.com');
    for (let i = 0; i < 25; i += 1) {
      expect((await verify('imam.locked@example.com', '000000')).body).toMatchObject({ code: 'CODE_INVALID' });
    }
    expect(await login('imam.locked@example.com')).toContain('='); // the admin's own code still works
  });
});

describe('accept an invite with e-mail (D5b)', () => {
  /** An invited admin with an open invite; returns the plain token. */
  async function invite(purpose: 'register' | 'add_device' | 'recovery', role: 'masjid_admin' | 'super_admin') {
    const adminId = await createAdmin(h(), superScope(newId(), clock.now()), {
      displayName: 'Test Invitee',
      uiLocale: 'te',
    });
    const token = newToken();
    await createInvite(h(), superScope(newId(), clock.now()), {
      adminId,
      purpose,
      tokenHash: hashToken(token, pepper),
      now: clock.now(),
    });
    // `createInvite` makes no link for a Super Admin (DECISIONS #232): their only one is the bootstrap's.
    if (role === 'super_admin') await raw('admin_users').updateOne({ _id: adminId }, { $set: { role } });
    return { adminId, token };
  }
  const info = (token: string) => request(app()).get(`/api/admin/auth/invite/${token}`);
  const inviteStart = (inviteToken: string, email: string) =>
    request(app()).post('/api/admin/auth/invite/email/start').set(CSRF).send({ inviteToken, email });
  const inviteVerify = (inviteToken: string, code: string) =>
    request(app()).post('/api/admin/auth/invite/email/verify').set(CSRF).send({ inviteToken, code });

  it('a register invite: code to the address, wrong code 400, right code → session; then e-mail login works', async () => {
    const { adminId, token } = await invite('register', 'masjid_admin');
    expect((await info(token)).body).toMatchObject({ purpose: 'register', emailAllowed: true });
    const before = mailer.sent.length;
    expect((await inviteStart(token, ' New.Imam@Example.com')).status).toBe(204);
    expect(mailer.sent.length).toBe(before + 1);
    const sent = mailer.sent.at(-1);
    const code = codes.last() ?? '';
    expect(sent?.to).toBe('new.imam@example.com');
    expect(sent?.subject).toContain(code);
    expect(sent?.text).toContain('Test Invitee');

    const wrong = await inviteVerify(token, code === '000000' ? '111111' : '000000');
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ code: 'CODE_INVALID' });
    const res = await inviteVerify(token, code);
    expect(res.status).toBe(204);
    const me = await request(app()).get('/api/admin/auth/me').set('Cookie', sessionCookie(res));
    expect(me.status).toBe(200);
    expect(await raw('admin_users').findOne({ _id: adminId })).toMatchObject({ status: 'active' });

    // The invite is used; the proved address now logs in.
    expect((await info(token)).status).toBe(404);
    expect((await inviteStart(token, 'new.imam@example.com')).body).toMatchObject({ code: 'INVITE_INVALID' });
    expect(await login('new.imam@example.com')).toContain(SESSION_COOKIE);
  });

  it('"add another phone", Super Admin and malformed invites stay passkey-only (the uniform 404)', async () => {
    const addDevice = await invite('add_device', 'masjid_admin');
    expect((await info(addDevice.token)).body).toMatchObject({ emailAllowed: false });
    const superInvite = await invite('recovery', 'super_admin');
    expect((await info(superInvite.token)).body).toMatchObject({ emailAllowed: false });
    const before = mailer.sent.length;
    for (const token of [addDevice.token, superInvite.token, newToken()]) {
      const res = await inviteStart(token, 'someone@example.com');
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'INVITE_INVALID' });
    }
    expect(mailer.sent.length).toBe(before);
    expect((await inviteStart('short', 'someone@example.com')).status).toBe(400);
    expect((await inviteVerify(newToken(), '123456')).body).toMatchObject({ code: 'CODE_INVALID' });
  });

  it('a taken address shows only after it is proved, and the invite stays usable', async () => {
    await adminWithEmail('taken.imam@example.com');
    const { token } = await invite('register', 'masjid_admin');
    expect((await inviteStart(token, 'taken.imam@example.com')).status).toBe(204);
    const taken = await inviteVerify(token, codes.last() ?? '');
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect((await info(token)).status).toBe(200);
    expect((await inviteStart(token, 'free.imam@example.com')).status).toBe(204);
    expect((await inviteVerify(token, codes.last() ?? '')).status).toBe(204);
  });

  it('without mail configured the invite routes answer 503', async () => {
    const { token } = await invite('register', 'masjid_admin');
    const off = build(false);
    const res = await request(off)
      .post('/api/admin/auth/invite/email/start')
      .set(CSRF)
      .send({ inviteToken: token, email: 'a@example.com' });
    expect(res.status).toBe(503);
  });
});

describe('new-login alert (D5f) — the quiet paths', () => {
  /** Waits until a `mail.failed` line for the new-login alert has been written (the alert runs on setImmediate). */
  async function failedAlerts(count: number) {
    const failed = () => log.lines().filter((l) => l['event'] === 'mail.failed' && l['kind'] === 'newSignIn');
    for (let i = 0; i < 300 && failed().length < count; i += 1) await new Promise((r) => setTimeout(r, 10));
    return failed();
  }

  it('AN5: many logins in a row are one mail at once and one with the rest, to the address of that moment', async () => {
    const adminId = await adminWithEmail('alert.many@example.com');
    const mailHold = createMailHold();
    let offered = 0;
    const counted: typeof mailHold = {
      ...mailHold,
      offer: (key, event, send) => {
        mailHold.offer(key, event, send);
        offered += 1;
      },
    };
    const mailer = memoryMailer();
    const alert = signInAlerter({ db: h(), keyRing, mailer, mailHold: counted, logger: log.logger });
    for (const [i, device] of ['Phone A', 'Phone B', 'Phone — C'].entries()) {
      alert(adminId, clock.now(), device);
      // Each looks the address up in the background; a fixed wait let a slow machine swap two of them.
      await expect.poll(() => offered, { timeout: 5000 }).toBe(i + 1);
    }
    await expect.poll(() => mailer.sent.length).toBe(1);
    // The thief sets their own address before the merged mail goes out: it still goes to the one from before.
    await raw('admin_users').updateOne(
      { _id: adminId },
      { $set: { email_enc: encryptField(keyRing, 'thief@example.com', EMAIL_CONTEXT) } },
    );
    await expect
      .poll(async () => {
        await mailHold.flush();
        return mailer.sent.length;
      })
      .toBe(2);
    expect(mailer.sent.map((mail) => mail.to)).toEqual(['alert.many@example.com', 'alert.many@example.com']);
    expect(mailer.sent[0]?.text).toContain(' — Phone A\n');
    expect(mailer.sent[1]?.text).toMatch(/ IST — Phone B\n.* IST — Phone — C\n/);
  });

  it('an admin without a sign-in address gets no alert', async () => {
    const adminId = await createAdmin(h(), superScope(newId(), clock.now()), {
      displayName: 'Test Admin',
      uiLocale: 'en',
    });
    await raw('admin_users').updateOne({ _id: adminId }, { $set: { status: 'active', role: 'masjid_admin' } });
    const before = alertMailer.sent.length;
    signInAlerter({ db: h(), keyRing, mailer: alertMailer, logger: log.logger })(adminId, clock.now(), 'Test phone');
    await settle();
    expect(alertMailer.sent.length).toBe(before);
  });

  it('a refused alert is logged by error name only — never the address — and never throws', async () => {
    const adminId = await adminWithEmail('alert.fail@example.com');
    const before = (await failedAlerts(0)).length;
    // A provider library may reject with a non-Error value; the alerter must still log only a safe label ('unknown').
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- that non-Error rejection is the case under test
    const refusing = (reason: unknown) => ({ send: () => Promise.reject(reason) });
    signInAlerter({ db: h(), keyRing, mailer: refusing(new TypeError('550 refused')), logger: log.logger })(
      adminId,
      clock.now(),
      'Test phone',
    );
    signInAlerter({ db: h(), keyRing, mailer: refusing('not an error'), logger: log.logger })(
      adminId,
      clock.now(),
      'Test phone',
    );
    const failed = (await failedAlerts(before + 2)).slice(before);
    expect(failed.map((l) => l['err']).sort()).toEqual(['TypeError', 'unknown']);
    expect(JSON.stringify(failed)).not.toContain('alert.fail@example.com');
  });
});

describe('sign-in address on the profile', () => {
  it('adding needs a step-up and a code mailed to the new address; one admin per address', async () => {
    const adminId = await adminWithEmail('imam.six@example.com');
    const cookie = await login('imam.six@example.com');
    const methods = await request(app()).get('/api/admin/auth/sign-in-methods').set('Cookie', cookie);
    expect(methods.body).toEqual({ email: 'imam.six@example.com', passkeys: 0 });

    const add = (email: string) =>
      request(app()).post('/api/admin/auth/email/add/start').set(CSRF).set('Cookie', cookie).send({ email });
    expect((await add('new.six@example.com')).body).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await raw('admin_sessions').updateMany({ admin_id: adminId }, { $set: { step_up_at: clock.now() } });

    const before = mailer.sent.length;
    expect((await add('New.Six@example.com')).status).toBe(204);
    expect(mailer.sent.length).toBe(before + 1);
    expect(mailer.sent.at(-1)?.to).toBe('new.six@example.com');
    const confirm = (code: string) =>
      request(app()).post('/api/admin/auth/email/add/verify').set(CSRF).set('Cookie', cookie).send({ code });
    expect((await confirm(codes.last() ?? '')).status).toBe(204);
    expect((await request(app()).get('/api/admin/auth/sign-in-methods').set('Cookie', cookie)).body).toEqual({
      email: 'new.six@example.com',
      passkeys: 0,
    });
    // The old address no longer logs in.
    const count = mailer.sent.length;
    await start('imam.six@example.com');
    await settle();
    expect(mailer.sent.length).toBe(count);

    await adminWithEmail('taken@example.com');
    await add('taken@example.com');
    expect((await confirm(codes.last() ?? '')).body).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(await raw('audit_log').countDocuments({ action: 'auth.email_set', target_id: adminId.toHexString() })).toBe(
      1,
    );
  });

  it('a session that ends while the code is checked cannot set the address: 401 (review of #232, AL5)', async () => {
    const adminId = await adminWithEmail('imam.nine@example.com');
    const cookie = await login('imam.nine@example.com');
    await raw('admin_sessions').updateMany({ admin_id: adminId }, { $set: { step_up_at: clock.now() } });
    const call = (path: string, body: object) =>
      request(app()).post(`/api/admin/auth/email/add/${path}`).set(CSRF).set('Cookie', cookie).send(body);
    expect((await call('start', { email: 'thief.nine@example.com' })).status).toBe(204);
    // The lock-out commits after the session check of this request and before the address is written.
    const take = vi.spyOn(codes, 'take').mockImplementationOnce(async (...args) => {
      await revokeAdminSessions(h(), superScope(newId(), clock.now()), { adminId, now: clock.now() });
      return codes.take(...args); // the real one (`Once`)
    });
    const res = await call('verify', { code: codes.last() ?? '' });
    take.mockRestore();
    expect(res.body).toMatchObject({ status: 401, code: 'SESSION_REQUIRED' });
    expect(await raw('admin_users').findOne({ _id: adminId })).not.toHaveProperty('email_hash');
  });

  it('the only way in cannot be removed', async () => {
    const adminId = await adminWithEmail('imam.seven@example.com');
    const cookie = await login('imam.seven@example.com');
    await raw('admin_sessions').updateMany({ admin_id: adminId }, { $set: { step_up_at: clock.now() } });
    const res = await request(app()).delete('/api/admin/auth/email').set(CSRF).set('Cookie', cookie);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'LAST_SIGN_IN_METHOD' });
  });

  it('step-up by e-mail code (D5c): no passkey → code to the address → new cookie and an open window', async () => {
    const adminId = await adminWithEmail('imam.eight@example.com');
    const cookie = await login('imam.eight@example.com');
    const del = () => request(app()).delete('/api/admin/auth/email').set(CSRF);
    expect((await del().set('Cookie', cookie)).body).toMatchObject({ code: 'STEP_UP_REQUIRED' });

    const before = mailer.sent.length;
    const startRes = await request(app()).post('/api/admin/auth/step-up/email/start').set(CSRF).set('Cookie', cookie);
    expect(startRes.status).toBe(204);
    expect(mailer.sent.length).toBe(before + 1);
    const code = codes.last() ?? '';
    expect(mailer.sent.at(-1)).toMatchObject({ to: 'imam.eight@example.com' });
    expect(mailer.sent.at(-1)?.subject).toContain(code);

    const confirm = (c: string, with_: string) =>
      request(app()).post('/api/admin/auth/step-up/email/verify').set(CSRF).set('Cookie', with_).send({ code: c });
    // Another session of the same admin cannot use this session's code.
    const other = await login('imam.eight@example.com');
    expect((await confirm(code, other)).body).toMatchObject({ code: 'CODE_INVALID' });
    expect((await confirm(code === '000000' ? '111111' : '000000', cookie)).status).toBe(400);
    await settle();
    const alertsBefore = alertMailer.sent.length;
    const ok = await confirm(code, cookie);
    expect(ok.status).toBe(204);
    await settle();
    expect(alertMailer.sent).toHaveLength(alertsBefore); // a step-up is not a new login (D5f)
    const rotated = sessionCookie(ok);
    expect(rotated).not.toBe(cookie);
    expect((await request(app()).get('/api/admin/auth/me').set('Cookie', cookie)).status).toBe(401);
    // The window is open: the ★ route now answers for itself (the last way in stays).
    expect((await del().set('Cookie', rotated)).body).toMatchObject({ code: 'LAST_SIGN_IN_METHOD' });
    expect(
      await raw('audit_log').countDocuments({
        action: 'auth.step_up',
        target_id: adminId.toHexString(),
        'meta.method': 'email',
      }),
    ).toBe(1);
  });

  it('a passkey holder confirms with the passkey: no e-mail step-up, no mail', async () => {
    const adminId = await adminWithEmail('imam.nine@example.com');
    const cookie = await login('imam.nine@example.com');
    await raw('webauthn_credentials').insertOne(
      {
        _id: newId(),
        admin_id: adminId,
        credential_id: randomBytes(32),
        public_key: randomBytes(77),
        sign_count: 0,
        transports: ['internal'],
        backed_up: true,
        device_type: 'multiDevice',
        label: 'Test phone',
        created_at: clock.now(),
      },
      { bypassDocumentValidation: true },
    );
    const before = mailer.sent.length;
    const res = await request(app()).post('/api/admin/auth/step-up/email/start').set(CSRF).set('Cookie', cookie);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(mailer.sent.length).toBe(before);
  });

  it('codes to a signed-in admin count per admin and per address too, so new sessions bring no new budget (AP4)', async () => {
    const capped = build(true, { adminEmailAddressDay: { points: 3, durationSec: 86_400 } });
    const send = async (path: string, cookie: string, body?: object) => {
      const res = await request(capped)
        .post(`/api/admin/auth/${path}/start`)
        .set(CSRF)
        .set('Cookie', cookie)
        .send(body);
      expect(res.headers['retry-after'] !== undefined).toBe(res.status === 429);
      return res.status;
    };
    const sessions = async (email: string) => {
      const adminId = await adminWithEmail(email);
      const cookies = [await login(email), await login(email)] as const;
      await raw('admin_sessions').updateMany({ admin_id: adminId }, { $set: { step_up_at: clock.now() } });
      return cookies;
    };
    // One admin, always another address: the third is the last, from whichever session.
    const [first, second] = await sessions('many.one@example.com');
    const add = (cookie: string, email: string) => send('email/add', cookie, { email });
    expect(await add(first, 'inbox.a@example.com')).toBe(204);
    expect(await add(first, 'inbox.b@example.com')).toBe(204);
    expect(await add(second, 'victim@example.com')).toBe(204);
    const before = mailer.sent.length;
    expect(await add(second, 'inbox.c@example.com')).toBe(429);
    expect(await send('step-up/email', first)).toBe(429);
    expect(mailer.sent.length).toBe(before);
    // Another admin: the address has a total of its own.
    const [other] = await sessions('many.two@example.com');
    expect(await add(other, 'victim@example.com')).toBe(204);
    expect(await add(other, 'victim@example.com')).toBe(204);
    expect(await add(other, 'victim@example.com')).toBe(429);
    // Step-up codes count the same way.
    const [third, fourth] = await sessions('many.three@example.com');
    expect(await send('step-up/email', third)).toBe(204);
    expect(await send('step-up/email', third)).toBe(204);
    expect(await send('step-up/email', fourth)).toBe(204);
    expect(await send('step-up/email', fourth)).toBe(429);
  });

  it('login codes, which anyone may ask for, and the codes of a signed-in admin never use up each other (AQ1)', async () => {
    // The address's day total stays the real one (30); the smaller limits in front of it are out of the way.
    const many = { points: 10_000, durationSec: 86_400 };
    const open = build(true, { adminEmailCodeHour: many, adminEmailCodeDay: many });
    const post = async (path: string, body?: object, cookie = '') =>
      (await request(open).post(`/api/admin/auth/${path}/start`).set(CSRF).set('Cookie', cookie).send(body)).status;
    const signedIn = async (email: string) => {
      const adminId = await adminWithEmail(email);
      const cookie = await login(email);
      await raw('admin_sessions').updateMany({ admin_id: adminId }, { $set: { step_up_at: clock.now() } });
      return cookie;
    };
    const loginMails = async (email: string) => {
      const before = mailer.sent.length;
      expect(await post('email', { email })).toBe(204);
      await settle();
      return mailer.sent.length - before;
    };

    // A stranger uses up the login codes of an address: its owner, still logged in, can confirm, and the address can be added.
    const victim = await signedIn('victim.one@example.com');
    for (let i = 0; i < 30; i += 1) expect(await post('email', { email: 'victim.one@example.com' })).toBe(204);
    await settle();
    expect(await loginMails('victim.one@example.com')).toBe(0); // used up
    expect(await post('step-up/email', undefined, victim)).toBe(204);
    expect(await post('email/add', { email: 'victim.one@example.com' }, victim)).toBe(204);

    // The other way round: 30 add-address codes to somebody else's address leave that person's login codes alone.
    await adminWithEmail('victim.two@example.com');
    const thief = await signedIn('thief.two@example.com');
    for (let i = 0; i < 30; i += 1) {
      expect(await post('email/add', { email: 'victim.two@example.com' }, thief)).toBe(204);
    }
    expect(await post('email/add', { email: 'victim.two@example.com' }, thief)).toBe(429);
    expect(await loginMails('victim.two@example.com')).toBe(1);
  });

  it('no address or code ever reaches a log line', () => {
    const text = JSON.stringify(log.lines());
    expect(text).not.toMatch(/@example\.com/i);
    for (const mail of mailer.sent) expect(text).not.toContain(mail.subject);
  });
});
