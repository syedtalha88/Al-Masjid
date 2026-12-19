// Masjid self-registration (demo plan D5e, DECISIONS #199 / #201). Public (api-admin, no session): an applicant proves an
// address with an e-mail code (or Google — `admin-google.ts`, purpose `register`), which opens a 30-minute ticket in
// this browser (`auth/registration-tickets.ts`); the short form then stores a request for the Super Admin. Super Admin
// (`/api/super`): the queue, the audited ★ phone reveal, ★ approve (creates the pending masjid and its owner admin, who
// logs in with the proved address) and ★ reject. Applicants hear about each step by mail. Addresses, phones and codes
// are never logged; the Super Admin never sees the address.
import { type DbHandle, idText, parseId, publicScope, StateError } from '@mc/db';
import {
  approveRegistration,
  findEmailSignIn,
  getRegistration,
  listRegistrations,
  readRegistrationPhone,
  rejectRegistration,
  submitRegistration,
} from '@mc/db/state';
import type { Locale } from '@mc/i18n/locales';
import { type MailKind, mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';
import {
  adminPhoneSchema,
  registerEmailStartRequestSchema,
  registerEmailVerifyRequestSchema,
  registerRequestSchema,
  registerResponseSchema,
  registerStatusSchema,
  superRegistrationApprovedSchema,
  superRegistrationApproveSchema,
  superRegistrationDetailSchema,
  superRegistrationListQuerySchema,
  superRegistrationListSchema,
  superRegistrationRejectSchema,
} from '@mc/shared/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';

import { clearCookie, readCookie, REGISTRATION_COOKIE, setCookie } from '../auth/cookies.ts';
import type { EmailCodeStore } from '../auth/email-codes.ts';
import { REGISTRATION_TICKET_TTL_SEC, type RegistrationTicketStore } from '../auth/registration-tickets.ts';
import { decryptField, encryptField, type FieldKeyRing } from '../crypto/field.ts';
import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import { consumeInHandler, requestIpKey } from '../http/rate-limit.ts';
import type { createLogger } from '../logger.ts';
import type { Mailer } from '../mail/mailer.ts';
import { EMAIL_CONTEXT, emailHash } from './admin-email.ts';

export interface RegistrationRouteDeps {
  readonly db: DbHandle;
  readonly pepper: Buffer;
  readonly keyRing: FieldKeyRing;
  readonly adminOrigin: string;
  readonly logger: ReturnType<typeof createLogger>;
  /** Absent while mail is not configured: the e-mail registration routes answer 503. */
  readonly mailer?: Mailer | undefined;
  readonly emailCodes?: EmailCodeStore | undefined;
  /** Absent in processes without Redis wiring (tests pass a memory store); the public routes answer 503 then. */
  readonly registrationTickets?: RegistrationTicketStore | undefined;
}

/** AES-GCM associated data of the applicant's phone — the same as an admin's, since approval moves it there. */
const PHONE_CONTEXT = 'admin_users.phone_enc';
const Empty = z.object({}).meta({ id: 'Empty' });
const LOGIN_LIMITS = [{ bucket: 'adminLoginIp', key: 'ip' }] as const;
/** The code mail has no name yet; the applicant's own name comes with the form. */
const NO_NAME = '';

type Mail = { readonly to: string; readonly kind: MailKind; readonly locale: Locale } & Readonly<
  Partial<Record<'code' | 'name' | 'masjid' | 'link' | 'reason', string>>
>;

/** Sends one applicant mail in the background; a failure is logged without the address. */
function mailer(deps: RegistrationRouteDeps) {
  return (mail: Mail) => {
    if (!deps.mailer) return;
    const { to, kind, locale, ...values } = mail;
    const words = mailText(kind, locale, { ...values, name: values.name ?? NO_NAME, app: BRAND.adminName });
    deps.mailer.send({ to, subject: words.subject, text: words.text }).then(
      () => {
        deps.logger.info({ event: 'mail.sent', kind }, 'registration mail sent');
      },
      (error: unknown) => {
        deps.logger.warn(
          { event: 'mail.failed', kind, err: error instanceof Error ? error.name : 'unknown' },
          'mail failed',
        );
      },
    );
  };
}

/**
 * Opens a registration ticket for a proved address in this browser (e-mail code or Google callback).
 *
 * @returns `taken` when the address already signs an admin in (they should log in instead), otherwise `opened`.
 */
export async function openRegistrationTicket(
  deps: Pick<RegistrationRouteDeps, 'db' | 'pepper' | 'keyRing'> & { readonly tickets: RegistrationTicketStore },
  res: Response,
  email: string,
): Promise<'opened' | 'taken'> {
  if (await findEmailSignIn(deps.db, publicScope(), emailHash(email, deps.pepper))) return 'taken';
  const ticket = await deps.tickets.open(encryptField(deps.keyRing, email, EMAIL_CONTEXT));
  setCookie(res, REGISTRATION_COOKIE, ticket, REGISTRATION_TICKET_TTL_SEC);
  return 'opened';
}

/** The public self-registration routes (api-admin, 03 §4). */
export function adminRegistrationRoutes(deps: RegistrationRouteDeps): RouteDefinition[] {
  const { db, pepper } = deps;
  const send = mailer(deps);
  const codesReady = () => {
    if (!deps.mailer || !deps.emailCodes || !deps.registrationTickets) {
      throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
    }
    return { codes: deps.emailCodes, tickets: deps.registrationTickets };
  };
  const tickets = () => {
    if (!deps.registrationTickets) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
    return deps.registrationTickets;
  };
  const limited = async (req: Request, bucket: Parameters<typeof consumeInHandler>[1], key: string) => {
    const decision = await consumeInHandler(req, bucket, key);
    if (!decision.allowed) {
      throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, {
        'Retry-After': String(decision.retryAfterSec),
      });
    }
  };
  /** The proved address this browser holds, or `undefined`. */
  const held = async (req: Request) => {
    const ticket = readCookie(req, REGISTRATION_COOKIE);
    const emailEnc = ticket ? await tickets().read(ticket) : undefined;
    return ticket && emailEnc ? { ticket, email: decryptField(deps.keyRing, emailEnc, EMAIL_CONTEXT) } : undefined;
  };

  return [
    defineRoute({
      method: 'post',
      path: '/auth/register/email/start',
      summary: 'Register a masjid: mail a code to prove the applicant’s address (204 always)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: [...LOGIN_LIMITS, { bucket: 'adminRegisterCodeIp', key: 'ip' }],
      request: { body: registerEmailStartRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, req, reply }) => {
        const { codes } = codesReady();
        const binding = emailHash(body.email, pepper).toString('base64url');
        // Per (address, IP), then per address, then the day's total of register mails (review D7 M1 / M3).
        await limited(req, 'adminEmailCodeHour', `${binding}|${requestIpKey(req)}`);
        await limited(req, 'adminEmailCodeDay', `${binding}|${requestIpKey(req)}`);
        await limited(req, 'adminEmailAddressDay', binding);
        const budget = await consumeInHandler(req, 'adminRegisterMailDay', 'all');
        if (!budget.allowed) {
          if (budget.firstRefusal) {
            deps.logger.error({ event: 'register.mail_budget_spent' }, 'daily register-code mail budget spent');
          }
          throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, {
            'Retry-After': String(budget.retryAfterSec),
          });
        }
        const code = await codes.issue('register', binding, { adminId: 'applicant' });
        send({ to: body.email, kind: 'registerCode', locale: body.uiLocale ?? 'en', code });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/register/email/verify',
      summary: 'Register a masjid: the code proves the address; opens the 30-minute form ticket (409 if it signs in)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: registerEmailVerifyRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, res, reply }) => {
        const { codes, tickets: store } = codesReady();
        const binding = emailHash(body.email, pepper).toString('base64url');
        // No per-address budget for wrong codes (review D7 M1); ≤ 5 tries per code, codes capped per address.
        if (!(await codes.take('register', binding, body.code))) throw new ApiProblem(400, 'CODE_INVALID');
        const opened = await openRegistrationTicket({ ...deps, tickets: store }, res, body.email);
        if (opened === 'taken') throw new ApiProblem(409, 'EMAIL_TAKEN');
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/register/status',
      summary: 'Register a masjid: the proved address this browser holds (null = prove one first)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      responses: { 200: registerStatusSchema },
      handler: async ({ req, reply }) => reply(200, { email: (await held(req))?.email ?? null }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/register',
      summary: 'Register a masjid: the short form → a request in the Super Admin’s queue (needs the proved address)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: [{ bucket: 'adminRegisterIp', key: 'ip' }],
      request: { body: registerRequestSchema },
      responses: { 201: registerResponseSchema },
      handler: async ({ body, clock, req, res, reply }) => {
        const proved = await held(req);
        if (!proved) throw new ApiProblem(401, 'REGISTRATION_EXPIRED');
        let id;
        try {
          id = await submitRegistration(db, publicScope(), {
            emailHash: emailHash(proved.email, pepper),
            emailEnc: encryptField(deps.keyRing, proved.email, EMAIL_CONTEXT),
            phoneEnc: encryptField(deps.keyRing, body.phone, PHONE_CONTEXT),
            masjidName: body.masjidName,
            area: body.area,
            city: body.city,
            state: body.state,
            address: body.address,
            ...(body.mapUrl ? { mapUrl: body.mapUrl } : {}),
            applicantName: body.applicantName,
            applicantRole: body.applicantRole,
            uiLocale: body.uiLocale,
            ...(body.note ? { note: body.note } : {}),
            now: clock.now(),
          });
        } catch (error) {
          if (error instanceof StateError && error.code === 'EMAIL_TAKEN') throw new ApiProblem(409, 'EMAIL_TAKEN');
          throw error; // REGISTRATION_OPEN / REGISTRATIONS_FULL → their problems (http/errors.ts)
        }
        await tickets().close(proved.ticket);
        clearCookie(res, REGISTRATION_COOKIE);
        send({
          to: proved.email,
          kind: 'registrationReceived',
          locale: body.uiLocale,
          name: body.applicantName,
          masjid: body.masjidName,
        });
        return reply(201, { id: idText(id) });
      },
    }),
  ];
}

/** The Super Admin's registration queue (`/api/super`, 03 §5). */
export function superRegistrationRoutes(deps: RegistrationRouteDeps): RouteDefinition[] {
  const { db } = deps;
  const send = mailer(deps);
  const writes = [{ bucket: 'superWrites', key: 'session' }] as const;
  const Params = z.object({ id: z.string().max(64) });
  const idOf = (text: string) => {
    const id = parseId(text);
    if (!id) throw new ApiProblem(404, 'REGISTRATION_NOT_FOUND');
    return id;
  };
  const decryptEmail = (emailEnc: string) => decryptField(deps.keyRing, emailEnc, EMAIL_CONTEXT);

  return [
    defineRoute({
      method: 'get',
      path: '/registrations',
      summary: 'Masjid registration requests of one status, newest first (never phone or address)',
      tags: ['super'],
      auth: 'super',
      request: { query: superRegistrationListQuerySchema },
      responses: { 200: superRegistrationListSchema },
      handler: async ({ auth, query, reply }) =>
        reply(200, { registrations: await listRegistrations(db, auth.scope, query.status) }),
    }),
    defineRoute({
      method: 'get',
      path: '/registrations/:id',
      summary: 'One registration request (without phone and address)',
      tags: ['super'],
      auth: 'super',
      request: { params: Params },
      responses: { 200: superRegistrationDetailSchema },
      handler: async ({ auth, params, reply }) => reply(200, await getRegistration(db, auth.scope, idOf(params.id))),
    }),
    defineRoute({
      method: 'get',
      path: '/registrations/:id/phone',
      summary: '★ Decrypt and show the applicant’s phone (audited) — to verify the masjid by calling',
      tags: ['super'],
      auth: 'super_step_up',
      request: { params: Params },
      responses: { 200: adminPhoneSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const encrypted = await readRegistrationPhone(db, auth.scope, {
          id: idOf(params.id),
          now: clock.now(),
          requestId,
        });
        return reply(200, { phone: decryptField(deps.keyRing, encrypted, PHONE_CONTEXT) });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/registrations/:id/approve',
      summary: '★ Approve: create the pending masjid (checked details + coordinates) and its owner admin; mail them',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: Params, body: superRegistrationApproveSchema },
      responses: { 201: superRegistrationApprovedSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const done = await approveRegistration(db, auth.scope, {
          id: idOf(params.id),
          masjid: {
            name: body.name,
            ...(body.nameI18n
              ? {
                  nameI18n: Object.fromEntries(
                    Object.entries(body.nameI18n).filter(([, value]) => value !== undefined),
                  ),
                }
              : {}),
            area: body.area,
            city: body.city,
            state: body.state,
            address: body.address,
            lat: body.lat,
            lng: body.lng,
            ...(body.calcMethod ? { calcMethod: body.calcMethod } : {}),
            ...(body.asrMadhab ? { asrMadhab: body.asrMadhab } : {}),
            ...(body.hijriOffset === undefined ? {} : { hijriOffset: body.hijriOffset }),
          },
          now: clock.now(),
          requestId,
        });
        send({
          to: decryptEmail(done.emailEnc),
          kind: 'registrationApproved',
          locale: done.uiLocale,
          name: done.applicantName,
          masjid: body.name,
          link: `${deps.adminOrigin}/`,
        });
        return reply(201, { id: idText(done.masjidId), followCode: done.followCode });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/registrations/:id/reject',
      summary: '★ Reject, with an optional reason mailed to the applicant',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: Params, body: superRegistrationRejectSchema },
      responses: { 204: Empty },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const decision = await rejectRegistration(db, auth.scope, {
          id: idOf(params.id),
          ...(body.reason ? { reason: body.reason } : {}),
          now: clock.now(),
          requestId,
        });
        send({
          to: decryptEmail(decision.emailEnc),
          kind: 'registrationRejected',
          locale: decision.uiLocale,
          name: decision.applicantName,
          masjid: decision.masjidName,
          reason: body.reason ?? '',
        });
        return reply(204, {});
      },
    }),
  ];
}
