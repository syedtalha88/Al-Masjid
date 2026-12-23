// Google sign-in for masjid admins (demo plan D5d, DECISIONS #199): `POST /auth/google/start` remembers the flow
// (state, nonce, PKCE verifier, purpose — `auth/google.ts`) behind a short Lax cookie and answers Google's consent URL;
// `GET /auth/google/callback` takes the flow once, exchanges the code, checks the ID token's claims and then — with the
// verified address — logs the admin in or accepts their invite, exactly like a proved e-mail address. The browser goes
// back to the app with `?google=<outcome>` when nothing was signed in. The Super Admin never signs in with Google
// (the e-mail state functions refuse them). Addresses, codes and tokens are never logged.
import { timingSafeEqual } from 'node:crypto';

import { type DbHandle, publicScope, StateError } from '@mc/db';
import {
  acceptInviteWithEmail,
  completeEmailLogin,
  findEmailSignIn,
  readInvite,
  SESSION_LIFETIMES,
} from '@mc/db/state';
import { type GoogleOutcome, googleStartRequestSchema, googleStartResponseSchema } from '@mc/shared/contracts';
import { z } from 'zod';

import {
  clearCookie,
  GOOGLE_FLOW_COOKIE,
  readCookie,
  SESSION_COOKIE,
  setCookie,
  setGoogleFlowCookie,
} from '../auth/cookies.ts';
import {
  exchangeGoogleCode,
  GOOGLE_FLOW_TTL_SEC,
  googleAuthUrl,
  type GoogleConfig,
  type GoogleFetch,
  type GoogleFlowStore,
  GoogleSignInError,
  randomToken,
} from '../auth/google.ts';
import type { RegistrationTicketStore } from '../auth/registration-tickets.ts';
import { uaSummary } from '../auth/user-agent.ts';
import { encryptField, type FieldKeyRing, hashToken, newToken } from '../crypto/field.ts';
import { defineRoute, redirectSchema, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import type { createLogger } from '../logger.ts';
import type { AccessEndedNotice } from '../mail/access-ended.ts';
import type { SignInAlert } from '../mail/sign-in-alert.ts';
import { EMAIL_CONTEXT, emailHash } from './admin-email.ts';
import { openRegistrationTicket } from './admin-registration.ts';

export interface AdminGoogleDeps {
  readonly db: DbHandle;
  readonly pepper: Buffer;
  readonly keyRing: FieldKeyRing;
  readonly adminOrigin: string;
  readonly logger: ReturnType<typeof createLogger>;
  /** D5f: the new-login alert mail (absent without mail). */
  readonly signInAlert?: SignInAlert | undefined;
  /** D5e: the self-registration tickets (purpose `register` answers "failed" without them). */
  readonly registrationTickets?: RegistrationTicketStore | undefined;
  /** Absent while Google sign-in is not configured: start answers 503 and `GET /auth/methods` says so. */
  readonly google?:
    | {
        readonly config: GoogleConfig;
        readonly flows: GoogleFlowStore;
        /** The token request (`fetch`; tests pass a fake Google). */
        readonly fetch: GoogleFetch;
      }
    | undefined;
  /** Tells the person whose login or phones a request ends (#232 AM2). */
  readonly accessEnded?: AccessEndedNotice | undefined;
}

const LOGIN_LIMITS = [{ bucket: 'adminLoginIp', key: 'ip' }] as const;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The admin Google sign-in routes (03 §4 auth). */
export function adminGoogleRoutes(deps: AdminGoogleDeps): RouteDefinition[] {
  const { db, pepper, logger } = deps;
  const origin = deps.adminOrigin.replace(/\/$/, '');
  return [
    defineRoute({
      method: 'post',
      path: '/auth/google/start',
      summary: 'Start a Google sign-in (login, or accepting an invite): sets the flow cookie, answers the consent URL',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: { body: googleStartRequestSchema },
      responses: { 200: googleStartResponseSchema },
      handler: async ({ body, clock, res, reply }) => {
        if (!deps.google) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
        let inviteTokenHash: string | undefined;
        if (body.inviteToken !== undefined) {
          const tokenHash = hashToken(body.inviteToken, pepper);
          const invite = await readInvite(db, publicScope(), { tokenHash, now: clock.now() });
          // The same rules (and the same uniform 404) as accepting an invite with an e-mail code.
          if (invite?.role !== 'masjid_admin' || invite.purpose === 'add_device') {
            throw new ApiProblem(404, 'INVITE_INVALID');
          }
          inviteTokenHash = tokenHash.toString('base64url');
        }
        const flow = {
          state: randomToken(),
          nonce: randomToken(),
          verifier: randomToken(),
          purpose: body.purpose,
          ...(inviteTokenHash ? { inviteTokenHash } : {}),
        };
        const id = await deps.google.flows.start(flow);
        setGoogleFlowCookie(res, id, GOOGLE_FLOW_TTL_SEC);
        return reply(200, { url: googleAuthUrl(deps.google.config, flow) });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/google/callback',
      summary: 'Google’s redirect back: code → verified address → session; then back to the app',
      tags: ['auth'],
      auth: 'none',
      rateLimit: LOGIN_LIMITS,
      request: {
        // Strict like every request (R11): the parameters Google sends back, each bounded.
        query: z.object({
          code: z.string().max(2048).optional(),
          state: z.string().max(256).optional(),
          error: z.string().max(256).optional(),
          error_description: z.string().max(1024).optional(),
          error_uri: z.string().max(1024).optional(),
          // RFC 9207 (Google's discovery: authorization_response_iss_parameter_supported) — checked when present.
          iss: z.string().max(256).optional(),
          scope: z.string().max(1024).optional(),
          authuser: z.string().max(16).optional(),
          prompt: z.string().max(64).optional(),
          hd: z.string().max(256).optional(),
          session_state: z.string().max(512).optional(),
        }),
      },
      responses: { 302: redirectSchema },
      handler: async ({ query, clock, req, requestId, res, reply }) => {
        const back = (outcome?: GoogleOutcome) =>
          reply(302, { location: outcome ? `${origin}/?google=${outcome}` : `${origin}/` });
        const id = readCookie(req, GOOGLE_FLOW_COOKIE);
        clearCookie(res, GOOGLE_FLOW_COOKIE);
        if (!deps.google) return back('failed');
        const flow = id ? await deps.google.flows.take(id) : undefined;
        // No flow from this browser, or another flow's state: possibly a forged callback (login CSRF).
        if (!flow || query.state === undefined || !same(query.state, flow.state)) return back('failed');
        if (query.iss !== undefined && query.iss !== 'https://accounts.google.com') return back('failed');
        // A registration flow goes back to its own screen (D5e).
        const backFor = (outcome: GoogleOutcome) =>
          flow.purpose === 'register'
            ? reply(302, { location: `${origin}/register?google=${outcome}` })
            : back(outcome);
        if (query.error !== undefined || query.code === undefined) return backFor('cancelled');

        let email: string;
        try {
          email = await exchangeGoogleCode(
            deps.google.config,
            { code: query.code, flow, now: clock.now() },
            deps.google.fetch,
          );
        } catch (error) {
          const reason = error instanceof GoogleSignInError ? error.reason : 'unknown';
          logger.warn({ event: 'google.sign_in_refused', reason, requestId }, 'Google sign-in refused');
          return backFor('failed');
        }
        if (flow.purpose === 'register') {
          // Self-registration (D5e): the proved address opens the form ticket; no session, no account.
          const toForm = (outcome?: GoogleOutcome) =>
            reply(302, { location: outcome ? `${origin}/register?google=${outcome}` : `${origin}/register` });
          if (!deps.registrationTickets) return toForm('failed');
          const opened = await openRegistrationTicket(
            { db, pepper, keyRing: deps.keyRing, tickets: deps.registrationTickets },
            res,
            email,
          );
          return toForm(opened === 'taken' ? 'taken' : undefined);
        }
        const hash = emailHash(email, pepper);
        const sessionToken = newToken();
        const sessionTokenHash = hashToken(sessionToken, pepper);
        const ua = uaSummary(req.get('user-agent'));
        try {
          let role: keyof typeof SESSION_LIFETIMES;
          if (flow.purpose === 'login') {
            const admin = await findEmailSignIn(db, publicScope(), hash);
            if (!admin) return back('unknown');
            const login = await completeEmailLogin(db, publicScope(), {
              adminId: admin.adminId,
              emailHash: hash,
              sessionTokenHash,
              uaSummary: ua,
              requestId,
              method: 'google',
              now: clock.now(),
            });
            role = login.role;
            deps.signInAlert?.(login.adminId, clock.now(), ua);
          } else {
            const inviteTokenHash = Buffer.from(flow.inviteTokenHash ?? '', 'base64url');
            const invite = await readInvite(db, publicScope(), { tokenHash: inviteTokenHash, now: clock.now() });
            if (!invite) return back('invite');
            ({ role } = await acceptInviteWithEmail(db, publicScope(), {
              inviteTokenHash,
              adminId: invite.adminId,
              emailHash: hash,
              emailEnc: encryptField(deps.keyRing, email, EMAIL_CONTEXT),
              sessionTokenHash,
              uaSummary: ua,
              requestId,
              now: clock.now(),
              onAccessEnded: deps.accessEnded?.(clock.now()),
            }));
          }
          // The callback is a cross-site navigation: a Strict cookie may be SET here; the app's own requests send it.
          setCookie(res, SESSION_COOKIE, sessionToken, SESSION_LIFETIMES[role].absoluteMs / 1000);
          return back();
        } catch (error) {
          if (error instanceof StateError && error.code === 'SIGN_IN_INVALID') return back('unknown');
          if (error instanceof StateError && error.code === 'EMAIL_TAKEN') return back('taken');
          if (error instanceof StateError && error.code === 'INVITE_INVALID') return back('invite');
          throw error;
        }
      },
    }),
  ];
}
