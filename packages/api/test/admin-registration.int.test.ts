// Demo plan D5e (DECISIONS #199 / #201) — masjid self-registration over HTTP as api-admin's own database user: an
// applicant proves an address with a mailed code (opens the 30-minute Strict ticket cookie), sends the short form once;
// an address that already signs in is told to log in instead; the Super Admin lists the queue without phone or address,
// reveals the phone only after a step-up, approves (pending masjid + owner admin, approval mail with the link) or
// rejects (mail with the reason). Addresses are example.com placeholders; no address, phone or code is ever logged.
import { randomBytes } from 'node:crypto';

import { ManualClock } from '@mc/shared/clock';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { memoryEmailCodeStore } from '../src/auth/email-codes.ts';
import { memoryRegistrationTicketStore, REGISTRATION_TICKET_TTL_SEC } from '../src/auth/registration-tickets.ts';
import { memoryMailer } from '../src/mail/mailer.ts';
import { captureLogger } from './helpers.ts';
import { ORIGIN, superHarness } from './super-harness.ts';

const CSRF = { Origin: ORIGIN, 'X-MC-CSRF': '1' };
const storeClock = new ManualClock(new Date('2026-12-17T06:30:00Z'));
const mailer = memoryMailer();
const codes = memoryEmailCodeStore(storeClock, randomBytes(32));
const log = captureLogger();
/** Every code handed out (the log check below). */
const seen: string[] = [];
const lastCode = () => {
  const code = codes.last() ?? '';
  seen.push(code);
  return code;
};
const { app, asSuper, stepUp, db } = superHarness(
  'registration_routes',
  undefined,
  { mailer, emailCodes: codes, registrationTickets: memoryRegistrationTicketStore(storeClock) },
  { logger: log.logger },
);

const ADDRESS = 'new.masjid@example.com';
const PHONE = '98765 43210';
const form = (over: Record<string, unknown> = {}) => ({
  masjidName: 'Test Masjid Registered',
  area: 'Old Town',
  city: 'Test City',
  state: 'Telangana',
  address: '1 Test Road',
  mapUrl: 'https://maps.app.goo.gl/TestPlace1',
  applicantName: 'Test Applicant',
  applicantRole: 'imam',
  phone: PHONE,
  uiLocale: 'en',
  ...over,
});

async function mailsReach(count: number): Promise<void> {
  for (let i = 0; i < 300 && mailer.sent.length < count; i += 1) await new Promise((r) => setTimeout(r, 10));
}
const ticketCookie = (res: request.Response): string | undefined => {
  const header: unknown = res.headers['set-cookie'];
  const line = (Array.isArray(header) ? (header as string[]) : []).find((c) => c.startsWith('__Host-mc_reg='));
  return line?.split(';')[0];
};
const post = (path: string, body: object, cookie = '') =>
  request(app()).post(`/api/admin${path}`).set(CSRF).set('Cookie', cookie).send(body);

/** Proves `email` with a code; returns the ticket cookie. */
async function prove(email: string): Promise<string> {
  const before = mailer.sent.length;
  expect((await post('/auth/register/email/start', { email, uiLocale: 'en' })).status).toBe(204);
  await mailsReach(before + 1);
  const res = await post('/auth/register/email/verify', { email, code: lastCode() });
  expect(res.status).toBe(204);
  const cookie = ticketCookie(res);
  if (!cookie) throw new Error('no ticket cookie');
  return cookie;
}

describe('applicant: prove the address, then the form', () => {
  it('code → Strict ticket cookie → status shows the address → the form once → "received" mail', async () => {
    const before = mailer.sent.length;
    expect((await post('/auth/register/email/start', { email: ADDRESS, uiLocale: 'en' })).status).toBe(204);
    await mailsReach(before + 1);
    expect(mailer.sent.at(-1)).toMatchObject({ to: ADDRESS });
    const code = lastCode();
    expect(mailer.sent.at(-1)?.subject).toContain(code);
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await post('/auth/register/email/verify', { email: ADDRESS, code: wrong })).body).toMatchObject({
      code: 'CODE_INVALID',
    });

    const verified = await post('/auth/register/email/verify', { email: ADDRESS, code });
    expect(verified.status).toBe(204);
    const setLine = (verified.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('__Host-mc_reg='));
    expect(setLine).toMatch(/Max-Age=1800; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    const cookie = ticketCookie(verified) ?? '';

    const status = await request(app()).get('/api/admin/auth/register/status').set('Cookie', cookie);
    expect(status.body).toEqual({ email: ADDRESS });
    expect((await request(app()).get('/api/admin/auth/register/status')).body).toEqual({ email: null });

    expect((await post('/auth/register', form())).body).toMatchObject({ code: 'REGISTRATION_EXPIRED' });
    const sent = mailer.sent.length;
    const created = await post('/auth/register', form(), cookie);
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: expect.any(String) as unknown });
    expect(ticketCookie(created)).toBe('__Host-mc_reg='); // cleared
    await mailsReach(sent + 1);
    expect(mailer.sent.at(-1)).toMatchObject({
      to: ADDRESS,
      subject: 'We received your request for Test Masjid Registered',
    });

    const stored = await db().collection('masjid_registrations').findOne({ masjid_name: 'Test Masjid Registered' });
    expect(stored).toMatchObject({
      status: 'open',
      applicant_role: 'imam',
      map_url: 'https://maps.app.goo.gl/TestPlace1',
    });
    expect(JSON.stringify(stored)).not.toContain('9876543210');
    expect(JSON.stringify(stored)).not.toContain(ADDRESS);
    // The ticket is used up.
    expect((await post('/auth/register', form({ masjidName: 'Twice' }), cookie)).body).toMatchObject({
      code: 'REGISTRATION_EXPIRED',
    });
  });

  it('one open request per address; a ticket expires after 30 minutes', async () => {
    const again = await prove(ADDRESS);
    expect((await post('/auth/register', form({ masjidName: 'Second' }), again)).body).toMatchObject({
      code: 'REGISTRATION_OPEN',
    });
    const other = await prove('other.masjid@example.com');
    storeClock.set(new Date(storeClock.now().getTime() + (REGISTRATION_TICKET_TTL_SEC + 1) * 1000));
    expect((await post('/auth/register', form(), other)).body).toMatchObject({ code: 'REGISTRATION_EXPIRED' });
  });

  it('bad map links, phones and unknown fields are 400s; nothing is stored', async () => {
    const cookie = await prove('form.checks@example.com');
    const count = await db().collection('masjid_registrations').countDocuments();
    for (const body of [
      form({ mapUrl: 'https://evil.example/maps' }),
      form({ mapUrl: 'javascript:alert(1)' }),
      form({ phone: '12345' }),
      form({ applicantRole: 'king' }),
      form({ extra: true }),
    ]) {
      expect((await post('/auth/register', body, cookie)).status).toBe(400);
    }
    expect(await db().collection('masjid_registrations').countDocuments()).toBe(count);
  });
});

describe('Super Admin queue (★ decisions)', () => {
  it('lists without phone or address; phone after a step-up; approve makes the masjid + admin and mails the link', async () => {
    const list = await asSuper('get', '/registrations');
    expect(list.status).toBe(200);
    const rows = (list.body as { registrations: { id: string; masjidName: string }[] }).registrations;
    const row = rows.find((r) => r.masjidName === 'Test Masjid Registered');
    if (!row) throw new Error('no row');
    expect(JSON.stringify(list.body)).not.toContain('9876543210');
    expect(JSON.stringify(list.body)).not.toContain(ADDRESS);

    const detail = await asSuper('get', `/registrations/${row.id}`);
    expect(detail.body).toMatchObject({ address: '1 Test Road', applicantRole: 'imam', status: 'open' });
    expect(JSON.stringify(detail.body)).not.toContain(ADDRESS);

    await stepUp(false);
    expect((await asSuper('get', `/registrations/${row.id}/phone`)).body).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await stepUp(true);
    expect((await asSuper('get', `/registrations/${row.id}/phone`)).body).toEqual({ phone: '+919876543210' });

    const masjid = {
      name: 'Test Masjid Registered',
      area: 'Old Town',
      city: 'Test City',
      state: 'Telangana',
      address: '1 Test Road',
      lat: 17.385,
      lng: 78.4867,
    };
    const sent = mailer.sent.length;
    const approved = await asSuper('post', `/registrations/${row.id}/approve`).send(masjid);
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({
      id: expect.any(String) as unknown,
      followCode: expect.any(String) as unknown,
    });
    await mailsReach(sent + 1);
    expect(mailer.sent.at(-1)).toMatchObject({
      to: ADDRESS,
      subject: 'Test Masjid Registered is approved on Masjid Connect Admin',
    });
    expect(mailer.sent.at(-1)?.text).toContain(`${ORIGIN}/`);
    expect((await asSuper('get', `/registrations/${row.id}`)).body).toMatchObject({ status: 'approved' });
    expect((await asSuper('post', `/registrations/${row.id}/approve`).send(masjid)).body).toMatchObject({
      code: 'REGISTRATION_NOT_FOUND',
    });

    // The new admin logs in with an e-mail code: the address is now taken for registering.
    const before = mailer.sent.length;
    await post('/auth/register/email/start', { email: ADDRESS });
    await mailsReach(before + 1);
    expect((await post('/auth/register/email/verify', { email: ADDRESS, code: lastCode() })).body).toMatchObject({
      code: 'EMAIL_TAKEN',
    });
  });

  it('reject with a reason (★), mailed; unknown ids are a 404', async () => {
    const cookie = await prove('reject.me@example.com');
    const created = await post('/auth/register', form({ masjidName: 'Test Masjid Rejected' }), cookie);
    const id = (created.body as { id: string }).id;
    await stepUp(false);
    expect((await asSuper('post', `/registrations/${id}/reject`).send({})).body).toMatchObject({
      code: 'STEP_UP_REQUIRED',
    });
    await stepUp(true);
    const sent = mailer.sent.length;
    expect((await asSuper('post', `/registrations/${id}/reject`).send({ reason: 'Placeholder reason' })).status).toBe(
      204,
    );
    await mailsReach(sent + 1);
    expect(mailer.sent.at(-1)).toMatchObject({ to: 'reject.me@example.com' });
    expect(mailer.sent.at(-1)?.text).toContain('Placeholder reason');
    expect((await asSuper('get', '/registrations?status=rejected')).body).toMatchObject({
      registrations: [expect.objectContaining({ id })],
    });
    expect((await asSuper('get', '/registrations/not-an-id')).body).toMatchObject({ code: 'REGISTRATION_NOT_FOUND' });
  });

  it('no address, phone or code ever reaches a log line', () => {
    const text = JSON.stringify(log.lines());
    for (const secret of [ADDRESS, 'reject.me@example.com', '9876543210', ...seen]) {
      expect(text).not.toContain(secret);
    }
  });
});
