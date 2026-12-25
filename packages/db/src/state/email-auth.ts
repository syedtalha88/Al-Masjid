// E-mail sign-in for masjid admins (demo plan D5, DECISIONS #199). The API proves the address with a one-time code
// (Redis, never here); these functions own the e-mail fields of `admin_users` and the sessions they open. The address
// arrives only as a peppered hash (lookup) and an encrypted value (`email_enc`, field key ring) — never in clear, never
// in an audit entry. The Super Admin never signs in this way (passkey only, 04 R4).
import { Binary, type UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { type AccessEnded, type OnAccessEnded, whoToTell, withTransactionAndTell } from './access.ts';
import { type AdminRole, endLostPhone, insertSession, SESSION_LIFETIMES } from './auth.ts';

interface EmailAdminDoc {
  _id: UUID;
  display_name: string;
  role: AdminRole;
  status: 'invited' | 'active' | 'disabled';
  ui_locale: 'en' | 'hi' | 'ur' | 'te';
  email_hash?: Binary;
}

/** Who an e-mail code is for (the mail's language and greeting). */
export interface EmailSignInAdmin {
  readonly adminId: UUID;
  readonly displayName: string;
  readonly uiLocale: EmailAdminDoc['ui_locale'];
}

const binary = (bytes: Buffer) => new Binary(bytes);
const signInFilter = (emailHash: Buffer) => ({
  email_hash: binary(emailHash),
  status: 'active' as const,
  role: 'masjid_admin' as const,
  removed_at: { $exists: false },
});

/** The news of a changed sign-in address, from before the change: the old one ended, or a first one was added. */
const emailNews = (before: AccessEnded | null): AccessEnded | null =>
  before && { ...before, news: before.emailEnc ? 'email_ended' : 'email_added' };

function requirePublicOrSystem(scope: Scope): void {
  if (scope.kind !== 'public' && scope.kind !== 'system') throw new StateError('FORBIDDEN');
}

/**
 * Finds the active masjid admin who verified this address (`POST /auth/email/start`).
 *
 * @param emailHash - `hashToken("email:" + normalized address, SESSION_PEPPER)`.
 * @returns the admin, or `null` (unknown address, Super Admin, disabled or removed — callers answer the same way).
 * @throws StateError FORBIDDEN unless the public or system scope.
 */
export async function findEmailSignIn(
  handle: DbHandle,
  scope: Scope,
  emailHash: Buffer,
): Promise<EmailSignInAdmin | null> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const admin = await ctx.db
      .collection<EmailAdminDoc>('admin_users')
      .findOne(signInFilter(emailHash), { session: ctx.session, projection: { display_name: 1, ui_locale: 1 } });
    return admin ? { adminId: admin._id, displayName: admin.display_name, uiLocale: admin.ui_locale } : null;
  });
}

/**
 * Opens a session after a correct e-mail code (`POST /auth/email/verify`) or a Google sign-in with this verified
 * address (D5d): the admin must still be an active masjid admin with this address. Audits `auth.login` with
 * `method: 'email' | 'google'`.
 *
 * @throws StateError SIGN_IN_INVALID (address moved, admin disabled / removed since the code was sent), FORBIDDEN.
 */
export async function completeEmailLogin(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly adminId: UUID;
    readonly emailHash: Buffer;
    readonly sessionTokenHash: Buffer;
    readonly uaSummary?: string | undefined;
    readonly requestId?: string;
    /** How the address was proved: a mailed code (default) or Google (D5d). Audited, never the address. */
    readonly method?: 'email' | 'google';
    readonly now: Date;
  },
): Promise<{ adminId: UUID; sessionId: UUID; role: AdminRole }> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const admin = await users.findOne({ _id: input.adminId, ...signInFilter(input.emailHash) }, session);
    if (!admin) throw new StateError('SIGN_IN_INVALID');
    const sessionId = await insertSession(ctx, admin, input.sessionTokenHash, input.uaSummary, input.now);
    await users.updateOne({ _id: admin._id }, { $set: { last_login_at: input.now } }, session);
    await writeAudit(
      ctx,
      {
        action: 'auth.login',
        targetType: 'admin',
        targetId: admin._id.toHexString(),
        meta: { method: input.method ?? 'email' },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: admin._id },
    );
    return { adminId: admin._id, sessionId, role: admin.role };
  });
}

/**
 * Accepts a masjid admin's invite with a proved e-mail address instead of a passkey (`POST /auth/invite/email/verify`,
 * demo plan D5b) in ONE transaction: consumes the invite, sets the sign-in address, activates the admin, opens a
 * session and audits `invite.consume` + `auth.email_set` (never the address). A `recovery` invite first ends everything
 * the admin had, old passkeys and other open links included, like the passkey path (DECISIONS #232). Only `register` and `recovery` invites of a masjid
 * admin qualify: `add_device` adds a passkey by definition and the Super Admin stays passkey-only. A taken address
 * aborts everything (the invite stays usable).
 *
 * @param input.adminId - the admin the e-mailed code was issued for (must own the invite).
 * @throws StateError INVITE_INVALID (unknown / used / expired invite, wrong purpose or role, disabled or removed admin —
 *   uniform, 04 R3), EMAIL_TAKEN (the address is on another admin's record, a removed one's too), FORBIDDEN (not the public or system scope).
 */
export async function acceptInviteWithEmail(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly inviteTokenHash: Buffer;
    readonly adminId: UUID;
    readonly emailHash: Buffer;
    readonly emailEnc: string;
    readonly sessionTokenHash: Buffer;
    readonly uaSummary?: string | undefined;
    readonly requestId?: string;
    readonly now: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    readonly onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<{ adminId: UUID; sessionId: UUID; role: AdminRole }> {
  requirePublicOrSystem(scope);
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const { now } = input;
    const invite = await ctx.db
      .collection<{ _id: UUID; admin_id: UUID; purpose: 'register' | 'add_device' | 'recovery' }>('admin_invites')
      .findOneAndUpdate(
        {
          token_hash: binary(input.inviteTokenHash),
          admin_id: input.adminId,
          purpose: { $in: ['register', 'recovery'] },
          open: true,
          used_at: { $exists: false },
          expires_at: { $gt: now },
        },
        { $set: { used_at: now, open: false } },
        { ...session, returnDocument: 'after' },
      );
    if (!invite) throw new StateError('INVITE_INVALID');
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const admin = await users.findOne(
      { _id: invite.admin_id, role: 'masjid_admin', status: { $ne: 'disabled' }, removed_at: { $exists: false } },
      session,
    );
    if (!admin) throw new StateError('INVITE_INVALID');
    const taken = await users.countDocuments(
      { email_hash: binary(input.emailHash), _id: { $ne: admin._id } },
      { ...session, limit: 1 },
    );
    if (taken > 0) throw new StateError('EMAIL_TAKEN');
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    if (invite.purpose === 'recovery') {
      tell(await whoToTell(ctx, { adminId: admin._id, now }));
      await endLostPhone(ctx, { adminId: admin._id, now, ...requestId });
    } else if (admin.status === 'active') {
      tell(emailNews(await whoToTell(ctx, { adminId: admin._id, now }))); // any other link for an account in use
    }
    await users.updateOne(
      { _id: admin._id },
      {
        $set: {
          status: 'active',
          email_enc: input.emailEnc,
          email_hash: binary(input.emailHash),
          email_verified_at: now,
          last_login_at: now,
          updated_at: now,
        },
      },
      session,
    );
    const sessionId = await insertSession(ctx, admin, input.sessionTokenHash, input.uaSummary, now);
    const actor = { type: 'admin' as const, id: admin._id };
    const target = { targetType: 'admin' as const, targetId: admin._id.toHexString() };
    await writeAudit(
      ctx,
      { action: 'invite.consume', ...target, meta: { purpose: invite.purpose }, ...requestId },
      actor,
    );
    await writeAudit(ctx, { action: 'auth.email_set', ...target, ...requestId }, actor);
    return { adminId: admin._id, sessionId, role: admin.role };
  });
}

/**
 * Whether the admin confirms a sensitive action with an e-mail code (D5c): an active masjid admin with a proved sign-in
 * address and no usable passkey. An admin who has a passkey must confirm with it (a mailbox is weaker than the phone).
 *
 * @returns the admin's encrypted address when e-mail step-up applies, else `null`.
 * @throws StateError FORBIDDEN unless the public or system scope.
 */
export async function emailStepUpTarget(
  handle: DbHandle,
  scope: Scope,
  adminId: UUID,
): Promise<{
  readonly emailEnc: string;
  readonly displayName: string;
  readonly uiLocale: EmailAdminDoc['ui_locale'];
} | null> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const admin = await ctx.db.collection<EmailAdminDoc & { email_enc?: string }>('admin_users').findOne(
      {
        _id: adminId,
        status: 'active',
        role: 'masjid_admin',
        removed_at: { $exists: false },
        email_hash: { $exists: true },
      },
      { ...session, projection: { email_enc: 1, display_name: 1, ui_locale: 1 } },
    );
    if (!admin?.email_enc) return null;
    const passkeys = await ctx.db
      .collection<{ admin_id: UUID }>('webauthn_credentials')
      .countDocuments({ admin_id: adminId, revoked_at: { $exists: false } }, { ...session, limit: 1 });
    return passkeys > 0
      ? null
      : { emailEnc: admin.email_enc, displayName: admin.display_name, uiLocale: admin.ui_locale };
  });
}

/**
 * Where a "new login" alert goes (D5f): the sign-in address of an active masjid admin, with their name and language.
 *
 * @returns the admin's encrypted address, or `null` (no address, not an active masjid admin).
 * @throws StateError FORBIDDEN unless the public or system scope.
 */
export async function signInAlertTarget(
  handle: DbHandle,
  scope: Scope,
  adminId: UUID,
): Promise<{
  readonly emailEnc: string;
  readonly displayName: string;
  readonly uiLocale: EmailAdminDoc['ui_locale'];
} | null> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const admin = await ctx.db.collection<EmailAdminDoc & { email_enc?: string }>('admin_users').findOne(
      {
        _id: adminId,
        status: 'active',
        role: 'masjid_admin',
        removed_at: { $exists: false },
        email_hash: { $exists: true },
      },
      { session: ctx.session, projection: { email_enc: 1, display_name: 1, ui_locale: 1 } },
    );
    return admin?.email_enc
      ? { emailEnc: admin.email_enc, displayName: admin.display_name, uiLocale: admin.ui_locale }
      : null;
  });
}

/**
 * Completes an e-mail step-up (`POST /auth/step-up/email/verify`, D5c) after a correct code: rotates the session token
 * and opens the 5-minute step-up window, like a passkey step-up. Audits `auth.step_up` with `method: 'email'`.
 *
 * @throws StateError SESSION_INVALID (session revoked / expired / not the admin's), FORBIDDEN (the admin no longer
 *   qualifies — a passkey was added, the address removed, or the admin disabled since the code was sent; or wrong scope).
 */
export async function completeEmailStepUp(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly adminId: UUID;
    readonly sessionId: UUID;
    readonly sessionTokenHash: Buffer;
    readonly requestId?: string;
    readonly now: Date;
  },
): Promise<{ readonly sessionId: UUID; readonly role: AdminRole }> {
  requirePublicOrSystem(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const { now } = input;
    const admin = await ctx.db.collection<EmailAdminDoc>('admin_users').findOne(
      {
        _id: input.adminId,
        status: 'active',
        role: 'masjid_admin',
        removed_at: { $exists: false },
        email_hash: { $exists: true },
      },
      session,
    );
    const passkeys = await ctx.db
      .collection<{ admin_id: UUID }>('webauthn_credentials')
      .countDocuments({ admin_id: input.adminId, revoked_at: { $exists: false } }, { ...session, limit: 1 });
    if (!admin || passkeys > 0) throw new StateError('FORBIDDEN');
    const life = SESSION_LIFETIMES[admin.role];
    const rotated = await ctx.db.collection<{ _id: UUID }>('admin_sessions').findOneAndUpdate(
      {
        _id: input.sessionId,
        admin_id: admin._id,
        revoked_at: { $exists: false },
        idle_expires_at: { $gt: now },
        absolute_expires_at: { $gt: now },
      },
      {
        $set: {
          token_hash: binary(input.sessionTokenHash),
          step_up_at: now,
          last_seen_at: now,
          idle_expires_at: new Date(now.getTime() + life.idleMs),
        },
      },
      { ...session, returnDocument: 'after' },
    );
    if (!rotated) throw new StateError('SESSION_INVALID');
    await writeAudit(
      ctx,
      {
        action: 'auth.step_up',
        targetType: 'admin',
        targetId: admin._id.toHexString(),
        meta: { method: 'email' },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: admin._id },
    );
    return { sessionId: rotated._id, role: admin.role };
  });
}

/**
 * Sets the signed-in masjid admin's sign-in address after they proved it with a code (replaces an earlier one).
 *
 * @param input.emailEnc - the address encrypted with the field key ring (`v1:` format).
 * @throws StateError EMAIL_TAKEN (on another admin's record, a removed one's too), SESSION_INVALID (the session has ended), FORBIDDEN (not a masjid
 *   admin scope / not active).
 */
export async function setSignInEmail(
  handle: DbHandle,
  scope: Scope,
  input: {
    /** The signed-in session: it must still be live when the address is written (a lock-out may have just ended it). */
    readonly sessionId: UUID;
    readonly emailHash: Buffer;
    readonly emailEnc: string;
    readonly requestId?: string;
    readonly now: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    readonly onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<void> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  await withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const live = await ctx.db
      .collection<{ _id: UUID; admin_id: UUID; revoked_at?: Date }>('admin_sessions')
      .countDocuments({ _id: input.sessionId, admin_id: scope.adminId, revoked_at: { $exists: false } }, session);
    if (live === 0) throw new StateError('SESSION_INVALID');
    const taken = await users.countDocuments(
      { email_hash: binary(input.emailHash), _id: { $ne: scope.adminId } },
      { ...session, limit: 1 },
    );
    if (taken > 0) throw new StateError('EMAIL_TAKEN');
    // A replaced address ends that login: whoever reads the old mailbox hears of it (a thief could set their own first). A
    // first address ends nothing but is a new way in, which a thief could add as well: the other phones hear of it (AN4).
    tell(emailNews(await whoToTell(ctx, { adminId: scope.adminId, now: input.now, exceptSessionId: input.sessionId })));
    const result = await users.updateOne(
      { _id: scope.adminId, status: 'active', role: 'masjid_admin', removed_at: { $exists: false } },
      {
        $set: {
          email_enc: input.emailEnc,
          email_hash: binary(input.emailHash),
          email_verified_at: input.now,
          updated_at: input.now,
        },
      },
      session,
    );
    if (result.matchedCount === 0) throw new StateError('FORBIDDEN');
    await writeAudit(
      ctx,
      {
        action: 'auth.email_set',
        targetType: 'admin',
        targetId: scope.adminId.toHexString(),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: scope.adminId },
    );
  });
}

/**
 * Removes the signed-in masjid admin's sign-in address. Refused while it is their only way in (no usable passkey).
 *
 * @returns `false` when there was no address.
 * @throws StateError LAST_SIGN_IN_METHOD, FORBIDDEN (not a masjid admin scope).
 */
export async function removeSignInEmail(
  handle: DbHandle,
  scope: Scope,
  input: {
    /** The session that asks: its phone is not told. */
    readonly sessionId?: UUID;
    readonly requestId?: string;
    readonly now: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    readonly onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<boolean> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const passkeys = await ctx.db
      .collection<{ admin_id: UUID }>('webauthn_credentials')
      .countDocuments({ admin_id: scope.adminId, revoked_at: { $exists: false } }, { ...session, limit: 1 });
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const admin = await users.findOne({ _id: scope.adminId, email_hash: { $exists: true } }, session);
    if (!admin) return false;
    if (passkeys === 0) throw new StateError('LAST_SIGN_IN_METHOD');
    tell(emailNews(await whoToTell(ctx, { adminId: scope.adminId, now: input.now, exceptSessionId: input.sessionId })));
    await users.updateOne(
      { _id: scope.adminId },
      { $unset: { email_enc: '', email_hash: '', email_verified_at: '' }, $set: { updated_at: input.now } },
      session,
    );
    await writeAudit(
      ctx,
      {
        action: 'auth.email_remove',
        targetType: 'admin',
        targetId: scope.adminId.toHexString(),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: scope.adminId },
    );
    return true;
  });
}

/**
 * Whether the signed-in admin has a sign-in address, and how many passkeys (profile screen, step-up choice).
 *
 * @throws StateError FORBIDDEN unless an admin or Super Admin scope.
 */
export async function signInMethods(
  handle: DbHandle,
  scope: Scope,
): Promise<{ readonly email: boolean; readonly emailEnc?: string; readonly passkeys: number }> {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const admin = await ctx.db
      .collection<{ _id: UUID; email_enc?: string }>('admin_users')
      .findOne({ _id: scope.adminId }, { ...session, projection: { email_enc: 1 } });
    const passkeys = await ctx.db
      .collection<{ admin_id: UUID }>('webauthn_credentials')
      .countDocuments({ admin_id: scope.adminId, revoked_at: { $exists: false } }, session);
    return admin?.email_enc ? { email: true, emailEnc: admin.email_enc, passkeys } : { email: false, passkeys };
  });
}
