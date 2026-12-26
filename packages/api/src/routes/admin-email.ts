// E-mail sign-in for masjid admins (demo plan D5a – D5c, DECISIONS #199): ask for a 6-digit code, log in with it, add /
// remove the sign-in address on the profile, accept an invite with a proved address instead of a passkey, and confirm a
// sensitive action (step-up) with a code when the admin has no passkey. No enumeration: `POST /auth/email/start` answers 204 for every address and
// looks the address up only after the response (its timing tells nothing). Codes: `auth/email-codes.ts`; the address
// is kept encrypted with a peppered lookup hash (`@mc/db/state` email-auth). Addresses and codes are never logged.
import { type DbHandle, idText, type newId, parseId, publicScope, StateError } from '@mc/db';
import {
  acceptInviteWithEmail,
  completeEmailLogin,
  completeEmailStepUp,
  emailStepUpTarget,
  findEmailSignIn,
  readInvite,
  readSupportNumber,
  removeSignInEmail,
  SESSION_LIFETIMES,
  setSignInEmail,
  signInMethods,
} from '@mc/db/state';
import { toE164 } from '@mc/domain/phone';
import type { Locale } from '@mc/i18n/locales';
import { type MailKind, mailText } from '@mc/i18n/mail-text';
import { BRAND } from '@mc/shared/brand';
import {
  authMethodsSchema,
  emailAddVerifyRequestSchema,
  emailStartRequestSchema,
  emailVerifyRequestSchema,
  inviteEmailStartRequestSchema,
  inviteEmailVerifyRequestSchema,
  signInMethodsSchema,
} from '@mc/shared/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';

import { SESSION_COOKIE, setCookie } from '../auth/cookies.ts';
import type { EmailCodeStore } from '../auth/email-codes.ts';
import { uaSummary } from '../auth/user-agent.ts';
import { decryptField, encryptField, type FieldKeyRing, hashToken, newToken } from '../crypto/field.ts';
import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import { type BucketName, consumeInHandler, requestIpKey } from '../http/rate-limit.ts';
import { sharedAnswers } from '../http/shared-answers.ts';
import type { createLogger } from '../logger.ts';
import type { AccessEndedNotice } from '../mail/access-ended.ts';
import type { Mailer } from '../mail/mailer.ts';
import type { SignInAlert } from '../mail/sign-in-alert.ts';

export interface AdminEmailDeps {
  readonly db: DbHandle;
  /** `SESSION_PEPPER` bytes (address hashes, session tokens). */
  readonly pepper: Buffer;
  /** Field encryption keys (the stored address). */
  readonly keyRing: FieldKeyRing;
  readonly logger: ReturnType<typeof createLogger>;
  /** Absent while sign-in mail is not configured: the e-mail routes answer 503 and `GET /auth/methods` says so. */
  readonly mailer?: Mailer | undefined;
  /** Absent with the mailer (tests pass a memory store). */
  readonly emailCodes?: EmailCodeStore | undefined;
  /** D5f: the new-login alert mail (absent without mail). */
  readonly signInAlert?: SignInAlert | undefined;
  /** Whether Google sign-in is configured (D5d — only reported by `GET /auth/methods` here). */
  readonly google?: unknown;
  /** Tells the person whose login or phones a request ends (#232 AM2). */
  readonly accessEnded?: AccessEndedNotice | undefined;
}

/** How long the support number is kept before the database is asked again: anybody may open the login screen. */
const SUPPORT_HOLD_MS = 10_000;
/** The login screen waits for this answer: while the database hangs, it comes without the number. */
const SUPPORT_WAIT_MS = 1_000;

/**
 * The team's WhatsApp number for the login screen (F78), in E.164 whichever way it was entered.
 *
 * @returns `undefined` when there is none, when no chat can be opened with it, or when the database fails or is slow —
 *   the sign-in ways must be told all the same.
 */
function supportNumberReader(db: DbHandle): () => Promise<string | undefined> {
  const shared = sharedAnswers<string | null>({ holdMs: SUPPORT_HOLD_MS, max: 1 });
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null);
      }, SUPPORT_WAIT_MS);
    });
    try {
      const stored = await Promise.race([shared('number', () => readSupportNumber(db, publicScope())), late]);
      return (stored === null ? null : toE164(stored)) ?? undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** AES-GCM associated data of `admin_users.email_enc`. */
export const EMAIL_CONTEXT = 'admin_users.email_enc';
type Id = ReturnType<typeof newId>;
const Empty = z.object({}).meta({ id: 'Empty' });
const LOGIN_LIMITS = [{ bucket: 'adminLoginIp', key: 'ip' }] as const;
const WRITE_LIMITS = [{ bucket: 'adminWrites', key: 'session' }] as const;

/** The lookup hash of a normalized address (the same construction as session tokens, with its own prefix). */
export const emailHash = (email: string, pepper: Buffer): Buffer => hashToken(`email:${email}`, pepper);

/** The admin e-mail sign-in routes (03 §4 auth). */
export function adminEmailRoutes(deps: AdminEmailDeps): RouteDefinition[] {
  const { db, pepper, logger } = deps;
  const ready = () => {
    if (!deps.mailer || !deps.emailCodes) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
    return { mailer: deps.mailer, codes: deps.emailCodes };
  };
  const limited = async (req: Request, buckets: readonly BucketName[], key: string) => {
    for (const bucket of buckets) {
      const decision = await consumeInHandler(req, bucket, key);
      if (!decision.allowed) return decision.retryAfterSec;
    }
    return 0;
  };
  /**
   * The limits of a code for a signed-in admin: per session and per admin, so that new sessions bring no new budget and one
   * login can't use up the day's mails (review of DECISIONS #232, AP4). A new address, which can be anybody's, also has a day's
   * total — apart from that of its login codes, which anyone may ask for: neither can use up the other (AQ1).
   *
   * @param newAddress - the address to add; absent for a step-up code, which goes to the admin's own address.
   * @throws ApiProblem 429 RATE_LIMITED.
   */
  const limitCodes = async (req: Request, session: { sessionId: Id; adminId: Id }, newAddress?: string) => {
    const wait =
      (await limited(req, ['adminEmailCodeHour', 'adminEmailCodeDay'], session.sessionId.toHexString())) ||
      (await limited(req, ['adminEmailAddressDay'], `admin:${idText(session.adminId)}`)) ||
      (newAddress === undefined
        ? 0
        : await limited(req, ['adminEmailAddressDay'], `add:${emailHash(newAddress, pepper).toString('base64url')}`));
    if (wait > 0) throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, { 'Retry-After': String(wait) });
  };
  /** Mails a code in the background; a failure is logged without the address or the code. */
  const mail = (
    mailer: Mailer,
    to: string,
    kind: MailKind,
    locale: Locale,
    values: { readonly code: string; readonly name: string },
  ) => {
    const words = mailText(kind, locale, { ...values, app: BRAND.adminName });
    mailer.send({ to, subject: words.subject, text: words.text }).then(
      () => {
        logger.info({ event: 'mail.sent', kind }, 'sign-in mail sent');
      },
      (error: unknown) => {
        logger.warn(
          { event: 'mail.failed', kind, err: error instanceof Error ? error.name : 'unknown' },
          'mail failed',
        );
      },
    );
  };
  const startSession = (res: Response, token: string, role: keyof typeof SESSION_LIFETIMES) => {
    setCookie(res, SESSION_COOKIE, token, SESSION_LIFETIMES[role].absoluteMs / 1000);
  };

  const supportNumber = supportNumberReader(db);

  return [
    defineRoute({
      method: 'get',
      path: '/auth/methods',
      summary: 'Which sign-in ways this server offers (e-mail, Google), and the team’s WhatsApp number',
      tags: ['auth'],
      auth: 'none',
      responses: { 200: authMethodsSchema },
      handler: async ({ reply }) => {
        const supportWhatsapp = await supportNumber();
        return reply(200, {
          email: Boolean(deps.mailer && deps.emailCodes),
          google: deps.google !== undefined,
          ...(supportWhatsapp === undefined ? {} : { supportWhatsapp }),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email/start',
      summary: 'Send a login code to a masjid admin’s address (204 for every address — no enumeration)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: emailStartRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, req, requestId, reply }) => {
        const { mailer, codes } = ready();
        const hash = emailHash(body.email, pepper);
        const binding = hash.toString('base64url');
        // Over a limit: the same 204, no mail (a flood cannot reach the inbox). Per (address, IP) first, so a stranger
        // spends only their own share (review D7 M1); then the address's daily total.
        const overLimit =
          (await limited(req, ['adminEmailCodeHour', 'adminEmailCodeDay'], `${binding}|${requestIpKey(req)}`)) > 0 ||
          (await limited(req, ['adminEmailAddressDay'], binding)) > 0;
        if (!overLimit) {
          // After the response: whether the address belongs to an admin never shows in the timing.
          setImmediate(() => {
            void (async () => {
              const admin = await findEmailSignIn(db, publicScope(), hash);
              if (!admin) return;
              const code = await codes.issue('login', binding, { adminId: idText(admin.adminId) });
              mail(mailer, body.email, 'loginCode', admin.uiLocale, { code, name: admin.displayName });
            })().catch((error: unknown) => {
              logger.error({ event: 'mail.start_failed', requestId, err: error }, 'login code not sent');
            });
          });
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email/verify',
      summary: 'Log in with the e-mailed code (new session); wrong, expired and used codes are one 400',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: emailVerifyRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, clock, req, requestId, res, reply }) => {
        const { codes } = ready();
        const hash = emailHash(body.email, pepper);
        const binding = hash.toString('base64url');
        // No per-address budget for wrong codes (review D7 M1 — it let anyone lock the admin out): each code takes ≤ 5
        // tries (the code store), and codes per address are capped above. LOGIN_LIMITS bounds each IP.
        const claim = await codes.take('login', binding, body.code);
        const adminId = claim ? parseId(claim.adminId) : null;
        if (!adminId) throw new ApiProblem(400, 'CODE_INVALID');
        const sessionToken = newToken();
        try {
          const device = uaSummary(req.get('user-agent'));
          const session = await completeEmailLogin(db, publicScope(), {
            adminId,
            emailHash: hash,
            sessionTokenHash: hashToken(sessionToken, pepper),
            uaSummary: device,
            requestId,
            now: clock.now(),
          });
          startSession(res, sessionToken, session.role);
          deps.signInAlert?.(session.adminId, clock.now(), device);
        } catch (error) {
          if (error instanceof StateError && error.code === 'SIGN_IN_INVALID')
            throw new ApiProblem(400, 'CODE_INVALID');
          throw error;
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/invite/email/start',
      summary: 'Accept an invite with e-mail: mail a confirm code to the address (masjid admin register / recovery)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: inviteEmailStartRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, clock, req, reply }) => {
        const { mailer, codes } = ready();
        const inviteHash = hashToken(body.inviteToken, pepper);
        const invite = await readInvite(db, publicScope(), { tokenHash: inviteHash, now: clock.now() });
        // The same 404 as every other invalid invite (04 R3); the Super Admin and "add another phone" stay passkey-only.
        if (invite?.role !== 'masjid_admin' || invite.purpose === 'add_device') {
          throw new ApiProblem(404, 'INVITE_INVALID');
        }
        const binding = inviteHash.toString('base64url');
        const wait = await limited(req, ['adminEmailCodeHour', 'adminEmailCodeDay'], binding);
        if (wait > 0) throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, { 'Retry-After': String(wait) });
        // The address travels inside the claim, encrypted. Whether it is taken shows only after it is proved (no
        // enumeration through an invite link).
        const code = await codes.issue('invite', binding, {
          adminId: idText(invite.adminId),
          data: encryptField(deps.keyRing, body.email, EMAIL_CONTEXT),
        });
        mail(mailer, body.email, 'addEmailCode', invite.uiLocale, { code, name: invite.adminDisplayName });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/invite/email/verify',
      summary: 'Accept the invite with the e-mailed code: sets the sign-in address, activates the admin, new session',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: inviteEmailVerifyRequestSchema },
      responses: { 204: Empty },
      handler: async ({ body, clock, req, requestId, res, reply }) => {
        const { codes } = ready();
        const inviteHash = hashToken(body.inviteToken, pepper);
        const binding = inviteHash.toString('base64url');
        const wait = await limited(req, ['adminEmailCheckDay'], binding);
        if (wait > 0) throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, { 'Retry-After': String(wait) });
        const claim = await codes.take('invite', binding, body.code);
        const adminId = claim ? parseId(claim.adminId) : null;
        if (!claim?.data || !adminId) throw new ApiProblem(400, 'CODE_INVALID');
        const email = decryptField(deps.keyRing, claim.data, EMAIL_CONTEXT);
        const sessionToken = newToken();
        try {
          const session = await acceptInviteWithEmail(db, publicScope(), {
            inviteTokenHash: inviteHash,
            adminId,
            emailHash: emailHash(email, pepper),
            emailEnc: encryptField(deps.keyRing, email, EMAIL_CONTEXT),
            sessionTokenHash: hashToken(sessionToken, pepper),
            uaSummary: uaSummary(req.get('user-agent')),
            requestId,
            now: clock.now(),
            onAccessEnded: deps.accessEnded?.(clock.now()),
          });
          startSession(res, sessionToken, session.role);
        } catch (error) {
          if (error instanceof StateError && error.code === 'EMAIL_TAKEN') throw new ApiProblem(409, 'EMAIL_TAKEN');
          throw error; // INVITE_INVALID → the uniform 404 (http/errors.ts)
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/step-up/email/start',
      summary: 'Mail a step-up code to the signed-in admin’s address (only a masjid admin without a passkey)',
      tags: ['auth'],
      auth: 'session',
      // Confirms who is there and writes no content — like the passkey step-up (T1.10, T8.9).
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: WRITE_LIMITS,
      responses: { 204: Empty },
      handler: async ({ auth, req, reply }) => {
        const { mailer, codes } = ready();
        // A passkey holder confirms with the passkey: a mailbox must not become a weaker second way past it.
        const target = await emailStepUpTarget(db, publicScope(), auth.session.adminId);
        if (!target) throw new ApiProblem(403, 'FORBIDDEN');
        const binding = auth.session.sessionId.toHexString();
        const to = decryptField(deps.keyRing, target.emailEnc, EMAIL_CONTEXT);
        await limitCodes(req, auth.session);
        const code = await codes.issue('step_up', binding, { adminId: idText(auth.session.adminId) });
        mail(mailer, to, 'stepUpCode', target.uiLocale, { code, name: target.displayName });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/step-up/email/verify',
      summary: 'Confirm with the mailed step-up code: rotates the session and opens the 5-minute window',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: WRITE_LIMITS,
      request: { body: emailAddVerifyRequestSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, clock, req, requestId, res, reply }) => {
        const { codes } = ready();
        const binding = auth.session.sessionId.toHexString();
        const wait = await limited(req, ['adminEmailCheckDay'], binding);
        if (wait > 0) throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, { 'Retry-After': String(wait) });
        const claim = await codes.take('step_up', binding, body.code);
        if (claim?.adminId !== idText(auth.session.adminId)) throw new ApiProblem(400, 'CODE_INVALID');
        const sessionToken = newToken();
        try {
          const session = await completeEmailStepUp(db, publicScope(), {
            adminId: auth.session.adminId,
            sessionId: auth.session.sessionId,
            sessionTokenHash: hashToken(sessionToken, pepper),
            requestId,
            now: clock.now(),
          });
          startSession(res, sessionToken, session.role);
        } catch (error) {
          if (error instanceof StateError && error.code === 'FORBIDDEN') throw new ApiProblem(403, 'FORBIDDEN');
          // Revoked or expired between the session check and here (a race): sign in again.
          if (error instanceof StateError && error.code === 'SESSION_INVALID') {
            throw new ApiProblem(401, 'SESSION_REQUIRED');
          }
          throw error;
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/sign-in-methods',
      summary: 'The signed-in admin’s own ways in: the sign-in address (to themselves only) and how many passkeys',
      tags: ['auth'],
      auth: 'session',
      responses: { 200: signInMethodsSchema },
      handler: async ({ auth, reply }) => {
        const methods = await signInMethods(db, auth.scope);
        const email = methods.emailEnc ? decryptField(deps.keyRing, methods.emailEnc, EMAIL_CONTEXT) : null;
        return reply(200, { email, passkeys: methods.passkeys });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email/add/start',
      summary: 'Send a confirm code to a new sign-in address of the signed-in masjid admin (step-up first)',
      tags: ['auth'],
      // A new way in survives every session revocation: confirm who is there first (like adding a passkey).
      auth: 'session_step_up',
      undertaking: 'exempt',
      rateLimit: WRITE_LIMITS,
      request: { body: emailStartRequestSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, req, reply }) => {
        const { mailer, codes } = ready();
        if (auth.session.role !== 'masjid_admin') throw new ApiProblem(403, 'FORBIDDEN');
        const binding = auth.session.sessionId.toHexString();
        await limitCodes(req, auth.session, body.email);
        // The address travels inside the claim, encrypted, so the confirm step needs only the code.
        const code = await codes.issue('add_email', binding, {
          adminId: idText(auth.session.adminId),
          data: encryptField(deps.keyRing, body.email, EMAIL_CONTEXT),
        });
        mail(mailer, body.email, 'addEmailCode', auth.session.uiLocale, { code, name: auth.session.displayName });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email/add/verify',
      summary: 'Confirm the new sign-in address with its code (sets it; replaces an earlier one)',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      rateLimit: WRITE_LIMITS,
      request: { body: emailAddVerifyRequestSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, clock, req, requestId, reply }) => {
        const { codes } = ready();
        const binding = auth.session.sessionId.toHexString();
        const wait = await limited(req, ['adminEmailCheckDay'], binding);
        if (wait > 0) throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, { 'Retry-After': String(wait) });
        const claim = await codes.take('add_email', binding, body.code);
        if (!claim?.data || claim.adminId !== idText(auth.session.adminId)) throw new ApiProblem(400, 'CODE_INVALID');
        const email = decryptField(deps.keyRing, claim.data, EMAIL_CONTEXT);
        try {
          await setSignInEmail(db, auth.scope, {
            sessionId: auth.session.sessionId,
            emailHash: emailHash(email, pepper),
            emailEnc: encryptField(deps.keyRing, email, EMAIL_CONTEXT),
            requestId,
            now: clock.now(),
            onAccessEnded: deps.accessEnded?.(clock.now()),
          });
        } catch (error) {
          if (error instanceof StateError && error.code === 'EMAIL_TAKEN') throw new ApiProblem(409, 'EMAIL_TAKEN');
          // The session was ended between the session check and here (a lock-out): sign in again.
          if (error instanceof StateError && error.code === 'SESSION_INVALID') {
            throw new ApiProblem(401, 'SESSION_REQUIRED');
          }
          throw error;
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/email',
      summary: 'Remove the sign-in address (step-up; refused while it is the only way in)',
      tags: ['auth'],
      auth: 'session_step_up',
      undertaking: 'exempt',
      rateLimit: WRITE_LIMITS,
      responses: { 204: Empty },
      handler: async ({ auth, clock, requestId, reply }) => {
        try {
          await removeSignInEmail(db, auth.scope, {
            sessionId: auth.session.sessionId,
            requestId,
            now: clock.now(),
            onAccessEnded: deps.accessEnded?.(clock.now()),
          });
        } catch (error) {
          if (error instanceof StateError && error.code === 'LAST_SIGN_IN_METHOD')
            throw new ApiProblem(409, 'LAST_SIGN_IN_METHOD');
          throw error;
        }
        return reply(204, {});
      },
    }),
  ];
}
