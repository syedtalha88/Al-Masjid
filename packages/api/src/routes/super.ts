// Super Admin API (03 §5, PHASE_01 T1.11): dashboard, masjids, admins, settings, audit. Mounted under `/api/super`
// behind the router-level role guard (app.ts); ★ routes additionally need a step-up in the last 5 minutes. All changes
// go through the state functions (scope checks, visibility mirror, version bump, audit) — routes only validate input
// and shape output.
import { randomUUID } from 'node:crypto';

import { type DbHandle, idText, parseId } from '@mc/db';
import {
  type AdminOfMasjid,
  getDashboard,
  getMasjidDetail,
  getPushStats,
  getSettings,
  listAudit,
  listChangeRequests,
  listMasjids,
  listModerationQueue,
  listPilotMasjidIds,
  listSectionsForSuper,
  listSuperAdmins,
  type MasjidRow,
} from '@mc/db/repos';
import {
  acknowledgeGrievance,
  changeMasjidRole,
  changeMasjidStatus,
  createAdminForMasjid,
  createInvite,
  createLegalOrder,
  createMasjid,
  dismissReport,
  itemPurgeRef,
  listGrievances,
  listLegalOrders,
  listSlaTimers,
  listStatsSnapshots,
  lockSuperAdmin,
  readAdminPhone,
  readGrievanceContact,
  readLegalOrderDocument,
  recordAuditExport,
  removeAdminFromMasjid,
  removeItem,
  removeSectionEntry,
  resolveGrievance,
  resolveLegalTarget,
  restoreItem,
  revokeAdminPasskeys,
  revokeAdminSessions,
  setAdminReadOnly,
  setLegalOrderDocument,
  setMasjidPhotoBySuper,
  setMasjidPilot,
  setPushPaused,
  settingsNeedStepUp,
  SLA_WINDOW_MS,
  updateLegalOrder,
  updateMasjid,
  updateSettings,
} from '@mc/db/state';
import { REPEAT_VIOLATION_WINDOW_MS, SLA_MS } from '@mc/shared/compliance';
import {
  adminPhoneSchema,
  type ASR_MADHABS,
  auditPageSchema,
  auditQuerySchema,
  bannerOutSchema,
  type CALC_METHODS,
  cdnPurgeSchema,
  changedSchema,
  countSchema,
  dismissReportRequestSchema,
  type hijriOffsetSchema,
  IMAGE_MAX_BYTES,
  inviteLinkSchema,
  invitePurposeSchema,
  mapLinkResolvedSchema,
  mapLinkResolveSchema,
  MASJID_STATUSES,
  masjidPhotoQuerySchema,
  moderationQueueSchema,
  moderationResultSchema,
  nameI18nSchema,
  pilotFilterSchema,
  pushPauseRequestSchema,
  pushPauseResponseSchema,
  readOnlyRequestSchema,
  readOnlyResponseSchema,
  reasonSchema,
  removeItemRequestSchema,
  REPORT_STATUS_VALUES,
  retentionQueuedSchema,
  superAdminAccountsSchema,
  superAdminCreatedSchema,
  superAdminCreateSchema,
  superAdminListSchema,
  superAdminRoleSchema,
  superDashboardSchema,
  superMasjidCreatedSchema,
  superMasjidCreateSchema,
  superMasjidDetailSchema,
  superMasjidListSchema,
  superMasjidPatchSchema,
  superPilotResponseSchema,
  superPilotSchema,
  superQuotaSchema,
  superRemoveAdminQuerySchema,
  superSectionsSchema,
  superSettingsPatchSchema,
  superSettingsSchema,
  superStatsSchema,
  testAlertResponseSchema,
} from '@mc/shared/contracts';
import {
  grievanceContactSchema,
  grievanceListSchema,
  resolveGrievanceRequestSchema,
} from '@mc/shared/contracts/grievances';
import {
  LEGAL_DOCUMENT_MAX_BYTES,
  legalOrderCreatedSchema,
  legalOrderCreateSchema,
  legalOrderDocumentSavedSchema,
  legalOrderListSchema,
  legalOrderPatchSchema,
  legalOrderUpdatedSchema,
} from '@mc/shared/contracts/legal-orders';
import { z } from 'zod';

import { requireFreshStepUp } from '../auth/session.ts';
import { decryptField, encryptField, type FieldKeyRing, hashToken, newToken } from '../crypto/field.ts';
import { decryptFile, encryptFile, PRIVATE_FILE_TYPES, sniffPrivateFile } from '../crypto/file.ts';
import { openSealed, type SealKeys } from '../crypto/seal.ts';
import { csvCell } from '../http/csv.ts';
import { defineRoute, fileBodySchema, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import type { AccessEndedNotice } from '../mail/access-ended.ts';
import { type MapLinkFetch, resolveMapShortLink } from '../maps/short-link.ts';
import { ImageRejected, sanitizeImage } from '../media/image.ts';
import { newLegalDocumentKey, type PrivateFileStore } from '../media/private-store.ts';
import { type MediaStore, newImageKey } from '../media/store.ts';
import type { AlertService } from '../queue/alerts.ts';
import type { CdnPurgeService } from '../queue/cdn.ts';
import { statsOut } from './super-stats.ts';

export interface SuperRouteDeps {
  readonly db: DbHandle;
  /** Image storage for a masjid photo the Super Admin uploads (C3, DECISIONS #198); absent → 503. */
  readonly media?: { readonly store: MediaStore; readonly origin: string } | undefined;
  /** `SESSION_PEPPER` bytes (invite token hashes). */
  readonly pepper: Buffer;
  /** `ADMIN_ORIGIN` — invite links point there. */
  readonly adminOrigin: string;
  /** Field encryption keys (admin phone numbers). */
  readonly keyRing: FieldKeyRing;
  /** Alert pushes (T4.6). */
  readonly alerts?: AlertService | undefined;
  /** `POST /alerts/test` answers only outside production (the dev-only trigger, T4.6). */
  readonly testAlerts?: boolean | undefined;
  /** Cache purges after a takedown / restore (T8.2); the worker purges. */
  readonly cdn?: CdnPurgeService | undefined;
  /** Opens sealed grievance contacts (★ "Show contact" — DECISIONS #173); absent → 503. */
  readonly sealKeys?: SealKeys | undefined;
  /** Encrypted legal-order documents (T8.5, DECISIONS #40); absent → 503. */
  readonly privateFiles?: PrivateFileStore | undefined;
  /** Where a failed delete of a replaced document is noted (the new one is already linked) — never fatal. */
  readonly logger?: { readonly warn: (obj: object, msg: string) => void } | undefined;
  /** Reads map short links' redirects (DECISIONS #211); tests pass a fake Google. Default: the global `fetch`. */
  readonly mapLinkFetch?: MapLinkFetch | undefined;
  /** Tells the person whose login or phones a request ends (#232 AM2). */
  readonly accessEnded?: AccessEndedNotice | undefined;
}

/** The encryption context of an admin's phone (`encryptField`). */
export const PHONE_CONTEXT = 'admin_users.phone_enc';
const Id = z.string().max(64);
const Empty = z.object({});
const DAY_MS = 24 * 60 * 60 * 1000;
const NameI18n = nameI18nSchema;
const Reason = reasonSchema;
const AuditQuery = auditQuerySchema;
/** Rows in one audit CSV export (the header line not counted). */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;
const SettingsOut = superSettingsSchema;

/** A stored banner (validator: all four languages, 02 §2) as the settings answer carries it — `undefined` when not set. */
const bannerOut = (value: unknown) => {
  const parsed = bannerOutSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

const rowOut = (row: MasjidRow) => ({
  id: idText(row.id),
  name: row.name,
  area: row.area,
  city: row.city,
  status: row.status,
  followCode: row.followCode,
  adminCount: row.adminCount,
  createdAt: row.createdAt.toISOString(),
  pilot: row.pilot,
});

const adminOut = (a: AdminOfMasjid) => ({
  id: idText(a.id),
  displayName: a.displayName,
  role: a.role,
  status: a.status,
  uiLocale: a.uiLocale,
  hasPhone: a.hasPhone,
  ...(a.undertakingVersion ? { undertakingVersion: a.undertakingVersion } : {}),
  ...(a.lastLoginAt ? { lastLoginAt: a.lastLoginAt.toISOString() } : {}),
  ...(a.deletionRequestedAt ? { deletionRequestedAt: a.deletionRequestedAt.toISOString() } : {}),
});

/** Drops `undefined` values so optional input fields stay absent (exactOptionalPropertyTypes). */
function defined<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  }; // same keys, undefined values removed
}

/** Resolves an id path parameter; malformed ids answer like unknown ones. */
/** C1 shows this many timers (the queue has the rest). */
const DASHBOARD_SLA_MAX = 20;

/** POST routes without fields still take `{}` (the admin client always sends a JSON body). */
const EmptyBody = z.strictObject({});

function idOr404(
  text: string,
  code:
    | 'MASJID_NOT_FOUND'
    | 'ADMIN_NOT_FOUND'
    | 'ITEM_NOT_FOUND'
    | 'RUQYAH_NOT_FOUND'
    | 'CONTACT_NOT_FOUND'
    | 'REPORT_NOT_FOUND'
    | 'GRIEVANCE_NOT_FOUND'
    | 'LEGAL_ORDER_NOT_FOUND',
) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, code);
  return id;
}

const inviteUrl = (adminOrigin: string, token: string) => `${new URL('/invite', adminOrigin).toString()}#${token}`;

const auditFilters = (query: z.infer<typeof AuditQuery>) => {
  const actorId = query.actor ? parseId(query.actor) : undefined;
  const masjidId = query.masjid ? parseId(query.masjid) : undefined;
  if ((query.actor && !actorId) || (query.masjid && !masjidId)) {
    throw new ApiProblem(400, 'VALIDATION_FAILED', undefined, [{ path: 'query', code: 'invalid_id' }]);
  }
  return {
    ...(actorId ? { actorId } : {}),
    ...(masjidId ? { masjidId } : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.from ? { from: new Date(query.from) } : {}),
    ...(query.to ? { to: new Date(query.to) } : {}),
  };
};

/** Every `/api/super` route (03 §5, Phase 1 part). */
export function superRoutes(deps: SuperRouteDeps): RouteDefinition[] {
  const { db } = deps;
  const writes = [{ bucket: 'superWrites', key: 'session' }] as const;
  return [
    defineRoute({
      method: 'get',
      path: '/dashboard',
      summary:
        "Pending activations, masjid counts, active donation campaigns, passkey clone alerts and admins' change requests (C1); `pilot=true` limits the masjid figures to the pilot masjids, never the deadlines, `attention` or alerts",
      tags: ['super'],
      auth: 'super',
      request: { query: z.object({ pilot: pilotFilterSchema }) },
      responses: {
        200: superDashboardSchema,
      },
      handler: async ({ auth, query, clock, reply }) => {
        const masjidIds = query.pilot ? await listPilotMasjidIds(db, auth.scope) : undefined;
        const only = { now: clock.now(), ...(masjidIds ? { masjidIds } : {}) };
        const dashboard = await getDashboard(db, auth.scope, only);
        const changeRequests = await listChangeRequests(db, auth.scope, only);
        const push = await getPushStats(db, auth.scope, new Date(clock.now().getTime() - DAY_MS), masjidIds);
        const sla = (await listSlaTimers(db, auth.scope)).slice(0, DASHBOARD_SLA_MAX).map((timer) => ({
          kind: timer.kind,
          id: idText(timer.id),
          startAt: timer.startAt.toISOString(),
          dueAt: timer.dueAt.toISOString(),
        }));
        return reply(200, {
          pending: dashboard.pending.map(rowOut),
          counts: { ...dashboard.counts },
          passkeyAlerts: dashboard.passkeyAlerts,
          activeCampaigns: dashboard.activeCampaigns,
          push,
          sla,
          attention: dashboard.attention,
          recentAudit: dashboard.recentAudit.map((entry) => ({
            action: entry.action,
            at: entry.at.toISOString(),
            ...(entry.masjidId ? { masjidId: idText(entry.masjidId) } : {}),
          })),
          changeRequests,
        });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/masjids',
      summary: 'List and search masjids (C2)',
      tags: ['super'],
      auth: 'super',
      request: {
        query: z.object({
          q: z.string().max(80).optional(),
          status: z.enum(MASJID_STATUSES).optional(),
          pilot: pilotFilterSchema,
          cursor: z.string().max(200).optional(),
        }),
      },
      responses: {
        200: superMasjidListSchema,
      },
      handler: async ({ auth, query, reply }) => {
        const page = await listMasjids(db, auth.scope, {
          ...(query.q ? { q: query.q } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.pilot ? { pilotOnly: true } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        });
        return reply(200, { masjids: page.rows.map(rowOut), ...(page.next ? { next: page.next } : {}) });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/geo/resolve-link',
      summary: "Read the coordinates from a map short link's redirect (C2 location field)",
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: { body: mapLinkResolveSchema },
      responses: { 200: mapLinkResolvedSchema },
      handler: async ({ body, reply }) => reply(200, await resolveMapShortLink(body.text, deps.mapLinkFetch ?? fetch)),
    }),
    defineRoute({
      method: 'post',
      path: '/masjids',
      summary: 'Create a masjid (pending until activated)',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: {
        body: superMasjidCreateSchema,
      },
      responses: { 201: superMasjidCreatedSchema },
      handler: async ({ auth, body, requestId, reply }) => {
        const { id, followCode } = await createMasjid(
          db,
          auth.scope,
          {
            name: body.name,
            ...(body.nameI18n ? { nameI18n: defined(body.nameI18n) } : {}),
            area: body.area,
            city: body.city,
            state: body.state,
            address: body.address,
            lat: body.lat,
            lng: body.lng,
            ...(body.calcMethod ? { calcMethod: body.calcMethod } : {}),
            ...(body.asrMadhab ? { asrMadhab: body.asrMadhab } : {}),
            ...(body.hijriOffset === undefined ? {} : { hijriOffset: body.hijriOffset }),
          },
          { requestId },
        );
        return reply(201, { id: idText(id), followCode });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/masjids/:id',
      summary: 'Masjid page: profile, followers, admins (C2)',
      tags: ['super'],
      auth: 'super',
      request: { params: z.object({ id: Id }) },
      responses: { 200: superMasjidDetailSchema },
      handler: async ({ auth, params, clock, reply }) => {
        const detail = await getMasjidDetail(db, auth.scope, idOr404(params.id, 'MASJID_NOT_FOUND'), {
          removalsSince: new Date(clock.now().getTime() - REPEAT_VIOLATION_WINDOW_MS),
        });
        if (!detail) throw new ApiProblem(404, 'MASJID_NOT_FOUND');
        const m = detail.masjid;
        return reply(200, {
          masjid: {
            id: params.id.toLowerCase(),
            followCode: String(m['follow_code']),
            ...(typeof m['photo_key'] === 'string' && deps.media
              ? { photoUrl: `${deps.media.origin.replace(/\/$/, '')}/i/480/webp/${m['photo_key']}` }
              : {}),
            name: String(m['name']),
            nameI18n: NameI18n.catch({}).parse(m['name_i18n']),
            area: String(m['area']),
            city: String(m['city']),
            state: String(m['state']),
            address: String(m['address']),
            lat: Number(m['lat']),
            lng: Number(m['lng']),
            status: m['status'] as (typeof MASJID_STATUSES)[number], // validator-enforced enum
            calcMethod: m['calc_method'] as (typeof CALC_METHODS)[number], // validator-enforced enum
            asrMadhab: m['asr_madhab'] as (typeof ASR_MADHABS)[number], // validator-enforced enum
            ...(typeof m['hijri_offset'] === 'number'
              ? { hijriOffset: m['hijri_offset'] as z.infer<typeof hijriOffsetSchema> } // validator: -2..2
              : {}),
            pushDailyQuota: Number(m['push_daily_quota']),
            pilot: m['pilot'] === true,
            adminCount: Number(m['admin_count']),
            ...(m['verified_at'] instanceof Date ? { verifiedAt: m['verified_at'].toISOString() } : {}),
            createdAt: (m['created_at'] as Date).toISOString(), // validator-enforced date
          },
          followers: detail.followers,
          removals90d: detail.removals,
          admins: detail.admins.map(adminOut),
        });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/masjids/:id',
      summary: 'Edit a masjid profile (bumps its content version)',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: {
        params: z.object({ id: Id }),
        body: superMasjidPatchSchema,
      },
      responses: { 200: changedSchema },
      handler: async ({ auth, params, body, requestId, reply }) => {
        const { nameI18n, ...rest } = body;
        const changed = await updateMasjid(db, auth.scope, {
          masjidId: idOr404(params.id, 'MASJID_NOT_FOUND'),
          patch: { ...defined(rest), ...(nameI18n ? { nameI18n: defined(nameI18n) } : {}) },
          requestId,
        });
        return reply(200, { changed: [...changed] });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/masjids/:id/photo',
      summary:
        "Set or replace a masjid's photo (C3; same pipeline as the admin's: sanitized, re-encoded, QR refused; audited)",
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      upload: { maxBytes: IMAGE_MAX_BYTES },
      request: { params: z.object({ id: Id }), query: masjidPhotoQuerySchema },
      responses: { 200: cdnPurgeSchema },
      handler: async ({ auth, params, file, clock, requestId, reply }) => {
        const masjidId = idOr404(params.id, 'MASJID_NOT_FOUND');
        if (!file || !deps.media) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
        let image: Awaited<ReturnType<typeof sanitizeImage>>;
        try {
          image = await sanitizeImage(file.bytes);
        } catch (error) {
          if (error instanceof ImageRejected) {
            throw new ApiProblem(422, error.reason === 'contains_qr' ? 'IMAGE_CONTAINS_QR' : 'IMAGE_INVALID');
          }
          throw error;
        }
        const key = newImageKey(idText(masjidId));
        await deps.media.store.putImage(key, image.master);
        const now = clock.now();
        const { replaced } = await setMasjidPhotoBySuper(db, auth.scope, {
          masjidId,
          photo: { key, thumbhash: image.thumbhash },
          now,
          requestId,
        });
        // The takedown of a photo (DECISIONS #270): the old one is no longer delivered, unless something else uses it.
        const id = idText(masjidId);
        const queued =
          !replaced ||
          ((await deps.cdn?.mediaAccess(id, `p.${id}.${String(now.getTime())}`, { kind: 'photo' })) ?? false);
        return reply(200, { cdnPurgeQueued: queued });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/masjids/:id/quotas',
      summary: 'Set the masjid’s daily notification quota',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: superQuotaSchema },
      responses: { 200: changedSchema },
      handler: async ({ auth, params, body, requestId, reply }) => {
        const changed = await updateMasjid(db, auth.scope, {
          masjidId: idOr404(params.id, 'MASJID_NOT_FOUND'),
          patch: { pushDailyQuota: body.pushDailyQuota },
          requestId,
        });
        return reply(200, { changed: [...changed] });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/masjids/:id/pilot',
      summary: 'Mark a masjid as a pilot masjid, or take the mark off (T9.8; only the Super Admin sees it; audited)',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: superPilotSchema },
      responses: { 200: superPilotResponseSchema },
      handler: async ({ auth, params, body, requestId, reply }) => {
        const changed = await setMasjidPilot(db, auth.scope, {
          masjidId: idOr404(params.id, 'MASJID_NOT_FOUND'),
          pilot: body.pilot,
          requestId,
        });
        return reply(200, { pilot: body.pilot, changed });
      },
    }),
    ...(
      [
        [
          'activate',
          'super',
          'post',
          '/masjids/:id/activate',
          'Activate (needs an active owner or editor who accepted the undertaking, and all five jamaat times)',
        ],
        ['suspend', 'super_step_up', 'post', '/masjids/:id/suspend', '★ Suspend with a reason'],
        [
          'unsuspend',
          'super_step_up',
          'post',
          '/masjids/:id/unsuspend',
          '★ Unsuspend with a reason (needs an active owner or editor)',
        ],
        ['delete', 'super_step_up', 'delete', '/masjids/:id', '★ Delete (soft; retention applies)'],
      ] as const
    ).map(([transition, auth, method, path, summary]) =>
      defineRoute({
        method,
        path,
        summary,
        tags: ['super'],
        auth,
        rateLimit: writes,
        request: {
          params: z.object({ id: Id }),
          ...(transition === 'activate' ? {} : { body: transition === 'delete' ? Reason.partial() : Reason }),
        },
        responses: { 204: Empty },
        handler: async ({ auth: session, params, body, clock, requestId, reply }) => {
          const reason = typeof body === 'object' && 'reason' in body ? body.reason : undefined;
          const masjidId = idOr404(params.id, 'MASJID_NOT_FOUND');
          await changeMasjidStatus(db, session.scope, {
            masjidId,
            transition,
            now: clock.now(),
            ...(reason ? { reason } : {}),
            requestId,
          });
          // Every cached response of the masjid (bundle, needy list, posts) follows its new status at once (#180 M7).
          const id = idText(masjidId);
          await deps.cdn?.purgeTags([`m-${id}`], `masjid.${id}.${randomUUID()}`);
          return reply(204, {});
        },
      }),
    ),
    defineRoute({
      method: 'post',
      path: '/admins',
      summary: '★ Create a masjid admin and their one-time invite link',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: {
        body: superAdminCreateSchema,
      },
      responses: { 201: superAdminCreatedSchema },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        const token = newToken();
        const { adminId, expiresAt } = await createAdminForMasjid(db, auth.scope, {
          displayName: body.displayName,
          uiLocale: body.uiLocale,
          ...(body.phone ? { phoneEnc: encryptField(deps.keyRing, body.phone, PHONE_CONTEXT) } : {}),
          masjidId: idOr404(body.masjidId, 'MASJID_NOT_FOUND'),
          role: body.role,
          inviteTokenHash: hashToken(token, deps.pepper),
          now: clock.now(),
          requestId,
        });
        return reply(201, {
          adminId: idText(adminId),
          inviteUrl: inviteUrl(deps.adminOrigin, token),
          expiresAt: expiresAt.toISOString(),
        });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/admins',
      summary: 'Admins of a masjid',
      tags: ['super'],
      auth: 'super',
      request: { query: z.object({ masjidId: Id }) },
      responses: { 200: superAdminListSchema },
      handler: async ({ auth, query, reply }) => {
        const detail = await getMasjidDetail(db, auth.scope, idOr404(query.masjidId, 'MASJID_NOT_FOUND'));
        if (!detail) throw new ApiProblem(404, 'MASJID_NOT_FOUND');
        return reply(200, {
          admins: detail.admins.map(adminOut),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/admins/:id/invites',
      summary:
        '★ New login link for a masjid admin (closes the previous one of the same purpose; `recovery` closes every open one); 403 for a Super Admin',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: {
        params: z.object({ id: Id }),
        body: invitePurposeSchema,
      },
      responses: { 201: inviteLinkSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const token = newToken();
        const expiresAt = await createInvite(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          purpose: body.purpose,
          tokenHash: hashToken(token, deps.pepper),
          now: clock.now(),
          requestId,
        });
        return reply(201, { inviteUrl: inviteUrl(deps.adminOrigin, token), expiresAt: expiresAt.toISOString() });
      },
    }),
    // --- Grievances (07 C6, 05 §3, PHASE_08 T8.4) ---------------------------------------------------------------
    defineRoute({
      method: 'get',
      path: '/grievances',
      summary: 'The grievance tracker: unfinished first by their next due time (never the contact)',
      tags: ['super', 'grievance'],
      auth: 'super',
      responses: { 200: grievanceListSchema },
      handler: async ({ auth, reply }) => {
        const { rows, notShown } = await listGrievances(db, auth.scope);
        return reply(200, { grievances: rows, notShown });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/grievances/:id/ack',
      summary: 'Acknowledge a grievance (stops the 24-hour clock)',
      tags: ['super', 'grievance'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: EmptyBody },
      responses: { 200: z.object({ acknowledged: z.literal(true) }) },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        await acknowledgeGrievance(db, auth.scope, {
          id: idOr404(params.id, 'GRIEVANCE_NOT_FOUND'),
          now: clock.now(),
          requestId,
        });
        return reply(200, { acknowledged: true });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/grievances/:id/resolve',
      summary: 'Resolve or reject a grievance with a note',
      tags: ['super', 'grievance'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: resolveGrievanceRequestSchema },
      responses: { 200: z.object({ status: z.enum(['resolved', 'rejected']) }) },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        await resolveGrievance(db, auth.scope, {
          id: idOr404(params.id, 'GRIEVANCE_NOT_FOUND'),
          status: body.status,
          resolution: body.resolution,
          now: clock.now(),
          requestId,
        });
        return reply(200, { status: body.status });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/grievances/:id/contact',
      summary: "★ Show a grievance's contact (opened with api-admin's private key; audited)",
      tags: ['super', 'grievance'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }) },
      responses: { 200: grievanceContactSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const found = await readGrievanceContact(db, auth.scope, {
          id: idOr404(params.id, 'GRIEVANCE_NOT_FOUND'),
          now: clock.now(),
          requestId,
        });
        if (!found) return reply(200, { contact: null });
        if (!deps.sealKeys) throw new ApiProblem(503, 'GRIEVANCE_CONTACT_UNAVAILABLE');
        return reply(200, { contact: openSealed(deps.sealKeys, found.sealed, found.publicRef) });
      },
    }),
    // --- Retention (02 §6, PHASE_08 T8.7) ----------------------------------------------------------------------------
    defineRoute({
      method: 'post',
      path: '/retention/dry-run',
      summary: '★ Ask the worker for a retention dry run: it counts what is due, changes nothing, audits the summary',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { body: EmptyBody },
      responses: { 202: retentionQueuedSchema },
      handler: async ({ clock, reply }) => {
        // One per minute at most (the job id): a double tap queues once.
        const key = String(Math.floor(clock.now().getTime() / 60_000));
        return reply(202, { queued: (await deps.cdn?.retentionDryRun?.(key)) ?? false });
      },
    }),
    // --- Legal orders (07 C7, 05 §3, PHASE_08 T8.5) ----------------------------------------------------------------
    defineRoute({
      method: 'get',
      path: '/legal-orders',
      summary: 'The legal orders register: open orders first by due time (received + 3 h), then closed ones',
      tags: ['super', 'legal'],
      auth: 'super',
      responses: { 200: legalOrderListSchema },
      handler: async ({ auth, reply }) => reply(200, { orders: await listLegalOrders(db, auth.scope) }),
    }),
    defineRoute({
      method: 'post',
      path: '/legal-orders',
      summary: '★ Record a legal order (received time entered; due 3 hours later); names a post, a masjid or other',
      tags: ['super', 'legal'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { body: legalOrderCreateSchema },
      responses: { 201: legalOrderCreatedSchema },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        const now = clock.now();
        const receivedAt = new Date(body.receivedAt);
        // Entered by hand: never in the future (a minute's clock skew allowed), never more than a year back.
        if (receivedAt.getTime() > now.getTime() + 60_000 || receivedAt.getTime() < now.getTime() - 366 * DAY_MS) {
          throw new ApiProblem(400, 'VALIDATION_FAILED', undefined, [{ path: 'receivedAt', code: 'out_of_range' }]);
        }
        const target = await resolveLegalTarget(db, auth.scope, { type: body.targetType, ref: body.target });
        const dueAt = new Date(receivedAt.getTime() + SLA_MS.legalOrder);
        const { id } = await createLegalOrder(db, auth.scope, {
          authority: body.authority,
          referenceNo: body.referenceNo,
          receivedAt,
          dueAt,
          target,
          summary: body.summary,
          now,
          requestId,
        });
        return reply(201, { id: idText(id), dueAt: dueAt.toISOString() });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/legal-orders/:id',
      summary: '★ Update a legal order: status (received → actioned / contested → closed), action taken, a log note',
      tags: ['super', 'legal'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: legalOrderPatchSchema },
      responses: { 200: legalOrderUpdatedSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const { status } = await updateLegalOrder(db, auth.scope, {
          id: idOr404(params.id, 'LEGAL_ORDER_NOT_FOUND'),
          status: body.status,
          actionTaken: body.actionTaken,
          note: body.note,
          now: clock.now(),
          requestId,
        });
        return reply(200, { status });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/legal-orders/:id/document',
      summary: "★ Attach the order's document (PDF, JPEG or PNG by content, ≤ 8 MB): encrypted here, stored privately",
      tags: ['super', 'legal'],
      auth: 'super_step_up',
      rateLimit: writes,
      upload: { maxBytes: LEGAL_DOCUMENT_MAX_BYTES },
      request: { params: z.object({ id: Id }) },
      responses: { 201: legalOrderDocumentSavedSchema },
      handler: async ({ auth, params, file, clock, requestId, reply }) => {
        const id = idOr404(params.id, 'LEGAL_ORDER_NOT_FOUND');
        if (!deps.privateFiles || !file) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
        const type = sniffPrivateFile(file.bytes);
        if (!type) throw new ApiProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send a PDF, JPEG or PNG file.');
        const key = newLegalDocumentKey(idText(id));
        const context = `legal_orders.document:${idText(id)}`;
        await deps.privateFiles.put(key, encryptFile(deps.keyRing, file.bytes, type, context));
        let replaced: string | undefined;
        try {
          ({ replaced } = await setLegalOrderDocument(db, auth.scope, { id, key, now: clock.now(), requestId }));
        } catch (error) {
          await deps.privateFiles.delete(key).catch(() => undefined); // never linked: nothing points at it
          throw error;
        }
        if (replaced) {
          await deps.privateFiles.delete(replaced).catch((error: unknown) => {
            deps.logger?.warn({ err: error }, 'legal document: the replaced copy was not deleted');
          });
        }
        return reply(201, { hasDocument: true });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/legal-orders/:id/document',
      summary: "★ Download the order's document (fetched and decrypted here; no storage URL ever reaches the browser)",
      tags: ['super', 'legal'],
      auth: 'super_step_up',
      rateLimit: writes,
      fileAttachment: true,
      request: { params: z.object({ id: Id }) },
      responses: { 200: fileBodySchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const id = idOr404(params.id, 'LEGAL_ORDER_NOT_FOUND');
        if (!deps.privateFiles) throw new ApiProblem(503, 'SERVICE_UNAVAILABLE');
        const found = await readLegalOrderDocument(db, auth.scope, { id, now: clock.now(), requestId });
        const opened = decryptFile(
          deps.keyRing,
          await deps.privateFiles.get(found.key),
          `legal_orders.document:${idText(id)}`,
        );
        const info = PRIVATE_FILE_TYPES[opened.type];
        const name = found.referenceNo
          .replace(/[^A-Za-z0-9._-]+/gu, '-')
          .replace(/^-+|-+$/gu, '')
          .slice(0, 60);
        return reply(200, {
          bytes: opened.bytes,
          contentType: info.mime,
          filename: `legal-order-${name || 'document'}.${info.ext}`,
        });
      },
    }),
    // --- Moderation (07 C5, 05 §3, PHASE_08 T8.2) ---------------------------------------------------------------
    defineRoute({
      method: 'get',
      path: '/reports',
      summary:
        'The moderation queue: reports grouped by post / masjid; open: urgent first, then by SLA due time; closed: newest first',
      tags: ['super', 'moderation'],
      auth: 'super',
      request: { query: z.object({ status: z.enum(REPORT_STATUS_VALUES).default('open') }) },
      responses: { 200: moderationQueueSchema },
      handler: async ({ auth, query, clock, reply }) => {
        const targets = await listModerationQueue(db, auth.scope, {
          status: query.status,
          now: clock.now(),
          windowMs: REPEAT_VIOLATION_WINDOW_MS,
        });
        return reply(200, { targets });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/items/:id/remove',
      summary: '★ Remove a post for everyone now (preserved privately 180 days); its open reports are closed',
      tags: ['super', 'moderation'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: removeItemRequestSchema },
      responses: { 200: moderationResultSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const now = clock.now();
        const removed = await removeItem(db, auth.scope, {
          itemId: idOr404(params.id, 'ITEM_NOT_FOUND'),
          category: body.category,
          note: body.note === '' ? undefined : body.note,
          ...(body.legalOrderId ? { legalOrderId: idOr404(body.legalOrderId, 'LEGAL_ORDER_NOT_FOUND') } : {}),
          now,
          requestId,
        });
        const key = `${removed.publicId}.${String(now.getTime())}`;
        const adminIds = removed.adminIds
          .map((id) => idText(id))
          .sort()
          .slice(0, 20);
        if (adminIds.length > 0) {
          await deps.alerts?.raise({
            type: 'item_removed',
            to: { kind: 'admins', adminIds },
            key,
            masjidId: idText(removed.masjidId),
          });
        }
        // Cached responses (tags) and the post's files (F73: no longer delivered) — both must be queued.
        const tagsQueued =
          (await deps.cdn?.purgeTags([`i-${removed.publicId}`, `m-${idText(removed.masjidId)}`], key)) ?? false;
        const mediaQueued = (await deps.cdn?.mediaAccess(params.id, key)) ?? false;
        return reply(200, {
          publicId: removed.publicId,
          reports: removed.reportsClosed,
          cdnPurgeQueued: tagsQueued && mediaQueued,
        });
      },
    }),
    // --- Takedown of what is not a post (04 R14, F83, DECISIONS #270) ---------------------------------------------
    defineRoute({
      method: 'get',
      path: '/masjids/:id/sections',
      summary: 'A masjid’s Ruqyah entries and Ilm contacts, as its followers see them (to remove one)',
      tags: ['super', 'moderation'],
      auth: 'super',
      request: { params: z.object({ id: Id }) },
      responses: { 200: superSectionsSchema },
      handler: async ({ auth, params, reply }) =>
        reply(200, await listSectionsForSuper(db, auth.scope, idOr404(params.id, 'MASJID_NOT_FOUND'))),
    }),
    ...(['ruqyah', 'contact'] as const).map((kind) =>
      defineRoute({
        method: 'post',
        path: kind === 'ruqyah' ? '/ruqyah/:id/remove' : '/contacts/:id/remove',
        summary:
          kind === 'ruqyah'
            ? '★ Remove a Ruqyah entry for everyone, for good (preserved privately 180 days); its recording is no longer delivered'
            : '★ Remove an Ilm contact for everyone, for good (preserved privately 180 days)',
        tags: ['super', 'moderation'],
        auth: 'super_step_up',
        rateLimit: writes,
        request: { params: z.object({ id: Id }), body: removeItemRequestSchema },
        responses: { 200: cdnPurgeSchema },
        handler: async ({ auth, params, body, clock, requestId, reply }) => {
          const now = clock.now();
          const id = idOr404(params.id, kind === 'ruqyah' ? 'RUQYAH_NOT_FOUND' : 'CONTACT_NOT_FOUND');
          const removed = await removeSectionEntry(db, auth.scope, {
            kind,
            id,
            category: body.category,
            note: body.note === '' ? undefined : body.note,
            ...(body.legalOrderId ? { legalOrderId: idOr404(body.legalOrderId, 'LEGAL_ORDER_NOT_FOUND') } : {}),
            now,
            requestId,
          });
          const masjidId = idText(removed.masjidId);
          const key = `${idText(id)}.${String(now.getTime())}`;
          const adminIds = removed.adminIds
            .map((admin) => idText(admin))
            .sort()
            .slice(0, 20);
          if (adminIds.length > 0) {
            await deps.alerts?.raise({
              type: kind === 'ruqyah' ? 'ruqyah_removed' : 'contact_removed',
              to: { kind: 'admins', adminIds },
              key,
              masjidId,
            });
          }
          // Asked again for one already removed, only this is repeated ("Clear the cache again").
          const tagsQueued = (await deps.cdn?.purgeTags([`m-${masjidId}`], key)) ?? false;
          const mediaQueued =
            kind === 'contact' || ((await deps.cdn?.mediaAccess(idText(id), key, { kind: 'ruqyah' })) ?? false);
          return reply(200, { cdnPurgeQueued: tagsQueued && mediaQueued });
        },
      }),
    ),
    defineRoute({
      method: 'post',
      path: '/items/:id/restore',
      summary: '★ Restore a removed or auto-hidden post (published again; the reports that hid it are dismissed)',
      tags: ['super', 'moderation'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: EmptyBody },
      responses: { 200: moderationResultSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const now = clock.now();
        const restored = await restoreItem(db, auth.scope, {
          itemId: idOr404(params.id, 'ITEM_NOT_FOUND'),
          now,
          requestId,
        });
        const key = `${restored.publicId}.${String(now.getTime())}`;
        const tagsQueued =
          (await deps.cdn?.purgeTags([`i-${restored.publicId}`, `m-${idText(restored.masjidId)}`], key)) ?? false;
        const mediaQueued = (await deps.cdn?.mediaAccess(params.id, key)) ?? false;
        return reply(200, {
          publicId: restored.publicId,
          reports: restored.reportsDismissed,
          cdnPurgeQueued: tagsQueued && mediaQueued,
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/items/:id/purge',
      summary:
        'Clear the CDN cache of a post and its masjid again, and re-check its files (restricted unless published) — when a purge could not be queued',
      tags: ['super', 'moderation'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: EmptyBody },
      responses: { 200: z.object({ cdnPurgeQueued: z.boolean() }) },
      handler: async ({ auth, params, clock, reply }) => {
        // Public id and masjid come from the post itself, never the request; the files follow its status (M1).
        const itemId = idOr404(params.id, 'ITEM_NOT_FOUND');
        const { publicId, masjidId } = await itemPurgeRef(db, auth.scope, itemId);
        const key = `${publicId}.${String(clock.now().getTime())}`;
        const tagsQueued = (await deps.cdn?.purgeTags([`i-${publicId}`, `m-${idText(masjidId)}`], key)) ?? false;
        const mediaQueued = (await deps.cdn?.mediaAccess(params.id, key)) ?? false;
        return reply(200, { cdnPurgeQueued: tagsQueued && mediaQueued });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/reports/:id/dismiss',
      summary: 'Dismiss one open report (nothing wrong), with an optional private note — ★ when the report is urgent',
      tags: ['super', 'moderation'],
      auth: 'super',
      rateLimit: writes,
      request: { params: z.object({ id: Id }), body: dismissReportRequestSchema },
      responses: { 200: z.object({ dismissed: z.literal(true) }) },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        await dismissReport(db, auth.scope, {
          reportId: idOr404(params.id, 'REPORT_NOT_FOUND'),
          note: body.note === '' ? undefined : body.note,
          now: clock.now(),
          requestId,
        });
        return reply(200, { dismissed: true });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/admins/:id/revoke-sessions',
      summary:
        '★ Sign a masjid admin out everywhere: sessions, e-mail / Google sign-in, alert phones and open login links; 403 for a Super Admin',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }) },
      responses: { 200: countSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const count = await revokeAdminSessions(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          now: clock.now(),
          requestId,
          onAccessEnded: deps.accessEnded?.(clock.now()),
        });
        return reply(200, { count });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/admins/:id/revoke-passkeys',
      summary:
        '★ End every way in of a masjid admin: passkeys and all that `revoke-sessions` ends; 403 for a Super Admin',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }) },
      responses: { 200: countSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const count = await revokeAdminPasskeys(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          now: clock.now(),
          requestId,
          onAccessEnded: deps.accessEnded?.(clock.now()),
        });
        return reply(200, { count });
      },
    }),
    // --- Super Admin accounts (07 C10, F81) -----------------------------------------------------------------------
    defineRoute({
      method: 'get',
      path: '/super-admins',
      summary: 'Every Super Admin account, locked ones included (C10)',
      tags: ['super'],
      auth: 'super',
      responses: { 200: superAdminAccountsSchema },
      handler: async ({ auth, reply }) => {
        const accounts = await listSuperAdmins(db, auth.scope);
        return reply(200, {
          superAdmins: accounts.map((account) => ({
            id: idText(account.id),
            displayName: account.displayName,
            status: account.status,
            createdAt: account.createdAt.toISOString(),
            ...(account.lastLoginAt ? { lastLoginAt: account.lastLoginAt.toISOString() } : {}),
            you: account.id.equals(auth.session.adminId),
          })),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/super-admins/:id/lock',
      summary:
        '★ Lock another Super Admin out for good: every way in ends, every other Super Admin is alerted; 403 for yourself',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id }) },
      responses: { 204: Empty },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const adminId = idOr404(params.id, 'ADMIN_NOT_FOUND');
        await lockSuperAdmin(db, auth.scope, {
          adminId,
          now: clock.now(),
          requestId,
          onAccessEnded: deps.accessEnded?.(clock.now()),
        });
        void deps.alerts?.raise({ type: 'super_admin_locked', to: { kind: 'super' }, key: idText(adminId) });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/admins/:id/masjids/:masjidId',
      summary:
        "★ Change the admin's role in this masjid (409 `LAST_OWNER` while no other owner can log in); applies to their next request",
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id, masjidId: Id }), body: superAdminRoleSchema },
      responses: { 204: Empty },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        await changeMasjidRole(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          masjidId: idOr404(params.masjidId, 'MASJID_NOT_FOUND'),
          role: body.role,
          now: clock.now(),
          requestId,
        });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/admins/:id/masjids/:masjidId',
      summary:
        '★ Remove the admin from a masjid; `deletionRequested=true` = because of their deletion request (409 when they took it back)',
      tags: ['super'],
      auth: 'super_step_up',
      rateLimit: writes,
      request: { params: z.object({ id: Id, masjidId: Id }), query: superRemoveAdminQuerySchema },
      responses: { 204: Empty },
      handler: async ({ auth, params, query, clock, requestId, reply }) => {
        await removeAdminFromMasjid(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          masjidId: idOr404(params.masjidId, 'MASJID_NOT_FOUND'),
          deletionRequested: query.deletionRequested === 'true',
          now: clock.now(),
          requestId,
          onAccessEnded: deps.accessEnded?.(clock.now()),
        });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/admins/:id/phone',
      summary: '★ Decrypt and show the admin’s phone (audited)',
      tags: ['super'],
      auth: 'super_step_up',
      request: { params: z.object({ id: Id }) },
      responses: { 200: adminPhoneSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const encrypted = await readAdminPhone(db, auth.scope, {
          adminId: idOr404(params.id, 'ADMIN_NOT_FOUND'),
          now: clock.now(),
          requestId,
        });
        return reply(200, { phone: encrypted ? decryptField(deps.keyRing, encrypted, PHONE_CONTEXT) : null });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/settings',
      summary: 'Global settings (C10)',
      tags: ['super'],
      auth: 'super',
      responses: { 200: SettingsOut },
      handler: async ({ auth, reply }) => {
        const s = await getSettings(db, auth.scope);
        const maintenanceBanner = bannerOut(s['maintenance_banner']);
        const incidentBanner = bannerOut(s['incident_banner']);
        return reply(200, {
          globalHijriOffset: Number(s['global_hijri_offset']),
          defaultPushQuota: Number(s['default_push_quota']),
          ...(typeof s['support_whatsapp'] === 'string' ? { supportWhatsapp: s['support_whatsapp'] } : {}),
          grievanceOfficer: s['grievance_officer'] as z.infer<typeof SettingsOut>['grievanceOfficer'], // validator
          undertakingVersion: String(s['undertaking_version']),
          privacyVersion: String(s['privacy_version']),
          termsVersion: String(s['terms_version']),
          pushPaused: s['push_paused'] === true,
          adminReadOnly: s['admin_read_only'] === true,
          ...(maintenanceBanner ? { maintenanceBanner } : {}),
          ...(incidentBanner ? { incidentBanner } : {}),
          updatedAt: (s['updated_at'] as Date).toISOString(), // validator-enforced date
        });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/settings',
      summary:
        'Edit global settings (C10) — putting up a banner, setting supportWhatsapp, the grievance officer and the legal versions are ★ (fresh step-up); removing a banner or the number is not',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      request: {
        body: superSettingsPatchSchema,
      },
      responses: { 200: changedSchema },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        // ★ at the route too (04 §5, #180 M5); updateSettings checks it again.
        if (settingsNeedStepUp(body)) requireFreshStepUp(auth.session, clock.now());
        const changed = await updateSettings(db, auth.scope, {
          patch: defined(body),
          now: clock.now(),
          requestId,
        });
        return reply(200, { changed: [...changed] });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/settings/push-pause',
      summary: '★ Pause or resume every notification (kill switch, C10 — jobs wait and continue on resume)',
      tags: ['super'],
      auth: 'super_step_up', // ★ at the route too (04 §5); setPushPaused checks it again
      rateLimit: writes,
      request: { body: pushPauseRequestSchema },
      responses: { 200: pushPauseResponseSchema },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        const changed = await setPushPaused(db, auth.scope, { paused: body.paused, now: clock.now(), requestId });
        return reply(200, { paused: body.paused, changed });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/settings/read-only',
      summary:
        "★ Turn admin read-only mode on or off (kill switch, C10 — masjid admins' writes answer 503 READ_ONLY_MODE)",
      tags: ['super'],
      auth: 'super_step_up', // ★ at the route too (04 §5); setAdminReadOnly checks it again
      rateLimit: writes,
      request: { body: readOnlyRequestSchema },
      responses: { 200: readOnlyResponseSchema },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        const changed = await setAdminReadOnly(db, auth.scope, {
          readOnly: body.readOnly,
          now: clock.now(),
          requestId,
        });
        return reply(200, { readOnly: body.readOnly, changed });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/alerts/test',
      summary: 'A test alert to your own subscribed phones (staging and local only — T4.6)',
      tags: ['super'],
      auth: 'super',
      rateLimit: writes,
      responses: { 200: testAlertResponseSchema },
      handler: async ({ auth, clock, reply }) => {
        if (!deps.testAlerts || auth.scope.kind !== 'super') throw new ApiProblem(404, 'NOT_FOUND');
        const queued =
          (await deps.alerts?.raise({
            type: 'test',
            to: { kind: 'admins', adminIds: [idText(auth.scope.adminId)] },
            key: `${idText(auth.scope.adminId)}.${String(clock.now().getTime())}`,
          })) ?? false;
        return reply(200, { queued });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/stats',
      summary: 'Platform stats (C12): the newest hourly snapshot and a 30-day trend — aggregates only',
      tags: ['super'],
      auth: 'super',
      responses: { 200: superStatsSchema },
      handler: async ({ auth, clock, reply }) => {
        const since = new Date(clock.now().getTime() - SLA_WINDOW_MS);
        return reply(200, statsOut(await listStatsSnapshots(db, auth.scope, { since })));
      },
    }),
    defineRoute({
      method: 'get',
      path: '/audit',
      summary: 'Audit log (C11)',
      tags: ['super'],
      auth: 'super',
      request: { query: AuditQuery },
      responses: {
        200: auditPageSchema,
      },
      handler: async ({ auth, query, reply }) => {
        const page = await listAudit(db, auth.scope, {
          ...auditFilters(query),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        });
        return reply(200, {
          entries: page.rows.map((r) => ({
            id: r.id,
            at: r.at.toISOString(),
            actorType: r.actorType,
            ...(r.actorId ? { actorId: idText(r.actorId) } : {}),
            action: r.action,
            ...(r.masjidId ? { masjidId: idText(r.masjidId) } : {}),
            ...(r.targetType ? { targetType: r.targetType } : {}),
            ...(r.targetId ? { targetId: r.targetId } : {}),
            ...(r.meta ? { meta: { ...r.meta } } : {}),
            ...(r.requestId ? { requestId: r.requestId } : {}),
          })),
          ...(page.next ? { next: page.next } : {}),
        });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/audit/export.csv',
      summary: '★ Audit log as CSV (same filters, at most 10 000 rows)',
      tags: ['super'],
      auth: 'super_step_up',
      csvAttachment: 'audit.csv',
      request: { query: AuditQuery.omit({ cursor: true }) },
      responses: { 200: z.string() },
      handler: async ({ auth, query, clock, requestId, reply }) => {
        const filters = auditFilters(query);
        const lines = ['at,actor_type,actor_id,action,masjid_id,target_type,target_id,meta,request_id'];
        let cursor: string | undefined;
        do {
          const page = await listAudit(db, auth.scope, { ...filters, limit: 100, ...(cursor ? { cursor } : {}) });
          for (const r of page.rows.slice(0, AUDIT_EXPORT_MAX_ROWS + 1 - lines.length)) {
            lines.push(
              [
                r.at.toISOString(),
                r.actorType,
                r.actorId ? idText(r.actorId) : '',
                r.action,
                r.masjidId ? idText(r.masjidId) : '',
                r.targetType,
                r.targetId,
                r.meta,
                r.requestId,
              ]
                .map(csvCell)
                .join(','),
            );
          }
          cursor = page.next;
        } while (cursor && lines.length - 1 < AUDIT_EXPORT_MAX_ROWS); // never more than 10 000 rows (review L-12)
        // The export itself is audited (04 R4, review L9): which filters, how many rows — never the rows.
        await recordAuditExport(db, auth.scope, {
          filters: Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
          rows: lines.length - 1,
          ...(cursor ? { truncated: true } : {}),
          requestId,
          now: clock.now(),
        });
        return reply(200, `${lines.join('\r\n')}\r\n`);
      },
    }),
  ];
}
