// Masjid self-registration (demo plan D5e, DECISIONS #199 / #201): someone who proved an e-mail address asks for their
// masjid to be added; the request waits in the Super Admin's queue. Approval creates the masjid exactly as "Add masjid"
// does (pending, same verification steps) and its first admin — already holding the proved address, so they log in
// with an e-mail code. The applicant never has an account before that; the Super Admin never sees the address (the
// system mails it) and sees the phone only through the audited ★ reveal.
import { randomBytes } from 'node:crypto';

import { Binary, type UUID } from 'mongodb';

import { type DbHandle, withTransaction } from '../client.ts';
import { StateError, withFollowCode, writeAudit } from '../effects.ts';
import type { APPLICANT_ROLE, LOCALE, REGISTRATION_STATUS } from '../schema/enums.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { idText, isId, newId } from '../values.ts';
import { requireSuper } from './guards.ts';
import { insertMasjid, type NewMasjid } from './masjids.ts';

export type RegistrationStatus = (typeof REGISTRATION_STATUS)[number];
export type ApplicantRole = (typeof APPLICANT_ROLE)[number];
type Locale = (typeof LOCALE)[number];

/** Open requests the queue holds at most (DECISIONS #201: then "registrations are closed for today"). */
export const MAX_OPEN_REGISTRATIONS = 50;

export interface NewRegistration {
  readonly emailHash: Buffer;
  /** `encryptField(…, 'admin_users.email_enc')` of the proved address — it becomes the admin's sign-in address. */
  readonly emailEnc: string;
  /** `encryptField(…, 'admin_users.phone_enc')` — it becomes the admin's phone. */
  readonly phoneEnc: string;
  readonly masjidName: string;
  readonly area: string;
  readonly city: string;
  readonly state: string;
  readonly address: string;
  readonly mapUrl?: string;
  readonly applicantName: string;
  readonly applicantRole: ApplicantRole;
  readonly uiLocale: Locale;
  readonly note?: string;
  readonly now: Date;
}

export interface RegistrationRow {
  readonly id: string;
  readonly status: RegistrationStatus;
  readonly masjidName: string;
  readonly area: string;
  readonly city: string;
  readonly state: string;
  readonly applicantName: string;
  readonly applicantRole: ApplicantRole;
  readonly createdAt: string;
}

export interface RegistrationDetail extends RegistrationRow {
  readonly address: string;
  readonly mapUrl?: string;
  readonly note?: string;
  readonly uiLocale: Locale;
  readonly decidedAt?: string;
  readonly rejectReason?: string;
  readonly masjidId?: string;
}

/** What the API needs to mail the applicant about a decision (address decrypted there, never logged). */
export interface RegistrationDecision {
  readonly emailEnc: string;
  readonly applicantName: string;
  readonly uiLocale: Locale;
  readonly masjidName: string;
}

const binary = (bytes: Buffer) => new Binary(bytes);
const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : undefined);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

type RegistrationDoc = {
  _id: UUID;
  status: RegistrationStatus;
  masjid_name: string;
  area: string;
  city: string;
  state: string;
  address: string;
  map_url?: string;
  applicant_name: string;
  applicant_role: ApplicantRole;
  phone_enc: string;
  email_enc: string;
  email_hash: Binary;
  ui_locale: Locale;
  note?: string;
  created_at: Date;
  decided_at?: Date;
  decided_by?: UUID;
  reject_reason?: string;
  masjid_id?: UUID;
  admin_id?: UUID;
};

const isDuplicateKey = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

/**
 * Stores a self-registration request (public scope: the applicant has no session; the API proved the address).
 *
 * @returns the request id.
 * @throws StateError FORBIDDEN (not the public scope), EMAIL_TAKEN (the address already signs an admin in),
 *   REGISTRATION_OPEN (an open request for this address exists), REGISTRATIONS_FULL (the queue holds
 *   `MAX_OPEN_REGISTRATIONS`).
 */
export async function submitRegistration(handle: DbHandle, scope: Scope, input: NewRegistration): Promise<UUID> {
  if (scope.kind !== 'public') throw new StateError('FORBIDDEN');
  if (input.emailHash.length !== 32) throw new StateError('INVALID_EMAIL_HASH');
  return withTransaction(handle, scope, async (ctx) => {
    const session = { session: ctx.session };
    const taken = await ctx.db
      .collection('admin_users')
      .countDocuments({ email_hash: binary(input.emailHash) }, { ...session, limit: 1 });
    if (taken) throw new StateError('EMAIL_TAKEN');
    const registrations = ctx.db.collection<RegistrationDoc>('masjid_registrations');
    const open = await registrations.countDocuments({ status: 'open' }, { ...session, limit: MAX_OPEN_REGISTRATIONS });
    if (open >= MAX_OPEN_REGISTRATIONS) throw new StateError('REGISTRATIONS_FULL');
    const id = newId();
    try {
      await registrations.insertOne(
        {
          _id: id,
          status: 'open',
          masjid_name: input.masjidName,
          area: input.area,
          city: input.city,
          state: input.state,
          address: input.address,
          ...(input.mapUrl ? { map_url: input.mapUrl } : {}),
          applicant_name: input.applicantName,
          applicant_role: input.applicantRole,
          phone_enc: input.phoneEnc,
          email_enc: input.emailEnc,
          email_hash: binary(input.emailHash),
          ui_locale: input.uiLocale,
          ...(input.note ? { note: input.note } : {}),
          created_at: input.now,
        },
        session,
      );
    } catch (error) {
      if (isDuplicateKey(error)) throw new StateError('REGISTRATION_OPEN');
      throw error;
    }
    return id;
  });
}

const rowOf = (doc: Record<string, unknown>): RegistrationRow | undefined => {
  const id: unknown = doc['_id'];
  if (!isId(id)) return undefined;
  return {
    id: idText(id),
    status: doc['status'] as RegistrationStatus, // the validator's enum
    masjidName: text(doc['masjid_name']),
    area: text(doc['area']),
    city: text(doc['city']),
    state: text(doc['state']),
    applicantName: text(doc['applicant_name']),
    applicantRole: doc['applicant_role'] as ApplicantRole, // the validator's enum
    createdAt: iso(doc['created_at']) ?? '',
  };
};

/**
 * The Super Admin's queue: requests of one status, newest first (at most 200). Never the phone or the address.
 *
 * @throws StateError FORBIDDEN unless the Super Admin.
 */
export async function listRegistrations(
  handle: DbHandle,
  scope: Scope,
  status: RegistrationStatus,
): Promise<RegistrationRow[]> {
  requireSuper(scope);
  const docs = await scoped({ scope, db: await handle.db() }, 'masjid_registrations').find(
    { status },
    { sort: { created_at: -1 }, limit: 200 },
  );
  return docs.flatMap((doc) => {
    const row = rowOf(doc);
    return row ? [row] : [];
  });
}

/**
 * How many requests wait for a decision (the Super Admin home's "Needs your attention").
 *
 * @throws StateError FORBIDDEN unless the Super Admin.
 */
export async function countOpenRegistrations(handle: DbHandle, scope: Scope): Promise<number> {
  requireSuper(scope);
  return scoped({ scope, db: await handle.db() }, 'masjid_registrations').count({ status: 'open' });
}

/**
 * One request for the Super Admin (without phone and address).
 *
 * @throws StateError FORBIDDEN, REGISTRATION_NOT_FOUND.
 */
export async function getRegistration(handle: DbHandle, scope: Scope, id: UUID): Promise<RegistrationDetail> {
  requireSuper(scope);
  const doc = await scoped({ scope, db: await handle.db() }, 'masjid_registrations').findOne({ _id: id });
  const row = doc ? rowOf(doc) : undefined;
  if (!doc || !row) throw new StateError('REGISTRATION_NOT_FOUND');
  const decidedAt = iso(doc['decided_at']);
  const masjidId: unknown = doc['masjid_id'];
  return {
    ...row,
    address: text(doc['address']),
    uiLocale: doc['ui_locale'] as Locale, // the validator's enum
    ...(typeof doc['map_url'] === 'string' ? { mapUrl: doc['map_url'] } : {}),
    ...(typeof doc['note'] === 'string' ? { note: doc['note'] } : {}),
    ...(decidedAt ? { decidedAt } : {}),
    ...(typeof doc['reject_reason'] === 'string' ? { rejectReason: doc['reject_reason'] } : {}),
    ...(isId(masjidId) ? { masjidId: idText(masjidId) } : {}),
  };
}

/**
 * ★ The applicant's encrypted phone for decryption by the API (to verify the masjid by calling); audited.
 *
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, REGISTRATION_NOT_FOUND.
 */
export async function readRegistrationPhone(
  handle: DbHandle,
  scope: Scope,
  input: { id: UUID; requestId?: string; now?: Date },
): Promise<string> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  return withTransaction(handle, scope, async (ctx) => {
    const doc = await ctx.db
      .collection<RegistrationDoc>('masjid_registrations')
      .findOne({ _id: input.id }, { session: ctx.session, projection: { phone_enc: 1 } });
    if (!doc) throw new StateError('REGISTRATION_NOT_FOUND');
    await writeAudit(ctx, {
      action: 'registration.phone_view',
      targetType: 'registration',
      targetId: input.id.toHexString(),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return doc.phone_enc;
  });
}

const decisionOf = (doc: RegistrationDoc): RegistrationDecision => ({
  emailEnc: doc.email_enc,
  applicantName: doc.applicant_name,
  uiLocale: doc.ui_locale,
  masjidName: doc.masjid_name,
});

/**
 * ★ Approves an open request: ONE transaction creates the pending masjid (the Super Admin's checked details, with
 * coordinates), its owner admin (active, the proved address as sign-in, the applicant's phone and language) and marks
 * the request approved. Activation then follows the usual steps (the admin logs in and accepts the undertaking).
 *
 * @returns the masjid id, follow code, admin id and what the approval mail needs.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, REGISTRATION_NOT_FOUND (unknown or already decided), EMAIL_TAKEN
 *   (the address signs another admin in since), FOLLOW_CODE_EXHAUSTED, PAYMENT_DETAILS_IN_TEXT.
 */
export async function approveRegistration(
  handle: DbHandle,
  scope: Scope,
  input: {
    id: UUID;
    masjid: NewMasjid;
    random?: (bytes: number) => Buffer;
    requestId?: string;
    now?: Date;
  },
): Promise<{ masjidId: UUID; followCode: string; adminId: UUID } & RegistrationDecision> {
  const actor = requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  const requestId = input.requestId ? { requestId: input.requestId } : {};
  return withFollowCode(
    (followCode) =>
      withTransaction(handle, scope, async (ctx) => {
        const session = { session: ctx.session };
        const now = input.now ?? new Date();
        const registrations = ctx.db.collection<RegistrationDoc>('masjid_registrations');
        const doc = await registrations.findOne({ _id: input.id, status: 'open' }, session);
        if (!doc) throw new StateError('REGISTRATION_NOT_FOUND');
        const taken = await ctx.db
          .collection('admin_users')
          .countDocuments({ email_hash: doc.email_hash }, { ...session, limit: 1 });
        if (taken) throw new StateError('EMAIL_TAKEN');

        const masjidId = await insertMasjid(ctx, input.masjid, followCode, now, 1);
        const adminId = newId();
        await ctx.db.collection<{ _id: UUID } & Record<string, unknown>>('admin_users').insertOne(
          {
            _id: adminId,
            display_name: doc.applicant_name,
            role: 'masjid_admin',
            status: 'active',
            phone_enc: doc.phone_enc,
            email_enc: doc.email_enc,
            email_hash: doc.email_hash,
            email_verified_at: doc.created_at,
            ui_locale: doc.ui_locale,
            user_handle: new Binary(randomBytes(32)),
            undertaking_history: [],
            created_at: now,
            updated_at: now,
          },
          session,
        );
        await ctx.db.collection<{ _id: UUID } & Record<string, unknown>>('masjid_admins').insertOne(
          {
            _id: newId(),
            masjid_id: masjidId,
            admin_id: adminId,
            role: 'owner',
            added_by: actor.adminId,
            created_at: now,
          },
          session,
        );
        const decided = await registrations.updateOne(
          { _id: input.id, status: 'open' },
          {
            $set: {
              status: 'approved',
              decided_at: now,
              decided_by: actor.adminId,
              masjid_id: masjidId,
              admin_id: adminId,
            },
          },
          session,
        );
        if (decided.modifiedCount !== 1) throw new StateError('REGISTRATION_NOT_FOUND');
        await writeAudit(ctx, {
          action: 'masjid.create',
          masjidId,
          targetType: 'masjid',
          targetId: masjidId.toHexString(),
          meta: { name: input.masjid.name, city: input.masjid.city },
          ...requestId,
        });
        await writeAudit(ctx, {
          action: 'registration.approve',
          masjidId,
          targetType: 'registration',
          targetId: input.id.toHexString(),
          ...requestId,
        });
        return { masjidId, followCode, adminId, ...decisionOf(doc) };
      }),
    input.random,
  );
}

/**
 * ★ Rejects an open request, with an optional reason (mailed to the applicant by the API).
 *
 * @returns what the rejection mail needs.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, REGISTRATION_NOT_FOUND (unknown or already decided).
 */
export async function rejectRegistration(
  handle: DbHandle,
  scope: Scope,
  input: { id: UUID; reason?: string; requestId?: string; now?: Date },
): Promise<RegistrationDecision> {
  const actor = requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  return withTransaction(handle, scope, async (ctx) => {
    const now = input.now ?? new Date();
    const doc = await ctx.db.collection<RegistrationDoc>('masjid_registrations').findOneAndUpdate(
      { _id: input.id, status: 'open' },
      {
        $set: {
          status: 'rejected',
          decided_at: now,
          decided_by: actor.adminId,
          ...(input.reason ? { reject_reason: input.reason } : {}),
        },
      },
      { session: ctx.session, returnDocument: 'after' },
    );
    if (!doc) throw new StateError('REGISTRATION_NOT_FOUND');
    await writeAudit(ctx, {
      action: 'registration.reject',
      targetType: 'registration',
      targetId: input.id.toHexString(),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return decisionOf(doc);
  });
}
