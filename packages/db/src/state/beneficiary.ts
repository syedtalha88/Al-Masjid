// Needy people (00 §4.14, 02 beneficiaries, 04 R13, DECISIONS #104, PHASE_05 T5.8): people the masjid has verified as
// in need, listed with their own UPI details and their agreement. Every write is one transaction with the version bump
// (followers' lists refresh; it also serializes concurrent writes, so the 100-person limit and "fulfilled at the cap"
// hold under parallel requests) and an audit entry. `setBeneficiaryReceived` keeps `funded_permille`, the status and
// the append-only history row together. We never touch money (CLAUDE.md §2.2): "received" is what the masjid reports.
// There is no change-lock on a person's UPI details (owner, #104) — every create / change is audited old → new (R13).
// F82 (DECISIONS #233): the Super Admin can switch a listed person's UPI ID off (`upi_stopped`: in no public list). The
// masjid can still correct the details, report amounts and end the person, but only the Super Admin lists them again.
import { cleanUpiText, isValidVpa, normalizeVpa, vpaKey } from '@mc/domain/upi';
import type { UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { contentWrite, StateError, writeAudit } from '../effects.ts';
import { requireOwnMasjid } from '../repos/admin.ts';
import { numberOf, text } from '../repos/read.ts';
import { switchedOffUpi } from '../repos/upi-off.ts';
import {
  BENEFICIARIES_ACTIVE_MAX,
  BENEFICIARY_CAP_MAX_PAISE,
  BENEFICIARY_CAP_MIN_PAISE,
  BENEFICIARY_PURGE_DAYS,
} from '../schema/beneficiaries.ts';
import { MAX_PAISE } from '../schema/dsl.ts';
import { BENEFICIARY_CATEGORY, type BENEFICIARY_STATUS, LOCALE } from '../schema/enums.ts';
import { ENCRYPTED_PATTERN } from '../schema/masjids.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { idText, newId, newPublicId, toInt64 } from '../values.ts';
import { refusePaymentDetails } from './free-text.ts';
import { requireSuper } from './guards.ts';
import { switchIdOf, withdrawApproval } from './payment.ts';

export type BeneficiaryCategory = (typeof BENEFICIARY_CATEGORY)[number];
export type BeneficiaryStatus = (typeof BENEFICIARY_STATUS)[number];

/** A person as the admin saves them (B19). */
export interface BeneficiaryInput {
  /** First name or initials only (≤ 40). */
  readonly displayName: string;
  readonly category: BeneficiaryCategory;
  /** Why the masjid lists them (≤ 300), in `reasonLocale`. */
  readonly reason: string;
  readonly reasonLocale: (typeof LOCALE)[number];
  /** The person's own UPI ID and the name their UPI app shows. */
  readonly vpa: string;
  readonly payeeName: string;
  /** What they need, in paise (₹1 … ₹1 crore). */
  readonly capPaise: number;
  readonly zakatEligible: boolean;
  /** "The person — or a guardian for a child — agreed to be listed": must be true on every save. */
  readonly consentConfirmed: boolean;
}

interface WriteOptions {
  readonly masjidId: UUID;
  readonly requestId?: string | undefined;
  readonly now?: Date | undefined;
}

type Doc = { _id: UUID } & Record<string, unknown>;

const ENCRYPTED = new RegExp(ENCRYPTED_PATTERN);
const DAY_MS = 24 * 60 * 60 * 1000;
const audit = (requestId: string | undefined) => (requestId ? { requestId } : {});
const purgeAt = (now: Date) => new Date(now.getTime() + BENEFICIARY_PURGE_DAYS * DAY_MS);

/**
 * `min(1000, received × 1000 ÷ cap)`, rounded down — the public order ("least-funded first") and the progress bar.
 *
 * @throws RangeError when `capPaise` is not positive.
 */
export function fundedPermille(receivedPaise: number, capPaise: number): number {
  if (capPaise <= 0) throw new RangeError('fundedPermille(): the cap must be positive');
  return Math.min(1000, Math.floor((receivedPaise * 1000) / capPaise));
}

function adminOf(scope: Scope, masjidId: UUID): UUID {
  requireOwnMasjid(scope, masjidId);
  if (scope.kind !== 'admin') throw new StateError('FORBIDDEN');
  return scope.adminId;
}

/** The stored public fields of a person, checked (`BENEFICIARY_INVALID`). */
function fieldsOf(input: BeneficiaryInput) {
  const displayName = input.displayName.trim();
  const reason = input.reason.trim();
  // The person's UPI ID belongs in its own field (audited, shown with the payee name) — never in the reason.
  refusePaymentDetails(displayName, reason); // 04 R1, DECISIONS #160
  const payeeName = cleanUpiText(input.payeeName); // as the link builder cleans it, whichever client sent it
  // Donors read the payee name next to the UPI ID: no other ID there either (F82 — a switched-off one would be back).
  refusePaymentDetails(payeeName);
  const vpa = normalizeVpa(input.vpa);
  const ok =
    input.consentConfirmed &&
    displayName.length >= 1 &&
    displayName.length <= 40 &&
    reason.length >= 1 &&
    reason.length <= 300 &&
    payeeName.length >= 1 &&
    payeeName.length <= 100 &&
    BENEFICIARY_CATEGORY.includes(input.category) &&
    LOCALE.includes(input.reasonLocale) &&
    isValidVpa(vpa) &&
    Number.isSafeInteger(input.capPaise) &&
    input.capPaise >= BENEFICIARY_CAP_MIN_PAISE &&
    input.capPaise <= BENEFICIARY_CAP_MAX_PAISE;
  if (!ok) throw new StateError('BENEFICIARY_INVALID');
  return {
    display_name: displayName,
    category: input.category,
    reason,
    reason_locale: input.reasonLocale,
    vpa,
    payee_name: payeeName,
    cap_paise: toInt64(input.capPaise),
    zakat_eligible: input.zakatEligible,
    consent_confirmed: true,
  };
}

function checkPrivate(privateEnc: string | null | undefined): void {
  if (typeof privateEnc === 'string' && !ENCRYPTED.test(privateEnc)) throw new StateError('BENEFICIARY_INVALID');
}

/** The masjid inside the transaction (`MASJID_NOT_FOUND` outside the scope). */
async function ownMasjid(ctx: TxContext, masjidId: UUID): Promise<Doc> {
  const masjid = await scoped(ctx, 'masjids').findOne({ _id: masjidId });
  if (!masjid) throw new StateError('MASJID_NOT_FOUND');
  return masjid as Doc; // `_id` is the UUID just matched
}

/** The masjid's own person in one of `statuses` (`BENEFICIARY_NOT_FOUND` otherwise). */
async function ownPerson(
  ctx: TxContext,
  masjidId: UUID,
  id: UUID,
  statuses: readonly BeneficiaryStatus[],
): Promise<Doc> {
  const person = await scoped(ctx, 'beneficiaries').findOne({
    _id: id,
    masjid_id: masjidId,
    status: { $in: [...statuses] },
  });
  if (!person) throw new StateError('BENEFICIARY_NOT_FOUND');
  return person as Doc; // `_id` is the UUID just matched
}

/** People who count towards the masjid's 100: listed, or listed but for the switched-off UPI ID (F82). */
const LISTED = ['active', 'upi_stopped'] as const satisfies readonly BeneficiaryStatus[];
/** People the masjid can still work with (not closed or deleted). */
const OPEN = [...LISTED, 'fulfilled'] as const satisfies readonly BeneficiaryStatus[];

/**
 * F82: a UPI ID the Super Admin switched off in this masjid is not typed in again for a person — whoever it belonged to,
 * and also after that person was closed or deleted (until the purge, 90 days later) or listed again with another ID.
 *
 * @throws StateError BENEFICIARY_UPI_STOPPED.
 */
async function refuseStoppedVpa(ctx: TxContext, masjidId: UUID, vpa: string): Promise<void> {
  const off = (await switchedOffUpi(ctx, [masjidId])).get(idText(masjidId)) ?? [];
  if (off.some((entry) => entry.key === vpaKey(vpa))) throw new StateError('BENEFICIARY_UPI_STOPPED');
}

/**
 * Adds a person to the masjid's "Help the needy" list (B19 → Save).
 *
 * @param input.id - the new person's id when the caller needs it first (the API binds the private part's ciphertext
 *   to it — #189); a fresh one otherwise.
 * @param input.privateEnc - phone / note already encrypted by the API (`encryptField`, context
 *   `beneficiaries.private_enc:<id>`) — never plain text here.
 * @returns the new person's id and public id.
 * @throws StateError MASJID_NOT_FOUND (outside the scope), BENEFICIARY_INVALID (no consent, a name / reason / payee
 *   outside its length, an invalid UPI ID, a cap outside ₹1 … ₹1 crore, a malformed ciphertext),
 *   BENEFICIARY_LIMIT_REACHED (100 active — also when adds race), BENEFICIARY_UPI_STOPPED (the Super Admin switched
 *   this UPI ID off in this masjid — F82).
 */
export async function createBeneficiary(
  handle: DbHandle,
  scope: Scope,
  input: WriteOptions & {
    readonly id?: UUID | undefined;
    readonly person: BeneficiaryInput;
    readonly privateEnc?: string | undefined;
  },
): Promise<{ id: string; publicId: string }> {
  const adminId = adminOf(scope, input.masjidId);
  const fields = fieldsOf(input.person);
  checkPrivate(input.privateEnc);
  const now = input.now ?? new Date();
  return withTransaction(handle, scope, async (ctx) => {
    const masjid = await ownMasjid(ctx, input.masjidId);
    const id = input.id ?? newId();
    const publicId = newPublicId();
    await contentWrite(ctx, input.masjidId, async (content) => {
      const store = scoped(content, 'beneficiaries');
      const active = await store.count({ masjid_id: input.masjidId, status: { $in: [...LISTED] } });
      if (active >= BENEFICIARIES_ACTIVE_MAX) throw new StateError('BENEFICIARY_LIMIT_REACHED');
      await refuseStoppedVpa(content, input.masjidId, fields.vpa);
      await store.insertOne({
        _id: id,
        public_id: publicId,
        masjid_id: input.masjidId,
        ...fields,
        received_paise: toInt64(0),
        funded_permille: 0,
        ...(input.privateEnc === undefined ? {} : { private_enc: input.privateEnc }),
        status: 'active',
        masjid_visible: masjid['status'] === 'active',
        created_by: adminId,
        created_at: now,
        updated_at: now,
      });
      // 04 R13: the UPI details the person starts with, in their own history (purged with them — #160).
      await scoped(content, 'beneficiary_amount_history').insertOne({
        _id: newId(),
        beneficiary_id: id,
        masjid_id: input.masjidId,
        upi: { vpa_new: fields.vpa, payee_new: fields.payee_name },
        updated_by: adminId,
        created_at: now,
      });
    });
    await writeAudit(ctx, {
      action: 'beneficiary.create',
      masjidId: input.masjidId,
      targetType: 'beneficiaries',
      targetId: idText(id),
      meta: {
        category: fields.category,
        zakat_eligible: fields.zakat_eligible,
        consent_confirmed: true,
      },
      ...audit(input.requestId),
    });
    return { id: idText(id), publicId };
  });
}

/**
 * Replaces a listed person's details (the consent is confirmed again with every save). A new cap re-computes the
 * funded share; a cap at or below what was received fulfils the person. A changed UPI ID or payee name is audited
 * old → new (04 R13).
 *
 * @param input.privateEnc - a new ciphertext, `null` to remove the private phone / note, `undefined` to keep it.
 * @returns the person's status afterwards.
 *   A person whose UPI ID is switched off stays so, whatever is saved (F82).
 * @throws StateError MASJID_NOT_FOUND, BENEFICIARY_NOT_FOUND (unknown, or no longer listed), BENEFICIARY_INVALID,
 *   BENEFICIARY_UPI_STOPPED (changed to a UPI ID the Super Admin switched off in this masjid — F82).
 */
export async function updateBeneficiary(
  handle: DbHandle,
  scope: Scope,
  input: WriteOptions & {
    readonly id: UUID;
    readonly person: BeneficiaryInput;
    readonly privateEnc?: string | null | undefined;
  },
): Promise<{ status: BeneficiaryStatus }> {
  const adminId = adminOf(scope, input.masjidId);
  const fields = fieldsOf(input.person);
  checkPrivate(input.privateEnc);
  const now = input.now ?? new Date();
  return withTransaction(handle, scope, async (ctx) => {
    await ownMasjid(ctx, input.masjidId);
    const before = await ownPerson(ctx, input.masjidId, input.id, LISTED);
    const stopped = before['status'] === 'upi_stopped';
    const received = numberOf(before, 'received_paise') ?? 0;
    const permille = fundedPermille(received, input.person.capPaise);
    const fulfilled = !stopped && received >= input.person.capPaise;
    const fieldNames: string[] = [
      ...(
        ['display_name', 'category', 'reason', 'reason_locale', 'vpa', 'payee_name', 'zakat_eligible'] as const
      ).filter((name) => before[name] !== fields[name]),
      ...(numberOf(before, 'cap_paise') === input.person.capPaise ? [] : ['cap_paise']),
      ...(input.privateEnc === undefined ? [] : ['private']),
    ];
    const upiChanged = before['vpa'] !== fields.vpa || before['payee_name'] !== fields.payee_name;
    await contentWrite(ctx, input.masjidId, async (content) => {
      if (before['vpa'] !== fields.vpa) await refuseStoppedVpa(content, input.masjidId, fields.vpa);
      const matched = await scoped(content, 'beneficiaries').updateOne(
        { _id: input.id, masjid_id: input.masjidId, status: stopped ? 'upi_stopped' : 'active' },
        {
          $set: {
            ...fields,
            funded_permille: permille,
            ...(typeof input.privateEnc === 'string' ? { private_enc: input.privateEnc } : {}),
            ...(fulfilled ? { status: 'fulfilled', fulfilled_at: now, purge_after: purgeAt(now) } : {}),
            updated_at: now,
          },
          ...(input.privateEnc === null ? { $unset: { private_enc: '' } } : {}),
        },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_NOT_FOUND');
      if (upiChanged) {
        // 04 R13: old → new, in the person's own history (purged with them — #160); the audit says only "changed".
        await scoped(content, 'beneficiary_amount_history').insertOne({
          _id: newId(),
          beneficiary_id: input.id,
          masjid_id: input.masjidId,
          upi: {
            ...(text(before, 'vpa') === undefined ? {} : { vpa_old: text(before, 'vpa') }),
            vpa_new: fields.vpa,
            ...(text(before, 'payee_name') === undefined ? {} : { payee_old: text(before, 'payee_name') }),
            payee_new: fields.payee_name,
          },
          updated_by: adminId,
          created_at: now,
        });
      }
    });
    await writeAudit(ctx, {
      action: 'beneficiary.update',
      masjidId: input.masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      meta: {
        fields: fieldNames,
        ...(upiChanged ? { upi_changed: true } : {}),
        ...(fulfilled ? { fulfilled: true } : {}),
      },
      ...audit(input.requestId),
    });
    return { status: stopped ? 'upi_stopped' : fulfilled ? 'fulfilled' : 'active' };
  });
}

/**
 * "Update received" (B19): what the person has received so far, as the masjid reports it, with an append-only history
 * row (who, when). Reaching the cap sets `fulfilled` in the same transaction (hidden from the app, the 90-day purge
 * clock starts); a correction below the cap lists a fulfilled person again. While the person's UPI ID is switched off
 * (F82) only the amount changes: the status stays, whatever the amount.
 *
 * @returns the status and funded share (‰) afterwards.
 * @throws StateError MASJID_NOT_FOUND, BENEFICIARY_NOT_FOUND (unknown, closed or deleted), BENEFICIARY_INVALID (not
 *   whole paise in 0 … 10^12), BENEFICIARY_LIMIT_REACHED (a correction would list a 101st active person),
 *   BENEFICIARY_UPI_STOPPED (a correction would list a UPI ID that is switched off — F82).
 */
export async function setBeneficiaryReceived(
  handle: DbHandle,
  scope: Scope,
  input: WriteOptions & { readonly id: UUID; readonly receivedPaise: number },
): Promise<{ status: BeneficiaryStatus; fundedPermille: number }> {
  const adminId = adminOf(scope, input.masjidId);
  if (!Number.isSafeInteger(input.receivedPaise) || input.receivedPaise < 0 || input.receivedPaise > MAX_PAISE) {
    throw new StateError('BENEFICIARY_INVALID');
  }
  const now = input.now ?? new Date();
  return withTransaction(handle, scope, async (ctx) => {
    await ownMasjid(ctx, input.masjidId);
    const before = await ownPerson(ctx, input.masjidId, input.id, OPEN);
    const stopped = before['status'] === 'upi_stopped';
    const cap = numberOf(before, 'cap_paise') ?? 0;
    const permille = fundedPermille(input.receivedPaise, cap);
    const fulfilled = !stopped && input.receivedPaise >= cap;
    const wasFulfilled = before['status'] === 'fulfilled';
    await contentWrite(ctx, input.masjidId, async (content) => {
      const store = scoped(content, 'beneficiaries');
      if (wasFulfilled && !fulfilled) {
        const active = await store.count({ masjid_id: input.masjidId, status: { $in: [...LISTED] } });
        if (active >= BENEFICIARIES_ACTIVE_MAX) throw new StateError('BENEFICIARY_LIMIT_REACHED');
        // Listed again: not with a UPI ID that was switched off for someone else meanwhile (F82).
        await refuseStoppedVpa(content, input.masjidId, text(before, 'vpa') ?? '');
      }
      const amounts = {
        received_paise: toInt64(input.receivedPaise),
        received_updated_at: now,
        funded_permille: permille,
        updated_at: now,
      };
      const matched = await store.updateOne(
        {
          _id: input.id,
          masjid_id: input.masjidId,
          status: stopped ? 'upi_stopped' : { $in: ['active', 'fulfilled'] },
        },
        stopped
          ? { $set: amounts }
          : fulfilled
            ? {
                $set: {
                  ...amounts,
                  status: 'fulfilled',
                  // The clock keeps running from the first time the cap was reached.
                  ...(wasFulfilled ? {} : { fulfilled_at: now, purge_after: purgeAt(now) }),
                },
              }
            : { $set: { ...amounts, status: 'active' }, $unset: { fulfilled_at: '', purge_after: '' } },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_NOT_FOUND');
      await scoped(content, 'beneficiary_amount_history').insertOne({
        _id: newId(),
        beneficiary_id: input.id,
        masjid_id: input.masjidId,
        received_paise: toInt64(input.receivedPaise),
        updated_by: adminId,
        created_at: now,
      });
    });
    await writeAudit(ctx, {
      action: 'beneficiary.received',
      masjidId: input.masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      meta: { fulfilled },
      ...audit(input.requestId),
    });
    return { status: stopped ? 'upi_stopped' : fulfilled ? 'fulfilled' : 'active', fundedPermille: permille };
  });
}

/**
 * Takes a person off the list: `closed` (B19 "Close" — help is no longer needed) or `deleted` (entered by mistake, or
 * the person asked to be removed — 05 §1). Final; the person's data is purged 90 days later.
 *
 * @throws StateError MASJID_NOT_FOUND, BENEFICIARY_NOT_FOUND (unknown, or already closed / deleted).
 */
export async function endBeneficiary(
  handle: DbHandle,
  scope: Scope,
  input: WriteOptions & { readonly id: UUID; readonly as: 'closed' | 'deleted' },
): Promise<void> {
  adminOf(scope, input.masjidId);
  const now = input.now ?? new Date();
  await withTransaction(handle, scope, async (ctx) => {
    await ownMasjid(ctx, input.masjidId);
    const before = await ownPerson(ctx, input.masjidId, input.id, OPEN);
    await contentWrite(ctx, input.masjidId, async (content) => {
      const matched = await scoped(content, 'beneficiaries').updateOne(
        { _id: input.id, masjid_id: input.masjidId, status: { $in: [...OPEN] } },
        {
          $set: {
            status: input.as,
            closed_at: now,
            // A fulfilled person's clock is already running: closing never extends it.
            ...(before['purge_after'] instanceof Date ? {} : { purge_after: purgeAt(now) }),
            updated_at: now,
          },
          // Review L8: removed on request (or by mistake) — the encrypted phone / note go now, not in 90 days.
          ...(input.as === 'deleted' ? { $unset: { private_enc: '' } } : {}),
        },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_NOT_FOUND');
    });
    await writeAudit(ctx, {
      action: input.as === 'closed' ? 'beneficiary.close' : 'beneficiary.delete',
      masjidId: input.masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      ...audit(input.requestId),
    });
  });
}

/** What a stop / restore of a person's UPI ID changed: whose masjid, its owners (each is told), and the state after. */
export interface BeneficiaryUpiResult {
  readonly masjidId: UUID;
  readonly ownerIds: UUID[];
  readonly status: BeneficiaryStatus;
  /** False when it already was so: nothing was written (the caller still purges the CDN). */
  readonly changed: boolean;
  /** Names the switch that led to this state ({@link switchIdOf}); `null` when there never was one. */
  readonly switchId: string | null;
}

/** The earlier switched-off UPI IDs on a person's record. */
const refusedOf = (person: Doc) => (person['upi_refused'] ?? []) as readonly { vpa: string; at: Date }[]; // by schema

/** The person by id alone (the Super Admin works across masjids) with their masjid's owners. */
async function anyPerson(ctx: TxContext, id: UUID): Promise<{ person: Doc; masjidId: UUID; ownerIds: UUID[] }> {
  const person = (await scoped(ctx, 'beneficiaries').findOne({ _id: id })) as Doc | null; // `_id` as matched
  if (!person || person['status'] === 'deleted') throw new StateError('BENEFICIARY_NOT_FOUND');
  const masjidId = person['masjid_id'] as UUID; // a UUID by schema
  const owners = await scoped(ctx, 'masjid_admins').find({ masjid_id: masjidId, role: 'owner' }, { limit: 20 });
  return { person, masjidId, ownerIds: owners.map((owner) => owner['admin_id'] as UUID) }; // UUIDs by schema
}

/**
 * ★ F82 (DECISIONS #233): the Super Admin switches a listed person's UPI ID off. The person leaves the public list in
 * this transaction (the view shows `active` only); the caller purges the CDN. The masjid keeps the entry and can correct
 * or end it, but it is listed again only through {@link restoreBeneficiaryUpi}.
 *
 * An approved change of the masjid to the same ID, still on hold, needs a new approval ({@link withdrawApproval}).
 *
 * @param input.shownVpa - the UPI ID the Super Admin saw. If the masjid changed it in that moment, the person is hidden all
 *   the same and both IDs are off: the one that was meant can't come back for somebody else.
 * @param input.reason - 1–300 characters, shown to the masjid's admins; kept on the person (never in the audit log) and
 *   purged with them.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, BENEFICIARY_INVALID (reason, shown ID), PAYMENT_DETAILS_IN_TEXT (a UPI ID in it),
 *   BENEFICIARY_NOT_FOUND (unknown or deleted), BENEFICIARY_NOT_LISTED (fulfilled or closed: not shown to anyone).
 */
export async function stopBeneficiaryUpi(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly id: UUID;
    readonly shownVpa: string;
    readonly reason: string;
    readonly requestId?: string | undefined;
    readonly now?: Date | undefined;
  },
): Promise<BeneficiaryUpiResult> {
  const now = input.now ?? new Date();
  const actor = requireSuper(scope, { stepUp: true, now });
  const reason = input.reason.trim();
  const shownVpa = normalizeVpa(input.shownVpa);
  if (reason.length < 1 || reason.length > 300 || !isValidVpa(shownVpa)) throw new StateError('BENEFICIARY_INVALID');
  refusePaymentDetails(reason);
  return withTransaction(handle, scope, async (ctx) => {
    const { person, masjidId, ownerIds } = await anyPerson(ctx, input.id);
    const switchId = () => switchIdOf(ctx, masjidId, input.id, 'beneficiary.upi_stop');
    if (person['status'] === 'upi_stopped')
      return { masjidId, ownerIds, status: 'upi_stopped', changed: false, switchId: await switchId() };
    if (person['status'] !== 'active') throw new StateError('BENEFICIARY_NOT_LISTED');
    const vpa = text(person, 'vpa') ?? '';
    const changedMeanwhile = vpaKey(vpa) !== vpaKey(shownVpa);
    await contentWrite(ctx, masjidId, async (content) => {
      const matched = await scoped(content, 'beneficiaries').updateOne(
        { _id: input.id, status: 'active' },
        {
          $set: {
            status: 'upi_stopped',
            upi_stopped_at: now,
            upi_stopped_by: actor.adminId,
            upi_stopped_vpa: vpa,
            upi_stop_reason: reason,
            ...(changedMeanwhile ? { upi_refused: [...refusedOf(person), { vpa: shownVpa, at: now }] } : {}),
            updated_at: now,
          },
        },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_NOT_LISTED');
    });
    let withdrawn = await withdrawApproval(ctx, masjidId, now, vpa);
    if (changedMeanwhile) withdrawn = (await withdrawApproval(ctx, masjidId, now, shownVpa)) || withdrawn;
    await writeAudit(ctx, {
      action: 'beneficiary.upi_stop',
      masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      ...(withdrawn ? { meta: { request_back_to_pending: true } } : {}),
      ...audit(input.requestId),
    });
    return { masjidId, ownerIds, status: 'upi_stopped', changed: true, switchId: await switchId() };
  });
}

/** Removes the fields of a switch-off. */
const NO_STOP = { upi_stopped_at: '', upi_stopped_by: '', upi_stopped_vpa: '', upi_stop_reason: '' } as const;

/**
 * ★ F82 (DECISIONS #233): the Super Admin lists the person again, with the UPI ID they were shown (`expectedVpa`) — if
 * the masjid changed it in between, nothing happens and the Super Admin looks again. A person who received what they need
 * meanwhile becomes `fulfilled` instead (not listed; the 90-day purge clock starts). If the ID that was switched off is a
 * different one, it stays off in this masjid (`upi_refused`).
 *
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, BENEFICIARY_NOT_FOUND (unknown or deleted), BENEFICIARY_UPI_NOT_STOPPED,
 *   BENEFICIARY_UPI_CHANGED (the UPI ID is no longer `expectedVpa`).
 */
export async function restoreBeneficiaryUpi(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly id: UUID;
    readonly expectedVpa: string;
    readonly requestId?: string | undefined;
    readonly now?: Date | undefined;
  },
): Promise<BeneficiaryUpiResult> {
  const now = input.now ?? new Date();
  requireSuper(scope, { stepUp: true, now });
  return withTransaction(handle, scope, async (ctx) => {
    const { person, masjidId, ownerIds } = await anyPerson(ctx, input.id);
    if (person['vpa'] !== normalizeVpa(input.expectedVpa)) throw new StateError('BENEFICIARY_UPI_CHANGED');
    const switchId = () => switchIdOf(ctx, masjidId, input.id, 'beneficiary.upi_restore');
    // Not switched off (any more): a second try only repeats the purge and the alerts, also when the first ended in `fulfilled`.
    const current = person['status'];
    if (current === 'active' || current === 'fulfilled')
      return { masjidId, ownerIds, status: current, changed: false, switchId: await switchId() };
    const fulfilled = (numberOf(person, 'received_paise') ?? 0) >= (numberOf(person, 'cap_paise') ?? 0);
    const status = fulfilled ? 'fulfilled' : 'active';
    const allowed = vpaKey(input.expectedVpa);
    const refused = [
      ...refusedOf(person),
      { vpa: text(person, 'upi_stopped_vpa') ?? '', at: person['upi_stopped_at'] as Date }, // set while it is off
    ].filter((entry) => vpaKey(entry.vpa) !== allowed);
    await contentWrite(ctx, masjidId, async (content) => {
      const matched = await scoped(content, 'beneficiaries').updateOne(
        { _id: input.id, status: 'upi_stopped', vpa: person['vpa'] },
        {
          $set: {
            status,
            ...(fulfilled ? { fulfilled_at: now, purge_after: purgeAt(now) } : {}),
            ...(refused.length > 0 ? { upi_refused: refused } : {}),
            updated_at: now,
          },
          $unset: { ...NO_STOP, ...(refused.length > 0 ? {} : { upi_refused: '' }) },
        },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_UPI_NOT_STOPPED');
    });
    await writeAudit(ctx, {
      action: 'beneficiary.upi_restore',
      masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      meta: { fulfilled },
      ...audit(input.requestId),
    });
    return { masjidId, ownerIds, status, changed: true, switchId: await switchId() };
  });
}

/**
 * ★ F82 (DECISIONS #233, note of the review U1): the Super Admin lets a switched-off UPI ID be used again although no
 * listed person has it — it was switched off by mistake, and the person got what they need, was closed or
 * deleted, or has another ID by now. Nothing becomes visible by this; the masjid can type the ID in again. If other records of the masjid hold the same ID,
 * it stays off until those are cleared too.
 *
 * @param input.vpa - the ID as the Super Admin was shown it.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, BENEFICIARY_NOT_FOUND (unknown, or purged), BENEFICIARY_UPI_NOT_STOPPED
 *   (nothing to clear on this person: use {@link restoreBeneficiaryUpi} while they are switched off).
 */
export async function allowBeneficiaryUpi(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly id: UUID;
    readonly vpa: string;
    readonly requestId?: string | undefined;
    readonly now?: Date | undefined;
  },
): Promise<{ readonly masjidId: UUID }> {
  const now = input.now ?? new Date();
  requireSuper(scope, { stepUp: true, now });
  const allowed = vpaKey(input.vpa);
  return withTransaction(handle, scope, async (ctx) => {
    const person = (await scoped(ctx, 'beneficiaries').findOne({ _id: input.id })) as Doc | null; // `_id` as matched
    if (!person) throw new StateError('BENEFICIARY_NOT_FOUND');
    const masjidId = person['masjid_id'] as UUID; // a UUID by schema
    const refused = refusedOf(person);
    const left = refused.filter((entry) => vpaKey(entry.vpa) !== allowed);
    const stopped = text(person, 'upi_stopped_vpa');
    const clearStop = person['status'] !== 'upi_stopped' && stopped !== undefined && vpaKey(stopped) === allowed;
    if (!clearStop && left.length === refused.length) throw new StateError('BENEFICIARY_UPI_NOT_STOPPED');
    await contentWrite(ctx, masjidId, async (content) => {
      const matched = await scoped(content, 'beneficiaries').updateOne(
        { _id: input.id, status: person['status'] },
        {
          $set: { ...(left.length > 0 ? { upi_refused: left } : {}), updated_at: now },
          $unset: { ...(clearStop ? NO_STOP : {}), ...(left.length > 0 ? {} : { upi_refused: '' }) },
        },
      );
      if (matched !== 1) throw new StateError('BENEFICIARY_UPI_NOT_STOPPED');
    });
    await writeAudit(ctx, {
      action: 'beneficiary.upi_allow',
      masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      ...audit(input.requestId),
    });
    return { masjidId };
  });
}

/**
 * Returns a person's encrypted private phone / note for decryption by the API, and audits the view (02 §4.1: only the
 * masjid's own admins, only through this function — `private_enc` is hidden from every generic read).
 *
 * @returns the `v1:…` ciphertext, or `null` when nothing private is stored.
 * @throws StateError MASJID_NOT_FOUND (outside the scope — also for the Super Admin), BENEFICIARY_NOT_FOUND.
 */
export async function readBeneficiaryPrivate(
  handle: DbHandle,
  scope: Scope,
  input: WriteOptions & { readonly id: UUID },
): Promise<string | null> {
  adminOf(scope, input.masjidId);
  return withTransaction(handle, scope, async (ctx) => {
    await ownMasjid(ctx, input.masjidId);
    // Raw read of the one hidden field, confined to the caller's own masjid (checked above and in the filter).
    const person = await ctx.db.collection<{ _id: UUID; private_enc?: string }>('beneficiaries').findOne(
      // Review L8: only while the masjid still works with the person — never after close / delete.
      { _id: input.id, masjid_id: input.masjidId, status: { $in: [...OPEN] } },
      { session: ctx.session, projection: { private_enc: 1 } },
    );
    if (!person) throw new StateError('BENEFICIARY_NOT_FOUND');
    await writeAudit(ctx, {
      action: 'beneficiary.private_view',
      masjidId: input.masjidId,
      targetType: 'beneficiaries',
      targetId: idText(input.id),
      ...audit(input.requestId),
    });
    return person.private_enc ?? null;
  });
}

/**
 * The `retention` job's part for needy people (02 §6, `mc_system`): people whose `purge_after` has passed are deleted
 * for good, with their amount history. Idempotent; no version bump (they left the public list 90 days earlier).
 *
 * @param input.dryRun - only count who is due, change nothing (F108).
 * @returns how many people were purged (in a dry run: would be).
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function purgeBeneficiaries(
  handle: DbHandle,
  scope: Scope,
  input: { readonly now?: Date | undefined; readonly dryRun?: boolean | undefined } = {},
): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const now = input.now ?? new Date();
  const db = await handle.db();
  const due = await db
    .collection<Doc>('beneficiaries')
    .find({ purge_after: { $lte: now } }, { projection: { _id: 1 }, limit: 1000 })
    .toArray();
  if (input.dryRun) return due.length;
  let purged = 0;
  for (const { _id } of due) {
    purged += await withTransaction(handle, scope, async (ctx) => {
      await ctx.db
        .collection<Doc>('beneficiary_amount_history')
        .deleteMany({ beneficiary_id: _id }, { session: ctx.session });
      const result = await ctx.db
        .collection<Doc>('beneficiaries')
        .deleteOne({ _id, purge_after: { $lte: now } }, { session: ctx.session });
      return result.deletedCount;
    });
  }
  return purged;
}
