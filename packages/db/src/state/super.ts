// Super Admin state functions (02 §3, 03 §5, PHASE_01 T1.11) and the admin's undertaking acceptance (T1.10). Each
// asserts its scope (★ = fresh step-up), runs in one transaction and writes its audit entry there.
import type { UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { contentWrite, StateError, writeAudit } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import {
  endAllAccess,
  endSessionsAndLinks,
  holdAdmin,
  type OnAccessEnded,
  whoToTell,
  withTransactionAndTell,
} from './access.ts';
import { refusePaymentDetails } from './free-text.ts';
import { requireSuper } from './guards.ts';

/** Masjid fields the Super Admin edits through `PATCH /masjids/:id` (status/code/counters never — 04 §5). */
export interface MasjidPatch {
  readonly name?: string;
  readonly nameI18n?: { readonly hi?: string; readonly ur?: string; readonly te?: string };
  readonly area?: string;
  readonly city?: string;
  readonly state?: string;
  readonly address?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly calcMethod?: 'karachi' | 'mwl' | 'isna' | 'egypt' | 'umm_al_qura' | 'other_custom';
  readonly asrMadhab?: 'hanafi' | 'shafi';
  readonly hijriOffset?: -2 | -1 | 0 | 1 | 2 | null;
  readonly pushDailyQuota?: number;
}

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Edits a masjid (Super Admin) through the policy gateway inside `contentWrite()`, so the content version is bumped in
 * the same transaction (02 §5). `hijriOffset: null` removes the masjid's own offset (global offset applies).
 *
 * @returns the database field names that changed (for the audit entry).
 * @throws StateError FORBIDDEN, MASJID_NOT_FOUND (unknown or deleted), NOTHING_TO_UPDATE, PAYMENT_DETAILS_IN_TEXT (a
 *   UPI ID in a name or the address).
 */
export async function updateMasjid(
  handle: DbHandle,
  scope: Scope,
  input: { masjidId: UUID; patch: MasjidPatch; requestId?: string; now?: Date },
): Promise<readonly string[]> {
  requireSuper(scope);
  const p = input.patch;
  // Followers read these, and the name is the title of every push (DECISIONS #160).
  refusePaymentDetails(p.name, ...Object.values(p.nameI18n ?? {}), p.area, p.city, p.state, p.address);
  const set: Record<string, unknown> = {
    ...(p.name === undefined ? {} : { name: p.name }),
    ...(p.nameI18n === undefined ? {} : { name_i18n: { ...p.nameI18n } }),
    ...(p.area === undefined ? {} : { area: p.area }),
    ...(p.city === undefined ? {} : { city: p.city }),
    ...(p.state === undefined ? {} : { state: p.state }),
    ...(p.address === undefined ? {} : { address: p.address }),
    ...(p.lat === undefined ? {} : { lat: round6(p.lat) }),
    ...(p.lng === undefined ? {} : { lng: round6(p.lng) }),
    ...(p.calcMethod === undefined ? {} : { calc_method: p.calcMethod }),
    ...(p.asrMadhab === undefined ? {} : { asr_madhab: p.asrMadhab }),
    ...(p.hijriOffset === undefined || p.hijriOffset === null ? {} : { hijri_offset: p.hijriOffset }),
    ...(p.pushDailyQuota === undefined ? {} : { push_daily_quota: p.pushDailyQuota }),
  };
  const unset = p.hijriOffset === null ? { hijri_offset: '' } : {};
  const fields = [...Object.keys(set), ...Object.keys(unset)];
  if (fields.length === 0) throw new StateError('NOTHING_TO_UPDATE');
  await withTransaction(handle, scope, async (ctx) => {
    const exists = await ctx.db
      .collection<{ _id: UUID; deleted_at?: Date }>('masjids')
      .countDocuments({ _id: input.masjidId, deleted_at: { $exists: false } }, { session: ctx.session });
    if (exists === 0) throw new StateError('MASJID_NOT_FOUND');
    await contentWrite(ctx, input.masjidId, (content) =>
      scoped(content, 'masjids').updateOne(
        { _id: input.masjidId },
        {
          $set: { ...set, updated_at: input.now ?? new Date() },
          ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
        },
      ),
    );
    await writeAudit(ctx, {
      action: 'masjid.update',
      masjidId: input.masjidId,
      targetType: 'masjid',
      targetId: input.masjidId.toHexString(),
      meta: { fields },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
  return fields;
}

/**
 * Marks a masjid as a pilot masjid, or takes the mark off (T9.8, DECISIONS #220). Only the Super Admin sees it, so
 * nothing changes for followers: no content version bump (phones download nothing). Its own audit action, because a
 * `masjid.update` entry would close the masjid's open change request.
 *
 * @returns whether the mark changed (`false`: it already was so; nothing is written or audited).
 * @throws StateError FORBIDDEN, MASJID_NOT_FOUND (unknown or deleted).
 */
export async function setMasjidPilot(
  handle: DbHandle,
  scope: Scope,
  input: { masjidId: UUID; pilot: boolean; requestId?: string; now?: Date },
): Promise<boolean> {
  requireSuper(scope);
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const masjids = ctx.db.collection<{ _id: UUID; pilot?: boolean; updated_at: Date; deleted_at?: Date }>('masjids');
    const masjid = await masjids.findOne(
      { _id: input.masjidId, deleted_at: { $exists: false } },
      { ...session, projection: { pilot: 1 } },
    );
    if (!masjid) throw new StateError('MASJID_NOT_FOUND');
    if ((masjid.pilot === true) === input.pilot) return false;
    const updated_at = input.now ?? new Date();
    await masjids.updateOne(
      { _id: input.masjidId },
      input.pilot ? { $set: { pilot: true, updated_at } } : { $set: { updated_at }, $unset: { pilot: true } },
      session,
    );
    await writeAudit(ctx, {
      action: 'masjid.pilot',
      masjidId: input.masjidId,
      targetType: 'masjid',
      targetId: input.masjidId.toHexString(),
      meta: { pilot: input.pilot },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return true;
  });
}

/**
 * Takes a masjid admin for one of the ★ actions on their logins. A Super Admin is never a target here, not even the caller:
 * their account has its own guarded action ({@link lockSuperAdmin}) and their own "My account" (DECISIONS #232).
 *
 * @throws StateError ADMIN_NOT_FOUND, FORBIDDEN (a Super Admin).
 */
async function holdMasjidAdmin(ctx: TxContext, adminId: UUID, now: Date): Promise<void> {
  const admin = await holdAdmin(ctx, adminId, now);
  if (!admin) throw new StateError('ADMIN_NOT_FOUND');
  if (admin.role !== 'masjid_admin') throw new StateError('FORBIDDEN');
}

/**
 * ★ "Log out everywhere" (Super Admin): every live session of a masjid admin ends — they are logged out on their next
 * request. Alert phones, open UPI requests, the sign-in e-mail (review D7 H1: an e-mail or Google login would let a thief
 * straight back in) and every open login link end with them (DECISIONS #232). Passkeys stay: they come back with the
 * phone's screen lock, or a recovery invite when they had none.
 *
 * @returns how many sessions were revoked.
 * @throws StateError FORBIDDEN (not super, or the target is a Super Admin), STEP_UP_REQUIRED, ADMIN_NOT_FOUND.
 */
export async function revokeAdminSessions(
  handle: DbHandle,
  scope: Scope,
  input: { adminId: UUID; requestId?: string; now?: Date; onAccessEnded?: OnAccessEnded | undefined },
): Promise<number> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const now = input.now ?? new Date();
    await holdMasjidAdmin(ctx, input.adminId, now);
    tell(await whoToTell(ctx, { adminId: input.adminId, now }));
    const count = await endSessionsAndLinks(ctx, {
      adminId: input.adminId,
      reason: 'revoked_by_super_admin',
      requestId: input.requestId,
      now,
    });
    await writeAudit(ctx, {
      action: 'session.revoke',
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      meta: { reason: 'revoked_by_super_admin', count },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return count;
  });
}

/**
 * ★ "Remove all logins": every way in of a masjid admin ends in one transaction — passkeys, sessions, sign-in e-mail and
 * Google, alert phones, open UPI requests and every open login link (lost or compromised phone — 04 §3 recovery,
 * DECISIONS #232). The admin needs a new `recovery` invite to log in again.
 *
 * @returns how many passkeys were revoked.
 * @throws StateError FORBIDDEN (not super, or the target is a Super Admin), STEP_UP_REQUIRED, ADMIN_NOT_FOUND.
 */
export async function revokeAdminPasskeys(
  handle: DbHandle,
  scope: Scope,
  input: { adminId: UUID; requestId?: string; now?: Date; onAccessEnded?: OnAccessEnded | undefined },
): Promise<number> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  return withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const now = input.now ?? new Date();
    await holdMasjidAdmin(ctx, input.adminId, now);
    tell(await whoToTell(ctx, { adminId: input.adminId, now }));
    const { passkeys } = await endAllAccess(ctx, {
      adminId: input.adminId,
      reason: 'revoked_by_super_admin',
      sessionReason: 'credential_revoked',
      requestId: input.requestId,
      now,
    });
    await writeAudit(ctx, {
      action: 'credential.revoke',
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      meta: { reason: 'revoked_by_super_admin' },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return passkeys;
  });
}

/**
 * ★ Locks another Super Admin out for good (F81): the account becomes `disabled` and everything it had ends in the same
 * transaction — passkeys, sessions with their step-up, alert phones, open links. There is no unlock: a wrongly locked
 * person gets a new account from the server (bootstrap).
 *
 * Never oneself, so at least one active Super Admin always remains: the caller. That also holds when two lock each other at
 * the same moment — both transactions write both accounts, so one of them runs second and finds its caller locked.
 *
 * @throws StateError FORBIDDEN (not super, or locked meanwhile), STEP_UP_REQUIRED, CANNOT_LOCK_SELF, ADMIN_NOT_FOUND
 *   (unknown, already locked, or a masjid admin).
 */
export async function lockSuperAdmin(
  handle: DbHandle,
  scope: Scope,
  input: { adminId: UUID; requestId?: string; now?: Date; onAccessEnded?: OnAccessEnded | undefined },
): Promise<void> {
  const actor = requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  if (input.adminId.equals(actor.adminId)) throw new StateError('CANNOT_LOCK_SELF');
  await withTransactionAndTell(handle, scope, input.onAccessEnded, async (ctx, tell) => {
    const now = input.now ?? new Date();
    const caller = await holdAdmin(ctx, actor.adminId, now);
    if (caller?.role !== 'super_admin' || caller.status !== 'active') throw new StateError('FORBIDDEN');
    const { matchedCount } = await ctx.db
      .collection<{ _id: UUID; role: string; status: string; updated_at: Date }>('admin_users')
      .updateOne(
        { _id: input.adminId, role: 'super_admin', status: { $ne: 'disabled' } },
        { $set: { status: 'disabled', updated_at: now } },
        { session: ctx.session },
      );
    if (matchedCount !== 1) throw new StateError('ADMIN_NOT_FOUND');
    const requestId = input.requestId ? { requestId: input.requestId } : {};
    tell(await whoToTell(ctx, { adminId: input.adminId, now }));
    const { sessions } = await endAllAccess(ctx, {
      adminId: input.adminId,
      reason: 'locked_by_super_admin',
      now,
      ...requestId,
    });
    const target = { targetType: 'admin', targetId: input.adminId.toHexString(), ...requestId };
    await writeAudit(ctx, { action: 'admin.lock', ...target, meta: { role: 'super_admin' } });
    if (sessions > 0) {
      await writeAudit(ctx, {
        action: 'session.revoke',
        ...target,
        meta: { reason: 'locked_by_super_admin', count: sessions },
      });
    }
  });
}

/**
 * ★ Returns an admin's encrypted phone for decryption by the API, and audits the view (02 §2: phone only via this).
 *
 * @returns the `v1:…` ciphertext, or `null` when the admin has no phone stored.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, ADMIN_NOT_FOUND.
 */
export async function readAdminPhone(
  handle: DbHandle,
  scope: Scope,
  input: { adminId: UUID; requestId?: string; now?: Date },
): Promise<string | null> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  return withTransaction(handle, scope, async (ctx) => {
    const admin = await ctx.db
      .collection<{ _id: UUID; phone_enc?: string }>('admin_users')
      .findOne({ _id: input.adminId }, { session: ctx.session, projection: { phone_enc: 1 } });
    if (!admin) throw new StateError('ADMIN_NOT_FOUND');
    await writeAudit(ctx, {
      action: 'admin.phone_view',
      targetType: 'admin',
      targetId: input.adminId.toHexString(),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return admin.phone_enc ?? null;
  });
}

/**
 * ★ Records an audit-log export (04 R4 "audit everything" — security review L9): which filters, how many rows.
 *
 * @param input.filters - the export's filters as short text (ids as text, dates ISO), never the rows themselves.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED.
 */
export async function recordAuditExport(
  handle: DbHandle,
  scope: Scope,
  input: {
    filters: Readonly<Record<string, string>>;
    rows: number;
    /** More rows matched than the export holds (10 000). */
    truncated?: boolean;
    requestId?: string;
    now?: Date;
  },
): Promise<void> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  await withTransaction(handle, scope, (ctx) =>
    writeAudit(ctx, {
      action: 'audit.export',
      meta: { filters: { ...input.filters }, rows: input.rows, ...(input.truncated ? { truncated: true } : {}) },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    }),
  );
}

/**
 * Records the signed-in admin's acceptance of the CURRENT undertaking version (B2, T1.10). Accepting an older version
 * is refused, so a client that loaded the text before a new version was published must reload it.
 *
 * @throws StateError FORBIDDEN (not an admin/super scope), UNDERTAKING_VERSION_MISMATCH.
 */
export async function acceptUndertaking(
  handle: DbHandle,
  scope: Scope,
  input: { version: string; requestId?: string; now?: Date },
): Promise<void> {
  if (scope.kind !== 'admin' && scope.kind !== 'super') throw new StateError('FORBIDDEN');
  const adminId = scope.adminId;
  await withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const now = input.now ?? new Date();
    const settings = await ctx.db
      .collection<{ _id: string; undertaking_version: string }>('app_settings')
      .findOne({ _id: 'global' }, session);
    if (!settings || settings.undertaking_version !== input.version) {
      throw new StateError('UNDERTAKING_VERSION_MISMATCH');
    }
    await ctx.db
      .collection<{ _id: UUID; undertaking_history: { version: string; accepted_at: Date }[] }>('admin_users')
      .updateOne(
        { _id: adminId },
        {
          $set: { undertaking_version: input.version, undertaking_accepted_at: now, updated_at: now },
          $push: { undertaking_history: { $each: [{ version: input.version, accepted_at: now }], $slice: -50 } },
        },
        session,
      );
    await writeAudit(ctx, {
      action: 'admin.undertaking_accept',
      targetType: 'admin',
      targetId: adminId.toHexString(),
      meta: { version: input.version },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
}

/** A banner in all four languages; `null` takes it down (PHASE_08 T8.9). */
export interface BannerPatch {
  readonly en: string;
  readonly hi: string;
  readonly ur: string;
  readonly te: string;
}

/** Global settings the Super Admin edits in C10 (the ★ kill switches have their own functions). */
export interface SettingsPatch {
  readonly globalHijriOffset?: -2 | -1 | 0 | 1 | 2;
  readonly defaultPushQuota?: number;
  readonly supportWhatsapp?: string | null;
  readonly grievanceOfficer?: { name: string; email: string; address: string; city: string };
  readonly undertakingVersion?: string;
  readonly privacyVersion?: string;
  readonly termsVersion?: string;
  readonly maintenanceBanner?: BannerPatch | null;
  readonly incidentBanner?: BannerPatch | null;
}

const bannerDoc = (b: BannerPatch) => ({ en: b.en, hi: b.hi, ur: b.ur, te: b.te });

/**
 * Whether a settings patch is ★ (DECISIONS #257): it puts up a banner (every musalli or admin sees it), sets the support
 * number (Login sends whoever is locked out to it), names another grievance officer (complaints and legal notices go
 * there), or puts another version of a legal text in force (everybody is asked to accept it again). Taking a banner or
 * the number away is not ★.
 */
export function settingsNeedStepUp(patch: {
  readonly supportWhatsapp?: string | null | undefined;
  readonly grievanceOfficer?: SettingsPatch['grievanceOfficer'] | undefined;
  readonly undertakingVersion?: string | undefined;
  readonly privacyVersion?: string | undefined;
  readonly termsVersion?: string | undefined;
  readonly maintenanceBanner?: BannerPatch | null | undefined;
  readonly incidentBanner?: BannerPatch | null | undefined;
}): boolean {
  return (
    Boolean(patch.maintenanceBanner) ||
    Boolean(patch.incidentBanner) ||
    typeof patch.supportWhatsapp === 'string' ||
    patch.grievanceOfficer !== undefined ||
    patch.undertakingVersion !== undefined ||
    patch.privacyVersion !== undefined ||
    patch.termsVersion !== undefined
  );
}

/**
 * Updates global settings (Super Admin) through the policy gateway (writable allow-list). Banners (T8.9) are set
 * whole (all four languages) or taken down with `null`; `/config` shows them within its 60-second cache. A banner may not
 * carry a payment address (04 R1, #160). Putting one up, the support number, the grievance officer and the legal versions
 * need a step-up within the last 5 minutes (`settingsNeedStepUp`; DECISIONS #180 M5, #257).
 *
 * @returns the database field names that changed.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED (`settingsNeedStepUp`), PAYMENT_DETAILS_IN_TEXT,
 *   NOTHING_TO_UPDATE.
 */
export async function updateSettings(
  handle: DbHandle,
  scope: Scope,
  input: { patch: SettingsPatch; requestId?: string; now?: Date },
): Promise<readonly string[]> {
  const p = input.patch;
  const actor = requireSuper(scope, { stepUp: settingsNeedStepUp(p), now: input.now ?? new Date() });
  for (const banner of [p.maintenanceBanner, p.incidentBanner]) {
    if (banner) refusePaymentDetails(banner.en, banner.hi, banner.ur, banner.te);
  }
  const set: Record<string, unknown> = {
    ...(p.globalHijriOffset === undefined ? {} : { global_hijri_offset: p.globalHijriOffset }),
    ...(p.defaultPushQuota === undefined ? {} : { default_push_quota: p.defaultPushQuota }),
    ...(p.supportWhatsapp === undefined || p.supportWhatsapp === null ? {} : { support_whatsapp: p.supportWhatsapp }),
    ...(p.grievanceOfficer === undefined ? {} : { grievance_officer: { ...p.grievanceOfficer } }),
    ...(p.undertakingVersion === undefined ? {} : { undertaking_version: p.undertakingVersion }),
    ...(p.privacyVersion === undefined ? {} : { privacy_version: p.privacyVersion }),
    ...(p.termsVersion === undefined ? {} : { terms_version: p.termsVersion }),
    ...(p.maintenanceBanner ? { maintenance_banner: bannerDoc(p.maintenanceBanner) } : {}),
    ...(p.incidentBanner ? { incident_banner: bannerDoc(p.incidentBanner) } : {}),
  };
  const unset = {
    ...(p.supportWhatsapp === null ? { support_whatsapp: '' } : {}),
    ...(p.maintenanceBanner === null ? { maintenance_banner: '' } : {}),
    ...(p.incidentBanner === null ? { incident_banner: '' } : {}),
  };
  const fields = [...Object.keys(set), ...Object.keys(unset)];
  if (fields.length === 0) throw new StateError('NOTHING_TO_UPDATE');
  await withTransaction(handle, scope, async (ctx) => {
    await scoped(ctx, 'app_settings').updateOne(
      { _id: 'global' },
      {
        $set: { ...set, updated_by: actor.adminId, updated_at: input.now ?? new Date() },
        ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
      },
    );
    await writeAudit(ctx, {
      action: 'settings.update',
      targetType: 'settings',
      targetId: 'global',
      meta: { fields },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
  return fields;
}

/**
 * The push kill switch (C10 ★, PHASE_04 T4.7): pauses or resumes every notification. Paused jobs wait in the queue
 * (nothing is lost) and continue on resume. Needs a step-up within the last 5 minutes.
 *
 * @returns whether the value changed.
 * @throws StateError FORBIDDEN (not super), STEP_UP_REQUIRED.
 */
export async function setPushPaused(
  handle: DbHandle,
  scope: Scope,
  input: { readonly paused: boolean; readonly requestId?: string; readonly now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const actor = requireSuper(scope, { stepUp: true, now });
  return withTransaction(handle, scope, async (ctx) => {
    const changed = await scoped(ctx, 'app_settings').updateOne(
      { _id: 'global', push_paused: { $ne: input.paused } },
      { $set: { push_paused: input.paused, updated_by: actor.adminId, updated_at: now } },
    );
    if (changed === 1)
      await writeAudit(ctx, {
        action: input.paused ? 'push.pause' : 'push.resume',
        targetType: 'settings',
        targetId: 'global',
        meta: {},
        ...(input.requestId ? { requestId: input.requestId } : {}),
      });
    return changed === 1;
  });
}

/**
 * Admin read-only mode (C10 ★, PHASE_08 T8.9 — 04 §13 incident kill switch): while on, every masjid admin's write
 * answers 503 `READ_ONLY_MODE` (enforced by api-admin's route layer from the resolved session); reading, signing in
 * and out, and the Super Admin's own work go on. An approved UPI change does not go live while it is on (DECISIONS
 * #233, checked by the activation job). Needs a step-up within the last 5 minutes.
 *
 * @returns whether the value changed (audited `settings.read_only_on` / `settings.read_only_off` only then).
 * @throws StateError FORBIDDEN (not super), STEP_UP_REQUIRED.
 */
export async function setAdminReadOnly(
  handle: DbHandle,
  scope: Scope,
  input: { readonly readOnly: boolean; readonly requestId?: string; readonly now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const actor = requireSuper(scope, { stepUp: true, now });
  return withTransaction(handle, scope, async (ctx) => {
    const changed = await scoped(ctx, 'app_settings').updateOne(
      { _id: 'global', admin_read_only: { $ne: input.readOnly } },
      { $set: { admin_read_only: input.readOnly, updated_by: actor.adminId, updated_at: now } },
    );
    if (changed === 1)
      await writeAudit(ctx, {
        action: input.readOnly ? 'settings.read_only_on' : 'settings.read_only_off',
        targetType: 'settings',
        targetId: 'global',
        meta: {},
        ...(input.requestId ? { requestId: input.requestId } : {}),
      });
    return changed === 1;
  });
}
