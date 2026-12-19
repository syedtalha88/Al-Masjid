// Demo plan D5a (DECISIONS #199) — the SMTP mailer's transport options and the env gate, with nodemailer replaced by a
// recorder (no network): 465 = implicit TLS, any other port must STARTTLS unless local Mailpit, credentials only as a
// pair, sign-in mail off until host + port + sender are all set, and `send` passes exactly from / to / subject / text.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mailerFromEnv, memoryMailer, smtpMailer } from '../src/mail/mailer.ts';

const nodemailer = vi.hoisted(() => {
  const sendMail = vi.fn((_mail: unknown) => Promise.resolve({}));
  const createTransport = vi.fn((_options: unknown) => ({ sendMail }));
  return { sendMail, createTransport };
});
vi.mock('nodemailer', () => ({ createTransport: nodemailer.createTransport }));

const lastOptions = () => nodemailer.createTransport.mock.calls.at(-1)?.[0];
const mail = { to: 'imam@example.com', subject: 'Test subject', text: 'Test body' } as const;

beforeEach(() => {
  nodemailer.createTransport.mockClear();
  nodemailer.sendMail.mockClear();
});

describe('smtpMailer', () => {
  it('port 465: implicit TLS, no STARTTLS demand; credentials as a pair', () => {
    smtpMailer({ host: 'smtp.example.com', port: 465, user: 'u', pass: 'p', from: 'Test <no-reply@example.com>' });
    expect(lastOptions()).toMatchObject({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      requireTLS: false,
      auth: { user: 'u', pass: 'p' },
    });
  });

  it('any other port must upgrade with STARTTLS; no auth without both user and pass', () => {
    smtpMailer({ host: 'smtp.example.com', port: 587, user: 'u', from: 'Test <no-reply@example.com>' });
    const options = lastOptions();
    expect(options).toMatchObject({ port: 587, secure: false, requireTLS: true });
    expect(options).not.toHaveProperty('auth');
  });

  it('plain SMTP only when allowed (local Mailpit)', () => {
    smtpMailer({ host: 'localhost', port: 1025, from: 'Test <no-reply@example.com>', allowPlain: true });
    expect(lastOptions()).toMatchObject({ port: 1025, secure: false, requireTLS: false });
  });

  it('send passes exactly the sender, recipient, subject and text', async () => {
    await smtpMailer({ host: 'smtp.example.com', port: 465, from: 'Test <no-reply@example.com>' }).send(mail);
    expect(nodemailer.sendMail).toHaveBeenCalledExactlyOnceWith({ from: 'Test <no-reply@example.com>', ...mail });
  });

  it('a refused mail rejects (the caller logs it without the address)', async () => {
    nodemailer.sendMail.mockRejectedValueOnce(new Error('550 refused'));
    await expect(
      smtpMailer({ host: 'smtp.example.com', port: 465, from: 'Test <no-reply@example.com>' }).send(mail),
    ).rejects.toThrow('550 refused');
  });
});

describe('mailerFromEnv', () => {
  const full = {
    APP_ENV: 'staging',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: 587,
    SMTP_USER: 'u',
    SMTP_PASS: 'p',
    MAIL_FROM: 'Test <no-reply@example.com>',
  };

  it.each([
    ['no host', { ...full, SMTP_HOST: undefined }],
    ['an empty host', { ...full, SMTP_HOST: '' }],
    ['no port', { ...full, SMTP_PORT: undefined }],
    ['no sender', { ...full, MAIL_FROM: undefined }],
  ])('sign-in mail is off with %s', (_label, env) => {
    expect(mailerFromEnv(env)).toBeUndefined();
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('staging: STARTTLS required, credentials passed on', () => {
    expect(mailerFromEnv(full)).toBeDefined();
    expect(lastOptions()).toMatchObject({ requireTLS: true, auth: { user: 'u', pass: 'p' } });
  });

  it('local: plain SMTP allowed (Mailpit)', () => {
    mailerFromEnv({ APP_ENV: 'local', SMTP_HOST: 'localhost', SMTP_PORT: 1025, MAIL_FROM: 'Test <a@example.com>' });
    expect(lastOptions()).toMatchObject({ requireTLS: false });
    expect(lastOptions()).not.toHaveProperty('auth');
  });
});

describe('memoryMailer', () => {
  it('keeps sent mail in order, newest last', async () => {
    const mailer = memoryMailer();
    await mailer.send(mail);
    await mailer.send({ ...mail, subject: 'Second' });
    expect(mailer.sent.map((m) => m.subject)).toEqual(['Test subject', 'Second']);
  });
});
