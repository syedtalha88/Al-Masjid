// Payment profile reads (PHASE_05 T5.2): the admin's B8 "UPI setup / change" status and the Super Admin's C4 queue.
// Both through the policy gateway (admin: own masjids; Super Admin: all). Writes live only in `state/payment.ts`.
import type { Document, UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import { StateError } from '../effects.ts';
import { BENEFICIARIES_ACTIVE_MAX } from '../schema/beneficiaries.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { requireSuper } from '../state/guards.ts';
import { idText } from '../values.ts';
import { requireOwnMasjid } from './admin.ts';
import { need, text } from './read.ts';

export type PaymentRequestStatus = 'pending' | 'approved_on_hold' | 'rejected';

export interface LivePayment {
  readonly vpa: string;
  readonly payeeName: string;
  readonly effectiveAt: string;
}

export interface PaymentRequestRow {
  readonly id: string;
  readonly status: PaymentRequestStatus;
  readonly vpa: string;
  readonly payeeName: string;
  readonly note?: string;
  readonly requestedAt: string;
  readonly reviewedAt?: string;
  readonly effectiveAt?: string;
  readonly rejectReason?: string;
  /** Closed without a decision: the admin who asked was removed or shut out (DECISIONS #161). */
  readonly rejectCode?: 'requester_removed';
}

const iso = (doc: Document, key: string): string | undefined => {
  const value: unknown = doc[key];
  return value instanceof Date ? value.toISOString() : undefined;
};

const liveOf = (doc: Document): LivePayment => ({
  vpa: need(doc, 'vpa'),
  payeeName: need(doc, 'payee_name'),
  effectiveAt: iso(doc, 'effective_at') ?? iso(doc, 'updated_at') ?? new Date(0).toISOString(),
});

/** Details the Super Admin switched off (F82, DECISIONS #233): in no public view; the masjid sees which and why. */
export interface StoppedPayment {
  readonly vpa: string;
  readonly payeeName: string;
  readonly stoppedAt: string;
  readonly reason: string;
}

const stoppedOf = (doc: Document): StoppedPayment => ({
  vpa: need(doc, 'vpa'),
  payeeName: need(doc, 'payee_name'),
  stoppedAt: iso(doc, 'stopped_at') ?? new Date(0).toISOString(),
  reason: text(doc, 'stop_reason') ?? '',
});

const requestOf = (doc: Document): PaymentRequestRow => {
  const note = text(doc, 'request_note');
  const reviewedAt = iso(doc, 'reviewed_at');
  const effectiveAt = iso(doc, 'effective_at');
  const rejectReason = text(doc, 'reject_reason');
  const rejectCode = text(doc, 'reject_code') === 'requester_removed' ? 'requester_removed' : undefined;
  return {
    id: idText(doc['_id'] as UUID), // a UUID by schema
    status: doc['status'] as PaymentRequestStatus, // the caller's filter
    vpa: need(doc, 'vpa'),
    payeeName: need(doc, 'payee_name'),
    ...(note === undefined ? {} : { note }),
    requestedAt: iso(doc, 'created_at') ?? new Date(0).toISOString(),
    ...(reviewedAt === undefined ? {} : { reviewedAt }),
    ...(effectiveAt === undefined ? {} : { effectiveAt }),
    ...(rejectReason === undefined ? {} : { rejectReason }),
    ...(rejectCode === undefined ? {} : { rejectCode }),
  };
};

/**
 * `GET /masjids/:id/payment` (B8): the live details, and the request to show — the open one, or else the latest
 * rejection decided after the live details went live (so the admin sees why; an older one is history). `stopped`: the
 * details the Super Admin switched off (F82) — then nothing is live.
 *
 * @throws StateError MASJID_NOT_FOUND outside the admin's masjids.
 */
export async function getAdminPayment(
  handle: DbHandle,
  scope: Scope,
  masjidId: UUID,
): Promise<{ active: LivePayment | null; stopped: StoppedPayment | null; request: PaymentRequestRow | null }> {
  requireOwnMasjid(scope, masjidId);
  const db = await handle.db();
  const docs = await scoped({ scope, db }, 'payment_profiles').find(
    { masjid_id: masjidId, status: { $in: ['active', 'stopped', 'pending', 'approved_on_hold', 'rejected'] } },
    { sort: { created_at: -1 }, limit: 20 },
  );
  const active = docs.find((doc) => doc['status'] === 'active');
  const stopped = docs.find((doc) => doc['status'] === 'stopped');
  const open = docs.find((doc) => doc['status'] === 'pending' || doc['status'] === 'approved_on_hold');
  const rejected = docs.find((doc) => doc['status'] === 'rejected');
  // A rejection decided after the live details went live is news for the admin; an older one is history.
  const latest = active ?? stopped;
  const liveSince = latest ? iso(latest, 'effective_at') : undefined;
  const recentRejection =
    rejected &&
    (liveSince === undefined || (iso(rejected, 'reviewed_at') ?? iso(rejected, 'updated_at') ?? '') >= liveSince)
      ? rejected
      : undefined; // a request closed without a review (#161) counts from its closing
  const request = open ?? recentRejection;
  return {
    active: active ? liveOf(active) : null,
    stopped: !active && stopped ? stoppedOf(stopped) : null,
    request: request ? requestOf(request) : null,
  };
}

export interface PaymentHistoryEntry {
  readonly vpa: string;
  readonly payeeName: string;
  /** `stopped`: switched off by the Super Admin (F82) — also when a newer change has replaced them since. */
  readonly status: 'superseded' | 'rejected' | 'stopped';
  readonly at: string;
}

export interface SuperPaymentRow extends PaymentRequestRow {
  readonly masjid: { readonly id: string; readonly name: string; readonly city: string };
  readonly requestedBy: { readonly id: string; readonly displayName: string };
  /** The details live now — C4 shows old and new side by side. */
  readonly current: LivePayment | null;
  /** 07 C4: earlier details and refused requests of the masjid, newest first (≤ {@link HISTORY_MAX}). */
  readonly history: PaymentHistoryEntry[];
}

/** History entries C4 shows per request. */
const HISTORY_MAX = 5;

/** Most open requests C4 lists at once (oldest first). */
const QUEUE_MAX = 100;

/**
 * `GET /payments/pending` (C4): open requests — pending, and on hold (which the Super Admin can still stop) — oldest
 * first, each with its masjid, the requesting admin and the details live now.
 *
 * @throws StateError FORBIDDEN unless the Super Admin.
 */
export async function listOpenPayments(handle: DbHandle, scope: Scope): Promise<{ requests: SuperPaymentRow[] }> {
  requireSuper(scope);
  const db = await handle.db();
  const ctx = { scope, db };
  const open = await scoped(ctx, 'payment_profiles').find(
    { open: true },
    { sort: { created_at: 1 }, limit: QUEUE_MAX },
  );
  if (open.length === 0) return { requests: [] };
  const masjidIds = open.map((doc) => doc['masjid_id'] as UUID); // UUIDs by schema
  const adminIds = open.map((doc) => doc['requested_by'] as UUID);
  const [masjids, admins, live, past] = await Promise.all([
    scoped(ctx, 'masjids').find({ _id: { $in: masjidIds } }),
    scoped(ctx, 'admin_users').find({ _id: { $in: adminIds } }),
    scoped(ctx, 'payment_profiles').find({ masjid_id: { $in: masjidIds }, status: 'active' }),
    scoped(ctx, 'payment_profiles').find(
      { masjid_id: { $in: masjidIds }, status: { $in: ['superseded', 'rejected', 'stopped'] } },
      { sort: { updated_at: -1 }, limit: QUEUE_MAX * HISTORY_MAX },
    ),
  ]);
  const historyOf = new Map<string, PaymentHistoryEntry[]>();
  for (const doc of past) {
    const key = idText(doc['masjid_id'] as UUID); // a UUID by schema
    const list = historyOf.get(key) ?? [];
    if (list.length >= HISTORY_MAX) continue;
    list.push({
      vpa: need(doc, 'vpa'),
      payeeName: need(doc, 'payee_name'),
      // the filter above
      status: iso(doc, 'stopped_at') === undefined ? (doc['status'] as PaymentHistoryEntry['status']) : 'stopped',
      at: iso(doc, 'updated_at') ?? new Date(0).toISOString(),
    });
    historyOf.set(key, list);
  }
  const byId = (docs: Document[]) => new Map(docs.map((doc) => [idText(doc['_id'] as UUID), doc])); // UUIDs by schema
  const masjidMap = byId(masjids);
  const adminMap = byId(admins);
  const liveMap = new Map(live.map((doc) => [idText(doc['masjid_id'] as UUID), doc]));
  return {
    requests: open.map((doc) => {
      const masjidId = idText(doc['masjid_id'] as UUID);
      const adminId = idText(doc['requested_by'] as UUID);
      const masjid = masjidMap.get(masjidId);
      const current = liveMap.get(masjidId);
      return {
        ...requestOf(doc),
        masjid: {
          id: masjidId,
          name: masjid ? need(masjid, 'name') : '',
          city: masjid ? (text(masjid, 'city') ?? '') : '',
        },
        requestedBy: { id: adminId, displayName: text(adminMap.get(adminId) ?? {}, 'display_name') ?? '' },
        current: current ? liveOf(current) : null,
        history: historyOf.get(masjidId) ?? [],
      };
    }),
  };
}

export interface MasjidUpi {
  /** The masjid's own details: live now, or switched off (`stopped` set); `null` when there are none. */
  readonly payment:
    | (LivePayment & { readonly id: string; readonly stopped: { readonly at: string; readonly reason: string } | null })
    | null;
  /** Needy people whose UPI ID is shown to donors, or was switched off (then `stopped` is set), stopped first. */
  readonly people: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly vpa: string;
    readonly payeeName: string;
    readonly stopped: { readonly at: string; readonly reason: string; readonly vpa: string } | null;
  }[];
}

/**
 * `GET /super/masjids/:id/upi` (F82, DECISIONS #233): every UPI ID the masjid shows donors now, and those the Super
 * Admin switched off — what "Stop showing this UPI ID" and "Show it again" work on. Works for a suspended masjid.
 *
 * @throws StateError FORBIDDEN unless the Super Admin; MASJID_NOT_FOUND.
 */
export async function getMasjidUpi(handle: DbHandle, scope: Scope, masjidId: UUID): Promise<MasjidUpi> {
  requireSuper(scope);
  const db = await handle.db();
  const ctx = { scope, db };
  const [masjid, details, people] = await Promise.all([
    scoped(ctx, 'masjids').findOne({ _id: masjidId }),
    scoped(ctx, 'payment_profiles').find(
      { masjid_id: masjidId, status: { $in: ['active', 'stopped'] } },
      { sort: { updated_at: -1 }, limit: 5 },
    ),
    scoped(ctx, 'beneficiaries').find(
      { masjid_id: masjidId, status: { $in: ['active', 'upi_stopped'] } },
      { sort: { created_at: 1 }, limit: BENEFICIARIES_ACTIVE_MAX * 2 },
    ),
  ]);
  if (!masjid) throw new StateError('MASJID_NOT_FOUND');
  const own = details.find((doc) => doc['status'] === 'active') ?? details[0];
  const rows = people.map((doc) => ({
    id: idText(doc['_id'] as UUID), // a UUID by schema
    displayName: need(doc, 'display_name'),
    vpa: need(doc, 'vpa'),
    payeeName: need(doc, 'payee_name'),
    stopped:
      doc['status'] === 'upi_stopped'
        ? {
            at: iso(doc, 'upi_stopped_at') ?? new Date(0).toISOString(),
            reason: text(doc, 'upi_stop_reason') ?? '',
            vpa: text(doc, 'upi_stopped_vpa') ?? '',
          }
        : null,
  }));
  return {
    payment: own
      ? {
          id: idText(own['_id'] as UUID), // a UUID by schema
          ...liveOf(own),
          stopped: own['status'] === 'stopped' ? { at: stoppedOf(own).stoppedAt, reason: stoppedOf(own).reason } : null,
        }
      : null,
    people: [...rows.filter((row) => row.stopped !== null), ...rows.filter((row) => row.stopped === null)],
  };
}
