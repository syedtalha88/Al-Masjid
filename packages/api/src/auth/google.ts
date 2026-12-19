// Google sign-in for masjid admins (demo plan D5d, DECISIONS #199): OpenID Connect authorization code flow done on the
// server — `state` (bound to this browser by a short Lax cookie), `nonce`, PKCE S256 and the client secret. The ID token
// comes straight from Google's token endpoint over TLS with our client secret, so (per Google's OIDC guide) its claims
// are checked — issuer, audience, expiry, nonce, verified e-mail — without a JWKS library. Endpoints and claim rules:
// https://accounts.google.com/.well-known/openid-configuration and developers.google.com/identity/openid-connect
// (checked 17 Dec 2026). The flow state lives in Redis under the api-admin ACL prefix `chal:`, used once.
import { createHash, randomBytes } from 'node:crypto';

import type { Clock } from '@mc/shared/clock';
import { emailAddressSchema } from '@mc/shared/contracts';
import type { Redis } from 'ioredis';
import { z } from 'zod';

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
/** How long a started Google sign-in may take (seconds) — the flow cookie and its stored state. */
export const GOOGLE_FLOW_TTL_SEC = 600;

export interface GoogleConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** `<ADMIN_ORIGIN>/api/admin/auth/google/callback` — must match the OAuth client exactly. */
  readonly redirectUri: string;
}

/** What a started flow remembers until the callback. */
export interface GoogleFlow {
  /** Sent as `state`; the callback must bring it back. */
  readonly state: string;
  readonly nonce: string;
  /** PKCE code verifier (the challenge went to Google). */
  readonly verifier: string;
  readonly purpose: 'login' | 'invite' | 'register';
  /** For `invite`: the invite token's hash (base64url) — never the token itself. */
  readonly inviteTokenHash?: string;
}

const flowSchema = z.strictObject({
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  purpose: z.enum(['login', 'invite', 'register']),
  inviteTokenHash: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
});

/** 32 random bytes, base64url (43 characters) — flow id, state, nonce and PKCE verifier. */
export const randomToken = (): string => randomBytes(32).toString('base64url');
const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/**
 * The Google consent URL for a started flow: `openid email`, account chooser, PKCE S256.
 *
 * @returns an absolute URL on accounts.google.com.
 */
export function googleAuthUrl(config: GoogleConfig, flow: GoogleFlow): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: pkceChallenge(flow.verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

/** Why a Google sign-in was refused (logged as a reason only; the admin sees one friendly message). */
export type GoogleSignInReason =
  'token_request' | 'token_response' | 'claims' | 'email_unverified' | 'email_not_google';
export class GoogleSignInError extends Error {
  override readonly name = 'GoogleSignInError';
  readonly reason: GoogleSignInReason;
  constructor(reason: GoogleSignInReason) {
    super(reason);
    this.reason = reason;
  }
}

const tokenResponseSchema = z.object({ id_token: z.string().min(10).max(8000) });
const claimsSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string().optional(),
  exp: z.number(),
  /** The Google Workspace domain of the account (absent for consumer accounts). */
  hd: z.string().max(253).optional(),
  nonce: z.string().optional(),
  email: z.string().optional(),
  // Google documents a boolean; examples show the string "true" — accept both, nothing else.
  email_verified: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
});

export type GoogleFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ readonly ok: boolean; json(): Promise<unknown> }>;

/**
 * Exchanges the authorization code at Google's token endpoint and checks the ID token's claims.
 *
 * @param fetchImpl - `fetch` (tests pass a fake token endpoint).
 * @returns the verified, normalized e-mail address.
 * @throws GoogleSignInError on any failure (network, refused code, wrong issuer / audience / azp / nonce, expired,
 *   unverified or missing e-mail, or an address Google is not authoritative for — neither Gmail nor the `hd` domain).
 */
export async function exchangeGoogleCode(
  config: GoogleConfig,
  input: { readonly code: string; readonly flow: GoogleFlow; readonly now: Date },
  fetchImpl: GoogleFetch,
): Promise<string> {
  let body: unknown;
  try {
    const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        code: input.code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: input.flow.verifier,
      }).toString(),
    });
    if (!response.ok) throw new GoogleSignInError('token_request');
    body = await response.json();
  } catch (error) {
    if (error instanceof GoogleSignInError) throw error;
    throw new GoogleSignInError('token_request');
  }
  const token = tokenResponseSchema.safeParse(body);
  if (!token.success) throw new GoogleSignInError('token_response');
  const payload = token.data.id_token.split('.')[1];
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8'));
  } catch {
    throw new GoogleSignInError('token_response');
  }
  const claims = claimsSchema.safeParse(decoded);
  if (!claims.success) throw new GoogleSignInError('token_response');
  const c = claims.data;
  const audiences = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (
    !GOOGLE_ISSUERS.has(c.iss) ||
    !audiences.includes(config.clientId) ||
    // Several audiences: the token must have been issued to this client (OIDC Core §3.1.3.7 step 4-5).
    (audiences.length > 1 && c.azp !== config.clientId) ||
    c.exp * 1000 <= input.now.getTime() ||
    c.nonce !== input.flow.nonce
  ) {
    throw new GoogleSignInError('claims');
  }
  const email = emailAddressSchema.safeParse(c.email);
  if ((c.email_verified !== true && c.email_verified !== 'true') || !email.success) {
    throw new GoogleSignInError('email_unverified');
  }
  // Google vouches for an address only on its own mail domains or on the account's Workspace domain (`hd`) — a Google
  // account made on someone else's address once (a shared committee mailbox, a lapsed domain) stays "verified" for
  // good (Google's OIDC guide; security review D7 M2). Anything else signs in with an e-mail code instead.
  const domain = email.data.slice(email.data.lastIndexOf('@') + 1).toLowerCase();
  if (!GOOGLE_MAIL_DOMAINS.has(domain) && c.hd?.toLowerCase() !== domain) {
    throw new GoogleSignInError('email_not_google');
  }
  return email.data;
}

/** Consumer Google accounts whose address Google itself hosts. */
const GOOGLE_MAIL_DOMAINS: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com']);

export interface GoogleFlowStore {
  /** Stores a flow under a new id (the browser's cookie value); returns the id. */
  start(flow: GoogleFlow): Promise<string>;
  /** Returns and deletes the flow of `id`; `undefined` if none, expired, used or malformed. */
  take(id: string): Promise<GoogleFlow | undefined>;
}

const keyOf = (id: string) => `chal:google:${createHash('sha256').update(id).digest('base64url')}`;
const parseFlow = (raw: string | null | undefined): GoogleFlow | undefined => {
  if (!raw) return undefined;
  try {
    const flow = flowSchema.safeParse(JSON.parse(raw));
    if (!flow.success) return undefined;
    const { inviteTokenHash, ...rest } = flow.data;
    return inviteTokenHash === undefined ? rest : { ...rest, inviteTokenHash };
  } catch {
    return undefined;
  }
};

/** Redis flow store (api-admin; `GETDEL`, so a replayed callback finds nothing). */
export function redisGoogleFlowStore(redis: Redis): GoogleFlowStore {
  return {
    async start(flow) {
      const id = randomToken();
      await redis.set(keyOf(id), JSON.stringify(flow), 'EX', GOOGLE_FLOW_TTL_SEC);
      return id;
    },
    async take(id) {
      return parseFlow(await redis.getdel(keyOf(id)));
    },
  };
}

/** In-memory flow store for tests (clock-controlled expiry). */
export function memoryGoogleFlowStore(clock: Clock): GoogleFlowStore {
  const entries = new Map<string, { raw: string; expiresAt: number }>();
  return {
    start(flow) {
      const id = randomToken();
      entries.set(keyOf(id), {
        raw: JSON.stringify(flow),
        expiresAt: clock.now().getTime() + GOOGLE_FLOW_TTL_SEC * 1000,
      });
      return Promise.resolve(id);
    },
    take(id) {
      const entry = entries.get(keyOf(id));
      entries.delete(keyOf(id));
      return Promise.resolve(entry && entry.expiresAt > clock.now().getTime() ? parseFlow(entry.raw) : undefined);
    },
  };
}
