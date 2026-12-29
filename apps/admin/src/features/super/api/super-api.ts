// `/api/super` client (03 §5). Responses are parsed with the shared contracts; ★ calls are wrapped by `useStepUp`.
import {
  adminPhoneSchema,
  auditPageSchema,
  type AuditQuery,
  cdnPurgeSchema,
  changedSchema,
  countSchema,
  dismissedSchema,
  IMAGE_MAX_BYTES,
  inviteLinkSchema,
  LIBRARY_IMPORT_MAX_BYTES,
  type LIBRARY_KINDS,
  type LIBRARY_STATUSES,
  libraryBatchesSchema,
  libraryImportReportSchema,
  libraryVerifyBatchResultSchema,
  mapLinkResolvedSchema,
  moderationQueueSchema,
  moderationResultSchema,
  noContentSchema,
  paymentApprovedSchema,
  problemSchema,
  pushPauseResponseSchema,
  readOnlyResponseSchema,
  type REGISTRATION_STATUSES,
  type RemoveItemRequest,
  type REPORT_STATUS_VALUES,
  starterTemplatesAddedSchema,
  superAdminAccountsSchema,
  type SuperAdminCreate,
  superAdminCreatedSchema,
  type SuperAdminRow,
  superDashboardSchema,
  superDeletionRequestsSchema,
  superLibraryEntryResponseSchema,
  superLibraryListSchema,
  type SuperLibraryPatch,
  type SuperMasjidCreate,
  superMasjidCreatedSchema,
  superMasjidDetailSchema,
  superMasjidListSchema,
  type SuperMasjidPatch,
  superPaymentListSchema,
  superPilotResponseSchema,
  superRegistrationApprovedSchema,
  superRegistrationDetailSchema,
  superRegistrationListSchema,
  superSectionsSchema,
  type SuperSettingsPatch,
  superSettingsSchema,
  superStatsSchema,
  type SuperTemplateCreate,
  superTemplateListSchema,
  type SuperTemplatePatch,
  superTemplateResponseSchema,
  testAlertResponseSchema,
} from '@mc/shared/contracts';
import { masjidUpiSchema, retentionQueuedSchema, upiSwitchResultSchema } from '@mc/shared/contracts';
import {
  grievanceAckSchema,
  grievanceContactSchema,
  grievanceListSchema,
  grievanceResolvedSchema,
} from '@mc/shared/contracts/grievances';
import {
  LEGAL_DOCUMENT_MAX_BYTES,
  type LegalOrderCreate,
  legalOrderCreatedSchema,
  legalOrderDocumentSavedSchema,
  legalOrderListSchema,
  type LegalOrderPatch,
  legalOrderUpdatedSchema,
} from '@mc/shared/contracts/legal-orders';
import { ProblemError, ResponseError } from '@mc/shared/http';

export type SectionKind = 'ruqyah' | 'contact';

import { call } from '../../auth/api/auth-api.ts';
import { fileForm } from '../../upload/lib/file-form.ts';

export const SUPER_API = '/api/super';

const query = (params: Readonly<Record<string, string | undefined>>): string => {
  const entries = Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]));
  return entries.length > 0 ? `?${new URLSearchParams(entries).toString()}` : '';
};
const id = (value: string) => encodeURIComponent(value);

export type MasjidStatusFilter = 'pending' | 'active' | 'suspended' | 'deleted';
export type Transition = 'activate' | 'suspend' | 'unsuspend' | 'delete';
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

export const superApi = {
  dashboard: (signal?: AbortSignal) => call(`${SUPER_API}/dashboard`, superDashboardSchema, signal ? { signal } : {}),
  /** C1 limited to the pilot masjids (T9.8); what waits and the deadlines still cover everything. */
  pilotDashboard: (signal?: AbortSignal) =>
    call(`${SUPER_API}/dashboard?pilot=true`, superDashboardSchema, signal ? { signal } : {}),
  /** C12 (T8.10): the newest hourly snapshot and the 30-day trend. */
  stats: (signal?: AbortSignal) => call(`${SUPER_API}/stats`, superStatsSchema, signal ? { signal } : {}),
  masjids: (
    params: { q?: string; status?: MasjidStatusFilter; pilot?: 'true'; cursor?: string },
    signal?: AbortSignal,
  ) => call(`${SUPER_API}/masjids${query(params)}`, superMasjidListSchema, signal ? { signal } : {}),
  /** C2 location field (DECISIONS #211): the coordinates behind a map short link. */
  resolveMapLink: (text: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/geo/resolve-link`, mapLinkResolvedSchema, {
      method: 'POST',
      body: { text },
      ...(signal ? { signal } : {}),
    }),
  createMasjid: (body: SuperMasjidCreate) =>
    call(`${SUPER_API}/masjids`, superMasjidCreatedSchema, { method: 'POST', body }),
  masjid: (masjidId: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}`, superMasjidDetailSchema, signal ? { signal } : {}),
  updateMasjid: (masjidId: string, body: SuperMasjidPatch) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}`, changedSchema, { method: 'PATCH', body }),
  setQuota: (masjidId: string, pushDailyQuota: number) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}/quotas`, changedSchema, { method: 'PATCH', body: { pushDailyQuota } }),
  /** T9.8: the Super Admin's own mark; the masjid and its followers never see it. */
  setPilot: (masjidId: string, pilot: boolean) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}/pilot`, superPilotResponseSchema, { method: 'PATCH', body: { pilot } }),
  transition: (masjidId: string, transition: Transition, reason?: string) =>
    transition === 'delete'
      ? call(`${SUPER_API}/masjids/${id(masjidId)}`, noContentSchema, {
          method: 'DELETE',
          body: reason ? { reason } : {},
        })
      : call(`${SUPER_API}/masjids/${id(masjidId)}/${transition}`, noContentSchema, {
          method: 'POST',
          ...(transition === 'activate' ? {} : { body: { reason } }),
        }),
  createAdmin: (body: SuperAdminCreate) =>
    call(`${SUPER_API}/admins`, superAdminCreatedSchema, { method: 'POST', body }),
  newInvite: (adminId: string, purpose: 'register' | 'add_device' | 'recovery') =>
    call(`${SUPER_API}/admins/${id(adminId)}/invites`, inviteLinkSchema, { method: 'POST', body: { purpose } }),
  revokeSessions: (adminId: string) =>
    call(`${SUPER_API}/admins/${id(adminId)}/revoke-sessions`, countSchema, { method: 'POST' }),
  revokePasskeys: (adminId: string) =>
    call(`${SUPER_API}/admins/${id(adminId)}/revoke-passkeys`, countSchema, { method: 'POST' }),
  /** ★ (F119) */
  changeRole: (adminId: string, masjidId: string, role: SuperAdminRow['role']) =>
    call(`${SUPER_API}/admins/${id(adminId)}/masjids/${id(masjidId)}`, noContentSchema, {
      method: 'PATCH',
      body: { role },
    }),
  /** `deletionRequested`: because of the deletion request the screen shows; refused when it was taken back (DECISIONS #249). */
  removeAdmin: (adminId: string, masjidId: string, deletionRequested: boolean) =>
    call(
      `${SUPER_API}/admins/${id(adminId)}/masjids/${id(masjidId)}${query(deletionRequested ? { deletionRequested: 'true' } : {})}`,
      noContentSchema,
      { method: 'DELETE' },
    ),
  adminPhone: (adminId: string) => call(`${SUPER_API}/admins/${id(adminId)}/phone`, adminPhoneSchema),
  /** C10 (F81): every Super Admin account. */
  superAdmins: (signal?: AbortSignal) =>
    call(`${SUPER_API}/super-admins`, superAdminAccountsSchema, signal ? { signal } : {}),
  /** ★ */
  lockSuperAdmin: (adminId: string) =>
    call(`${SUPER_API}/super-admins/${id(adminId)}/lock`, noContentSchema, { method: 'POST' }),
  // Masjid self-registration queue (DECISIONS #199 D5e, DECISIONS #201).
  /** C2c (F84, DECISIONS #249): masjid admins who asked for the deletion of their account, open requests first. */
  deletionRequests: (signal?: AbortSignal) =>
    call(`${SUPER_API}/deletion-requests`, superDeletionRequestsSchema, signal ? { signal } : {}),
  registrations: (status: (typeof REGISTRATION_STATUSES)[number], signal?: AbortSignal) =>
    call(`${SUPER_API}/registrations?status=${status}`, superRegistrationListSchema, signal ? { signal } : {}),
  registration: (registrationId: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/registrations/${id(registrationId)}`, superRegistrationDetailSchema, signal ? { signal } : {}),
  /** ★ */
  registrationPhone: (registrationId: string) =>
    call(`${SUPER_API}/registrations/${id(registrationId)}/phone`, adminPhoneSchema),
  /** ★ */
  approveRegistration: (registrationId: string, body: SuperMasjidCreate) =>
    call(`${SUPER_API}/registrations/${id(registrationId)}/approve`, superRegistrationApprovedSchema, {
      method: 'POST',
      body,
    }),
  /** ★ */
  rejectRegistration: (registrationId: string, reason?: string) =>
    call(`${SUPER_API}/registrations/${id(registrationId)}/reject`, noContentSchema, {
      method: 'POST',
      body: reason ? { reason } : {},
    }),
  settings: (signal?: AbortSignal) => call(`${SUPER_API}/settings`, superSettingsSchema, signal ? { signal } : {}),
  updateSettings: (body: SuperSettingsPatch) => call(`${SUPER_API}/settings`, changedSchema, { method: 'PATCH', body }),
  /** ★ The push kill switch (T4.7). */
  setPushPaused: (paused: boolean) =>
    call(`${SUPER_API}/settings/push-pause`, pushPauseResponseSchema, { method: 'POST', body: { paused } }),
  /** ★ Admin read-only mode (T8.9): masjid admins' writes answer 503 READ_ONLY_MODE while on. */
  setReadOnly: (readOnly: boolean) =>
    call(`${SUPER_API}/settings/read-only`, readOnlyResponseSchema, { method: 'POST', body: { readOnly } }),
  /** C4 (T5.2): open UPI change requests, oldest first. */
  /** ★ A retention dry run (T8.7): the worker counts what is due; the summary appears in the audit log. */
  retentionDryRun: () => call(`${SUPER_API}/retention/dry-run`, retentionQueuedSchema, { method: 'POST', body: {} }),
  // --- Legal orders (07 C7, PHASE_08 T8.5) ---
  legalOrders: (signal?: AbortSignal) =>
    call(`${SUPER_API}/legal-orders`, legalOrderListSchema, signal ? { signal } : {}),
  /** ★ Records an order; due = received + 3 hours. */
  createLegalOrder: (body: LegalOrderCreate) =>
    call(`${SUPER_API}/legal-orders`, legalOrderCreatedSchema, { method: 'POST', body }),
  /** ★ Status move, action taken and / or a note for the log. */
  updateLegalOrder: (orderId: string, body: LegalOrderPatch) =>
    call(`${SUPER_API}/legal-orders/${id(orderId)}`, legalOrderUpdatedSchema, { method: 'PATCH', body }),
  /** ★ The order's document (encrypted on the server before it is stored). */
  uploadLegalDocument: async (orderId: string, file: Blob, name: string) =>
    call(`${SUPER_API}/legal-orders/${id(orderId)}/document`, legalOrderDocumentSavedSchema, {
      method: 'POST',
      form: fileForm(file, LEGAL_DOCUMENT_MAX_BYTES, name),
    }),
  /** ★ The decrypted document, as a download (fetched with the session cookie; no storage URL reaches the browser). */
  async legalDocument(orderId: string): Promise<{ readonly blob: Blob; readonly filename: string }> {
    const response = await fetch(`${SUPER_API}/legal-orders/${id(orderId)}/document`, {
      headers: { Accept: 'application/pdf, image/jpeg, image/png, application/problem+json' },
    });
    const requestId = response.headers.get('x-request-id') ?? undefined;
    if (!response.ok) {
      const problem = problemSchema.safeParse(await response.json().catch(() => null));
      if (problem.success) throw new ProblemError(problem.data, requestId);
      throw new ResponseError(response.status, 'unexpected-status', requestId);
    }
    const named = /filename="([A-Za-z0-9._-]+)"/u.exec(response.headers.get('content-disposition') ?? '')?.[1];
    return { blob: await response.blob(), filename: named ?? 'legal-order' };
  },
  // --- Grievances (07 C6, PHASE_08 T8.4) ---
  grievances: (signal?: AbortSignal) => call(`${SUPER_API}/grievances`, grievanceListSchema, signal ? { signal } : {}),
  ackGrievance: (grievanceId: string) =>
    call(`${SUPER_API}/grievances/${id(grievanceId)}/ack`, grievanceAckSchema, { method: 'POST', body: {} }),
  resolveGrievance: (grievanceId: string, status: 'resolved' | 'rejected', resolution: string) =>
    call(`${SUPER_API}/grievances/${id(grievanceId)}/resolve`, grievanceResolvedSchema, {
      method: 'POST',
      body: { status, resolution },
    }),
  /** ★ */
  grievanceContact: (grievanceId: string) =>
    call(`${SUPER_API}/grievances/${id(grievanceId)}/contact`, grievanceContactSchema),
  // --- Moderation (07 C5, PHASE_08 T8.2) ---
  reports: (status: (typeof REPORT_STATUS_VALUES)[number], signal?: AbortSignal) =>
    call(`${SUPER_API}/reports${query({ status })}`, moderationQueueSchema, signal ? { signal } : {}),
  /** ★ */
  removeItem: (itemId: string, body: RemoveItemRequest) =>
    call(`${SUPER_API}/items/${id(itemId)}/remove`, moderationResultSchema, { method: 'POST', body }),
  /** ★ */
  restoreItem: (itemId: string) =>
    call(`${SUPER_API}/items/${id(itemId)}/restore`, moderationResultSchema, { method: 'POST', body: {} }),
  /** Clears the CDN cache of a post again and re-checks its files (the server derives everything from the post — M1). */
  purgeAgain: (itemId: string) =>
    call(`${SUPER_API}/items/${id(itemId)}/purge`, cdnPurgeSchema, { method: 'POST', body: {} }),
  /** What the masjid's followers see besides posts: its Ruqyah entries and Ilm contacts. */
  sections: (masjidId: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}/sections`, superSectionsSchema, signal ? { signal } : {}),
  /** ★ Final. Asked again for one already removed, it only clears the CDN cache again. */
  removeSection: (kind: SectionKind, entryId: string, body: RemoveItemRequest) =>
    call(`${SUPER_API}/${kind === 'ruqyah' ? 'ruqyah' : 'contacts'}/${id(entryId)}/remove`, cdnPurgeSchema, {
      method: 'POST',
      body,
    }),
  dismissReport: (reportId: string, note?: string) =>
    call(`${SUPER_API}/reports/${id(reportId)}/dismiss`, dismissedSchema, {
      method: 'POST',
      body: note ? { note } : {},
    }),
  payments: (signal?: AbortSignal) =>
    call(`${SUPER_API}/payments/pending`, superPaymentListSchema, signal ? { signal } : {}),
  /** ★ Approve a UPI change — live after the hold. */
  approvePayment: (profileId: string) =>
    call(`${SUPER_API}/payments/${id(profileId)}/approve`, paymentApprovedSchema, { method: 'POST', body: {} }),
  /** Turn a UPI change down — while pending, or during the hold. */
  rejectPayment: (profileId: string, reason: string) =>
    call(`${SUPER_API}/payments/${id(profileId)}/reject`, noContentSchema, { method: 'POST', body: { reason } }),
  /** Every UPI ID the masjid shows donors, and those switched off (F82). */
  masjidUpi: (masjidId: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}/upi`, masjidUpiSchema, signal ? { signal } : {}),
  /** ★ Stop showing one UPI ID (`reason`, which the masjid reads), or show the same one again (`null`). */
  switchUpi: (
    entry: { readonly kind: 'masjid' | 'person'; readonly id: string; readonly vpa: string },
    reason: string | null,
  ) => {
    const base =
      entry.kind === 'masjid'
        ? `${SUPER_API}/payments/${id(entry.id)}/`
        : `${SUPER_API}/beneficiaries/${id(entry.id)}/upi-`;
    // A person's UPI ID can change at any time: the call names the one on the screen.
    const body = { ...(reason === null ? {} : { reason }), ...(entry.kind === 'person' ? { vpa: entry.vpa } : {}) };
    return call(`${base}${reason === null ? 'restore' : 'stop'}`, upiSwitchResultSchema, { method: 'POST', body });
  },
  /** ★ Let the masjid type in a switched-off UPI ID again that no listed person has (F82). Shows nothing to donors. */
  allowUpi: (entry: { readonly personId: string; readonly vpa: string }) =>
    call(`${SUPER_API}/beneficiaries/${id(entry.personId)}/upi-allow`, noContentSchema, {
      method: 'POST',
      body: { vpa: entry.vpa },
    }),
  /** A test alert to the signed-in Super Admin's phones (404 in production — T4.6). */
  testAlert: () => call(`${SUPER_API}/alerts/test`, testAlertResponseSchema, { method: 'POST' }),
  audit: (params: AuditQuery, signal?: AbortSignal) =>
    call(`${SUPER_API}/audit${query(params)}`, auditPageSchema, signal ? { signal } : {}),
  library: (
    params: {
      status?: LibraryStatus;
      kind?: LibraryKind;
      category?: 'illness' | 'inteqal' | 'other';
      tag?: string;
      q?: string;
      batch?: string;
      cursor?: string;
    },
    signal?: AbortSignal,
  ) => call(`${SUPER_API}/library${query(params)}`, superLibraryListSchema, signal ? { signal } : {}),
  libraryEntry: (entryId: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/library/${id(entryId)}`, superLibraryEntryResponseSchema, signal ? { signal } : {}),
  /** Checks a library file; nothing is written. */
  libraryDryRun: async (file: Blob, name: string) =>
    call(`${SUPER_API}/library/import/dry-run`, libraryImportReportSchema, {
      method: 'POST',
      form: fileForm(file, LIBRARY_IMPORT_MAX_BYTES, name),
    }),
  /** ★ Imports a library file as draft — all entries or none. */
  libraryImport: async (file: Blob, name: string) =>
    call(`${SUPER_API}/library/import`, libraryImportReportSchema, {
      method: 'POST',
      form: fileForm(file, LIBRARY_IMPORT_MAX_BYTES, name),
    }),
  verifyLibraryEntry: (entryId: string, verifiedBy: string) =>
    call(`${SUPER_API}/library/${id(entryId)}/verify`, superLibraryEntryResponseSchema, {
      method: 'POST',
      body: { verifiedBy },
    }),
  /** Sets or replaces a masjid's photo (C3; the owner confirmed the masjid may share it — DECISIONS #198). */
  uploadMasjidPhoto: async (masjidId: string, file: Blob, name: string) =>
    call(`${SUPER_API}/masjids/${id(masjidId)}/photo?rightsConfirmed=true`, noContentSchema, {
      method: 'POST',
      form: fileForm(file, IMAGE_MAX_BYTES, name),
    }),
  /** Import batches with their review progress (demo plan D2, DECISIONS #196). */
  libraryBatches: (signal?: AbortSignal) =>
    call(`${SUPER_API}/library/batches`, libraryBatchesSchema, signal ? { signal } : {}),
  /** ★ Verifies every draft of a batch with the reviewer's name. */
  verifyLibraryBatch: (batchId: string, verifiedBy: string) =>
    call(`${SUPER_API}/library/batches/${id(batchId)}/verify`, libraryVerifyBatchResultSchema, {
      method: 'POST',
      body: { verifiedBy },
    }),
  /** Edits an entry's metadata (tags, dua category, repeat, occasions) — the sourced text is never edited here. */
  updateLibraryEntry: (entryId: string, body: SuperLibraryPatch) =>
    call(`${SUPER_API}/library/${id(entryId)}`, superLibraryEntryResponseSchema, { method: 'PATCH', body }),
  retireLibraryEntry: (entryId: string) =>
    call(`${SUPER_API}/library/${id(entryId)}/retire`, superLibraryEntryResponseSchema, { method: 'POST' }),
  templates: (signal?: AbortSignal) =>
    call(`${SUPER_API}/templates`, superTemplateListSchema, signal ? { signal } : {}),
  template: (key: string, signal?: AbortSignal) =>
    call(`${SUPER_API}/templates/${id(key)}`, superTemplateResponseSchema, signal ? { signal } : {}),
  createTemplate: (body: SuperTemplateCreate) =>
    call(`${SUPER_API}/templates`, superTemplateResponseSchema, { method: 'POST', body }),
  updateTemplate: (key: string, body: SuperTemplatePatch) =>
    call(`${SUPER_API}/templates/${id(key)}`, superTemplateResponseSchema, { method: 'PATCH', body }),
  addStarterTemplates: () => call(`${SUPER_API}/templates/starters`, starterTemplatesAddedSchema, { method: 'POST' }),
  /** The library review pack (one batch) as CSV. */
  libraryCsv: (params: { batch?: string; status?: LibraryStatus }) =>
    csv(`${SUPER_API}/library/export.csv${query(params)}`),
  /** CSV export (★): fetched with the session cookie and handed to the browser as a download. */
  auditCsv: (params: Omit<AuditQuery, 'cursor'>) => csv(`${SUPER_API}/audit/export.csv${query(params)}`),
};

/** A CSV answer as a Blob; a problem+json answer (STEP_UP_REQUIRED, …) becomes the same typed error the JSON client throws. */
async function csv(url: string): Promise<Blob> {
  const response = await fetch(url, {
    headers: { Accept: 'text/csv, application/problem+json' },
  });
  const requestId = response.headers.get('x-request-id') ?? undefined;
  if (!response.ok) {
    // A problem+json answer (STEP_UP_REQUIRED, …) becomes the same typed error the JSON client throws.
    const problem = problemSchema.safeParse(await response.json().catch(() => null));
    if (problem.success) throw new ProblemError(problem.data, requestId);
    throw new ResponseError(response.status, 'unexpected-status', requestId);
  }
  return response.blob();
}
