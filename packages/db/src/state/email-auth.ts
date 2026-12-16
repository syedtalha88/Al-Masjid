// E-mail sign-in for masjid admins (demo plan D5, DECISIONS #199). The API proves the address with a one-time code
// (Redis, never here); these functions own the e-mail fields of `admin_users` and the sessions they open. The address
// arrives only as a peppered hash (lookup) and an encrypted value (`email_enc`, field key ring) — never in clear, never
// in an audit entry. The Super Admin never signs in this way (passkey only, 04 R4).
import { Binary, type UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { type AdminRole, insertSession } from './auth.ts';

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
 * Opens a session after a correct e-mail code (`POST /auth/email/verify`): the admin must still be an active masjid
 * admin with this address. Audits `auth.login` with `method: 'email'`.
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
        meta: { method: 'email' },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: admin._id },
    );
    return { adminId: admin._id, sessionId, role: admin.role };
  });
}

/**
 * Sets the signed-in masjid admin's sign-in address after they proved it with a code (replaces an earlier one).
 *
 * @param input.emailEnc - the address encrypted with the field key ring (`v1:` format).
 * @throws StateError EMAIL_TAKEN (another admin uses it), FORBIDDEN (not a masjid admin scope / not active).
 */
export async function setSignInEmail(
  handle: DbHandle,
  scope: Scope,
  input: { readonly emailHash: Buffer; readonly emailEnc: string; readonly requestId?: string; readonly now: Date },
): Promise<void> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  await withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const taken = await users.countDocuments(
      { email_hash: binary(input.emailHash), _id: { $ne: scope.adminId } },
      { ...session, limit: 1 },
    );
    if (taken > 0) throw new StateError('EMAIL_TAKEN');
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
  input: { readonly requestId?: string; readonly now: Date },
): Promise<boolean> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const passkeys = await ctx.db
      .collection<{ admin_id: UUID }>('webauthn_credentials')
      .countDocuments({ admin_id: scope.adminId, revoked_at: { $exists: false } }, { ...session, limit: 1 });
    const users = ctx.db.collection<EmailAdminDoc>('admin_users');
    const admin = await users.findOne({ _id: scope.adminId, email_hash: { $exists: true } }, session);
    if (!admin) return false;
    if (passkeys === 0) throw new StateError('LAST_SIGN_IN_METHOD');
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
