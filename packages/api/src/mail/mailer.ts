// Outgoing mail (demo plan D5, DECISIONS #199): login and confirm-address codes from api-admin over SMTP with
// nodemailer 10.6.7 (`createTransport(options)` + `sendMail`, checked against the package's own typings on
// 17 Dec 2026). Plain text only. The recipient and the code never reach a log line.
import { createTransport } from 'nodemailer';

export interface OutgoingMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  /** Sends one mail; rejects when the SMTP server refuses it (callers log the failure without the address). */
  send(mail: OutgoingMail): Promise<void>;
}

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly user?: string | undefined;
  readonly pass?: string | undefined;
  readonly from: string;
  /** Local Mailpit only: plain SMTP without TLS (env.ts refuses other ports outside local). */
  readonly allowPlain?: boolean;
}

/**
 * An SMTP mailer. Port 465 = implicit TLS; any other port must upgrade with STARTTLS unless `allowPlain` (local
 * Mailpit). Timeouts keep a slow provider from holding requests (the routes send in the background anyway).
 */
export function smtpMailer(config: SmtpConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465 && config.allowPlain !== true,
    ...(config.user && config.pass ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(mail) {
      await transport.sendMail({ from: config.from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

/** Mail for tests: kept in memory, newest last. */
export function memoryMailer(): Mailer & { readonly sent: OutgoingMail[] } {
  const sent: OutgoingMail[] = [];
  return {
    sent,
    send(mail) {
      sent.push(mail);
      return Promise.resolve();
    },
  };
}

/**
 * The mailer from api-admin's env, or `undefined` while sign-in mail is not configured (the e-mail buttons hide).
 *
 * @param env - the validated env (all-or-nothing is checked by env.ts).
 */
export function mailerFromEnv(env: {
  readonly APP_ENV: string;
  readonly SMTP_HOST?: string | undefined;
  readonly SMTP_PORT?: number | undefined;
  readonly SMTP_USER?: string | undefined;
  readonly SMTP_PASS?: string | undefined;
  readonly MAIL_FROM?: string | undefined;
}): Mailer | undefined {
  if (!env.SMTP_HOST || env.SMTP_PORT === undefined || !env.MAIL_FROM) return undefined;
  return smtpMailer({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.MAIL_FROM,
    allowPlain: env.APP_ENV === 'local',
  });
}
