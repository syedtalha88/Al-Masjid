// The UPI change-lock over HTTP (03 §4 "Payment", §5 "Payments", 04 R1, PHASE_05 T5.2). An admin reads the status and
// a masjid owner requests a change (the Super Admin and the other owners are alerted — #161); the Super Admin lists
// open requests, approves ★ (fresh step-up — at the route and again in the state function) or rejects (every owner is
// alerted either way). Nothing here makes details live: only the worker's `payment-activate` job does, after the hold.
// F82 (DECISIONS #233): the Super Admin switches one UPI ID off — the masjid's own, or a needy person's — ★ with a
// reason, and can show the same one again ★. Both purge the masjid's CDN tag like a takedown and tell its owners and
// every Super Admin; pressing again when it is already so purges again and tells whoever could not be told before.
import { type DbHandle, idText, parseId } from '@mc/db';
import { getAdminPayment, getMasjidUpi, listOpenPayments } from '@mc/db/repos';
import {
  allowBeneficiaryUpi,
  approvePaymentChange,
  PAYMENT_HOLD_MIN_PRODUCTION,
  rejectPaymentChange,
  requestPaymentChange,
  restoreBeneficiaryUpi,
  restorePaymentProfile,
  stopBeneficiaryUpi,
  stopPaymentProfile,
} from '@mc/db/state';
import {
  adminPaymentSchema,
  beneficiaryUpiRestoreSchema,
  beneficiaryUpiStopSchema,
  masjidUpiSchema,
  paymentApprovedSchema,
  paymentRequestedSchema,
  paymentRequestSchema,
  reasonSchema,
  superPaymentListSchema,
  upiSwitchResultSchema,
} from '@mc/shared/contracts';
import { z } from 'zod';

import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import type { AlertService } from '../queue/alerts.ts';
import type { CdnPurgeService } from '../queue/cdn.ts';

export interface PaymentRouteDeps {
  readonly db: DbHandle;
  /** Alert pushes (T4.6): the Super Admin and the other owners on a request, every owner on a decision (#161). */
  readonly alerts?: AlertService | undefined;
  /** CDN purge (worker job) after a switch-off (F82); absent in unit tests. */
  readonly cdn?: CdnPurgeService | undefined;
  /** env `PAYMENT_HOLD_MINUTES` (≥ 1440 in production — env.ts); 24 h when not given. */
  readonly paymentHoldMinutes?: number | undefined;
}

const MasjidParams = z.object({ masjidId: z.string().max(64) });
const IdParams = z.object({ id: z.string().max(64) });
const Empty = z.object({});

function masjidIdOf(text: string) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, 'MASJID_NOT_FOUND');
  return id;
}

/** A payment request id from the path; a malformed one answers like an unknown one. */
function profileIdOf(text: string) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, 'PAYMENT_NOT_FOUND');
  return id;
}

/**
 * Who hears about a decision (DECISIONS #161, F69): every owner of the masjid, and the requester (an owner when they
 * asked; kept if they were since made an editor). At most 5 admins per masjid.
 */
type Id = Parameters<typeof idText>[0];
function recipients(decided: { readonly requestedBy: Id; readonly ownerIds: readonly Id[] }): string[] {
  return [...new Set([decided.requestedBy, ...decided.ownerIds].map((id) => idText(id)))].sort(); // stable order
}

/** B8: the masjid admin's routes (mounted under `/api/admin/v1`). */
export function adminPaymentRoutes(deps: PaymentRouteDeps): RouteDefinition[] {
  const { db } = deps;
  const writes = [{ bucket: 'adminWrites', key: 'session' }] as const;
  return [
    defineRoute({
      method: 'get',
      path: '/masjids/:masjidId/payment',
      summary: 'UPI details shown to followers now, and the change request in progress (B8)',
      tags: ['masjid'],
      auth: 'session',
      request: { params: MasjidParams },
      responses: { 200: adminPaymentSchema },
      handler: async ({ auth, params, reply }) =>
        reply(200, await getAdminPayment(db, auth.scope, masjidIdOf(params.masjidId))),
    }),
    defineRoute({
      method: 'post',
      path: '/masjids/:masjidId/payment/requests',
      summary: 'Ask to set or change the UPI details — live only after Super Admin approval and the hold (04 R1)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: MasjidParams, body: paymentRequestSchema },
      responses: { 201: paymentRequestedSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const created = await requestPaymentChange(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          vpa: body.vpa,
          payeeName: body.payeeName,
          note: body.note,
          sessionId: auth.session.sessionId,
          now: clock.now(),
          requestId,
        });
        await deps.alerts?.raise({ type: 'payment_request', to: { kind: 'super' }, key: created.id });
        // #161: every owner hears about it at once — the requester's other phones too, so a hijacked session is
        // noticed even in a masjid with a single owner.
        await deps.alerts?.raise({
          type: 'payment_request_owner',
          to: { kind: 'admins', adminIds: created.ownerIds.map((id) => idText(id)).sort() },
          key: created.id,
          masjidId: idText(masjidIdOf(params.masjidId)),
        });
        return reply(201, { id: created.id });
      },
    }),
  ];
}

/** A needy person's id from the path; a malformed one answers like an unknown one. */
function personIdOf(text: string) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, 'BENEFICIARY_NOT_FOUND');
  return id;
}

/**
 * After a switch: the masjid's cached responses go (with takedown priority), then everyone who must know is told. Also
 * when the call is made again: what could not be queued the first time (Redis down) is then queued. The alerts name the
 * switch itself, so nobody hears about it twice.
 */
async function afterUpiSwitch(
  deps: PaymentRouteDeps,
  result: {
    readonly masjidId: Id;
    readonly ownerIds: readonly Id[];
    readonly changed: boolean;
    readonly switchId: string | null;
  },
  alert: {
    readonly owners: 'payment_stopped' | 'payment_restored' | 'needy_upi_stopped' | 'needy_upi_restored';
    readonly supers: 'super_upi_stopped' | 'super_upi_restored';
    readonly targetId: string;
    readonly now: Date;
  },
) {
  const purge = `upi.${alert.targetId}.${String(alert.now.getTime())}`;
  const cdnPurgeQueued = (await deps.cdn?.purgeTags([`m-${idText(result.masjidId)}`], purge)) ?? false;
  const told: boolean[] = [];
  if (result.switchId !== null) {
    const key = result.switchId;
    const adminIds = [...new Set(result.ownerIds.map((id) => idText(id)))].sort();
    const raise = async (input: Parameters<AlertService['raise']>[0]) => {
      told.push((await deps.alerts?.raise(input)) ?? false);
    };
    if (adminIds.length > 0)
      await raise({ type: alert.owners, to: { kind: 'admins', adminIds }, key, masjidId: idText(result.masjidId) });
    await raise({ type: alert.supers, to: { kind: 'super' }, key });
  }
  return { changed: result.changed, cdnPurgeQueued, alertsQueued: !told.includes(false) };
}

/** C4: the Super Admin's routes (mounted under `/api/super/v1`). */
export function superPaymentRoutes(deps: PaymentRouteDeps): RouteDefinition[] {
  const { db } = deps;
  const holdMinutes = deps.paymentHoldMinutes ?? PAYMENT_HOLD_MIN_PRODUCTION;
  const writes = [{ bucket: 'adminWrites', key: 'session' }] as const;
  return [
    defineRoute({
      method: 'get',
      path: '/payments/pending',
      summary: 'Open UPI change requests — pending and on hold — oldest first, with the live details (C4)',
      tags: ['super'],
      auth: 'super',
      responses: { 200: superPaymentListSchema },
      handler: async ({ auth, reply }) => reply(200, await listOpenPayments(db, auth.scope)),
    }),
    defineRoute({
      method: 'post',
      path: '/payments/:id/approve',
      summary: '★ Approve a UPI change — it goes live after the hold (PAYMENT_HOLD_MINUTES, ≥ 24 h in production)',
      tags: ['super'],
      auth: 'super_step_up', // ★ at the route too (04 §5); approvePaymentChange checks it again
      rateLimit: writes,
      request: { params: IdParams, body: Empty },
      responses: { 200: paymentApprovedSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const approved = await approvePaymentChange(db, auth.scope, {
          profileId: profileIdOf(params.id),
          holdMinutes,
          now: clock.now(),
          requestId,
        });
        await deps.alerts?.raise({
          type: 'payment_approved',
          to: { kind: 'admins', adminIds: recipients(approved) },
          key: params.id,
          masjidId: idText(approved.masjidId),
        });
        return reply(200, { effectiveAt: approved.effectiveAt.toISOString() });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/payments/:id/reject',
      summary: 'Turn down a UPI change — while pending, or during the hold to stop it (DECISIONS #146)',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: { params: IdParams, body: reasonSchema },
      responses: { 204: Empty },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const rejected = await rejectPaymentChange(db, auth.scope, {
          profileId: profileIdOf(params.id),
          reason: body.reason,
          now: clock.now(),
          requestId,
        });
        await deps.alerts?.raise({
          type: 'payment_rejected',
          to: { kind: 'admins', adminIds: recipients(rejected) },
          key: params.id,
          masjidId: idText(rejected.masjidId),
        });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/masjids/:id/upi',
      summary: 'Every UPI ID a masjid shows donors — its own and needy people’s — and those switched off (F82)',
      tags: ['super'],
      auth: 'super',
      request: { params: IdParams },
      responses: { 200: masjidUpiSchema },
      handler: async ({ auth, params, reply }) => {
        const upi = await getMasjidUpi(db, auth.scope, masjidIdOf(params.id));
        const others = <T extends { readonly alsoShown: readonly unknown[] }>(entry: T) => ({
          ...entry,
          alsoShown: [...entry.alsoShown] as T['alsoShown'][number][],
        });
        return reply(200, {
          payment: upi.payment && others(upi.payment),
          people: upi.people.map(others),
          blocked: [...upi.blocked],
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/payments/:id/stop',
      summary:
        '★ Stop showing a masjid’s live UPI details at once; an approved change on hold needs a new approval (F82)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: IdParams, body: reasonSchema },
      responses: { 200: upiSwitchResultSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const [profileId, now] = [profileIdOf(params.id), clock.now()];
        const result = await stopPaymentProfile(db, auth.scope, { profileId, reason: body.reason, now, requestId });
        const targetId = idText(profileId);
        const alert = { owners: 'payment_stopped', supers: 'super_upi_stopped', targetId, now } as const;
        return reply(200, await afterUpiSwitch(deps, result, alert));
      },
    }),
    defineRoute({
      method: 'post',
      path: '/payments/:id/restore',
      summary: '★ Show switched-off UPI details again — the same ones only; others take the change-lock (F82)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: IdParams, body: Empty },
      responses: { 200: upiSwitchResultSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const [profileId, now] = [profileIdOf(params.id), clock.now()];
        const result = await restorePaymentProfile(db, auth.scope, { profileId, now, requestId });
        const targetId = idText(profileId);
        const alert = { owners: 'payment_restored', supers: 'super_upi_restored', targetId, now } as const;
        return reply(200, await afterUpiSwitch(deps, result, alert));
      },
    }),
    defineRoute({
      method: 'post',
      path: '/beneficiaries/:id/upi-stop',
      summary: '★ Stop showing a needy person’s UPI ID: the person leaves the public list at once (F82)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: IdParams, body: beneficiaryUpiStopSchema },
      responses: { 200: upiSwitchResultSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const [id, now] = [personIdOf(params.id), clock.now()];
        const { vpa: shownVpa, reason } = body;
        const result = await stopBeneficiaryUpi(db, auth.scope, { id, shownVpa, reason, now, requestId });
        const alert = { owners: 'needy_upi_stopped', supers: 'super_upi_stopped', targetId: idText(id), now } as const;
        return reply(200, await afterUpiSwitch(deps, result, alert));
      },
    }),
    defineRoute({
      method: 'post',
      path: '/beneficiaries/:id/upi-restore',
      summary: '★ List the person again with the UPI ID shown to the Super Admin (409 when it changed since) (F82)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: IdParams, body: beneficiaryUpiRestoreSchema },
      responses: { 200: upiSwitchResultSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const [id, now] = [personIdOf(params.id), clock.now()];
        const result = await restoreBeneficiaryUpi(db, auth.scope, { id, expectedVpa: body.vpa, now, requestId });
        const alert = {
          owners: 'needy_upi_restored',
          supers: 'super_upi_restored',
          targetId: idText(id),
          now,
        } as const;
        return reply(200, await afterUpiSwitch(deps, result, alert));
      },
    }),
    defineRoute({
      method: 'post',
      path: '/beneficiaries/:id/upi-allow',
      summary:
        '★ Let a switched-off UPI ID be used again that no listed person has (the person was closed, deleted or has another ID); nothing is shown by this (F82)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: IdParams, body: beneficiaryUpiRestoreSchema },
      responses: { 204: Empty },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const [id, now] = [personIdOf(params.id), clock.now()];
        await allowBeneficiaryUpi(db, auth.scope, { id, vpa: body.vpa, now, requestId });
        // Nothing is shown by this, so the masjid isn't told; the other Super Admins are, as for every lifted switch-off.
        void deps.alerts?.raise({
          type: 'super_upi_restored',
          to: { kind: 'super' },
          key: `${idText(id)}.${String(now.getTime())}`,
        });
        return reply(204, {});
      },
    }),
  ];
}
