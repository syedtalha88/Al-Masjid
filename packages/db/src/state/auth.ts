// Admin authentication state (02 §4.1 "only via auth service functions", 04 §3/§4, PHASE_01 T1.8): invites, WebAuthn
// credentials and sessions. The API verifies WebAuthn responses; these functions own every read and write of
// `webauthn_credentials`, `admin_invites` and `admin_sessions`, each in one transaction with its audit entry. Tokens
// arrive here only as hashes (`hashToken`, T1.7) — a raw session or invite token never reaches the database.
import { createHash } from 'node:crypto';

import { Binary, Long, type UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { MasjidRole, Scope } from '../scope.ts';
import { newId } from '../values.ts';
import {
  closeInvites,
  deleteAlertPhones,
  dropSpareSignInEmail,
  endAllAccess,
  holdAdmin,
  type OnAccessEnded,
  revokeAllSessions,
  whoToTell,
  withTransactionAndTell,
} from './access.ts';
import { INVITE_TTL_MS, type InvitePurpose } from './admins.ts';
import { STEP_UP_WINDOW_MS } from './guards.ts';
import { closeRequestsOfRemovedAdmin } from './payment.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 04 §4 session lifetimes per role. */
export const SESSION_LIFETIMES = {
  masjid_admin: { idleMs: 7 * DAY, absoluteMs: 30 * DAY },
  super_admin: { idleMs: 30 * MINUTE, absoluteMs: 12 * HOUR },
} as const;
/** 04 §4: `last_seen_at` (and the idle expiry with it) is written at most this often. */
export const LAST_SEEN_THROTTLE_MS = 5 * MINUTE;

export type AdminRole = keyof typeof SESSION_LIFETIMES;

type IdDoc = { _id: UUID } & Record<string, unknown>;

interface AdminDoc {
  _id: UUID;
  display_name: string;
  role: AdminRole;
  status: 'invited' | 'active' | 'disabled';
  ui_locale: 'en' | 'hi' | 'ur' | 'te';
  user_handle: Binary;
  undertaking_version?: string;
  undertaking_accepted_at?: Date;
  removed_at?: Date;
}

/**
 * The yearly re-acceptance of the admin undertaking (05 §2, PHASE_08 T8.6): an acceptance older than this no longer
 * counts — the admin sees the undertaking again before the next write.
 */
export const UNDERTAKING_REMINDER_MS = 365 * 24 * 60 * 60 * 1000;

interface CredentialDoc {
  _id: UUID;
  admin_id: UUID;
  credential_id: Binary;
  public_key: Binary;
  sign_count: Long;
  transports: string[];
  revoked_at?: Date;
}

interface SessionDoc {
  _id: UUID;
  admin_id: UUID;
  token_hash: Binary;
  created_at: Date;
  last_seen_at: Date;
  idle_expires_at: Date;
  absolute_expires_at: Date;
  step_up_at?: Date;
  ua_summary?: string;
  revoked_at?: Date;
  revoked_reason?: string;
  credential_id?: UUID;
}

/** A short, non-reversible label for a credential id in audit entries and logs (never the id itself). */
export const credentialLabel = (credentialId: Uint8Array): string =>
  createHash('sha256').update(credentialId).digest('base64url').slice(0, 16);

const binary = (bytes: Uint8Array) => new Binary(Buffer.from(bytes));
const bytesOf = (value: Binary) => new Uint8Array(value.buffer);

function requirePublicOrSystem(scope: Scope): void {
  if (scope.kind !== 'public' && scope.kind !== 'system') throw new StateError('FORBIDDEN');
}

// --- invites ---------------------------------------------------------------------------------------------------------

export interface InviteView {
  readonly adminId: UUID;
  readonly purpose: InvitePurpose;
  /** Masjid admin or Super Admin (only a masjid admin may accept with an e-mail code — DECISIONS #199). */
  readonly role: AdminRole;
  readonly adminDisplayName: string;
  readonly uiLocale: AdminDoc['ui_locale'];
  readonly masjidNames: readonly string[];
  /** WebAuthn user handle (32 random bytes, 02 §2). */
  readonly userHandle: Uint8Array;
  /** The admin's unrevoked credentials (registration `excludeCredentials`); empty for `recovery`, which replaces them. */
  readonly existingCredentials: readonly { readonly id: Uint8Array; readonly transports: readonly string[] }[];
}

async function openInvite(ctx: TxContext, tokenHash: Buffer, now: Date) {
  return ctx.db
    .collection<{ _id: UUID; admin_id: UUID; purpose: InvitePurpose }>('admin_invites')
    .findOne(
      { token_hash: binary(tokenHash), open: true, used_at: { $exists: false }, expires_at: { $gt: now } },
      { session: ctx.session },
    );
}

/**
 * Reads an invite without consuming it (`GET /auth/invite/:token`, registration options).
 *
 * @returns the invite view, or `null` for every kind of invalid invite (unknown, used, superseded, expired, disabled
 *   or removed admin) — callers answer all of them the same way (04 R3).
 */
export async function readInvite(
  handle: DbHandle,
  scope: Scope,
  input: { tokenHash: Buffer; now?: Date },
): Promise<InviteView | null> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const invite = await openInvite(ctx, input.tokenHash, input.now ?? new Date());
    if (!invite) return null;
    const admin = await ctx.db.collection<AdminDoc>('admin_users').findOne({ _id: invite.admin_id }, session);
    if (!admin || admin.status === 'disabled' || admin.removed_at) return null;
    const memberships = await ctx.db
      .collection<{ masjid_id: UUID; admin_id: UUID }>('masjid_admins')
      .find({ admin_id: admin._id }, session)
      .toArray();
    const masjids = await ctx.db
      .collection<{ _id: UUID; name: string }>('masjids')
      .find({ _id: { $in: memberships.map((m) => m.masjid_id) }, deleted_at: { $exists: false } }, session)
      .project<{ name: string }>({ name: 1 })
      .toArray();
    // A recovery replaces every passkey, so none is excluded: the phone in the admin's hand may hold an old one.
    const credentials =
      invite.purpose === 'recovery'
        ? []
        : await ctx.db
            .collection<CredentialDoc>('webauthn_credentials')
            .find({ admin_id: admin._id, revoked_at: { $exists: false } }, session)
            .toArray();
    return {
      adminId: admin._id,
      purpose: invite.purpose,
      role: admin.role,
      adminDisplayName: admin.display_name,
      uiLocale: admin.ui_locale,
      masjidNames: masjids.map((m) => m.name).sort(),
      userHandle: bytesOf(admin.user_handle),
      existingCredentials: credentials.map((c) => ({ id: bytesOf(c.credential_id), transports: c.transports })),
    };
  });
}

// --- the login screen ----------------------------------------------------------------------------------------------------

/**
 * The team's WhatsApp number for the login screen (F78), as the Super Admin entered it. Nobody is logged in there, so this
 * reads that one field and nothing else of the settings.
 *
 * @returns `null` while none is entered.
 * @throws StateError FORBIDDEN (not a public or system scope).
 */
export async function readSupportNumber(handle: DbHandle, scope: Scope): Promise<string | null> {
  requirePublicOrSystem(scope);
  const db = await handle.db();
  const settings = await db
    .collection<{ _id: string; support_whatsapp?: string }>('app_settings')
    .findOne({ _id: 'global' }, { projection: { _id: 0, support_whatsapp: 1 } });
  return settings?.support_whatsapp ?? null;
}

// --- sessions --------------------------------------------------------------------------------------------------------

/**
 * Inserts a new session for `admin` inside the caller's transaction (role lifetimes, 04 §4). Shared by the passkey and
 * e-mail sign-ins (DECISIONS #199) — not exported from the package.
 *
 * @param credentialDocId - the passkey that opened it (absent: e-mail code or Google).
 * @returns the new session id.
 */
export async function insertSession(
  ctx: TxContext,
  admin: { _id: UUID; role: AdminRole },
  tokenHash: Buffer,
  uaSummary: string | undefined,
  now: Date,
  credentialDocId?: UUID,
): Promise<UUID> {
  const life = SESSION_LIFETIMES[admin.role];
  const id = newId();
  await ctx.db.collection<IdDoc>('admin_sessions').insertOne(
    {
      _id: id,
      admin_id: admin._id,
      token_hash: binary(tokenHash),
      created_at: now,
      last_seen_at: now,
      idle_expires_at: new Date(now.getTime() + life.idleMs),
      absolute_expires_at: new Date(now.getTime() + life.absoluteMs),
      ...(uaSummary ? { ua_summary: uaSummary.slice(0, 120) } : {}),
      ...(credentialDocId ? { credential_id: credentialDocId } : {}),
    },
    { session: ctx.session },
  );
  return id;
}

export interface NewCredential {
  /** Raw credential id bytes (the API decodes the base64url id). */
  readonly id: Uint8Array;
  /** COSE public key bytes. */
  readonly publicKey: Uint8Array;
  readonly counter: number;
  readonly transports: readonly string[];
  readonly aaguid?: UUID;
  readonly backedUp: boolean;
  readonly deviceType: string;
  readonly label: string;
}

/**
 * Completes a registration (`POST /auth/register/verify`) in ONE transaction: consumes the invite, stores the
 * credential, activates an invited admin, creates the session, audits. A `recovery` invite first ends everything the admin
 * had (the old phone is lost): passkeys, sessions, alert subscriptions, sign-in e-mail, open UPI requests and other open
 * links — only the new passkey works afterwards (DECISIONS #232).
 *
 * @throws StateError INVITE_INVALID (uniform — 04 R3; also for a disabled or removed admin), CREDENTIAL_EXISTS (credential id already registered).
 */
export async function registerCredential(
  handle: DbHandle,
  scope: Scope,
  input: {
    inviteTokenHash: Buffer;
    credential: NewCredential;
    sessionTokenHash: Buffer;
    uaSummary?: string;
    requestId?: string;
    now?: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<{ adminId: UUID; sessionId: UUID; role: AdminRole }> {
  requirePublicOrSystem(scope);
  try {
    return await withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
      const session = { session: ctx.session };
      const now = input.now ?? new Date();
      const invite = await ctx.db
        .collection<{ _id: UUID; admin_id: UUID; purpose: InvitePurpose }>('admin_invites')
        .findOneAndUpdate(
          {
            token_hash: binary(input.inviteTokenHash),
            open: true,
            used_at: { $exists: false },
            expires_at: { $gt: now },
          },
          { $set: { used_at: now, open: false } },
          { ...session, returnDocument: 'after' },
        );
      if (!invite) throw new StateError('INVITE_INVALID');
      const admins = ctx.db.collection<AdminDoc>('admin_users');
      const admin = await admins.findOne(
        { _id: invite.admin_id, status: { $ne: 'disabled' }, removed_at: { $exists: false } },
        session,
      );
      if (!admin) throw new StateError('INVITE_INVALID');
      const actor = { type: 'admin' as const, id: admin._id };
      const requestId = input.requestId ? { requestId: input.requestId } : {};
      if (invite.purpose === 'recovery') {
        // Also when the link was intercepted: the real admin's phones and address hear of it.
        tell(await whoToTell(ctx, { adminId: admin._id, now }));
        await endLostPhone(ctx, { adminId: admin._id, now, ...requestId });
      } else if (admin.role === 'masjid_admin' && admin.status === 'active') {
        // A new way into an account in use, perhaps a thief's: the other phones and the address hear of it (AP3). For a Super
        // Admin every Super Admin's phone does (`super_passkey_added`).
        const others = await whoToTell(ctx, { adminId: admin._id, now });
        if (others) tell({ ...others, news: 'phone_added' });
      }
      const c = input.credential;
      const credentialDocId = newId();
      await ctx.db.collection<IdDoc>('webauthn_credentials').insertOne(
        {
          _id: credentialDocId,
          admin_id: admin._id,
          credential_id: binary(c.id),
          public_key: binary(c.publicKey),
          sign_count: Long.fromNumber(c.counter),
          transports: [...c.transports].slice(0, 10),
          ...(c.aaguid ? { aaguid: c.aaguid } : {}),
          backed_up: c.backedUp,
          device_type: c.deviceType.slice(0, 32),
          label: c.label.slice(0, 60),
          created_at: now,
          last_used_at: now,
        },
        session,
      );
      await admins.updateOne(
        { _id: admin._id },
        { $set: { status: 'active', last_login_at: now, updated_at: now } },
        session,
      );
      const sessionId = await insertSession(ctx, admin, input.sessionTokenHash, input.uaSummary, now, credentialDocId);
      await writeAudit(
        ctx,
        {
          action: 'invite.consume',
          targetType: 'admin',
          targetId: admin._id.toHexString(),
          meta: { purpose: invite.purpose },
          ...requestId,
        },
        actor,
      );
      await writeAudit(
        ctx,
        {
          action: 'auth.register',
          targetType: 'admin',
          targetId: admin._id.toHexString(),
          meta: { credential: credentialLabel(c.id) },
          ...requestId,
        },
        actor,
      );
      return { adminId: admin._id, sessionId, role: admin.role };
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new StateError('CREDENTIAL_EXISTS');
    }
    throw error;
  }
}

/**
 * Someone redeems a `recovery` invite: whoever holds the lost phone must be out, whatever they had or made since. Shared by
 * the passkey and e-mail ways of accepting it; not exported from the package.
 */
export async function endLostPhone(
  ctx: TxContext,
  input: { readonly adminId: UUID; readonly now: Date; readonly requestId?: string },
): Promise<void> {
  const actor = { type: 'admin' as const, id: input.adminId };
  const { passkeys } = await endAllAccess(ctx, { ...input, reason: 'recovery', actor });
  if (passkeys === 0) return;
  await writeAudit(
    ctx,
    {
      action: 'credential.revoke',
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      meta: { reason: 'recovery' },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    },
    actor,
  );
}

export interface LoginCredential {
  readonly credentialDocId: UUID;
  readonly adminId: UUID;
  readonly id: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly counter: number;
  readonly transports: readonly string[];
  /** The owner's WebAuthn user handle: a discoverable assertion's `userHandle` must equal it (WebAuthn §7.2 step 6). */
  readonly userHandle: Uint8Array;
}

/**
 * Finds an unrevoked credential of an ACTIVE admin by its raw id (login and step-up).
 *
 * @returns the credential, or `null` (unknown, revoked, or admin not active — callers answer uniformly).
 */
export async function findLoginCredential(
  handle: DbHandle,
  scope: Scope,
  credentialId: Uint8Array,
): Promise<LoginCredential | null> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const credential = await ctx.db
      .collection<CredentialDoc>('webauthn_credentials')
      .findOne({ credential_id: binary(credentialId), revoked_at: { $exists: false } }, session);
    if (!credential) return null;
    const admin = await ctx.db
      .collection<AdminDoc>('admin_users')
      .findOne({ _id: credential.admin_id, status: 'active' }, { ...session, projection: { user_handle: 1 } });
    if (!admin) return null;
    return {
      credentialDocId: credential._id,
      adminId: credential.admin_id,
      id: bytesOf(credential.credential_id),
      publicKey: bytesOf(credential.public_key),
      counter: Long.fromValue(credential.sign_count).toNumber(),
      transports: credential.transports,
      userHandle: bytesOf(admin.user_handle),
    };
  });
}

/**
 * 04 §3 sign counter rule: a stored counter > 0 must strictly increase; 0 (synced passkeys) is always accepted.
 *
 * @returns `true` when `received` is acceptable after `stored`.
 */
export const counterAdvances = (stored: number, received: number): boolean => stored === 0 || received > stored;

/**
 * Records a verified assertion: checks the sign counter, updates it, and either creates a new session (login) or
 * rotates the given session and sets `step_up_at` (step-up). A counter regression revokes the credential and every
 * session of its admin, ends the sign-in e-mail when another passkey is left, audits it, and refuses (possible cloned
 * authenticator — 04 §3).
 *
 * @throws StateError COUNTER_REGRESSION, CREDENTIAL_REVOKED (revoked meanwhile), SESSION_INVALID (step-up on a dead
 *   session or someone else's credential).
 */
export async function completeAssertion(
  handle: DbHandle,
  scope: Scope,
  input: {
    credentialDocId: UUID;
    newCounter: number;
    sessionTokenHash: Buffer;
    /** Step-up: the current session to rotate (must belong to the credential's admin). Login: omitted. */
    stepUpSessionId?: UUID;
    uaSummary?: string;
    requestId?: string;
    now?: Date;
    /** Counter regression only: whom to tell. Called before the refusal is thrown. */
    onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<{ adminId: UUID; sessionId: UUID; role: AdminRole }> {
  requirePublicOrSystem(scope);
  const outcome = await withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const credentials = ctx.db.collection<CredentialDoc>('webauthn_credentials');
    const credential = await credentials.findOne(
      { _id: input.credentialDocId, revoked_at: { $exists: false } },
      session,
    );
    if (!credential) throw new StateError('CREDENTIAL_REVOKED');
    const admin = await ctx.db
      .collection<AdminDoc>('admin_users')
      .findOne({ _id: credential.admin_id, status: 'active' }, session);
    if (!admin) throw new StateError('CREDENTIAL_REVOKED');
    const label = credentialLabel(bytesOf(credential.credential_id));
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    const actor = { type: 'admin' as const, id: admin._id };

    if (!counterAdvances(Long.fromValue(credential.sign_count).toNumber(), input.newCounter)) {
      const held = await holdAdmin(ctx, admin._id, now); // a link made in the same moment is closed below, or refused
      tell(await whoToTell(ctx, { adminId: admin._id, now }));
      await credentials.updateOne({ _id: credential._id }, { $set: { revoked_at: now } }, session);
      const count = await revokeAllSessions(ctx, admin._id, 'credential_revoked', now);
      // A cloned passkey's phone may hold this admin's alert subscription. A Super Admin's go too: without a session they
      // get no alert any more (F65), so this admin is told through the phones read just above instead (#232, AM2).
      await deleteAlertPhones(ctx, admin._id);
      // The copy could have confirmed "Add another phone". A `recovery` link stays: it is the admin's way back.
      await closeInvites(ctx, {
        adminId: admin._id,
        reason: 'credential_revoked',
        purposes: ['add_device'],
        actor: { type: 'system' },
        now,
        ...requestId,
      });
      await dropSpareSignInEmail(ctx, {
        adminId: admin._id,
        emailSignIn: held?.emailSignIn ?? false,
        reason: 'credential_revoked',
        actor: { type: 'system' },
        now,
        ...requestId,
      });
      await writeAudit(
        ctx,
        {
          action: 'credential.revoke',
          targetType: 'admin',
          targetId: admin._id.toHexString(),
          meta: { reason: 'counter_regression', credential: label },
          ...requestId,
        },
        { type: 'system' },
      );
      await writeAudit(
        ctx,
        {
          action: 'session.revoke',
          targetType: 'admin',
          targetId: admin._id.toHexString(),
          meta: { reason: 'credential_revoked', count },
          ...requestId,
        },
        { type: 'system' },
      );
      return { regression: true as const };
    }

    await credentials.updateOne(
      { _id: credential._id },
      { $set: { sign_count: Long.fromNumber(input.newCounter), last_used_at: now } },
      session,
    );
    let sessionId: UUID;
    if (input.stepUpSessionId) {
      const life = SESSION_LIFETIMES[admin.role];
      const rotated = await ctx.db.collection<SessionDoc>('admin_sessions').findOneAndUpdate(
        {
          _id: input.stepUpSessionId,
          admin_id: admin._id,
          revoked_at: { $exists: false },
          idle_expires_at: { $gt: now },
          absolute_expires_at: { $gt: now },
        },
        {
          $set: {
            token_hash: binary(input.sessionTokenHash),
            step_up_at: now,
            credential_id: credential._id,
            last_seen_at: now,
            idle_expires_at: new Date(now.getTime() + life.idleMs),
          },
        },
        { ...session, returnDocument: 'after' },
      );
      if (!rotated) throw new StateError('SESSION_INVALID');
      sessionId = rotated._id;
      await writeAudit(
        ctx,
        { action: 'auth.step_up', targetType: 'admin', targetId: admin._id.toHexString(), ...requestId },
        actor,
      );
    } else {
      sessionId = await insertSession(ctx, admin, input.sessionTokenHash, input.uaSummary, now, credential._id);
      await ctx.db
        .collection<AdminDoc>('admin_users')
        .updateOne({ _id: admin._id }, { $set: { last_login_at: now } }, session);
      await writeAudit(
        ctx,
        {
          action: 'auth.login',
          targetType: 'admin',
          targetId: admin._id.toHexString(),
          meta: { credential: label },
          ...requestId,
        },
        actor,
      );
    }
    return { regression: false as const, adminId: admin._id, sessionId, role: admin.role };
  });
  // The revocation must commit, so the refusal is raised after the transaction.
  if (outcome.regression) throw new StateError('COUNTER_REGRESSION');
  return outcome;
}

/**
 * Audits a failed login/step-up attempt (`auth.login_failed`), identified only by a hash of the credential id it
 * claimed — never an admin id, IP or user agent (PHASE_01 T1.8). `capped` marks the entry written when the
 * credential's failure cap is first exceeded (later failures in that window are not audited — review L-7).
 */
export async function recordLoginFailure(
  handle: DbHandle,
  scope: Scope,
  input: { credentialId?: Uint8Array; requestId?: string; capped?: boolean },
): Promise<void> {
  requirePublicOrSystem(scope);
  const meta = {
    ...(input.credentialId ? { credential_hash: credentialLabel(input.credentialId) } : {}),
    ...(input.capped ? { capped: true } : {}),
  };
  await withTransaction(handle, scope, (ctx) =>
    writeAudit(
      ctx,
      {
        action: 'auth.login_failed',
        ...(Object.keys(meta).length > 0 ? { meta } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'system' },
    ),
  );
}

export interface ResolvedSession {
  readonly sessionId: UUID;
  readonly adminId: UUID;
  readonly role: AdminRole;
  readonly displayName: string;
  readonly uiLocale: AdminDoc['ui_locale'];
  readonly undertakingVersion: string | undefined;
  /** The admin accepted the CURRENT undertaking version (app_settings) — masjid admins may not write until then. */
  readonly undertakingCurrent: boolean;
  readonly stepUpAt: Date | undefined;
  readonly masjids: readonly { readonly id: UUID; readonly role: MasjidRole }[];
  /** Admin read-only mode (app_settings, PHASE_08 T8.9) — masjid admins' writes are refused while it is on. */
  readonly readOnly: boolean;
  /** The maintenance banner (app_settings, T8.9), shown in the admin app while set. */
  readonly maintenanceBanner: SettingsBanner | undefined;
}

/** A banner in all four languages (02 §2 app_settings). */
export interface SettingsBanner {
  readonly en: string;
  readonly hi: string;
  readonly ur: string;
  readonly te: string;
}

/**
 * Resolves a session cookie's token hash (every authenticated admin request). Dead sessions — revoked, idle- or
 * absolute-expired, or of an admin who is no longer active — resolve to `null`. `last_seen_at` and the idle expiry are
 * refreshed at most every 5 minutes (04 §4); the idle expiry never passes the absolute one.
 */
export async function resolveSession(
  handle: DbHandle,
  scope: Scope,
  input: { tokenHash: Buffer; now?: Date },
): Promise<ResolvedSession | null> {
  requirePublicOrSystem(scope);
  const now = input.now ?? new Date();
  const db = await handle.db();
  const sessions = db.collection<SessionDoc>('admin_sessions');
  const found = await sessions.findOne({
    token_hash: binary(input.tokenHash),
    revoked_at: { $exists: false },
    idle_expires_at: { $gt: now },
    absolute_expires_at: { $gt: now },
  });
  if (!found) return null;
  const admin = await db.collection<AdminDoc>('admin_users').findOne({ _id: found.admin_id, status: 'active' });
  if (!admin) return null;
  if (now.getTime() - found.last_seen_at.getTime() >= LAST_SEEN_THROTTLE_MS) {
    const idle = Math.min(now.getTime() + SESSION_LIFETIMES[admin.role].idleMs, found.absolute_expires_at.getTime());
    await sessions.updateOne(
      { _id: found._id, revoked_at: { $exists: false } },
      { $set: { last_seen_at: now, idle_expires_at: new Date(idle) } },
    );
  }
  const memberships = await db
    .collection<{ masjid_id: UUID; admin_id: UUID; role: MasjidRole }>('masjid_admins')
    .find({ admin_id: admin._id })
    .toArray();
  const settings = await db
    .collection<{
      _id: string;
      undertaking_version?: string;
      admin_read_only?: boolean;
      maintenance_banner?: SettingsBanner;
    }>('app_settings')
    .findOne({ _id: 'global' }, { projection: { undertaking_version: 1, admin_read_only: 1, maintenance_banner: 1 } });
  return {
    sessionId: found._id,
    adminId: admin._id,
    role: admin.role,
    displayName: admin.display_name,
    uiLocale: admin.ui_locale,
    undertakingVersion: admin.undertaking_version,
    // Current = the version in force, accepted within the last year. Acceptances recorded before T8.6 without a time
    // count until a version change asks again.
    undertakingCurrent:
      settings?.undertaking_version !== undefined &&
      admin.undertaking_version === settings.undertaking_version &&
      (admin.undertaking_accepted_at === undefined ||
        now.getTime() - admin.undertaking_accepted_at.getTime() < UNDERTAKING_REMINDER_MS),
    stepUpAt: found.step_up_at,
    masjids: memberships.map((m) => ({ id: m.masjid_id, role: m.role })),
    readOnly: settings?.admin_read_only === true,
    // The validator requires all four languages (02 §2) — copied field by field so nothing else rides along.
    maintenanceBanner: settings?.maintenance_banner
      ? {
          en: settings.maintenance_banner.en,
          hi: settings.maintenance_banner.hi,
          ur: settings.maintenance_banner.ur,
          te: settings.maintenance_banner.te,
        }
      : undefined,
  };
}

/**
 * Revokes sessions of the scope's admin: one (`sessionId`, logout or "sign out that device") or all of them.
 *
 * @returns how many sessions were revoked (0 for an unknown or someone else's session — never an error, so session
 *   ids of other admins cannot be probed).
 * @throws StateError FORBIDDEN (not an admin/super scope).
 */
export async function revokeSessions(
  handle: DbHandle,
  scope: Scope,
  input: {
    sessionId?: UUID;
    reason: 'logout' | 'revoked_by_admin';
    /** The session that asks: its phone is not told. */
    bySessionId?: UUID;
    requestId?: string;
    now?: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<number> {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  const adminId = scope.adminId;
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const now = input.now ?? new Date();
    // A plain logout, or this phone picked from the list, is nobody else's news.
    const ownPhone = input.sessionId !== undefined && input.bySessionId?.equals(input.sessionId) === true;
    const told =
      input.reason === 'logout' || ownPhone
        ? null
        : await whoToTell(ctx, {
            adminId,
            now,
            exceptSessionId: input.bySessionId,
            onlySessionId: input.sessionId,
          });
    const result = await ctx.db
      .collection<SessionDoc>('admin_sessions')
      .updateMany(
        { admin_id: adminId, revoked_at: { $exists: false }, ...(input.sessionId ? { _id: input.sessionId } : {}) },
        { $set: { revoked_at: now, revoked_reason: input.reason } },
        { session: ctx.session },
      );
    if (result.modifiedCount > 0 && told) tell({ ...told, news: 'logged_out' });
    // Signing out everywhere stops alerts on every phone; ending one session stops them on the phone that saved its
    // subscription in that session (F65, DECISIONS #159) — also when that phone is not the one asking.
    if (result.modifiedCount > 0)
      await ctx.db
        .collection<{ admin_id: UUID; session_id?: UUID }>('admin_push_subscriptions')
        .deleteMany(
          { admin_id: adminId, ...(input.sessionId ? { session_id: input.sessionId } : {}) },
          { session: ctx.session },
        );
    // Review #161 L1: shutting a session out (not a plain logout) stops a UPI change asked for from it — from any of
    // them when signing out everywhere.
    if (result.modifiedCount > 0 && input.reason !== 'logout') {
      await closeRequestsOfRemovedAdmin(ctx, { adminId, sessionId: input.sessionId, requestId: input.requestId, now });
    }
    // "Log out all devices" means everyone else is out: a login link they made would let them back in (DECISIONS #232).
    // A `recovery` link stays: it comes from the Super Admin, and a thief must not be able to cut off that way back.
    if (!input.sessionId) {
      await holdAdmin(ctx, adminId, now);
      await closeInvites(ctx, {
        adminId,
        reason: 'revoked_by_admin',
        purposes: ['add_device'],
        requestId: input.requestId,
        now,
      });
    }
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    if (result.modifiedCount > 0) {
      await writeAudit(
        ctx,
        input.reason === 'logout'
          ? { action: 'auth.logout', targetType: 'admin', targetId: adminId.toHexString(), ...requestId }
          : {
              action: 'session.revoke',
              targetType: 'admin',
              targetId: adminId.toHexString(),
              meta: { reason: input.reason, count: result.modifiedCount },
              ...requestId,
            },
      );
    }
    return result.modifiedCount;
  });
}

/**
 * Lists the scope admin's live sessions (`GET /auth/sessions`) — never token hashes.
 *
 * @throws StateError FORBIDDEN (not an admin/super scope).
 */
export async function listSessions(
  handle: DbHandle,
  scope: Scope,
  now: Date = new Date(),
): Promise<
  readonly { id: UUID; createdAt: Date; lastSeenAt: Date; uaSummary: string | undefined; stepUpAt: Date | undefined }[]
> {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const sessions = await db
    .collection<SessionDoc>('admin_sessions')
    .find(
      {
        admin_id: scope.adminId,
        revoked_at: { $exists: false },
        idle_expires_at: { $gt: now },
        absolute_expires_at: { $gt: now },
      },
      { projection: { token_hash: 0 }, sort: { last_seen_at: -1 } },
    )
    .toArray();
  return sessions.map((s) => ({
    id: s._id,
    createdAt: s.created_at,
    lastSeenAt: s.last_seen_at,
    uaSummary: s.ua_summary,
    stepUpAt: s.step_up_at,
  }));
}

export interface PasskeyView {
  readonly id: UUID;
  readonly label: string;
  readonly deviceType: string;
  readonly backedUp: boolean;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | undefined;
  /** The asking session was opened or last confirmed with it: removing it logs this phone out. */
  readonly current: boolean;
}

function requireSignedIn(scope: Scope): UUID {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  return scope.adminId;
}

/**
 * The admin's own live session with a step-up in the last 5 minutes, read inside the transaction (never the caller's word).
 *
 * @throws StateError STEP_UP_REQUIRED (no such session, ended, someone else's, or no fresh step-up on it).
 */
export async function requireSteppedUpSession(
  ctx: TxContext,
  adminId: UUID,
  sessionId: UUID,
  now: Date,
): Promise<SessionDoc> {
  const found = await ctx.db.collection<SessionDoc>('admin_sessions').findOne(
    {
      _id: sessionId,
      admin_id: adminId,
      revoked_at: { $exists: false },
      absolute_expires_at: { $gt: now },
      step_up_at: { $gte: new Date(now.getTime() - STEP_UP_WINDOW_MS), $lte: now },
    },
    { session: ctx.session },
  );
  if (!found) throw new StateError('STEP_UP_REQUIRED');
  return found;
}

/**
 * The scope admin's own unrevoked passkeys (B13) — never key material or credential ids.
 *
 * @param sessionId - the asking session, to mark the passkey it uses (none for a session opened by e-mail or Google).
 * @throws StateError FORBIDDEN (not an admin/super scope).
 */
export async function listPasskeys(handle: DbHandle, scope: Scope, sessionId?: UUID): Promise<readonly PasskeyView[]> {
  const adminId = requireSignedIn(scope);
  const db = await handle.db();
  const session = sessionId
    ? await db
        .collection<SessionDoc>('admin_sessions')
        .findOne({ _id: sessionId, admin_id: adminId }, { projection: { credential_id: 1 } })
    : null;
  const docs = await db
    .collection<
      CredentialDoc & { label: string; device_type: string; backed_up: boolean; created_at: Date; last_used_at?: Date }
    >('webauthn_credentials')
    .find(
      { admin_id: adminId, revoked_at: { $exists: false } },
      { projection: { public_key: 0, credential_id: 0 }, sort: { created_at: 1 } },
    )
    .toArray();
  return docs.map((d) => ({
    id: d._id,
    label: d.label,
    deviceType: d.device_type,
    backedUp: d.backed_up,
    createdAt: d.created_at,
    lastUsedAt: d.last_used_at,
    current: session?.credential_id?.equals(d._id) ?? false,
  }));
}

/**
 * Renames one of the scope admin's own passkeys.
 *
 * @returns `false` when it is not theirs (or revoked) — callers answer 404, never revealing other admins' ids.
 * @throws StateError FORBIDDEN (not an admin/super scope).
 */
export async function renamePasskey(
  handle: DbHandle,
  scope: Scope,
  input: { passkeyId: UUID; label: string },
): Promise<boolean> {
  const adminId = requireSignedIn(scope);
  const db = await handle.db();
  const result = await db
    .collection<{ _id: UUID; admin_id: UUID; label: string; revoked_at?: Date }>('webauthn_credentials')
    .updateOne(
      { _id: input.passkeyId, admin_id: adminId, revoked_at: { $exists: false } },
      { $set: { label: input.label.slice(0, 60) } },
    );
  return result.matchedCount === 1;
}

/**
 * Removes one of the scope admin's own passkeys (B13, F81): a lost or unknown phone can't log in or confirm anything any
 * more. Every other session of the admin ends with it (04 §4: "revoke all on passkey revocation"), with their alert phones
 * and UPI requests, and so does every "Add another phone" link (a `recovery` link is the Super Admin's to close). The calling
 * session stays, unless it was opened or last confirmed with the removed passkey — then the phone in hand is the one being
 * removed. The sign-in e-mail ends too while another passkey is left: a lost phone is often signed in to that mailbox. Not when
 * it is the phone in hand, see `dropSpareSignInEmail`, unless `endEmailLogin` asks for it: a synced passkey is one login on
 * several phones, and a lost one may be among them (review of DECISIONS #232, AP2).
 *
 * Needs a fresh step-up on the calling session (checked against the session document), and never removes the last way in: another passkey,
 * or a masjid admin's e-mail login, must be left. Two removals at once run one after the other, so they can't take both.
 *
 * @returns whether the calling session ended too, what became of the e-mail login and the admin's role, or `null` when the
 *   passkey is not theirs (or already removed) — callers answer 404, never revealing other admins' ids.
 * @throws StateError FORBIDDEN (not an admin/super scope), STEP_UP_REQUIRED, LAST_SIGN_IN_METHOD.
 */
export async function removePasskey(
  handle: DbHandle,
  scope: Scope,
  input: {
    passkeyId: UUID;
    sessionId: UUID;
    /** End the e-mail login in any case, except as the last way in. */
    endEmailLogin?: boolean;
    requestId?: string;
    now?: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<{
  readonly signedOut: boolean;
  readonly emailLogin: 'none' | 'removed' | 'kept';
  readonly role: AdminRole;
} | null> {
  const adminId = requireSignedIn(scope);
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const admin = await holdAdmin(ctx, adminId, now);
    if (admin?.status !== 'active') throw new StateError('FORBIDDEN');
    const current = await requireSteppedUpSession(ctx, adminId, input.sessionId, now);
    const credentials = ctx.db.collection<CredentialDoc>('webauthn_credentials');
    const own = { admin_id: adminId, revoked_at: { $exists: false } };
    const passkey = await credentials.findOne({ _id: input.passkeyId, ...own }, session);
    if (!passkey) return null;
    const others = await credentials.countDocuments({ ...own, _id: { $ne: passkey._id } }, { ...session, limit: 1 });
    if (others === 0 && !admin.emailSignIn) throw new StateError('LAST_SIGN_IN_METHOD');

    const told = await whoToTell(ctx, { adminId, now, exceptSessionId: current._id });
    if (told) tell({ ...told, news: 'passkey_removed' });
    await credentials.updateOne({ _id: passkey._id }, { $set: { revoked_at: now } }, session);
    const signedOut = current.credential_id?.equals(passkey._id) ?? false;
    const keep = signedOut ? undefined : current._id;
    const count = await revokeAllSessions(ctx, adminId, 'credential_revoked', now, keep);
    await deleteAlertPhones(ctx, adminId, keep);
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    await closeRequestsOfRemovedAdmin(ctx, { adminId, exceptSessionId: keep, now, ...requestId });
    const end = { adminId, reason: 'credential_revoked', now, ...requestId } as const;
    await closeInvites(ctx, { ...end, purposes: ['add_device'] });
    const emailLogin = await dropSpareSignInEmail(ctx, {
      ...end,
      emailSignIn: admin.emailSignIn,
      phoneInHand: signedOut && input.endEmailLogin !== true,
    });
    const target = { targetType: 'admin', targetId: adminId.toHexString(), ...requestId };
    await writeAudit(ctx, {
      action: 'credential.revoke',
      ...target,
      meta: { reason: 'revoked_by_admin', credential: credentialLabel(bytesOf(passkey.credential_id)) },
    });
    if (count > 0) {
      await writeAudit(ctx, { action: 'session.revoke', ...target, meta: { reason: 'credential_revoked', count } });
    }
    return { signedOut, emailLogin, role: admin.role };
  });
}

/**
 * "Add another device" (B13, T1.9): the signed-in admin opens an `add_device` invite for themselves — the link is
 * opened on the new device, which registers a second passkey. Closes their previous open `add_device` invite.
 * A new passkey outlives every session revocation, so it needs a fresh step-up on the calling session (security
 * review H1, 20 Oct 2026) — checked here against the session document, not taken from the caller.
 *
 * @returns when the invite expires.
 * @throws StateError FORBIDDEN (not an admin/super scope, or removed from their last masjid: the passkey they keep opens no
 *   further way in), INVALID_TOKEN_HASH, STEP_UP_REQUIRED (no step-up on `sessionId` in the last 5 minutes, or not the
 *   scope admin's live session).
 */
export async function createAddDeviceInvite(
  handle: DbHandle,
  scope: Scope,
  input: { tokenHash: Buffer; sessionId: UUID; requestId?: string; now?: Date },
): Promise<Date> {
  const adminId = requireSignedIn(scope);
  if (input.tokenHash.length !== 32) throw new StateError('INVALID_TOKEN_HASH');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    // A lock-out in the same moment ends this session first, or closes this link.
    if ((await holdAdmin(ctx, adminId, now))?.removed) throw new StateError('FORBIDDEN');
    await requireSteppedUpSession(ctx, adminId, input.sessionId, now);
    const invites = ctx.db.collection<IdDoc>('admin_invites');
    await invites.updateMany(
      { admin_id: adminId, purpose: 'add_device', open: true },
      { $set: { open: false } },
      session,
    );
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
    await invites.insertOne(
      {
        _id: newId(),
        admin_id: adminId,
        purpose: 'add_device',
        token_hash: binary(input.tokenHash),
        expires_at: expiresAt,
        open: true,
        created_by: adminId,
        created_at: now,
      },
      session,
    );
    await writeAudit(ctx, {
      action: 'admin.invite',
      targetType: 'admin',
      targetId: adminId.toHexString(),
      meta: { purpose: 'add_device' },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return expiresAt;
  });
}
