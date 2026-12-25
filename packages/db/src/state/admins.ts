// Admin state functions (02 §3/§5, PHASE_01 T1.3/T1.11): create an admin, add to / remove from a masjid (≤ 5 admins
// per masjid via the conditional `admin_count` increment — 02 §5 "Admin limit"), invites (one open per admin and
// purpose) and invite consumption (single use, uniform failure — 04 R3).
import { randomBytes } from 'node:crypto';

import { Binary, type ClientSession, type Db, type UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, writeAudit } from '../effects.ts';
import type { MasjidRole, Scope } from '../scope.ts';
import { newId } from '../values.ts';
import {
  closeInvites,
  deleteAlertPhones,
  holdAdmin,
  type OnAccessEnded,
  revokeAllPasskeys,
  revokeAllSessions,
  whoToTell,
  withTransactionAndTell,
} from './access.ts';
import { requireSuper } from './guards.ts';
import { closeRequestsOfRemovedAdmin } from './payment.ts';

type IdDoc = { _id: UUID } & Record<string, unknown>;

export const MAX_ADMINS_PER_MASJID = 5;
/** 02 §2 admin_invites: invites expire after 72 hours. */
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

const isDuplicateKey = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

/**
 * Creates an admin user in status `invited` with a random WebAuthn user handle (Super Admin).
 *
 * @param phoneEnc - already encrypted with `encryptField(…, 'admin_users.phone_enc')` (T1.7) — never plain text here.
 */
export async function createAdmin(
  handle: DbHandle,
  scope: Scope,
  input: { displayName: string; uiLocale: 'en' | 'hi' | 'ur' | 'te'; phoneEnc?: string; requestId?: string },
): Promise<UUID> {
  requireSuper(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const id = newId();
    const now = new Date();
    await ctx.db.collection<IdDoc>('admin_users').insertOne(
      {
        _id: id,
        display_name: input.displayName,
        role: 'masjid_admin',
        status: 'invited',
        ...(input.phoneEnc ? { phone_enc: input.phoneEnc } : {}),
        ui_locale: input.uiLocale,
        user_handle: new Binary(randomBytes(32)),
        undertaking_history: [],
        created_at: now,
        updated_at: now,
      },
      { session: ctx.session },
    );
    await writeAudit(ctx, {
      action: 'admin.create',
      targetType: 'admin',
      targetId: id.toHexString(),
      meta: { role: 'masjid_admin' },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return id;
  });
}

/**
 * Adds an admin to a masjid (Super Admin). The masjid's `admin_count` is incremented only while it is below 5, in the
 * same transaction as the membership insert, so concurrent requests can never exceed the limit.
 *
 * Only an account that is still in use: one that was anonymized or locked would take a place that nobody can fill.
 *
 * @throws StateError FORBIDDEN, ADMIN_NOT_FOUND (unknown or disabled), MASJID_NOT_FOUND, ADMIN_LIMIT_REACHED, ALREADY_MEMBER.
 */
export async function addAdminToMasjid(
  handle: DbHandle,
  scope: Scope,
  input: { masjidId: UUID; adminId: UUID; role: MasjidRole; requestId?: string },
): Promise<void> {
  const actor = requireSuper(scope);
  try {
    await withTransaction(handle, scope, async (ctx) => {
      const session = { session: ctx.session };
      // With a removal from their last masjid at the same moment, one of the two runs second and sees the other's result.
      const admin = await holdAdmin(ctx, input.adminId, new Date());
      if (!admin || admin.status === 'disabled') throw new StateError('ADMIN_NOT_FOUND');
      const masjids = ctx.db.collection<{ _id: UUID; admin_count: number; deleted_at?: Date }>('masjids');
      const counted = await masjids.updateOne(
        { _id: input.masjidId, admin_count: { $lt: MAX_ADMINS_PER_MASJID }, deleted_at: { $exists: false } },
        { $inc: { admin_count: 1 }, $set: { updated_at: new Date() } },
        session,
      );
      if (counted.matchedCount !== 1) {
        const exists = await masjids.countDocuments({ _id: input.masjidId, deleted_at: { $exists: false } }, session);
        throw new StateError(exists ? 'ADMIN_LIMIT_REACHED' : 'MASJID_NOT_FOUND');
      }
      await ctx.db.collection<IdDoc>('masjid_admins').insertOne(
        {
          _id: newId(),
          masjid_id: input.masjidId,
          admin_id: input.adminId,
          role: input.role,
          added_by: actor.adminId,
          created_at: new Date(),
        },
        session,
      );
      // Back on a masjid: no longer "removed" (02 §6 — the one-year anonymization clock stops).
      await ctx.db
        .collection<{ _id: UUID; removed_at?: Date; deletion_requested_at?: Date }>('admin_users')
        .updateOne(
          { _id: input.adminId, removed_at: { $exists: true } },
          { $unset: { removed_at: '', deletion_requested_at: '' } },
          session,
        );
      await writeAudit(ctx, {
        action: 'admin.add_to_masjid',
        masjidId: input.masjidId,
        targetType: 'admin',
        targetId: input.adminId.toHexString(),
        meta: { role: input.role },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      });
    });
  } catch (error) {
    // A duplicate membership aborts the transaction (its count increment with it).
    if (isDuplicateKey(error)) throw new StateError('ALREADY_MEMBER');
    throw error;
  }
}

/**
 * Whether at least one of these admins can log in: an active account (an invited one never logged in) with a passkey or a
 * sign-in address. After "Remove all logins" there is neither, though the account stays active.
 *
 * @param filter - what else the account needs.
 */
export async function someoneCanLogIn(
  db: Db,
  adminIds: readonly UUID[],
  options: { readonly session?: ClientSession } = {},
  filter: { readonly undertaking_version?: string } = {},
): Promise<boolean> {
  const active = await db
    .collection<{ _id: UUID; status: string; email_hash?: unknown; undertaking_version?: string }>('admin_users')
    .find({ ...filter, _id: { $in: [...adminIds] }, status: 'active' }, { ...options, projection: { email_hash: 1 } })
    .toArray();
  if (active.some((admin) => admin.email_hash !== undefined)) return true;
  const passkeys = await db
    .collection<{ admin_id: UUID; revoked_at?: Date }>('webauthn_credentials')
    .countDocuments(
      { admin_id: { $in: active.map((admin) => admin._id) }, revoked_at: { $exists: false } },
      { ...options, limit: 1 },
    );
  return passkeys > 0;
}

/**
 * Whether the masjid would be left without an owner if this admin went: no other owner who can log in
 * ({@link someoneCanLogIn}). Always `false` for an editor and for a deleted masjid.
 */
export async function isOnlyOwner(
  db: Db,
  input: { readonly masjidId: UUID; readonly adminId: UUID },
  session?: ClientSession,
): Promise<boolean> {
  const options = session ? { session } : {};
  const owners = await db
    .collection<{ masjid_id: UUID; admin_id: UUID; role: string }>('masjid_admins')
    .find({ masjid_id: input.masjidId, role: 'owner' }, options)
    .toArray();
  if (!owners.some((owner) => owner.admin_id.equals(input.adminId))) return false;
  const others = owners.map((owner) => owner.admin_id).filter((id) => !id.equals(input.adminId));
  if (await someoneCanLogIn(db, others, options)) return false;
  const masjid = await db
    .collection<{ _id: UUID; deleted_at?: Date }>('masjids')
    .countDocuments({ _id: input.masjidId, deleted_at: { $exists: false } }, { ...options, limit: 1 });
  return masjid > 0;
}

/**
 * Removes an admin from a masjid (Super Admin, ★ step-up): deletes the membership, decrements `admin_count` and closes
 * the admin's open UPI change request for that masjid (DECISIONS #161). From their last masjid they are out altogether:
 * sessions, alert phones and open login links end too (DECISIONS #232). Their passkeys stay, without any rights, so that
 * adding them back needs no new link; e-mail and Google logins already refuse a removed admin.
 *
 * An admin who asked for the deletion of their account is not taken out of a masjid that would then have no owner: the
 * ownership is handed over first (05 §4, DECISIONS #249). Shutting somebody out at once is `revokeAdminPasskeys`. With their
 * last masjid their passkeys end too: the account they wanted gone has no login left. The sign-in address stays on the record
 * like the name and phone (it logs nobody in while they are removed).
 *
 * @param input.deletionRequested - the caller removes them because of their deletion request, as the list showed it: refused when
 *   they took it back meanwhile.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, DELETION_REQUEST_WITHDRAWN, LAST_OWNER, NOT_MEMBER.
 */
export async function removeAdminFromMasjid(
  handle: DbHandle,
  scope: Scope,
  input: {
    masjidId: UUID;
    adminId: UUID;
    deletionRequested?: boolean;
    requestId?: string;
    now?: Date;
    /** Told after the commit whom to tell (their phones and address from before the change). */
    onAccessEnded?: OnAccessEnded | undefined;
  },
): Promise<void> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  await withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    const target = { targetType: 'admin', targetId: input.adminId.toHexString(), ...requestId };
    // Two removals at once: the second one counts after the first, so the last masjid is never missed.
    await holdAdmin(ctx, input.adminId, now);
    // Two owners taken out at once can't both pass: each removal writes the masjid below, so one runs again after the other.
    const asked = await ctx.db
      .collection<{ _id: UUID; deletion_requested_at?: Date }>('admin_users')
      .countDocuments({ _id: input.adminId, deletion_requested_at: { $exists: true } }, { ...session, limit: 1 });
    if (input.deletionRequested && asked === 0) throw new StateError('DELETION_REQUEST_WITHDRAWN');
    if (asked > 0 && (await isOnlyOwner(ctx.db, input, ctx.session))) throw new StateError('LAST_OWNER');
    const removed = await ctx.db
      .collection<{ masjid_id: UUID; admin_id: UUID }>('masjid_admins')
      .deleteOne({ masjid_id: input.masjidId, admin_id: input.adminId }, session);
    if (removed.deletedCount !== 1) throw new StateError('NOT_MEMBER');
    await ctx.db
      .collection<{ _id: UUID; admin_count: number }>('masjids')
      .updateOne({ _id: input.masjidId }, { $inc: { admin_count: -1 }, $set: { updated_at: new Date() } }, session);
    // Their last masjid: the admin counts as removed from now (02 §6 — anonymized a year later unless added back).
    if ((await ctx.db.collection('masjid_admins').countDocuments({ admin_id: input.adminId }, session)) === 0) {
      await ctx.db
        .collection<{ _id: UUID; role: string; removed_at?: Date }>('admin_users')
        .updateOne({ _id: input.adminId, role: 'masjid_admin' }, { $set: { removed_at: now } }, session);
      const end = { adminId: input.adminId, reason: 'removed_from_masjid', now, ...requestId } as const;
      tell(await whoToTell(ctx, { adminId: input.adminId, now }));
      const count = await revokeAllSessions(ctx, input.adminId, end.reason, now);
      await deleteAlertPhones(ctx, input.adminId);
      await closeInvites(ctx, end);
      if (asked > 0 && (await revokeAllPasskeys(ctx, input.adminId, now)) > 0)
        await writeAudit(ctx, { action: 'credential.revoke', ...target, meta: { reason: end.reason } });
      if (count > 0)
        await writeAudit(ctx, { action: 'session.revoke', ...target, meta: { reason: end.reason, count } });
    }
    // Review L3 (#161): their open UPI request for this masjid closes with them.
    await closeRequestsOfRemovedAdmin(ctx, {
      adminId: input.adminId,
      masjidId: input.masjidId,
      requestId: input.requestId,
      now,
    });
    await writeAudit(ctx, { action: 'admin.remove_from_masjid', masjidId: input.masjidId, ...target });
  });
}

/**
 * Changes what an admin may do in a masjid they already belong to (Super Admin, ★ step-up; DECISIONS #253, F119). Their
 * account, logins, alert phones and an unused login link stay as they are. The session reads the role on every request, so the
 * new one applies to their next one. The role they already have: nothing changes, nothing is audited.
 *
 * - The masjid never loses its last owner this way: somebody else must be owner and able to log in ({@link isOnlyOwner}).
 * - Who stops being an owner may not change the UPI details any more: their open request for this masjid closes, as in a removal
 *   (DECISIONS #161).
 *
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, NOT_MEMBER (also an unknown admin), MASJID_NOT_FOUND (also a deleted one),
 *   LAST_OWNER.
 */
export async function changeMasjidRole(
  handle: DbHandle,
  scope: Scope,
  input: { masjidId: UUID; adminId: UUID; role: MasjidRole; requestId?: string; now?: Date },
): Promise<void> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  await withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    // Two changes for one person, or a change and a removal, run one after the other.
    await holdAdmin(ctx, input.adminId, now);
    // And two owners of one masjid can't both step down: a removal writes the masjid too. Always a changed value, as in
    // `holdAdmin`: writing the same time again would not count as a write.
    const masjid = await ctx.db
      .collection<{ _id: UUID; updated_at: Date; deleted_at?: Date }>('masjids')
      .updateOne(
        { _id: input.masjidId, deleted_at: { $exists: false } },
        [{ $set: { updated_at: { $cond: [{ $eq: ['$updated_at', now] }, { $add: ['$updated_at', 1] }, now] } } }],
        session,
      );
    if (masjid.matchedCount !== 1) throw new StateError('MASJID_NOT_FOUND');
    const memberships = ctx.db.collection<{ _id: UUID; masjid_id: UUID; admin_id: UUID; role: MasjidRole }>(
      'masjid_admins',
    );
    const before = await memberships.findOne({ masjid_id: input.masjidId, admin_id: input.adminId }, session);
    if (!before) throw new StateError('NOT_MEMBER');
    if (before.role === input.role) return;
    if (await isOnlyOwner(ctx.db, input, ctx.session)) throw new StateError('LAST_OWNER');
    await memberships.updateOne({ _id: before._id }, { $set: { role: input.role } }, session);
    if (before.role === 'owner') {
      await closeRequestsOfRemovedAdmin(ctx, {
        adminId: input.adminId,
        masjidId: input.masjidId,
        requestId: input.requestId,
        now,
      });
    }
    await writeAudit(ctx, {
      action: 'admin.change_role',
      masjidId: input.masjidId,
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      meta: { from: before.role, to: input.role },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
}

export type InvitePurpose = 'register' | 'add_device' | 'recovery';

/**
 * Creates an invite for a masjid admin (Super Admin) and closes the admin's previous open invite for the same purpose in
 * the same transaction (02 §2: one open invite per admin and purpose; the partial unique index backs it). A `recovery`
 * invite closes the open ones of every purpose: after it only the new link works (DECISIONS #232).
 *
 * Never for a Super Admin, the caller included: with a stolen session it would be a way into another Super Admin's account.
 * They add a phone themselves (`createAddDeviceInvite`); a lost account is replaced on the server (bootstrap).
 *
 * Nor for somebody who was removed from their last masjid: they are added to a masjid first (`addAdminToMasjid`).
 *
 * A ★ action (03 §5 `POST /admins/:id/invites`): the step-up is checked here too, not only by the route (02 §3
 * defence in depth — security review L4).
 *
 * @param tokenHash - `hashToken(token, pepper)` (T1.7); the token itself never reaches the database.
 * @returns when the invite expires.
 * @throws StateError FORBIDDEN (not super, or the target is a Super Admin), STEP_UP_REQUIRED, INVALID_TOKEN_HASH,
 *   ADMIN_NOT_FOUND, NOT_MEMBER (removed from their last masjid).
 */
export async function createInvite(
  handle: DbHandle,
  scope: Scope,
  input: { adminId: UUID; purpose: InvitePurpose; tokenHash: Buffer; requestId?: string; now?: Date },
): Promise<Date> {
  const actor = requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  if (input.tokenHash.length !== 32) throw new StateError('INVALID_TOKEN_HASH');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const admin = await holdAdmin(ctx, input.adminId, now);
    if (!admin) throw new StateError('ADMIN_NOT_FOUND');
    if (admin.role !== 'masjid_admin') throw new StateError('FORBIDDEN');
    if (admin.removed) throw new StateError('NOT_MEMBER');
    const invites = ctx.db.collection<IdDoc>('admin_invites');
    if (input.purpose === 'recovery') {
      await closeInvites(ctx, { adminId: input.adminId, reason: 'recovery', requestId: input.requestId, now });
    } else {
      // Superseded by the new link of the same purpose (the `admin.invite` entry below says so).
      await invites.updateMany(
        { admin_id: input.adminId, purpose: input.purpose, open: true },
        { $set: { open: false } },
        session,
      );
    }
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
    await invites.insertOne(
      {
        _id: newId(),
        admin_id: input.adminId,
        purpose: input.purpose,
        token_hash: new Binary(input.tokenHash),
        expires_at: expiresAt,
        open: true,
        created_by: actor.adminId,
        created_at: now,
      },
      session,
    );
    await writeAudit(ctx, {
      action: 'admin.invite',
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      meta: { purpose: input.purpose },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return expiresAt;
  });
}

/**
 * Consumes an invite exactly once (02 §3 `consumeInvite`): open, unused and unexpired, matched by its token hash.
 * Called while registering a passkey, before the invitee has a session (public scope) — the audit names the invitee.
 *
 * @returns the invited admin and the invite's purpose.
 * @throws StateError INVITE_INVALID for every failure (unknown, used, superseded, expired — 04 R3 uniform answers).
 */
export async function consumeInvite(
  handle: DbHandle,
  scope: Scope,
  input: { tokenHash: Buffer; requestId?: string; now?: Date },
): Promise<{ adminId: UUID; purpose: InvitePurpose }> {
  if (scope.kind !== 'public' && scope.kind !== 'system') throw new StateError('FORBIDDEN');
  return withTransaction(handle, scope, async (ctx) => {
    const now = input.now ?? new Date();
    const invite = await ctx.db
      .collection<{ _id: UUID; admin_id: UUID; purpose: InvitePurpose; token_hash: Binary; open: boolean }>(
        'admin_invites',
      )
      .findOneAndUpdate(
        { token_hash: new Binary(input.tokenHash), open: true, used_at: { $exists: false }, expires_at: { $gt: now } },
        { $set: { used_at: now, open: false } },
        { session: ctx.session, returnDocument: 'after' },
      );
    if (!invite) throw new StateError('INVITE_INVALID');
    await writeAudit(
      ctx,
      {
        action: 'invite.consume',
        targetType: 'admin',
        targetId: invite.admin_id.toHexString(),
        meta: { purpose: invite.purpose },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      { type: 'admin', id: invite.admin_id },
    );
    return { adminId: invite.admin_id, purpose: invite.purpose };
  });
}

/**
 * ★ Creates a masjid admin, adds them to the masjid and opens their `register` invite — ONE transaction, so a refused
 * addition (limit, unknown masjid) leaves no orphan admin behind (C2 "create admin" → `POST /api/super/admins`).
 *
 * @param phoneEnc - already encrypted (`encryptField`, T1.7).
 * @param inviteTokenHash - `hashToken(token, pepper)`; the token is returned to the Super Admin inside the link.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, MASJID_NOT_FOUND, ADMIN_LIMIT_REACHED, INVALID_TOKEN_HASH.
 */
export async function createAdminForMasjid(
  handle: DbHandle,
  scope: Scope,
  input: {
    displayName: string;
    uiLocale: 'en' | 'hi' | 'ur' | 'te';
    phoneEnc?: string;
    masjidId: UUID;
    role: MasjidRole;
    inviteTokenHash: Buffer;
    requestId?: string;
    now?: Date;
  },
): Promise<{ adminId: UUID; expiresAt: Date }> {
  const actor = requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  if (input.inviteTokenHash.length !== 32) throw new StateError('INVALID_TOKEN_HASH');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const masjids = ctx.db.collection<{ _id: UUID; admin_count: number; deleted_at?: Date }>('masjids');
    const counted = await masjids.updateOne(
      { _id: input.masjidId, admin_count: { $lt: MAX_ADMINS_PER_MASJID }, deleted_at: { $exists: false } },
      { $inc: { admin_count: 1 }, $set: { updated_at: now } },
      session,
    );
    if (counted.matchedCount !== 1) {
      const exists = await masjids.countDocuments({ _id: input.masjidId, deleted_at: { $exists: false } }, session);
      throw new StateError(exists ? 'ADMIN_LIMIT_REACHED' : 'MASJID_NOT_FOUND');
    }
    const adminId = newId();
    await ctx.db.collection<IdDoc>('admin_users').insertOne(
      {
        _id: adminId,
        display_name: input.displayName,
        role: 'masjid_admin',
        status: 'invited',
        ...(input.phoneEnc ? { phone_enc: input.phoneEnc } : {}),
        ui_locale: input.uiLocale,
        user_handle: new Binary(randomBytes(32)),
        undertaking_history: [],
        created_at: now,
        updated_at: now,
      },
      session,
    );
    await ctx.db.collection<IdDoc>('masjid_admins').insertOne(
      {
        _id: newId(),
        masjid_id: input.masjidId,
        admin_id: adminId,
        role: input.role,
        added_by: actor.adminId,
        created_at: now,
      },
      session,
    );
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
    await ctx.db.collection<IdDoc>('admin_invites').insertOne(
      {
        _id: newId(),
        admin_id: adminId,
        purpose: 'register',
        token_hash: new Binary(input.inviteTokenHash),
        expires_at: expiresAt,
        open: true,
        created_by: actor.adminId,
        created_at: now,
      },
      session,
    );
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    const target = { targetType: 'admin', targetId: adminId.toHexString(), ...requestId };
    await writeAudit(ctx, { action: 'admin.create', ...target, meta: { role: 'masjid_admin' } });
    await writeAudit(ctx, {
      action: 'admin.add_to_masjid',
      masjidId: input.masjidId,
      ...target,
      meta: { role: input.role },
    });
    await writeAudit(ctx, { action: 'admin.invite', ...target, meta: { purpose: 'register' } });
    return { adminId, expiresAt };
  });
}
