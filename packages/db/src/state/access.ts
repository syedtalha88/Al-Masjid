// Ending an admin's access (04 §3 / §4, DECISIONS #232): the one place that knows every way in. Lock-outs are built from these
// parts, so a new way in is added here once and every lock-out closes it. All run inside the caller's transaction; none is
// exported from the package.
import type { UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { sessionCarriesAlerts } from './admin-push.ts';
import type { InvitePurpose } from './admins.ts';
import { closeRequestsOfRemovedAdmin } from './payment.ts';

type Actor = { readonly type: 'admin'; readonly id: UUID } | { readonly type: 'system' };

/** Why access ended — in the audit entries and, for sessions, `admin_sessions.revoked_reason`. */
export type EndReason =
  | 'revoked_by_super_admin'
  | 'revoked_by_admin'
  | 'recovery'
  | 'removed_from_masjid'
  | 'locked_by_super_admin'
  | 'credential_revoked';

interface EndInput {
  readonly adminId: UUID;
  readonly now: Date;
  readonly requestId?: string | undefined;
  /** The audit actor (default: the scope's). */
  readonly actor?: Actor;
}

/**
 * Whom to tell that a login or phone of theirs was ended, read BEFORE it is ended: afterwards their alert phones are deleted
 * and their address may be gone (review of #232, AM2). Holds push keys and an encrypted address: pass it on, never log it.
 */
export interface AccessEnded {
  /**
   * What happened: a phone (AP3) or a first e-mail login (AN4) was added, which is a new way in and ends nothing; the e-mail login was
   * replaced or removed, an own passkey removed, or phones only logged out. Absent: any lock-out, or a used recovery link.
   */
  readonly news?: 'phone_added' | 'email_added' | 'email_ended' | 'passkey_removed' | 'logged_out';
  readonly role: 'super_admin' | 'masjid_admin';
  readonly displayName: string;
  readonly uiLocale: 'en' | 'hi' | 'ur' | 'te';
  /** The sign-in address on file before the change (`admin_users.email_enc`); a Super Admin has none. */
  readonly emailEnc?: string;
  /** The phones that would have had an alert until now (their session was still good for it — F65). */
  readonly phones: readonly { readonly endpoint: string; readonly p256dh: string; readonly auth: string }[];
}
/** Called once, after the change is committed, never for a refused or rolled-back one. */
export type OnAccessEnded = (ended: AccessEnded) => void;

/**
 * Reads whom to tell (see {@link AccessEnded}). Call it before ending anything.
 *
 * @param input.exceptSessionId - the session that asked for the change: the phone in hand needs no message.
 * @param input.onlySessionId - only the phone of this session (one device logged out).
 * @returns `null` when there is no such admin.
 */
export async function whoToTell(
  ctx: TxContext,
  input: {
    readonly adminId: UUID;
    readonly now: Date;
    readonly exceptSessionId?: UUID | undefined;
    readonly onlySessionId?: UUID | undefined;
  },
): Promise<AccessEnded | null> {
  const session = { session: ctx.session };
  const admin = await ctx.db
    .collection<{
      _id: UUID;
      role: AccessEnded['role'];
      display_name: string;
      ui_locale: AccessEnded['uiLocale'];
      email_enc?: string;
    }>('admin_users')
    .findOne(
      { _id: input.adminId },
      { ...session, projection: { role: 1, display_name: 1, ui_locale: 1, email_enc: 1 } },
    );
  if (!admin) return null;
  const subscriptions = await ctx.db
    .collection<{ admin_id: UUID; session_id?: UUID; endpoint: string; p256dh: string; auth: string }>(
      'admin_push_subscriptions',
    )
    .find({ admin_id: input.adminId, session_id: { $exists: true } }, session)
    .toArray();
  const sessions = await ctx.db
    .collection<{
      _id: UUID;
      admin_id: UUID;
      last_seen_at: Date;
      idle_expires_at: Date;
      absolute_expires_at: Date;
      revoked_at?: Date;
    }>('admin_sessions')
    .find({ admin_id: input.adminId, revoked_at: { $exists: false } }, { ...session, projection: { token_hash: 0 } })
    .toArray();
  const told = new Set(
    sessions
      .filter(
        (s) =>
          sessionCarriesAlerts(s, admin.role, input.now) &&
          !input.exceptSessionId?.equals(s._id) &&
          (!input.onlySessionId || input.onlySessionId.equals(s._id)),
      )
      .map((s) => s._id.toHexString()),
  );
  return {
    role: admin.role,
    displayName: admin.display_name,
    uiLocale: admin.ui_locale,
    ...(admin.email_enc ? { emailEnc: admin.email_enc } : {}),
    phones: subscriptions
      .filter((row) => row.session_id && told.has(row.session_id.toHexString()))
      .map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth })),
  };
}

/**
 * `withTransaction` for a change that ends somebody's access: what `fn` hands to `tell` goes to `onAccessEnded` once, after
 * the commit — of the attempt that committed, not of a retried one.
 */
export async function withTransactionAndTell<T>(
  handle: DbHandle,
  scope: Scope,
  onAccessEnded: OnAccessEnded | undefined,
  fn: (ctx: TxContext, tell: (ended: AccessEnded | null) => void) => Promise<T>,
): Promise<T> {
  const last: { ended: AccessEnded | null } = { ended: null };
  const result = await withTransaction(handle, scope, (ctx) => {
    last.ended = null;
    return fn(ctx, (value) => {
      last.ended = value;
    });
  });
  if (last.ended) onAccessEnded?.(last.ended);
  return result;
}

const audit = (input: EndInput) => ({
  targetType: 'admin',
  targetId: input.adminId.toHexString(),
  ...(input.requestId ? { requestId: input.requestId } : {}),
});

/**
 * Makes every change of one admin's ways in run one after the other: it writes the admin document, so of two concurrent
 * transactions one is retried and then sees the other's result. Without it a login link created in the same moment as a
 * lock-out would survive it (each transaction reads its own snapshot), and two passkeys removed at once could leave none.
 *
 * @returns the admin's role, status and whether they are removed, or `null` when there is no such admin.
 */
export async function holdAdmin(
  ctx: TxContext,
  adminId: UUID,
  now: Date,
): Promise<{
  readonly role: 'super_admin' | 'masjid_admin';
  readonly status: 'invited' | 'active' | 'disabled';
  /** Can log in with an e-mail code or Google (a masjid admin on a masjid, with a proved address). */
  readonly emailSignIn: boolean;
  /** Taken out of their last masjid and not added to one since: no new way in is opened for them. */
  readonly removed: boolean;
  readonly uiLocale: AccessEnded['uiLocale'];
} | null> {
  const admin = await ctx.db
    .collection<{
      _id: UUID;
      role: 'super_admin' | 'masjid_admin';
      status: 'invited' | 'active' | 'disabled';
      ui_locale: AccessEnded['uiLocale'];
      email_hash?: unknown;
      removed_at?: Date;
      updated_at: Date;
    }>('admin_users')
    .findOneAndUpdate(
      { _id: adminId },
      // Always a changed value: MongoDB does not count writing the same time again as a write, and then nobody waits.
      [
        {
          $set: {
            updated_at: { $cond: [{ $eq: ['$updated_at', now] }, { $add: ['$updated_at', 1] }, now] },
          },
        },
      ],
      {
        session: ctx.session,
        returnDocument: 'after',
        projection: { role: 1, status: 1, ui_locale: 1, email_hash: 1, removed_at: 1 },
      },
    );
  if (!admin) return null;
  const removed = admin.removed_at !== undefined;
  return {
    role: admin.role,
    status: admin.status,
    removed,
    uiLocale: admin.ui_locale,
    emailSignIn: admin.role === 'masjid_admin' && admin.email_hash !== undefined && !removed,
  };
}

/**
 * Closes the admin's open login links (all purposes, or only `purposes`), audited `invite.close` with the count when there
 * were any.
 *
 * @returns how many were closed.
 */
export async function closeInvites(
  ctx: TxContext,
  input: EndInput & { readonly reason: EndReason; readonly purposes?: readonly InvitePurpose[] },
): Promise<number> {
  const { modifiedCount } = await ctx.db
    .collection<{ admin_id: UUID; purpose: InvitePurpose; open: boolean }>('admin_invites')
    .updateMany(
      { admin_id: input.adminId, open: true, ...(input.purposes ? { purpose: { $in: [...input.purposes] } } : {}) },
      { $set: { open: false } },
      { session: ctx.session },
    );
  if (modifiedCount > 0) {
    await writeAudit(
      ctx,
      { action: 'invite.close', ...audit(input), meta: { reason: input.reason, count: modifiedCount } },
      input.actor,
    );
  }
  return modifiedCount;
}

/**
 * Revokes the admin's live sessions — all, or all but `exceptSessionId`.
 *
 * @returns how many sessions were revoked.
 */
export async function revokeAllSessions(
  ctx: TxContext,
  adminId: UUID,
  reason: string,
  now: Date,
  exceptSessionId?: UUID,
): Promise<number> {
  const { modifiedCount } = await ctx.db
    .collection<{ _id: UUID; admin_id: UUID; revoked_at?: Date; revoked_reason?: string }>('admin_sessions')
    .updateMany(
      {
        admin_id: adminId,
        revoked_at: { $exists: false },
        ...(exceptSessionId ? { _id: { $ne: exceptSessionId } } : {}),
      },
      { $set: { revoked_at: now, revoked_reason: reason } },
      { session: ctx.session },
    );
  return modifiedCount;
}

/** Deletes the admin's alert subscriptions — all, or all but the ones saved in `exceptSessionId`. */
export async function deleteAlertPhones(ctx: TxContext, adminId: UUID, exceptSessionId?: UUID): Promise<void> {
  await ctx.db
    .collection<{ admin_id: UUID; session_id?: UUID }>('admin_push_subscriptions')
    .deleteMany(
      { admin_id: adminId, ...(exceptSessionId ? { session_id: { $ne: exceptSessionId } } : {}) },
      { session: ctx.session },
    );
}

/**
 * Drops the admin's sign-in e-mail — e-mail codes and Google (both find the admin by `email_hash`) stop working until a
 * new address is proved, also a code already mailed. A compromised phone usually means a compromised mailbox too, and an
 * e-mail login must not undo the lock-out (security review D7 H1). Used by everything that takes a phone's login away:
 * the Super Admin's lock-outs, recovery, a removed or possibly copied passkey ({@link dropSpareSignInEmail}). Not by "Log out all
 * devices" (every login stays) and not by removal from the last masjid (e-mail logins refuse a removed admin). Audited
 * `auth.email_remove` with `reason` when there was one.
 *
 * @returns whether there was an address.
 */
export async function dropSignInEmail(
  ctx: TxContext,
  input: EndInput & { readonly reason: EndReason },
): Promise<boolean> {
  const { modifiedCount } = await ctx.db
    .collection<{ _id: UUID; email_hash?: unknown }>('admin_users')
    .updateOne(
      { _id: input.adminId, email_hash: { $exists: true } },
      { $unset: { email_enc: '', email_hash: '', email_verified_at: '' }, $set: { updated_at: input.now } },
      { session: ctx.session },
    );
  if (modifiedCount === 0) return false;
  await writeAudit(ctx, { action: 'auth.email_remove', ...audit(input), meta: { reason: input.reason } }, input.actor);
  return true;
}

/**
 * After one passkey was revoked: {@link dropSignInEmail}, because the phone that held it is often signed in to that mailbox
 * too. It stays, and they are told so,
 * - when no other passkey is left: then the address is the admin's only way in;
 * - when it was the passkey of the phone in hand (`phoneInHand`): nobody's lost phone, and this phone is logged out with it. The
 *   passkeys that are left may be on phones long gone, which the server can't know, so ending the address too could lock
 *   the admin out (review of #232, AN3).
 *
 * @returns what became of the e-mail login (`none`: there was no address).
 */
export async function dropSpareSignInEmail(
  ctx: TxContext,
  input: EndInput & { readonly reason: EndReason; readonly emailSignIn: boolean; readonly phoneInHand?: boolean },
): Promise<'none' | 'removed' | 'kept'> {
  if (input.phoneInHand === true && input.emailSignIn) return 'kept';
  const passkeys = await ctx.db
    .collection<{ admin_id: UUID; revoked_at?: Date }>('webauthn_credentials')
    .countDocuments({ admin_id: input.adminId, revoked_at: { $exists: false } }, { session: ctx.session, limit: 1 });
  if (passkeys === 0 && input.emailSignIn) return 'kept';
  return (await dropSignInEmail(ctx, input)) ? 'removed' : 'none';
}

/**
 * Ends everything the admin's phones can do now: sessions (a step-up lives in its session, so it ends too), alert
 * subscriptions, open UPI change requests (#161), the sign-in e-mail and every open login link. Passkeys stay —
 * {@link endAllAccess} revokes them as well. A half-finished passkey registration, invite e-mail code or Google flow
 * needs its open link, so it fails with it.
 *
 * @param sessionReason - `revoked_reason` of the sessions when it differs from `reason`.
 * @returns how many sessions were revoked.
 */
export async function endSessionsAndLinks(
  ctx: TxContext,
  input: EndInput & { readonly reason: EndReason; readonly sessionReason?: EndReason },
): Promise<number> {
  const sessions = await revokeAllSessions(ctx, input.adminId, input.sessionReason ?? input.reason, input.now);
  await deleteAlertPhones(ctx, input.adminId);
  await closeRequestsOfRemovedAdmin(ctx, {
    adminId: input.adminId,
    requestId: input.requestId,
    now: input.now,
  });
  await dropSignInEmail(ctx, input);
  await closeInvites(ctx, input);
  return sessions;
}

/**
 * Revokes every passkey of the admin (the caller audits it).
 *
 * @returns how many were revoked.
 */
export async function revokeAllPasskeys(ctx: TxContext, adminId: UUID, now: Date): Promise<number> {
  const { modifiedCount } = await ctx.db
    .collection<{ admin_id: UUID; revoked_at?: Date }>('webauthn_credentials')
    .updateMany(
      { admin_id: adminId, revoked_at: { $exists: false } },
      { $set: { revoked_at: now } },
      { session: ctx.session },
    );
  return modifiedCount;
}

/**
 * {@link endSessionsAndLinks} plus every passkey: nobody can log in to this account until a new link is made.
 *
 * @returns how many passkeys and sessions were revoked (the caller audits them).
 */
export async function endAllAccess(
  ctx: TxContext,
  input: EndInput & { readonly reason: EndReason; readonly sessionReason?: EndReason },
): Promise<{ readonly passkeys: number; readonly sessions: number }> {
  const passkeys = await revokeAllPasskeys(ctx, input.adminId, input.now);
  return { passkeys, sessions: await endSessionsAndLinks(ctx, input) };
}
