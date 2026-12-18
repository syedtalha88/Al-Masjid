// Demo plan D5d (DECISIONS #199) — Google sign-in for masjid admins against MongoDB as `mc_admin`, with a fake Google
// token endpoint: start sets the Lax flow cookie and answers a consent URL (state, nonce, PKCE S256, account chooser);
// the callback needs this browser's flow and its state, exchanges the code once and accepts only Google's issuer, our
// client id, an unexpired token with our nonce and a verified address; then it logs the admin in (audit method
// 'google') or accepts their invite. Unknown addresses, the Super Admin, used flows and forged callbacks sign nobody
// in; nothing sensitive reaches a log line. Addresses are example.com placeholders.
import { createHash, randomBytes } from 'node:crypto';

import { type DbHandle, newId, superScope } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { createAdmin, createInvite } from '@mc/db/state';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { ManualClock } from '@mc/shared/clock';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAdminApp } from '../src/app.ts';
import { GOOGLE_FLOW_COOKIE, SESSION_COOKIE } from '../src/auth/cookies.ts';
import { type GoogleFetch, memoryGoogleFlowStore } from '../src/auth/google.ts';
import { memoryRegistrationTicketStore } from '../src/auth/registration-tickets.ts';
import { sessionAuthenticator } from '../src/auth/session.ts';
import { encryptField, type FieldKeyRing, hashToken, newToken } from '../src/crypto/field.ts';
import { memoryRateLimiter } from '../src/http/rate-limit.ts';
import { adminSessionRoutes } from '../src/routes/admin-auth.ts';
import { adminEmailRoutes, EMAIL_CONTEXT, emailHash } from '../src/routes/admin-email.ts';
import { adminGoogleRoutes } from '../src/routes/admin-google.ts';
import { adminRegistrationRoutes } from '../src/routes/admin-registration.ts';
import { captureLogger } from './helpers.ts';

const ORIGIN = 'https://admin.test';
const CSRF = { Origin: ORIGIN, 'X-MC-CSRF': '1' };
const CLIENT_ID = '123456789012-testclient.apps.googleusercontent.com';
const CLIENT_SECRET = 'fake-google-secret';
const pepper = randomBytes(32);
const keyRing: FieldKeyRing = { currentId: 'k1', keys: new Map([['k1', randomBytes(32)]]) };
const clock = new ManualClock(new Date('2026-12-17T18:00:00Z'));
const log = captureLogger();

/** The fake Google: answers the next token request with an ID token carrying `claims` (unsigned — never checked). */
const google: { claims: Record<string, unknown>; ok: boolean; requests: URLSearchParams[] } = {
  claims: {},
  ok: true,
  requests: [],
};
const fakeFetch: GoogleFetch = (_url, init) => {
  google.requests.push(new URLSearchParams(init.body));
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const idToken = `${part({ alg: 'RS256' })}.${part(google.claims)}.c2ln`;
  return Promise.resolve({ ok: google.ok, json: () => Promise.resolve({ id_token: idToken, token_type: 'Bearer' }) });
};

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

const build = (withGoogle: boolean) =>
  createAdminApp({
    logger: log.logger,
    release: 't',
    trustedProxyMode: 'none',
    adminOrigin: ORIGIN,
    clock,
    rateLimiter: memoryRateLimiter({ adminLoginIp: { points: 10_000, durationSec: 600 } }),
    authenticate: sessionAuthenticator({ db: h(), pepper, clock }),
    routes: [
      ...adminSessionRoutes({ db: h(), pepper, adminOrigin: ORIGIN }),
      ...adminEmailRoutes({ db: h(), pepper, keyRing, logger: log.logger, ...(withGoogle ? { google: true } : {}) }),
      ...adminRegistrationRoutes({
        db: h(),
        pepper,
        keyRing,
        adminOrigin: ORIGIN,
        logger: log.logger,
        registrationTickets: tickets,
      }),
      ...adminGoogleRoutes({
        db: h(),
        pepper,
        keyRing,
        adminOrigin: ORIGIN,
        logger: log.logger,
        signInAlert: (adminId) => signInAlerts.push(adminId.toHexString()),
        registrationTickets: tickets,
        ...(withGoogle
          ? {
              google: {
                config: {
                  clientId: CLIENT_ID,
                  clientSecret: CLIENT_SECRET,
                  redirectUri: `${ORIGIN}/api/admin/auth/google/callback`,
                },
                flows: memoryGoogleFlowStore(clock),
                fetch: fakeFetch,
              },
            }
          : {}),
      }),
    ],
  }).app;
/** Self-registration tickets (D5e). */
const tickets = memoryRegistrationTicketStore(clock);
/** New-login alerts asked for (D5f): admin ids, recorded, never sent. */
const signInAlerts: string[] = [];
let built: ReturnType<typeof build> | undefined;
const app = () => (built ??= build(true));

const cookiesOf = (res: request.Response): string[] => {
  const header: unknown = res.headers['set-cookie'];
  return Array.isArray(header) ? (header as string[]) : [];
};
const cookie = (res: request.Response, name: string) =>
  cookiesOf(res)
    .find((line) => line.startsWith(`${name}=`) && !line.startsWith(`${name}=;`))
    ?.split(';')[0];

/** Starts a flow, sets the fake Google's answer (valid by default) and comes back through the callback. */
async function signIn(
  body: Record<string, unknown>,
  claims: Record<string, unknown> = {},
  callback: { state?: string; withCookie?: boolean; query?: string; extra?: string } = {},
) {
  const start = await request(app()).post('/api/admin/auth/google/start').set(CSRF).send(body);
  expect(start.status).toBe(200);
  const url = new URL((start.body as { url: string }).url);
  const flowCookie = cookie(start, GOOGLE_FLOW_COOKIE) ?? '';
  google.claims = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(clock.now().getTime() / 1000) + 3600,
    nonce: url.searchParams.get('nonce'),
    sub: '1234567890',
    email: 'google.imam@example.com',
    email_verified: true,
    hd: 'example.com', // a Workspace account of the address's own domain (review D7 M2)
    ...claims,
  };
  const state = callback.state ?? url.searchParams.get('state') ?? '';
  const query =
    callback.query ??
    `code=test-code&state=${encodeURIComponent(state)}&scope=openid+email&authuser=0${callback.extra ?? ''}`;
  const call = request(app()).get(`/api/admin/auth/google/callback?${query}`);
  const res = await (callback.withCookie === false ? call : call.set('Cookie', flowCookie));
  return { start, url, flowCookie, res, query };
}
const outcome = (res: request.Response) => res.headers['location'];

/** An active masjid admin whose proved sign-in address is `email`. */
async function adminWithEmail(email: string, role: 'masjid_admin' | 'super_admin' = 'masjid_admin') {
  const adminId = await createAdmin(h(), superScope(newId(), clock.now()), {
    displayName: 'Test Admin',
    uiLocale: 'en',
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
async function invite(purpose: 'register' | 'add_device') {
  const adminId = await createAdmin(h(), superScope(newId(), clock.now()), {
    displayName: 'Test Invitee',
    uiLocale: 'hi',
  });
  const token = newToken();
  await createInvite(h(), superScope(newId(), clock.now()), {
    adminId,
    purpose,
    tokenHash: hashToken(token, pepper),
    now: clock.now(),
  });
  return { adminId, token };
}

beforeAll(async () => {
  test = await createTestDatabase('admin_google');
  await runMigrations(t().db, MIGRATIONS);
  asAdmin = await processUserHandle(t(), 'mc_admin');
});

afterAll(async () => {
  await asAdmin?.dispose();
  await test?.dispose();
});

describe('Google sign-in (D5d)', () => {
  it('start: Lax flow cookie and a consent URL with state, nonce, PKCE S256 and the account chooser', async () => {
    expect((await request(app()).get('/api/admin/auth/methods')).body).toEqual({ email: false, google: true });
    const start = await request(app()).post('/api/admin/auth/google/start').set(CSRF).send({ purpose: 'login' });
    expect(start.status).toBe(200);
    const url = new URL((start.body as { url: string }).url);
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: `${ORIGIN}/api/admin/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email',
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const line = cookiesOf(start).find((c) => c.startsWith(`${GOOGLE_FLOW_COOKIE}=`)) ?? '';
    expect(line).toContain('SameSite=Lax');
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    expect(line).toContain('Max-Age=600');
    expect(
      (await request(app()).post('/api/admin/auth/google/start').set(CSRF).send({ purpose: 'invite' })).status,
    ).toBe(400);
  });

  it('login: a verified address of an active masjid admin → session, audited as Google; the flow works once', async () => {
    const adminId = await adminWithEmail('google.imam@example.com');
    const alertsBefore = signInAlerts.length;
    const { url, res, flowCookie, query } = await signIn(
      { purpose: 'login' },
      { email: 'Google.Imam@Example.com' },
      { extra: '&iss=https%3A%2F%2Faccounts.google.com&prompt=consent' },
    );
    expect(res.status).toBe(302);
    expect(outcome(res)).toBe(`${ORIGIN}/`);
    const session = cookie(res, SESSION_COOKIE);
    expect(session).toBeDefined();
    expect(signInAlerts.slice(alertsBefore)).toEqual([adminId.toHexString()]); // D5f: the new-login mail
    expect(cookiesOf(res).some((c) => c.startsWith(`${GOOGLE_FLOW_COOKIE}=;`))).toBe(true);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(
      (
        await request(app())
          .get('/api/admin/auth/me')
          .set('Cookie', session ?? '')
      ).status,
    ).toBe(200);
    // The token request carried our secret, the code and the PKCE verifier matching the challenge.
    const sent = google.requests.at(-1);
    expect(sent?.get('client_secret')).toBe(CLIENT_SECRET);
    expect(sent?.get('code')).toBe('test-code');
    expect(sent?.get('grant_type')).toBe('authorization_code');
    const verifier = sent?.get('code_verifier') ?? '';
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(
      await raw('audit_log').countDocuments({
        action: 'auth.login',
        target_id: adminId.toHexString(),
        'meta.method': 'google',
      }),
    ).toBe(1);
    // Replaying the same callback finds no flow.
    const replay = await request(app()).get(`/api/admin/auth/google/callback?${query}`).set('Cookie', flowCookie);
    expect(outcome(replay)).toBe(`${ORIGIN}/?google=failed`);
    expect(cookie(replay, SESSION_COOKIE)).toBeUndefined();
  });

  it('a forged or broken callback signs nobody in', async () => {
    await adminWithEmail('google.two@example.com');
    const ok = { email: 'google.two@example.com' };
    const cases: [Record<string, unknown>, Parameters<typeof signIn>[2], string][] = [
      [ok, { state: newToken() }, 'failed'], // another flow's state
      [ok, { withCookie: false }, 'failed'], // not this browser's flow
      [ok, { query: 'error=access_denied' }, 'failed'], // no state at all
      [ok, { extra: '&iss=https%3A%2F%2Fevil.example.com' }, 'failed'], // RFC 9207 mix-up
      [{ ...ok, aud: 'someone-else.apps.googleusercontent.com' }, {}, 'failed'],
      [{ ...ok, iss: 'https://evil.example.com' }, {}, 'failed'],
      [{ ...ok, exp: Math.floor(clock.now().getTime() / 1000) - 1 }, {}, 'failed'],
      [{ ...ok, nonce: newToken() }, {}, 'failed'],
      [{ ...ok, email_verified: false }, {}, 'failed'],
      [{ ...ok, email_verified: 'false' }, {}, 'failed'],
      [{ ...ok, email: undefined }, {}, 'failed'],
      // Google is not authoritative for the address (review D7 M2): no Workspace domain, or another one.
      [{ ...ok, hd: undefined }, {}, 'failed'],
      [{ ...ok, hd: 'other.example' }, {}, 'failed'],
      // Several audiences: only with this client as the authorized party.
      [{ ...ok, aud: [CLIENT_ID, 'other.apps.googleusercontent.com'] }, {}, 'failed'],
    ];
    for (const [claims, callback, expected] of cases) {
      const { res } = await signIn({ purpose: 'login' }, claims, callback);
      expect(outcome(res), JSON.stringify(claims)).toBe(`${ORIGIN}/?google=${expected}`);
      expect(cookie(res, SESSION_COOKIE)).toBeUndefined();
    }
    // The admin pressed "Cancel" at Google: the right state, an error, no code.
    const start = await request(app()).post('/api/admin/auth/google/start').set(CSRF).send({ purpose: 'login' });
    const state = new URL((start.body as { url: string }).url).searchParams.get('state') ?? '';
    const cancelled = await request(app())
      .get(`/api/admin/auth/google/callback?error=access_denied&state=${state}`)
      .set('Cookie', cookie(start, GOOGLE_FLOW_COOKIE) ?? '');
    expect(outcome(cancelled)).toBe(`${ORIGIN}/?google=cancelled`);
    // Google refused the code.
    google.ok = false;
    const refused = await signIn({ purpose: 'login' }, ok);
    google.ok = true;
    expect(outcome(refused.res)).toBe(`${ORIGIN}/?google=failed`);
  });

  it('a consumer Gmail account (no Workspace domain) signs in: Google hosts that address', async () => {
    await adminWithEmail('test.imam.d7@gmail.com');
    const { res } = await signIn({ purpose: 'login' }, { email: 'test.imam.d7@gmail.com', hd: undefined });
    expect(outcome(res)).toBe(`${ORIGIN}/`);
    expect(cookie(res, SESSION_COOKIE)).toBeDefined();
  });

  it('an unknown address and the Super Admin get "unknown"; the Super Admin stays passkey-only', async () => {
    expect(outcome((await signIn({ purpose: 'login' }, { email: 'nobody@example.com' })).res)).toBe(
      `${ORIGIN}/?google=unknown`,
    );
    await adminWithEmail('google.super@example.com', 'super_admin');
    const res = (await signIn({ purpose: 'login' }, { email: 'google.super@example.com' })).res;
    expect(outcome(res)).toBe(`${ORIGIN}/?google=unknown`);
    expect(cookie(res, SESSION_COOKIE)).toBeUndefined();
  });

  it('invite: accepted with the Google address (register only); a taken address leaves the invite usable', async () => {
    const addDevice = await invite('add_device');
    const refused = await request(app())
      .post('/api/admin/auth/google/start')
      .set(CSRF)
      .send({ purpose: 'invite', inviteToken: addDevice.token });
    expect(refused.status).toBe(404);
    expect(refused.body).toMatchObject({ code: 'INVITE_INVALID' });

    await adminWithEmail('google.taken@example.com');
    const taken = await invite('register');
    const first = await signIn({ purpose: 'invite', inviteToken: taken.token }, { email: 'google.taken@example.com' });
    expect(outcome(first.res)).toBe(`${ORIGIN}/?google=taken`);
    expect((await request(app()).get(`/api/admin/auth/invite/${taken.token}`)).status).toBe(200);

    const alertsBefore = signInAlerts.length;
    const { res } = await signIn({ purpose: 'invite', inviteToken: taken.token }, { email: 'google.new@example.com' });
    expect(outcome(res)).toBe(`${ORIGIN}/`);
    expect(signInAlerts).toHaveLength(alertsBefore); // accepting an invite is not announced (D5f)
    expect(
      (
        await request(app())
          .get('/api/admin/auth/me')
          .set('Cookie', cookie(res, SESSION_COOKIE) ?? '')
      ).status,
    ).toBe(200);
    expect(await raw('admin_users').findOne({ _id: taken.adminId })).toMatchObject({ status: 'active' });
    expect((await request(app()).get(`/api/admin/auth/invite/${taken.token}`)).status).toBe(404);
    // The address now logs in with Google too.
    expect(outcome((await signIn({ purpose: 'login' }, { email: 'google.new@example.com' })).res)).toBe(`${ORIGIN}/`);
  });

  it('register (D5e): the verified address opens the form ticket — no session; a signed-in address is "taken"', async () => {
    const { res } = await signIn({ purpose: 'register' }, { email: 'google.applicant@example.com' });
    expect(outcome(res)).toBe(`${ORIGIN}/register`);
    expect(cookie(res, SESSION_COOKIE)).toBeUndefined();
    const ticket = cookie(res, '__Host-mc_reg') ?? '';
    expect(ticket).not.toBe('');
    const status = await request(app()).get('/api/admin/auth/register/status').set('Cookie', ticket);
    expect(status.body).toEqual({ email: 'google.applicant@example.com' });

    await adminWithEmail('google.admin.reg@example.com');
    const taken = await signIn({ purpose: 'register' }, { email: 'google.admin.reg@example.com' });
    expect(outcome(taken.res)).toBe(`${ORIGIN}/register?google=taken`);
    expect(cookie(taken.res, '__Host-mc_reg')).toBeUndefined();

    const cancelled = await signIn({ purpose: 'register' }, {}, { extra: '&error=access_denied' });
    expect(outcome(cancelled.res)).toBe(`${ORIGIN}/register?google=cancelled`);
  });

  it('not configured: hidden, start 503, a stray callback goes back with "failed"', async () => {
    const off = build(false);
    expect((await request(off).get('/api/admin/auth/methods')).body).toMatchObject({ google: false });
    expect((await request(off).post('/api/admin/auth/google/start').set(CSRF).send({ purpose: 'login' })).status).toBe(
      503,
    );
    const stray = await request(off).get('/api/admin/auth/google/callback?code=x&state=y');
    expect(stray.headers['location']).toBe(`${ORIGIN}/?google=failed`);
  });

  it('no address, code, token or secret ever reaches a log line', () => {
    const text = JSON.stringify(log.lines());
    expect(text).not.toMatch(/@example\.com/i);
    expect(text).not.toContain('test-code');
    expect(text).not.toContain(CLIENT_SECRET);
    expect(text).toContain('google.sign_in_refused');
  });
});
