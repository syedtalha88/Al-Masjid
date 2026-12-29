// Typed read repositories for the Super Admin screens (C1, C2, C10, C11 — PHASE_01 T1.11; T1.4 "repositories per
// aggregate"). Every read goes through the policy gateway with the caller's scope, so hidden fields (`phone_enc`,
// token hashes) never come back, and callers pass typed values only — never a raw filter from a request.
import { ObjectId, type UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import { StateError } from '../effects.ts';
import { ACTOR_TYPE } from '../schema/enums.ts';
import type { MasjidRole, Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { isOnlyOwner } from '../state/admins.ts';

/**
 * The validator admits only ACTOR_TYPE. A stored value outside it (an enum changed without migrating old rows) is drift:
 * refused loudly rather than relabelled — audit rows are legal evidence (security review, 22 Oct 2026).
 */
function actorTypeOf(value: unknown): (typeof ACTOR_TYPE)[number] {
  const known = ACTOR_TYPE.find((type) => type === value);
  if (!known) throw new Error('audit_log.actor_type outside ACTOR_TYPE (schema drift)');
  return known;
}
import { idsWhere } from '../presence.ts';
import { idText, isId, parseId } from '../values.ts';
import { removalsSince } from './removed.ts';

const MAX_PAGE = 100;

function requireSuperScope(scope: Scope): void {
  if (scope.kind !== 'super') throw new StateError('FORBIDDEN');
}

/** Opaque page cursors: base64url JSON, validated on the way back in (a forged cursor is just "no such page"). */
const encodeCursor = (value: readonly [string, string]) => Buffer.from(JSON.stringify(value)).toString('base64url');
function decodeCursor(cursor: string | undefined): [Date, string] | undefined {
  if (!cursor) return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      const at = new Date(parsed[0]);
      if (!Number.isNaN(at.getTime())) return [at, parsed[1]];
    }
  } catch {
    // fall through
  }
  throw new StateError('INVALID_CURSOR');
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface MasjidRow {
  readonly id: UUID;
  readonly name: string;
  readonly area: string;
  readonly city: string;
  readonly status: 'pending' | 'active' | 'suspended' | 'deleted';
  readonly followCode: string;
  readonly adminCount: number;
  readonly createdAt: Date;
  /** A pilot masjid (T9.8, DECISIONS #220); masjids without the field are not. */
  readonly pilot: boolean;
}

/**
 * C2 list: newest first, optional status and pilot filters and name/city/follow-code search (case-insensitive, literal
 * text).
 *
 * @throws StateError FORBIDDEN (not super), INVALID_CURSOR.
 */
export async function listMasjids(
  handle: DbHandle,
  scope: Scope,
  input: {
    q?: string;
    status?: MasjidRow['status'];
    pilotOnly?: boolean;
    masjidIds?: readonly UUID[];
    cursor?: string;
    limit?: number;
  },
): Promise<{ rows: readonly MasjidRow[]; next: string | undefined }> {
  requireSuperScope(scope);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), MAX_PAGE);
  const after = decodeCursor(input.cursor);
  // The id decides between masjids created in the same millisecond (an import).
  const afterId = after ? parseId(after[1]) : undefined;
  if (after && !afterId) throw new StateError('INVALID_CURSOR');
  const q = input.q?.trim();
  const search = q ? new RegExp(escapeRegex(q.slice(0, 80)), 'i') : undefined;
  const parts: Record<string, unknown>[] = [
    ...(input.status ? [{ status: input.status }] : []),
    ...(input.pilotOnly ? [{ pilot: true }] : []),
    ...(input.masjidIds ? [{ _id: { $in: [...input.masjidIds] } }] : []),
    ...(search
      ? [{ $or: [{ name: search }, { city: search }, { area: search }, { follow_code: q?.toUpperCase() }] }]
      : []),
    ...(after ? [{ $or: [{ created_at: { $lt: after[0] } }, { created_at: after[0], _id: { $lt: afterId } }] }] : []),
  ];
  const db = await handle.db();
  const docs = await scoped({ scope, db }, 'masjids').find(parts.length > 0 ? { $and: parts } : {}, {
    sort: { created_at: -1, _id: -1 },
    limit: limit + 1,
  });
  const rows = docs.slice(0, limit).flatMap((doc): MasjidRow[] => {
    const id: unknown = doc['_id'];
    if (!isId(id)) return [];
    return [
      {
        id,
        name: String(doc['name']),
        area: String(doc['area']),
        city: String(doc['city']),
        status: doc['status'] as MasjidRow['status'], // validator-enforced enum
        followCode: String(doc['follow_code']),
        adminCount: Number(doc['admin_count']),
        createdAt: doc['created_at'] as Date, // validator-enforced date
        pilot: doc['pilot'] === true,
      },
    ];
  });
  const last = rows.at(-1);
  return {
    rows,
    next: docs.length > limit && last ? encodeCursor([last.createdAt.toISOString(), last.id.toHexString()]) : undefined,
  };
}

/**
 * The pilot masjids' ids (T9.8, DECISIONS #220): what the dashboard's "Pilot masjids" view is limited to.
 *
 * @returns an empty list when none is marked (the dashboard then shows zeros, never every masjid).
 * @throws StateError FORBIDDEN (not super).
 */
export async function listPilotMasjidIds(handle: DbHandle, scope: Scope): Promise<UUID[]> {
  requireSuperScope(scope);
  const docs = await scoped({ scope, db: await handle.db() }, 'masjids').find({ pilot: true });
  return docs.map((doc): unknown => doc['_id']).filter(isId);
}

export interface AdminOfMasjid {
  readonly id: UUID;
  readonly displayName: string;
  readonly role: MasjidRole;
  readonly status: 'invited' | 'active' | 'disabled';
  readonly uiLocale: 'en' | 'hi' | 'ur' | 'te';
  readonly hasPhone: boolean;
  readonly undertakingVersion: string | undefined;
  readonly lastLoginAt: Date | undefined;
  /** They asked for the deletion of their account (DECISIONS #249). */
  readonly deletionRequestedAt: Date | undefined;
}

/**
 * C2 masjid page: the masjid document (minus nothing secret — masjids hold none), follower count and its admins.
 *
 * With `removals` (05 §3 repeat violations, PHASE_08 T8.2): how many of its posts, Ruqyah entries and contacts moderation removed since `since`.
 *
 * @returns `null` for an unknown id.
 * @throws StateError FORBIDDEN (not super).
 */
export async function getMasjidDetail(
  handle: DbHandle,
  scope: Scope,
  masjidId: UUID,
  options: { readonly removalsSince?: Date } = {},
): Promise<{
  masjid: Record<string, unknown>;
  followers: number;
  removals: number;
  admins: readonly AdminOfMasjid[];
} | null> {
  requireSuperScope(scope);
  const db = await handle.db();
  const ctx = { scope, db };
  const masjid = await scoped(ctx, 'masjids').findOne({ _id: masjidId });
  if (!masjid) return null;
  const stats = await scoped(ctx, 'masjid_stats').findOne({ _id: masjidId });
  const removals = options.removalsSince ? await removalsSince(ctx, [masjidId], options.removalsSince) : undefined;
  const memberships = await scoped(ctx, 'masjid_admins').find({ masjid_id: masjidId });
  const adminIds = memberships.map((m): unknown => m['admin_id']).filter(isId);
  const admins = adminIds.length > 0 ? await scoped(ctx, 'admin_users').find({ _id: { $in: adminIds } }) : [];
  // `phone_enc` is hidden from the Super Admin's reads (02 §4.1) — presence is checked separately, never the value.
  const withPhone = new Set(
    (await idsWhere(db, 'admin_users', { _id: { $in: adminIds }, phone_enc: { $exists: true } })).map((id) =>
      id.toHexString(),
    ),
  );
  const byId = new Map(
    admins.flatMap((a) => {
      const id: unknown = a['_id'];
      return isId(id) ? [[id.toHexString(), a] as const] : [];
    }),
  );
  return {
    masjid,
    followers: typeof stats?.['followers'] === 'number' ? stats['followers'] : 0,
    removals: removals?.get(idText(masjidId)) ?? 0,
    admins: memberships.flatMap((m): AdminOfMasjid[] => {
      const id: unknown = m['admin_id'];
      const admin = isId(id) ? byId.get(id.toHexString()) : undefined;
      if (!isId(id) || !admin) return [];
      return [
        {
          id,
          displayName: String(admin['display_name']),
          role: m['role'] as AdminOfMasjid['role'], // validator-enforced enum
          status: admin['status'] as AdminOfMasjid['status'], // validator-enforced enum
          uiLocale: admin['ui_locale'] as AdminOfMasjid['uiLocale'], // validator-enforced enum
          hasPhone: withPhone.has(id.toHexString()),
          undertakingVersion:
            typeof admin['undertaking_version'] === 'string' ? admin['undertaking_version'] : undefined,
          lastLoginAt: admin['last_login_at'] instanceof Date ? admin['last_login_at'] : undefined,
          deletionRequestedAt:
            admin['deletion_requested_at'] instanceof Date ? admin['deletion_requested_at'] : undefined,
        },
      ];
    }),
  };
}

export interface SuperAdminAccount {
  readonly id: UUID;
  readonly displayName: string;
  readonly status: 'invited' | 'active' | 'disabled';
  readonly createdAt: Date;
  readonly lastLoginAt: Date | undefined;
}

/**
 * C10 "Super Admins" (F81): every Super Admin account, oldest first, locked ones included.
 *
 * @throws StateError FORBIDDEN (not super).
 */
export async function listSuperAdmins(handle: DbHandle, scope: Scope): Promise<SuperAdminAccount[]> {
  requireSuperScope(scope);
  const docs = await scoped({ scope, db: await handle.db() }, 'admin_users').find(
    { role: 'super_admin' },
    { sort: { created_at: 1 } },
  );
  return docs.map((doc) => ({
    id: doc['_id'] as UUID, // validator-enforced types
    displayName: String(doc['display_name']),
    status: doc['status'] as SuperAdminAccount['status'],
    createdAt: doc['created_at'] as Date,
    lastLoginAt: doc['last_login_at'] instanceof Date ? doc['last_login_at'] : undefined,
  }));
}

export interface DeletionRequest {
  readonly adminId: UUID;
  readonly displayName: string;
  readonly requestedAt: Date;
  /** Taken out of their last masjid: nothing left to do, the record is anonymized a year after this (02 §6). */
  readonly removedAt: Date | undefined;
  readonly masjids: readonly {
    readonly id: UUID;
    readonly name: string;
    readonly role: MasjidRole;
    /** The ownership must be handed over first: the removal answers LAST_OWNER until then. */
    readonly onlyOwner: boolean;
  }[];
}

/** Most deletion requests the Super Admin's list returns: open ones, and finished ones, which stay for a year. */
export const MAX_DELETION_REQUESTS = { open: 200, done: 50 } as const;

/**
 * The admins who asked for the deletion of their account (05 §4, DECISIONS #249): first those still on a masjid (a task), oldest
 * request first; then those already removed whose record waits to be anonymized, last removed first. Each part has its own limit
 * ({@link MAX_DELETION_REQUESTS}), so finished requests never hide an open one. Never the phone or address.
 *
 * @throws StateError FORBIDDEN (not super).
 */
export async function listDeletionRequests(handle: DbHandle, scope: Scope): Promise<DeletionRequest[]> {
  requireSuperScope(scope);
  const db = await handle.db();
  const ctx = { scope, db };
  const [open, done] = await Promise.all([
    scoped(ctx, 'admin_users').find(
      { deletion_requested_at: { $exists: true }, removed_at: { $exists: false } },
      { sort: { deletion_requested_at: 1 }, limit: MAX_DELETION_REQUESTS.open },
    ),
    scoped(ctx, 'admin_users').find(
      { deletion_requested_at: { $exists: true }, removed_at: { $exists: true } },
      { sort: { removed_at: -1 }, limit: MAX_DELETION_REQUESTS.done },
    ),
  ]);
  return Promise.all(
    [...open, ...done].map(async (doc) => {
      const adminId = doc['_id'] as UUID; // validator-enforced types, here and below
      const memberships = await scoped(ctx, 'masjid_admins').find({ admin_id: adminId });
      const masjids = await Promise.all(
        memberships.map(async (membership) => {
          const masjidId = membership['masjid_id'] as UUID;
          const masjid = await scoped(ctx, 'masjids').findOne({ _id: masjidId });
          return {
            id: masjidId,
            name: String(masjid?.['name']),
            role: membership['role'] as MasjidRole,
            onlyOwner: await isOnlyOwner(db, { masjidId, adminId }),
          };
        }),
      );
      return {
        adminId,
        displayName: String(doc['display_name']),
        requestedAt: doc['deletion_requested_at'] as Date,
        removedAt: doc['removed_at'] instanceof Date ? doc['removed_at'] : undefined,
        masjids,
      };
    }),
  );
}

export interface AuditRow {
  readonly id: string;
  readonly at: Date;
  readonly actorType: (typeof ACTOR_TYPE)[number];
  readonly actorId: UUID | undefined;
  readonly action: string;
  readonly masjidId: UUID | undefined;
  readonly targetType: string | undefined;
  readonly targetId: string | undefined;
  readonly meta: Readonly<Record<string, unknown>> | undefined;
  readonly requestId: string | undefined;
}

/**
 * C11 audit log: newest first, filters by actor, masjid, action and time range; cursor pagination.
 *
 * @throws StateError FORBIDDEN (not super), INVALID_CURSOR.
 */
export async function listAudit(
  handle: DbHandle,
  scope: Scope,
  input: { actorId?: UUID; masjidId?: UUID; action?: string; from?: Date; to?: Date; cursor?: string; limit?: number },
): Promise<{ rows: readonly AuditRow[]; next: string | undefined }> {
  requireSuperScope(scope);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), MAX_PAGE);
  const after = decodeCursor(input.cursor);
  if (after && !ObjectId.isValid(after[1])) throw new StateError('INVALID_CURSOR');
  const at = {
    ...(input.from ? { $gte: input.from } : {}),
    ...(input.to ? { $lt: input.to } : {}),
  };
  const parts: Record<string, unknown>[] = [
    ...(input.actorId ? [{ actor_id: input.actorId }] : []),
    ...(input.masjidId ? [{ masjid_id: input.masjidId }] : []),
    ...(input.action ? [{ action: input.action }] : []),
    ...(Object.keys(at).length > 0 ? [{ at }] : []),
    ...(after ? [{ $or: [{ at: { $lt: after[0] } }, { at: after[0], _id: { $lt: new ObjectId(after[1]) } }] }] : []),
  ];
  const db = await handle.db();
  const docs = await scoped({ scope, db }, 'audit_log').find(parts.length > 0 ? { $and: parts } : {}, {
    sort: { at: -1, _id: -1 },
    limit: limit + 1,
  });
  const rows = docs.slice(0, limit).map((doc): AuditRow => ({
    id: String(doc['_id']),
    at: doc['at'] as Date, // validator-enforced date
    actorType: actorTypeOf(doc['actor_type']),
    actorId: isId(doc['actor_id']) ? doc['actor_id'] : undefined,
    action: String(doc['action']),
    masjidId: isId(doc['masjid_id']) ? doc['masjid_id'] : undefined,
    targetType: typeof doc['target_type'] === 'string' ? doc['target_type'] : undefined,
    targetId: typeof doc['target_id'] === 'string' ? doc['target_id'] : undefined,
    meta:
      typeof doc['meta'] === 'object' && doc['meta'] !== null ? (doc['meta'] as Record<string, unknown>) : undefined, // object-typed field
    requestId: typeof doc['request_id'] === 'string' ? doc['request_id'] : undefined,
  }));
  const last = rows.at(-1);
  return { rows, next: docs.length > limit && last ? encodeCursor([last.at.toISOString(), last.id]) : undefined };
}

/**
 * C10 settings document.
 *
 * @throws StateError FORBIDDEN (not super), SETTINGS_MISSING (migrations not run).
 */
export async function getSettings(handle: DbHandle, scope: Scope): Promise<Record<string, unknown>> {
  requireSuperScope(scope);
  const db = await handle.db();
  const settings = await scoped({ scope, db }, 'app_settings').findOne({ _id: 'global' });
  if (!settings) throw new StateError('SETTINGS_MISSING');
  return settings;
}

/** How far back the dashboard looks for passkeys revoked as possible clones. */
export const PASSKEY_ALERT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** C1 "Recent activity": the newest audit entries shown on the dashboard. */
const RECENT_AUDIT = 8;

/**
 * C1 dashboard (Phase 1 part): pending activations, counts per masjid status, how many passkeys were revoked in
 * the last 30 days because their sign counter went backwards (possible clone, 04 §3 — the push alert is Phase 4), and
 * how many donation campaigns are active and visible to followers right now (T5.6).
 *
 * With `masjidIds` (the pilot masjids, T9.8) the masjid figures — `pending`, `counts`, `activeCampaigns` and
 * `recentAudit` — cover those masjids only. `attention` and `passkeyAlerts` always cover everything: a filter must never
 * hide work with a legal deadline or a security alert.
 *
 * @throws StateError FORBIDDEN (not super).
 */
export async function getDashboard(
  handle: DbHandle,
  scope: Scope,
  input: { now?: Date; masjidIds?: readonly UUID[] } = {},
): Promise<{
  pending: readonly MasjidRow[];
  counts: Readonly<Record<MasjidRow['status'], number>>;
  passkeyAlerts: number;
  activeCampaigns: number;
  /** What waits for the Super Admin (demo plan D4, DECISIONS #198): counts only. */
  attention: {
    payments: number;
    reports: number;
    grievances: number;
    libraryDrafts: number;
    registrations: number;
    deletionRequests: number;
  };
  /** The newest audit entries (action, time, masjid) — the full log is C11. */
  recentAudit: readonly { action: string; at: Date; masjidId?: UUID }[];
}> {
  requireSuperScope(scope);
  const db = await handle.db();
  const since = new Date((input.now ?? new Date()).getTime() - PASSKEY_ALERT_WINDOW_MS);
  const passkeyAlerts = await scoped({ scope, db }, 'audit_log').count({
    action: 'credential.revoke',
    'meta.reason': 'counter_regression',
    at: { $gte: since },
  });
  const ids = input.masjidIds ? { $in: [...input.masjidIds] } : undefined;
  const ofMasjids = ids ? { masjid_id: ids } : {};
  const masjids = scoped({ scope, db }, 'masjids');
  const [pending, active, suspended, deleted] = await Promise.all(
    (['pending', 'active', 'suspended', 'deleted'] as const).map((status) =>
      masjids.count({ status, ...(ids ? { _id: ids } : {}) }),
    ),
  );
  const { rows } = await listMasjids(handle, scope, {
    status: 'pending',
    limit: 20,
    ...(input.masjidIds ? { masjidIds: input.masjidIds } : {}),
  });
  // Index `campaign_status_ends` (partial: campaigns only).
  const activeCampaigns = await scoped({ scope, db }, 'items').count({
    type: 'campaign',
    'campaign.status': 'active',
    status: 'published',
    masjid_visible: true,
    ...ofMasjids,
  });
  const [payments, reports, grievances, libraryDrafts, registrations, deletionRequests] = await Promise.all([
    scoped({ scope, db }, 'payment_profiles').count({ status: 'pending' }),
    scoped({ scope, db }, 'reports').count({ status: 'open' }),
    scoped({ scope, db }, 'grievances').count({ status: { $in: ['open', 'acknowledged'] } }),
    scoped({ scope, db }, 'content_library').count({ status: 'draft' }),
    // Self-registration requests waiting for a decision (DECISIONS #201).
    scoped({ scope, db }, 'masjid_registrations').count({ status: 'open' }),
    // Admins who asked for the deletion of their account and are still on a masjid (DECISIONS #249).
    scoped({ scope, db }, 'admin_users').count({
      deletion_requested_at: { $exists: true },
      removed_at: { $exists: false },
    }),
  ]);
  const audit = await scoped({ scope, db }, 'audit_log').find(ofMasjids, { sort: { at: -1 }, limit: RECENT_AUDIT });
  const recentAudit = audit.flatMap((doc) => {
    const at: unknown = doc['at'];
    const action: unknown = doc['action'];
    const masjidId: unknown = doc['masjid_id'];
    return at instanceof Date && typeof action === 'string'
      ? [{ action, at, ...(isId(masjidId) ? { masjidId } : {}) }]
      : [];
  });
  return {
    pending: rows,
    counts: { pending: pending ?? 0, active: active ?? 0, suspended: suspended ?? 0, deleted: deleted ?? 0 },
    passkeyAlerts,
    activeCampaigns,
    attention: { payments, reports, grievances, libraryDrafts, registrations, deletionRequests },
    recentAudit,
  };
}
