// "My data" and "Request account deletion" of a signed-in admin (05 §4, DECISIONS #249). A request deletes nothing: it is a
// note on the admin's own record that the Super Admin works off with the functions that exist already
// (`removeAdminFromMasjid`), and the yearly anonymization of removed admins (02 §6) follows from there.
import type { UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { holdAdmin } from './access.ts';
import { requireSteppedUpSession } from './auth.ts';

interface AccountDoc {
  _id: UUID;
  display_name: string;
  role: 'super_admin' | 'masjid_admin';
  status: 'invited' | 'active' | 'disabled';
  ui_locale: 'en' | 'hi' | 'ur' | 'te';
  phone_enc?: string;
  email_enc?: string;
  undertaking_history: { version: string; accepted_at: Date }[];
  created_at: Date;
  last_login_at?: Date;
  removed_at?: Date;
  deletion_requested_at?: Date;
  updated_at: Date;
}
interface MembershipDoc {
  masjid_id: UUID;
  admin_id: UUID;
  role: 'owner' | 'editor';
  created_at: Date;
}

/** What is stored about an admin, for that admin only. Phone and e-mail are still encrypted: the API decrypts them. */
export interface OwnAccount {
  readonly displayName: string;
  readonly role: 'super_admin' | 'masjid_admin';
  readonly uiLocale: 'en' | 'hi' | 'ur' | 'te';
  readonly phoneEnc: string | undefined;
  readonly emailEnc: string | undefined;
  readonly createdAt: Date;
  readonly lastLoginAt: Date | undefined;
  /** Their masjids, longest membership first. */
  readonly masjids: readonly {
    readonly id: UUID;
    readonly name: string;
    readonly role: 'owner' | 'editor';
    readonly since: Date;
  }[];
  /** Every accepted version of the undertaking, newest first. */
  readonly undertakings: readonly { readonly version: string; readonly acceptedAt: Date }[];
  readonly deletionRequestedAt: Date | undefined;
  /** Taken out of their last masjid: the record is anonymized a year after this (02 §6), with or without a request. */
  readonly removedAt: Date | undefined;
}

/**
 * The signed-in admin's own record (`GET /auth/my-data`): always the scope's admin, no id is taken from the caller. Sessions
 * and passkeys come from `listSessions` and `listPasskeys`.
 *
 * @throws StateError FORBIDDEN (not an admin/super scope, or the account is gone).
 */
export async function readOwnAccount(handle: DbHandle, scope: Scope): Promise<OwnAccount> {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const admin = await db.collection<AccountDoc>('admin_users').findOne(
    { _id: scope.adminId },
    {
      projection: {
        display_name: 1,
        role: 1,
        ui_locale: 1,
        phone_enc: 1,
        email_enc: 1,
        undertaking_history: 1,
        created_at: 1,
        last_login_at: 1,
        removed_at: 1,
        deletion_requested_at: 1,
      },
    },
  );
  if (!admin) throw new StateError('FORBIDDEN');
  const memberships = await db
    .collection<MembershipDoc>('masjid_admins')
    .find({ admin_id: scope.adminId }, { sort: { created_at: 1 } })
    .toArray();
  const masjids = await db
    .collection<{ _id: UUID; name: string }>('masjids')
    .find({ _id: { $in: memberships.map((m) => m.masjid_id) } }, { projection: { name: 1 } })
    .toArray();
  const names = new Map(masjids.map((m) => [m._id.toHexString(), m.name]));
  return {
    displayName: admin.display_name,
    role: admin.role,
    uiLocale: admin.ui_locale,
    phoneEnc: admin.phone_enc,
    emailEnc: admin.email_enc,
    createdAt: admin.created_at,
    lastLoginAt: admin.last_login_at,
    masjids: memberships.flatMap((m) => {
      const name = names.get(m.masjid_id.toHexString());
      return name === undefined ? [] : [{ id: m.masjid_id, name, role: m.role, since: m.created_at }];
    }),
    undertakings: admin.undertaking_history
      .map((entry) => ({ version: entry.version, acceptedAt: entry.accepted_at }))
      .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime()),
    deletionRequestedAt: admin.deletion_requested_at,
    removedAt: admin.removed_at,
  };
}

/**
 * A masjid admin asks for the deletion of their own account (05 §4). Nothing is deleted and nobody is logged out: the request
 * waits for the Super Admin. Needs a fresh step-up on the calling session (checked against the session document). Asking
 * again keeps the first date. Audited `admin.deletion_request`.
 *
 * @returns when it was asked for, and whether this call was the first one.
 * @throws StateError FORBIDDEN (not a masjid admin, or no longer active), INVALID_TRANSITION (already removed from their last
 *   masjid: there is no task left, the record goes by itself), STEP_UP_REQUIRED.
 */
export async function requestAccountDeletion(
  handle: DbHandle,
  scope: Scope,
  input: { sessionId: UUID; requestId?: string; now?: Date },
): Promise<{ readonly requestedAt: Date; readonly first: boolean }> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  const { adminId } = scope;
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const admin = await holdAdmin(ctx, adminId, now);
    if (admin?.role !== 'masjid_admin' || admin.status !== 'active') throw new StateError('FORBIDDEN');
    // Held above, so a removal at the same moment runs before or after this, never beside it.
    const users = ctx.db.collection<AccountDoc>('admin_users');
    const current = await users.findOne(
      { _id: adminId },
      { ...session, projection: { deletion_requested_at: 1, removed_at: 1 } },
    );
    if (current?.removed_at) throw new StateError('INVALID_TRANSITION');
    await requireSteppedUpSession(ctx, adminId, input.sessionId, now);
    if (current?.deletion_requested_at) return { requestedAt: current.deletion_requested_at, first: false };
    await users.updateOne({ _id: adminId }, { $set: { deletion_requested_at: now } }, session);
    await writeAudit(ctx, {
      action: 'admin.deletion_request',
      targetType: 'admin',
      targetId: adminId.toHexString(),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return { requestedAt: now, first: true };
  });
}

/**
 * The masjid admin takes their request back and keeps the account. No step-up: it only undoes the request. Audited
 * `admin.deletion_cancel`.
 *
 * @returns whether there was a request.
 * @throws StateError FORBIDDEN (not a masjid admin scope), INVALID_TRANSITION (the removal is done: it can't be undone here, and
 *   saying "your account stays" would be wrong).
 */
export async function cancelAccountDeletion(
  handle: DbHandle,
  scope: Scope,
  input: { requestId?: string; now?: Date } = {},
): Promise<boolean> {
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  const { adminId } = scope;
  return withTransaction(handle, scope, async (ctx) => {
    const users = ctx.db.collection<AccountDoc>('admin_users');
    const removed = await users.countDocuments(
      { _id: adminId, removed_at: { $exists: true } },
      { session: ctx.session, limit: 1 },
    );
    if (removed > 0) throw new StateError('INVALID_TRANSITION');
    const { modifiedCount } = await users.updateOne(
      {
        _id: adminId,
        role: 'masjid_admin',
        status: 'active',
        removed_at: { $exists: false },
        deletion_requested_at: { $exists: true },
      },
      { $unset: { deletion_requested_at: '' }, $set: { updated_at: input.now ?? new Date() } },
      { session: ctx.session },
    );
    if (modifiedCount === 0) return false;
    await writeAudit(ctx, {
      action: 'admin.deletion_cancel',
      targetType: 'admin',
      targetId: adminId.toHexString(),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return true;
  });
}
