import { z } from 'zod';

import { safeText } from './text.ts';

// api-admin auth contracts (03 §4) — the server validates its responses with these, the admin PWA parses them.

const LOCALE = z.enum(['en', 'hi', 'ur', 'te']);

/** `GET /auth/invite/:token`. */
export const inviteInfoSchema = z
  .object({
    adminDisplayName: z.string(),
    masjidNames: z.array(z.string()),
    purpose: z.enum(['register', 'add_device', 'recovery']),
    uiLocale: LOCALE,
    /** This invite may be accepted with an e-mail code (a masjid admin's register / recovery invite — #199 D5b). */
    emailAllowed: z.boolean(),
  })
  .meta({ id: 'InviteInfo' });
export type InviteInfo = z.infer<typeof inviteInfoSchema>;

/** `GET /auth/me`. */
export const adminMeSchema = z
  .object({
    admin: z.object({
      id: z.string(),
      displayName: z.string(),
      role: z.enum(['super_admin', 'masjid_admin']),
      uiLocale: LOCALE,
    }),
    masjids: z.array(z.object({ id: z.string(), name: z.string(), role: z.enum(['owner', 'editor', 'member']) })),
    undertakingRequired: z.boolean(),
    /** The version the admin accepted last (B13 shows it). */
    undertakingVersion: z.string().optional(),
    /**
     * Admin read-only mode is on (PHASE_08 T8.9): masjid admins' writes answer 503 `READ_ONLY_MODE` — their app shows
     * a banner; a Super Admin (never blocked) sees that the switch is on.
     */
    readOnly: z.boolean(),
    /** The Super Admin's maintenance banner, shown in both apps while set (T8.9). */
    maintenanceBanner: z.object({ en: z.string(), hi: z.string(), ur: z.string(), te: z.string() }).optional(),
  })
  .meta({ id: 'AdminMe' });
export type AdminMe = z.infer<typeof adminMeSchema>;

/** `GET /auth/sessions`. */
export const adminSessionListSchema = z
  .object({
    sessions: z.array(
      z.object({
        id: z.string(),
        current: z.boolean(),
        createdAt: z.iso.datetime(),
        lastSeenAt: z.iso.datetime(),
        device: z.string().optional(),
      }),
    ),
  })
  .meta({ id: 'AdminSessionList' });
export type AdminSessionList = z.infer<typeof adminSessionListSchema>;

/** `GET /auth/passkeys`. */
export const adminPasskeyListSchema = z
  .object({
    passkeys: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        deviceType: z.string(),
        backedUp: z.boolean(),
        createdAt: z.iso.datetime(),
        lastUsedAt: z.iso.datetime().optional(),
        /** This session was opened or last confirmed with it: removing it logs this phone out (#232, AN3). */
        current: z.boolean().optional(),
      }),
    ),
  })
  .meta({ id: 'AdminPasskeyList' });
export type AdminPasskeyList = z.infer<typeof adminPasskeyListSchema>;

/** `GET /auth/my-data` (05 §4, F84): what is stored about the signed-in admin, for themselves only. */
export const myDataSchema = z
  .object({
    profile: z.object({
      displayName: z.string(),
      role: z.enum(['super_admin', 'masjid_admin']),
      uiLocale: LOCALE,
      phone: z.string().nullable(),
      /** The sign-in address. */
      email: z.string().nullable(),
      createdAt: z.iso.datetime(),
      lastLoginAt: z.iso.datetime().optional(),
    }),
    masjids: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        role: z.enum(['owner', 'editor', 'member']),
        since: z.iso.datetime(),
      }),
    ),
    /** The live logins. */
    sessions: z.array(
      z.object({ device: z.string().optional(), createdAt: z.iso.datetime(), lastSeenAt: z.iso.datetime() }),
    ),
    passkeys: z.array(
      z.object({ label: z.string(), createdAt: z.iso.datetime(), lastUsedAt: z.iso.datetime().optional() }),
    ),
    /** Every accepted version of the undertaking, newest first. */
    undertakings: z.array(z.object({ version: z.string(), acceptedAt: z.iso.datetime() })),
    /** They asked for the deletion of their account; the Super Admin has not finished it. */
    deletionRequestedAt: z.iso.datetime().optional(),
    /** Removed from their last masjid: no request can be made or taken back any more (409 `INVALID_TRANSITION`). */
    removedAt: z.iso.datetime().optional(),
  })
  .meta({ id: 'AdminMyData' });
export type AdminMyData = z.infer<typeof myDataSchema>;

/** `POST /auth/deletion-request`: when it was first asked for. */
export const accountDeletionSchema = z.object({ requestedAt: z.iso.datetime() }).meta({ id: 'AccountDeletion' });
export type AccountDeletion = z.infer<typeof accountDeletionSchema>;

/** `DELETE /auth/passkeys/:id` (F81): whether this phone was logged out too (it used the removed passkey). */
export const passkeyRemovedSchema = z
  .object({
    signedOut: z.boolean(),
    /**
     * The e-mail login ends with the passkey, unless it is now the only way in, or this phone was logged out and did not
     * ask for it with `?email=remove` (`none`: there was no address).
     */
    emailLogin: z.enum(['none', 'removed', 'kept']),
  })
  .meta({ id: 'PasskeyRemoved' });
export type PasskeyRemoved = z.infer<typeof passkeyRemovedSchema>;

/** `POST /auth/passkeys/invite` (and the Super Admin's invite responses). */
export const inviteLinkSchema = z
  .object({ inviteUrl: z.url(), expiresAt: z.iso.datetime() })
  .meta({ id: 'InviteLink' });
export type InviteLink = z.infer<typeof inviteLinkSchema>;

/** `POST /auth/undertaking` body. */
export const undertakingAcceptSchema = z.object({ version: z.string().min(1).max(20) });

/** `PATCH /auth/passkeys/:id` body. */
export const passkeyLabelSchema = z.object({ label: safeText(60, { min: 1 }) });

/** 204 responses: no body. */
export const noContentSchema = z.undefined();

// --- passkey ceremonies (03 §4) ------------------------------------------------------------------------------------
// Options follow WebAuthn L3 `PublicKeyCredential{Creation,Request}OptionsJSON`; only the fields the client converts
// are pinned here, the rest passes through to the browser unchanged.

const base64url = z.string().regex(/^[A-Za-z0-9_-]*$/);
const descriptorSchema = z.object({
  id: base64url,
  type: z.literal('public-key'),
  transports: z.array(z.string()).optional(),
});

/** `POST /auth/register/options` response. */
export const creationOptionsSchema = z
  .object({
    rp: z.object({ id: z.string().optional(), name: z.string() }),
    user: z.object({ id: base64url, name: z.string(), displayName: z.string() }),
    challenge: base64url,
    pubKeyCredParams: z.array(z.object({ type: z.literal('public-key'), alg: z.number() })),
    timeout: z.number().optional(),
    excludeCredentials: z.array(descriptorSchema).optional(),
    authenticatorSelection: z
      .object({
        residentKey: z.enum(['discouraged', 'preferred', 'required']).optional(),
        userVerification: z.enum(['discouraged', 'preferred', 'required']).optional(),
        authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
        requireResidentKey: z.boolean().optional(),
      })
      .optional(),
    attestation: z.enum(['none', 'indirect', 'direct', 'enterprise']).optional(),
  })
  .meta({ id: 'PasskeyCreationOptions' });

/** `POST /auth/login/options` and `/auth/step-up/options` response. */
export const requestOptionsSchema = z
  .object({
    challenge: base64url,
    timeout: z.number().optional(),
    rpId: z.string().optional(),
    allowCredentials: z.array(descriptorSchema).optional(),
    userVerification: z.enum(['discouraged', 'preferred', 'required']).optional(),
  })
  .meta({ id: 'PasskeyRequestOptions' });

// Not strict on purpose (review L10): browsers add members (authenticatorData, publicKey, …) a client may forward.
// Credentials as JSON (WebAuthn L3 `RegistrationResponseJSON` / `AuthenticationResponseJSON`). Only what the server
// verifies is kept (the verifiers read id, rawId, type and response); other members, e.g. clientExtensionResults,
// are dropped. Bounds: credential ids ≤ 1023 bytes (WebAuthn §5.1), generous limits for the rest.
const b64 = (maxChars: number) =>
  z
    .string()
    .min(1)
    .max(maxChars)
    .regex(/^[A-Za-z0-9_-]+$/);
const credentialId = b64(1364);

export const registrationResponseSchema = z.object({
  id: credentialId,
  rawId: credentialId,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: b64(4096),
    attestationObject: b64(32_768),
    transports: z.array(z.string().max(20)).max(10).optional(), // 02 §2 webauthn_credentials.transports items ≤ 20
  }),
});
export type RegistrationResponse = z.infer<typeof registrationResponseSchema>;

export const authenticationResponseSchema = z.object({
  id: credentialId,
  rawId: credentialId,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: b64(4096),
    authenticatorData: b64(4096),
    signature: b64(1024),
    userHandle: b64(88).optional(),
  }),
});
export type AuthenticationResponse = z.infer<typeof authenticationResponseSchema>;

export const registerOptionsRequestSchema = z.object({ inviteToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const registerVerifyRequestSchema = registerOptionsRequestSchema.extend({
  response: registrationResponseSchema,
  label: safeText(60, { min: 1 }),
});
export const assertionVerifyRequestSchema = z.object({ response: authenticationResponseSchema });
export type CreationOptionsJSON = z.infer<typeof creationOptionsSchema>;
export type RequestOptionsJSON = z.infer<typeof requestOptionsSchema>;

/** `DELETE /auth/push` — which of the admin's subscriptions to remove (this browser's). */
export const adminPushRemoveSchema = z.strictObject({ endpoint: z.string().min(1).max(1000) });

/** `POST /api/super/alerts/test` — the dev-only test alert to the signed-in Super Admin (T4.6). */
export const testAlertResponseSchema = z.object({ queued: z.boolean() });

// --- e-mail sign-in (demo plan D5, DECISIONS #199) -------------------------------------------------------------------

/** Trimmed and lower-cased — the form the peppered lookup hash is made of. */
export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

/** An e-mail address as typed (≤ 254, one `@`, a dot in the domain), normalized. */
export const emailAddressSchema = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^@\s<>"]{1,64}@[^@\s<>"]+\.[^@\s<>"]{2,}$/, { error: 'not an e-mail address' })
  .transform(normalizeEmail);

/** A 6-digit code from the e-mail. */
export const emailCodeSchema = z.string().regex(/^\d{6}$/);

/**
 * `GET /auth/methods` — what the login screen needs before anybody is logged in: which sign-in ways this server offers
 * (buttons hide while one is not configured), and the team's WhatsApp number (E.164) for those who can't log in (F78).
 * The Super Admin enters it to be shown here; absent while there is none, or while the database gives no answer.
 */
export const authMethodsSchema = z
  .object({ email: z.boolean(), google: z.boolean(), supportWhatsapp: z.string().optional() })
  .meta({ id: 'AuthMethods' });
export type AuthMethods = z.infer<typeof authMethodsSchema>;

export const emailStartRequestSchema = z.strictObject({ email: emailAddressSchema });
export const emailVerifyRequestSchema = z.strictObject({ email: emailAddressSchema, code: emailCodeSchema });
export const emailAddVerifyRequestSchema = z.strictObject({ code: emailCodeSchema });
/** `POST /auth/invite/email/start` / `…/verify` (accept an invite with an e-mail code — #199 D5b). */
export const inviteEmailStartRequestSchema = z.strictObject({
  inviteToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  email: emailAddressSchema,
});
export const inviteEmailVerifyRequestSchema = z.strictObject({
  inviteToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: emailCodeSchema,
});
/** `POST /auth/google/start` (#199 D5d): where Google's answer goes — a login, or accepting this invite. */
export const googleStartRequestSchema = z
  .strictObject({
    purpose: z.enum(['login', 'invite', 'register']),
    inviteToken: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
  })
  .refine((body) => (body.purpose === 'invite') === (body.inviteToken !== undefined), {
    error: 'inviteToken goes with purpose invite, and only with it',
    path: ['inviteToken'],
  });
export const googleStartResponseSchema = z.object({ url: z.url() }).meta({ id: 'GoogleStart' });
/** The `?google=` outcome the callback sends the browser back with (none = signed in). */
export const GOOGLE_OUTCOMES = ['cancelled', 'failed', 'unknown', 'taken', 'invite'] as const;
export type GoogleOutcome = (typeof GOOGLE_OUTCOMES)[number];

/** `GET /auth/sign-in-methods` — the signed-in admin's own ways in (profile). */
export const signInMethodsSchema = z
  .object({ email: z.string().nullable(), passkeys: z.number().int().min(0) })
  .meta({ id: 'SignInMethods' });
export type SignInMethods = z.infer<typeof signInMethodsSchema>;

// --- Masjid self-registration (demo plan D5e, DECISIONS #199 / #201) ----------------------------------------------

/** `https://` Google Maps / OpenStreetMap links only — the same rule as the database validator (`MAP_URL_PATTERN`). */
export const MAP_URL_REGEX =
  /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.(com|co\.in)\/maps|maps\.google\.(com|co\.in)|(www\.)?openstreetmap\.org)([/?#][^\s]*)?$/;
/** An Indian mobile number, spaces / dashes allowed; normalized to `+91XXXXXXXXXX`. */
export const indianMobileSchema = z
  .string()
  .max(20)
  .transform((value) => value.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^(\+91|91|0)?[6-9][0-9]{9}$/, { error: 'not an Indian mobile number' }))
  .transform((value) => `+91${value.slice(-10)}`);
export const APPLICANT_ROLES = ['imam', 'mutawalli', 'committee', 'other'] as const;
export type ApplicantRole = (typeof APPLICANT_ROLES)[number];

/** `POST /auth/register/email/start` / `…/verify` — prove the applicant's address with a code. */
export const registerEmailStartRequestSchema = z.strictObject({
  email: emailAddressSchema,
  uiLocale: LOCALE.optional(),
});
export const registerEmailVerifyRequestSchema = z.strictObject({ email: emailAddressSchema, code: emailCodeSchema });
/** `GET /auth/register/status` — whether this browser holds a proved address (after the code or Google). */
export const registerStatusSchema = z.object({ email: z.string().nullable() }).meta({ id: 'RegisterStatus' });
export type RegisterStatus = z.infer<typeof registerStatusSchema>;
/** `POST /auth/register` — the short form (needs the proved address). */
export const registerRequestSchema = z.strictObject({
  masjidName: safeText(120, { min: 1 }),
  area: safeText(80),
  city: safeText(80, { min: 1 }),
  state: safeText(80, { min: 1 }),
  address: safeText(300),
  mapUrl: z.string().trim().max(500).regex(MAP_URL_REGEX).optional(),
  applicantName: safeText(80, { min: 1 }),
  applicantRole: z.enum(APPLICANT_ROLES),
  phone: indianMobileSchema,
  uiLocale: LOCALE,
  note: safeText(500, { multiline: true }).optional(),
});
export type RegisterRequest = z.input<typeof registerRequestSchema>;
export const registerResponseSchema = z.object({ id: z.string() }).meta({ id: 'RegisterResponse' });
