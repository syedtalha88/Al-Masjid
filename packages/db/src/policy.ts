// The policy layer (02 §4.1, DECISIONS #20 layer 2, PHASE_01 T1.4): for every (namespace × scope × operation) a cell
// supplies the tenant filter, the hidden fields and the writable-field allow-list. No cell = PolicyDeniedError
// (deny by default). `systemScope()` has every cell; `hookScope()` has none in v1. Repositories never touch a
// collection except through `scoped()` below.
import type { ClientSession, Db, Document, Filter, UUID } from 'mongodb';

import type { Namespace } from './collections.ts';
import { isScope, managedMasjidIds, type Scope, scopeMasjidIds } from './scope.ts';

export type Operation = 'find' | 'insert' | 'update' | 'delete';
type Kind = Exclude<Scope['kind'], 'system' | 'hook'>;

export class PolicyDeniedError extends Error {
  readonly namespace: string;
  readonly operation: string;
  readonly scope: string;
  constructor(namespace: string, operation: string, scope: string, reason = 'no policy cell') {
    super(`policy denied: ${scope} ${operation} ${namespace} (${reason})`);
    this.namespace = namespace;
    this.operation = operation;
    this.scope = scope;
  }
}

export interface PolicyContext {
  readonly scope: Scope;
  readonly db: Db;
  readonly session?: ClientSession | undefined;
  /** Set only by `contentWrite()`: the one masjid whose content this context may write (02 §5). */
  readonly contentMasjidId?: UUID | undefined;
}

export interface Cell {
  /** Tenant filter ANDed with every query (and every inserted document must match it). Absent = all documents. */
  readonly filter?: (ctx: PolicyContext) => Filter<Document> | Promise<Filter<Document>>;
  /** Fields never returned for this cell, nor accepted in a filter or a sort (the answer would reveal them). */
  readonly hidden?: readonly string[];
  /** Exceptions: hidden fields — or `$text` — a filter may still use, because they tell the reader nothing new. */
  readonly queryable?: readonly string[];
  /** Top-level fields an update may change (`updated_at` always allowed). Required for `update` cells. */
  readonly writable?: readonly string[];
  /** Post-read redaction (e.g. removed items show no content to admins). */
  readonly redact?: (doc: Document) => Document;
  /**
   * Value rule for insert/update: given the inserted document, or ONE entry of an update at a time (`{ field: value }`
   * per operator and path; `$unset` → `undefined`), returns why it is refused, or `undefined`. For what an allow-list
   * of field names cannot say (e.g. items: never `removed`).
   */
  readonly check?: (fields: Readonly<Record<string, unknown>>, operator?: string) => string | undefined;
}

type Cells = Partial<Record<Kind, Partial<Record<Operation, Cell>>>>;

// --- tenant filters ---------------------------------------------------------------------------------------------------
// `own`: the masjids the admin runs (owner, editor) — the default. `belongs`: a community member's masjids too, only on
// the few cells a member needs to post (DECISIONS #253).
const adminMasjids = (ctx: PolicyContext): UUID[] => [...managedMasjidIds(ctx.scope)];
const belongs = (field: string) => (ctx: PolicyContext) => ({ [field]: { $in: [...scopeMasjidIds(ctx.scope)] } });
const own = (field: string) => (ctx: PolicyContext) => ({ [field]: { $in: adminMasjids(ctx) } });
const selfAdmin = (field: string) => (ctx: PolicyContext) => ({
  [field]: ctx.scope.kind === 'admin' || ctx.scope.kind === 'super' ? ctx.scope.adminId : null,
});
const selfDevice = (field: string) => (ctx: PolicyContext) => ({
  [field]: ctx.scope.kind === 'device' ? ctx.scope.deviceId : null,
});
/** The masjids where the admin is a community member only. */
const memberMasjids = (ctx: PolicyContext): UUID[] => {
  const managed = managedMasjidIds(ctx.scope);
  return scopeMasjidIds(ctx.scope).filter((id) => !managed.some((other) => other.equals(id)));
};
/** What a community member may post. */
const MEMBER_ITEM_TYPES = ['announcement', 'daily_content', 'dua_request'];
/** Posts: every one of a masjid the admin runs; where they are a community member, the ones `member` allows. */
const posts = (ctx: PolicyContext, member: readonly Filter<Document>[]): Filter<Document> => {
  const ids = memberMasjids(ctx);
  if (ids.length === 0) return own('masjid_id')(ctx);
  return { $or: [own('masjid_id')(ctx), ...member.map((part) => ({ masjid_id: { $in: ids }, ...part }))] };
};
const theirPosts = (ctx: PolicyContext) => ({
  ...selfAdmin('created_by')(ctx),
  type: { $in: MEMBER_ITEM_TYPES },
});
/** Admin: self + co-admins of the admin's masjids (02 §4.1 admin_users). */
const selfAndCoAdmins = async (ctx: PolicyContext) => {
  const self = ctx.scope.kind === 'admin' ? [ctx.scope.adminId] : [];
  const rows = await ctx.db
    .collection<{ admin_id: UUID }>('masjid_admins')
    .find({ masjid_id: { $in: adminMasjids(ctx) } }, { projection: { admin_id: 1 }, ...sessionOf(ctx) })
    .toArray();
  return { _id: { $in: [...self, ...rows.map((row) => row.admin_id)] } };
};
/** Admin: counters of dua items of the admin's masjids. */
const ownItemCounters = async (ctx: PolicyContext) => {
  const items = await ctx.db
    .collection<{ _id: UUID }>('items')
    .find({ masjid_id: { $in: adminMasjids(ctx) }, type: 'dua_request' }, { projection: { _id: 1 }, ...sessionOf(ctx) })
    .toArray();
  return { _id: { $in: items.map((item) => item._id) } };
};
const sessionOf = (ctx: PolicyContext) => (ctx.session ? { session: ctx.session } : {});
/** Admin audit entries: actor = this admin as `admin`, masjid = one of theirs or none (`null` in `$in` = missing field). */
const ownAuditEntry = (ctx: PolicyContext) => ({
  actor_type: 'admin',
  ...selfAdmin('actor_id')(ctx),
  masjid_id: { $in: [...scopeMasjidIds(ctx.scope), null] }, // a community member's posts are audited too
});
/** Device audit entries (follow / unfollow): actor = this device as `device` — never an admin, super admin or system. */

const S: Cell = {};
const all = (writable?: readonly string[]): Partial<Record<Operation, Cell>> => ({
  find: S,
  insert: S,
  update: writable ? { writable } : { writable: ['*'] },
  delete: S,
});

/** Fields of a masjid an admin may change on their own masjid (02 §4.1). */
export const ADMIN_MASJID_FIELDS = [
  'photo_key',
  'photo_thumbhash',
  'show_chanda',
  'chanda_week_start',
  'ramadan_start',
  'ramadan_end',
  'sehri_precaution_min',
  'iftar_precaution_min',
  'hijri_offset',
  'adhkar',
] as const;
/** Fields the Super Admin may change directly; status, deletion, follow code, counters, `pilot` only via state functions. */
const SUPER_MASJID_FIELDS = [
  ...ADMIN_MASJID_FIELDS,
  'name',
  'name_i18n',
  'area',
  'city',
  'state',
  'address',
  'lat',
  'lng',
  'calc_method',
  'asr_madhab',
  'push_daily_quota',
  'verified_at',
];
const ITEM_WRITABLE = [
  'status',
  'audience',
  'title',
  'body',
  'content_locale',
  'template_key',
  'template_params',
  'is_important',
  'image_key',
  'image_thumbhash',
  'rights_confirmed',
  'notify',
  'published_at',
  'published_version',
  'edited_at',
  'deleted_at',
  'voice',
  'announcement',
  'daily',
  'dua',
  'campaign',
  'chanda',
  'video',
];
/**
 * 04 §5 "no generic update method exists for … item `removed` status" (security review M2): no generic write may set
 * `status: removed`, the moderation fields, or the purge marker (its 180-day evidence clock, IT Rules 3(1)(g)) —
 * takedown, restore and purge are state functions (Phase 8) and the retention job.
 */
const ITEM_MODERATION_FIELDS = ['purge_after', 'removed_at', 'removed_reason', 'removed_note', 'hidden_at'];
const itemCheck = (fields: Readonly<Record<string, unknown>>): string | undefined => {
  if (fields['status'] === 'removed' || fields['status'] === 'hidden') {
    return `status ${fields['status']} is set by moderation only`;
  }
  const guarded = ITEM_MODERATION_FIELDS.find((field) => field in fields);
  return guarded ? `${guarded} is set by moderation / retention only` : undefined;
};
/** An outbox job starts pending with nothing sent (the worker moves it on — Phase 4). */
const pendingJob = (fields: Readonly<Record<string, unknown>>): string | undefined =>
  fields['status'] === 'pending' && fields['sent'] === 0 && fields['failed'] === 0 && fields['bypass_quota'] === false
    ? undefined
    : 'a new notification job is pending, with nothing sent and no quota bypass';
/**
 * The daily notification count only goes up, one notification at a time: a new day's row starts at 1, a write is
 * `$inc: {count: 1}` — never a reset or a jump (security review L3, DECISIONS #135).
 */
const quotaCount = (fields: Readonly<Record<string, unknown>>, operator?: string): string | undefined => {
  if (!('count' in fields)) return undefined;
  const ok = fields['count'] === 1 && (operator === undefined || operator === '$inc');
  return ok ? undefined : 'the notification count only goes up by one';
};
/** Generic item updates never touch a removed item (no un-removing). */
const notRemoved = { status: { $ne: 'removed' } };
/** A masjid admin never changes a post moderation took down — removed, or auto-hidden waiting for review (#180 L1). */
const notTakenDown = { status: { $nin: ['removed', 'hidden'] } };

/** The pilot mark is set by `setMasjidPilot` only: audited, and never on a new masjid (DECISIONS #220). */
const noPilot = (fields: Readonly<Record<string, unknown>>): string | undefined =>
  'pilot' in fields ? 'pilot is set by setMasjidPilot only' : undefined;
/** The trail of the pilot mark is the Super Admin's: a masjid admin neither reads such an entry nor writes one. */
const noPilotEntry = (fields: Readonly<Record<string, unknown>>): string | undefined =>
  fields['action'] === 'masjid.pilot' ? 'masjid.pilot is a Super Admin entry' : undefined;

const TIMING_WRITABLE = [
  'prayers',
  'jumuah',
  'rev',
  'updated_by',
  'type',
  'date',
  'label',
  'times',
  'note',
  'deleted_at',
];
/** 02 §4.1 ruqyah_entries: never `masjid_id` or `created_by`; delete = `status: 'deleted'`, final (no undelete). */
const RUQYAH_WRITABLE = [
  'category',
  'source',
  'title',
  'library_id',
  'text',
  'audio',
  'instructions',
  'instructions_locale',
  'sort',
  'status',
  'deleted_at',
];
/** Masjid sections (Ruqyah, Ilm contacts): a new record is active; the only status change is to deleted. */
const sectionInsert = (fields: Readonly<Record<string, unknown>>): string | undefined =>
  fields['status'] === 'active' ? undefined : 'a new record is active';
const sectionUpdate = (fields: Readonly<Record<string, unknown>>): string | undefined =>
  'status' in fields && fields['status'] !== 'deleted' ? 'a record can only be deleted, never restored' : undefined;
/** 02 §4.1 masjid_contacts: as Ruqyah — never `masjid_id` or `created_by`; the consent stays true (the validator). */
const CONTACT_WRITABLE = [
  'name',
  'role',
  'topics',
  'whatsapp',
  'audience',
  'consent_confirmed',
  'sort',
  'status',
  'deleted_at',
];
/**
 * 02 §4.1 beneficiaries (needy people, DECISIONS #104): never `masjid_id`, `public_id` or `created_by`. Written only by
 * `state/beneficiary.ts`, which keeps `funded_permille`, the status and the history row together.
 */
const BENEFICIARY_WRITABLE = [
  'display_name',
  'category',
  'reason',
  'reason_locale',
  'vpa',
  'payee_name',
  'cap_paise',
  'received_paise',
  'received_updated_at',
  'funded_permille',
  'zakat_eligible',
  'consent_confirmed',
  'private_enc',
  'status',
  'fulfilled_at',
  'closed_at',
  'purge_after',
];
/** A person taken off the list by the masjid (closed / deleted) is never changed again — the purge clock runs. */
const beneficiaryOpen = { status: { $in: ['active', 'upi_stopped', 'fulfilled'] } };
/**
 * F82 (DECISIONS #233): the Super Admin changes one thing about a needy person — whether their UPI ID is shown. Not in
 * the masjid admins' writable fields, and the validator ties them to the status: a masjid cannot set or lift it.
 */
const BENEFICIARY_UPI_SWITCH = [
  'status',
  'upi_stopped_at',
  'upi_stopped_by',
  'upi_stopped_vpa',
  'upi_stop_reason',
  'upi_refused',
  'fulfilled_at',
  'purge_after',
];
const removedRedaction = (doc: Document): Document => {
  // The Super Admin's moderation note is never the masjid's to read (C5, #171).
  const { removed_note: _note, ...withoutNote } = doc;
  if (withoutNote['status'] !== 'removed') return withoutNote;
  // A taken-down recording's key too: it cannot be read back and attached elsewhere (DECISIONS #135).
  const { title: _t, body: _b, image_key: _i, image_thumbhash: _h, voice: _v, ...rest } = withoutNote;
  return rest;
};
/** Of a record moderation removed a masjid admin sees when and why, not what it was, and never the note (DECISIONS #270). */
const removedSectionRedaction = (doc: Document): Document =>
  doc['removed_at'] === undefined
    ? doc
    : Object.fromEntries(
        ['_id', 'masjid_id', 'status', 'deleted_at', 'removed_at', 'removed_reason'].map((name) => [name, doc[name]]),
      );
const sectionFind: Cell = {
  filter: own('masjid_id'),
  hidden: ['removed_note', 'legal_order_id'],
  redact: removedSectionRedaction,
};

const viewCells = (filter?: Cell['filter']): Cells => {
  const read: Cell = filter ? { filter } : S;
  return { public: { find: read }, device: { find: read }, admin: { find: read }, super: { find: read } };
};

/** 02 §4.1, cell by cell. */
export const POLICY: Readonly<Record<Namespace, Cells>> = {
  masjids: {
    admin: {
      // `pilot` is the Super Admin's own note (T9.8, DECISIONS #220): a masjid admin never reads it.
      find: { filter: belongs('_id'), hidden: ['pilot'] },
      update: { filter: own('_id'), writable: ADMIN_MASJID_FIELDS },
    },
    super: { find: S, insert: { check: noPilot }, update: { writable: SUPER_MASJID_FIELDS } },
  },
  masjid_stats: {
    device: { update: { writable: ['followers'] } },
    admin: { find: { filter: belongs('_id') } },
    super: { find: S },
  },
  admin_users: {
    admin: {
      // Sign-in e-mail (DECISIONS #199): only the auth state functions read it, never a co-admin.
      find: {
        filter: selfAndCoAdmins,
        // Nor whether a co-admin asked for the deletion of their account (DECISIONS #249).
        hidden: ['phone_enc', 'email_enc', 'email_hash', 'user_handle', 'undertaking_history', 'deletion_requested_at'],
      },
      update: { filter: selfAdmin('_id'), writable: ['display_name', 'ui_locale'] },
    },
    super: {
      find: { hidden: ['phone_enc', 'email_enc', 'email_hash'] },
      insert: S,
      update: { writable: ['display_name', 'ui_locale', 'phone_enc', 'role', 'status', 'removed_at'] },
    },
  },
  masjid_admins: {
    admin: { find: { filter: own('masjid_id') } },
    super: { find: S, insert: S, delete: S },
  },
  webauthn_credentials: { super: { find: { hidden: ['public_key'] } } },
  admin_invites: { super: { find: { hidden: ['token_hash'] } } },
  admin_sessions: { super: { find: { hidden: ['token_hash'] } } },
  masjid_registrations: {
    // Self-registration (DECISIONS #199 D5e / #201): an applicant has no session — api-admin's public routes insert the
    // request; the Super Admin reads the queue (phone via the audited ★ reveal, the address never) and decides.
    public: { insert: S },
    super: {
      find: { hidden: ['phone_enc', 'email_enc', 'email_hash'] },
      update: { writable: ['status', 'decided_at', 'decided_by', 'reject_reason', 'masjid_id', 'admin_id'] },
    },
  },
  masjid_timings: {
    admin: {
      find: { filter: belongs('_id') },
      insert: { filter: own('_id') },
      update: { filter: own('_id'), writable: TIMING_WRITABLE },
      delete: { filter: own('_id') },
    },
    super: all(),
  },
  special_timings: {
    admin: {
      find: { filter: own('masjid_id') },
      insert: { filter: own('masjid_id') },
      update: { filter: own('masjid_id'), writable: TIMING_WRITABLE },
      delete: { filter: own('masjid_id') },
    },
    super: all(),
  },
  items: {
    admin: {
      // A member also reads the masjid's daily posts, whoever sent them: the suggestion must not repeat one (B6).
      find: { filter: (ctx) => posts(ctx, [theirPosts(ctx), { type: 'daily_content' }]), redact: removedRedaction },
      insert: { filter: (ctx) => posts(ctx, [theirPosts(ctx)]), check: itemCheck },
      update: {
        filter: (ctx) => ({ ...posts(ctx, [theirPosts(ctx)]), ...notTakenDown }),
        writable: ITEM_WRITABLE,
        check: itemCheck,
      },
    },
    super: {
      ...all(),
      insert: { check: itemCheck },
      update: { filter: () => notRemoved, writable: ['*'], check: itemCheck },
    },
  },
  ameens: {
    device: { insert: { filter: selfDevice('device_id') }, delete: { filter: selfDevice('device_id') } },
  },
  ameen_counters: {
    public: { find: S },
    device: { find: S, insert: S, update: { writable: ['count'] } },
    admin: { find: { filter: ownItemCounters } },
    super: { find: S },
  },
  campaign_amount_history: {
    admin: { find: { filter: own('masjid_id') }, insert: { filter: own('masjid_id') } },
    super: { find: S },
  },
  chanda_weeks: {
    admin: {
      find: { filter: own('masjid_id') },
      insert: { filter: own('masjid_id') },
      update: { filter: own('masjid_id'), writable: ['amount_paise', 'note', 'item_id'] },
    },
    super: all(),
  },
  ruqyah_entries: {
    admin: {
      find: sectionFind,
      insert: { filter: own('masjid_id'), check: sectionInsert },
      // A deleted entry is never changed again (the 30-day retention clock runs from `deleted_at`).
      update: {
        filter: (ctx) => ({ ...own('masjid_id')(ctx), status: 'active' }),
        writable: RUQYAH_WRITABLE,
        check: sectionUpdate,
      },
    },
    super: all(),
  },
  masjid_contacts: {
    admin: {
      find: sectionFind,
      insert: { filter: own('masjid_id'), check: sectionInsert },
      update: {
        filter: (ctx) => ({ ...own('masjid_id')(ctx), status: 'active' }),
        writable: CONTACT_WRITABLE,
        check: sectionUpdate,
      },
    },
    super: all(),
  },
  content_library: {
    admin: {
      find: {
        filter: () => ({ status: 'verified' }),
        hidden: ['search_text', 'import_batch_id'],
        // The library search: `search_text` (and its text index) only repeats the text, reference and tags shown.
        queryable: ['search_text', '$text'],
      },
    },
    super: all(),
  },
  notice_templates: {
    admin: { find: { filter: () => ({ status: 'active', system: false }) } },
    super: all(),
  },
  payment_profiles: {
    admin: { find: { filter: own('masjid_id') } },
    super: { find: S },
  },
  // F70 (DECISIONS #188): the worker only (system scope has every cell); donors read it through the public view.
  payment_live: {},
  // `private_enc` (the person's phone / note) is hidden from every generic read: the masjid's own admins get it only
  // through `readBeneficiaryPrivate` (audited); the Super Admin never.
  beneficiaries: {
    admin: {
      find: { filter: own('masjid_id'), hidden: ['private_enc'] },
      insert: { filter: own('masjid_id'), check: sectionInsert },
      update: {
        filter: (ctx) => ({ ...own('masjid_id')(ctx), ...beneficiaryOpen }),
        writable: BENEFICIARY_WRITABLE,
      },
    },
    super: {
      find: { hidden: ['private_enc'] },
      update: {
        // Fulfilled, closed and deleted people too: letting a UPI ID be used again clears what is kept about it on their
        // record. `allowBeneficiaryUpi` never writes the status, and a closed or deleted person can't be listed again at all:
        // the validator allows no `closed_at` on a listed person, and it isn't writable.
        filter: () => ({ status: { $in: ['active', 'upi_stopped', 'fulfilled', 'closed', 'deleted'] } }),
        writable: BENEFICIARY_UPI_SWITCH,
      },
    },
  },
  beneficiary_amount_history: {
    admin: { find: { filter: own('masjid_id') }, insert: { filter: own('masjid_id') } },
    super: { find: S },
  },
  devices: {
    public: { insert: S },
    device: {
      find: { filter: selfDevice('_id'), hidden: ['secret_hash'] },
      update: {
        filter: selfDevice('_id'),
        writable: [
          'locale',
          'audience_pref',
          'platform',
          'push_endpoint',
          'push_p256dh',
          'push_auth',
          'push_status',
          'push_updated_at',
          'privacy_version',
          'follow_count',
          'last_seen_at',
        ],
      },
      delete: { filter: selfDevice('_id') },
    },
  },
  device_follows: {
    device: {
      find: { filter: selfDevice('device_id') },
      insert: { filter: selfDevice('device_id') },
      update: { filter: selfDevice('device_id'), writable: ['muted', 'audience_pref', 'locale', 'push_active'] },
      delete: { filter: selfDevice('device_id') },
    },
  },
  admin_push_subscriptions: {
    admin: {
      find: { filter: selfAdmin('admin_id') },
      insert: { filter: selfAdmin('admin_id') },
      delete: { filter: selfAdmin('admin_id') },
    },
    super: {
      find: { filter: selfAdmin('admin_id') },
      insert: { filter: selfAdmin('admin_id') },
      delete: { filter: selfAdmin('admin_id') },
    },
  },
  // The publish transaction runs as the admin: it counts the notification and writes the pending outbox job (DECISIONS #9,
  // #115). Jobs are insert-only and start pending; only the quota's `count` ever changes.
  notification_jobs: {
    admin: { find: { filter: own('masjid_id') }, insert: { filter: belongs('masjid_id'), check: pendingJob } },
    super: { find: S },
  },
  push_quota_usage: {
    admin: {
      find: { filter: belongs('masjid_id') },
      insert: { filter: belongs('masjid_id'), check: quotaCount },
      update: { filter: belongs('masjid_id'), writable: ['count'], check: quotaCount },
    },
    super: { find: S },
  },
  reports: {
    device: { insert: { filter: selfDevice('device_id') } },
    admin: { find: { filter: own('masjid_id'), hidden: ['device_id'] } },
    super: { find: S, update: { writable: ['status', 'actioned_by', 'actioned_at', 'resolution_note', 'closed_at'] } },
  },
  grievances: {
    public: { insert: S },
    super: {
      find: S,
      update: { writable: ['status', 'acknowledged_at', 'resolved_at', 'resolution', 'handled_by', 'sla_alerted'] },
    },
  },
  grievance_seq: {
    public: { find: S, insert: S, update: { writable: ['seq'] } },
    super: { find: S, update: { writable: ['seq'] } },
  },
  legal_orders: {
    super: {
      find: S,
      insert: S,
      update: { writable: ['action_taken', 'action_log', 'status', 'document_key', 'handled_by'] },
    },
  },
  audit_log: {
    // No device cell (security review M2): devices never write the audit log — before, a follow was audited with the
    // device id, which outlived "Clear all data" for 2 years.
    // An admin's entry names the admin as actor and one of their masjids or none (phase-verifier 22 Oct 2026): no
    // entries planted in another masjid's audit view.
    admin: {
      // The pilot flag is not the masjid's to see, and neither is its trail (T9.8, DECISIONS #220).
      find: { filter: (ctx) => ({ ...own('masjid_id')(ctx), action: { $ne: 'masjid.pilot' } }) },
      insert: { filter: ownAuditEntry, check: noPilotEntry },
    },
    super: { find: S, insert: S },
  },
  app_settings: {
    admin: { find: S },
    super: {
      find: S,
      update: {
        writable: [
          'global_hijri_offset',
          'maintenance_banner',
          'incident_banner',
          'default_push_quota',
          'undertaking_version',
          'privacy_version',
          'terms_version',
          'push_paused',
          'admin_read_only',
          'report_autohide_threshold',
          'grievance_officer',
          'support_whatsapp',
          'min_client_version',
          'updated_by',
        ],
      },
    },
  },
  stats_snapshots: { super: { find: S } },
  _migrations: {},
  v_pub_masjids: viewCells(),
  v_pub_masjid_status: viewCells(),
  v_pub_timings: viewCells(),
  v_pub_special_timings: viewCells(),
  v_pub_items: viewCells(),
  v_pub_chanda_weeks: viewCells(),
  v_pub_payment_profiles: viewCells(),
  v_pub_library: viewCells(),
  v_pub_templates: viewCells(),
  v_pub_settings: viewCells(),
  v_pub_ruqyah: viewCells(),
  v_pub_contacts: viewCells(),
  v_pub_beneficiaries: viewCells(),
  // Counts for push audiences without device ids (02 §4.2) — admins see only their own masjids.
  v_admin_follow_audience: { admin: { find: { filter: belongs('masjid_id') } }, super: { find: S } },
};

/**
 * The cell for (namespace, scope, operation).
 *
 * @throws PolicyDeniedError when no cell exists (deny by default) or the scope is not a genuine scope.
 */
export function cellFor(namespace: Namespace, scope: Scope, operation: Operation): Cell {
  if (!isScope(scope)) throw new PolicyDeniedError(namespace, operation, 'forged', 'not a scope');
  if (scope.kind === 'system') return operation === 'update' ? { writable: ['*'] } : S;
  if (scope.kind === 'hook') throw new PolicyDeniedError(namespace, operation, 'hook');
  const cell = POLICY[namespace][scope.kind]?.[operation];
  if (!cell) throw new PolicyDeniedError(namespace, operation, scope.kind);
  return cell;
}

/** The scope's read cell of a namespace, or `undefined` when it cannot read it: what a filter may not ask about. */
export function readCellOf(namespace: Namespace, scope: Scope): Cell | undefined {
  return scope.kind === 'system' || scope.kind === 'hook' ? undefined : POLICY[namespace][scope.kind]?.find;
}
