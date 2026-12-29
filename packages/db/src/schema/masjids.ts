// 02 §2 "Masjids & admins": masjids, masjid_stats, admin_users, masjid_admins, webauthn_credentials, admin_invites,
// admin_sessions.
import { documentSchema, f, opt } from './dsl.ts';
import {
  ADMIN_ROLE,
  ADMIN_STATUS,
  APPLICANT_ROLE,
  ASR_MADHAB,
  CALC_METHOD,
  INVITE_PURPOSE,
  LOCALE,
  MASJID_ADMIN_ROLE,
  MASJID_STATUS,
  REGISTRATION_STATUS,
} from './enums.ts';
import type { CollectionSpec } from './types.ts';

/** Crockford Base32, 8 characters (no I, L, O, U) — 02 §3 `genFollowCode()`. */
export const FOLLOW_CODE_PATTERN = '^[0-9A-HJKMNP-TV-Z]{8}$';
/** `v1:<keyId>:<iv>:<ct+tag>` — app-level AES-256-GCM (02 §2 admin_users, T1.7). */
export const ENCRYPTED_PATTERN = '^v1:[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22,}$';
/** India bounding box (02 §2 masjids). */
export const INDIA = { lat: [6, 37.5], lng: [68, 97.5] } as const;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
/** Most `dhikr` entries in a masjid's "Adhkar after salah" set (00 §4.11). */
export const ADHKAR_MAX = 30;
/** Most uploaded files that wait to be checked for use (`unused_media`); beyond it those due first are forgotten. */
export const UNUSED_MEDIA_MAX = 1000;
const timestamps = { created_at: f.instant(), updated_at: f.instant() };

const masjids = documentSchema({
  _id: f.uuid(),
  follow_code: f.string(8, { pattern: FOLLOW_CODE_PATTERN }),
  name: f.string(120, { minLength: 1 }),
  name_i18n: f.object({ hi: opt(f.string(120)), ur: opt(f.string(120)), te: opt(f.string(120)) }),
  area: f.string(80),
  city: f.string(80, { minLength: 1 }),
  state: f.string(80, { minLength: 1 }),
  address: f.string(300),
  lat: f.degrees(INDIA.lat[0], INDIA.lat[1]),
  lng: f.degrees(INDIA.lng[0], INDIA.lng[1]),
  photo_key: opt(f.string(200)),
  photo_thumbhash: opt(f.string(64)),
  status: f.enum(MASJID_STATUS),
  verified_at: opt(f.instant()),
  calc_method: f.enum(CALC_METHOD),
  asr_madhab: f.enum(ASR_MADHAB),
  hijri_offset: opt(f.int(-2, 2)),
  show_chanda: f.bool(),
  chanda_week_start: f.int(1, 7),
  ramadan_start: opt(f.date()),
  ramadan_end: opt(f.date()),
  sehri_precaution_min: f.int(0, 15),
  iftar_precaution_min: f.int(0, 10),
  push_daily_quota: f.int(0, 50),
  content_version: f.long(1, MAX_SAFE),
  admin_count: f.int(0, 5),
  removals_90d_cache: opt(f.int(0, 10_000)),
  // T9.8 (DECISIONS #220): a pilot masjid, for the Super Admin's eyes only. `true` or absent (never `false`).
  pilot: opt(f.bool()),
  // "Adhkar after salah" (DECISIONS #104, PHASE_03 T3.14): verified `dhikr` library entries, in order.
  adhkar: opt(f.object({ enabled: f.bool(), library_ids: f.array(f.uuid(), { max: ADHKAR_MAX, unique: true }) })),
  // Files that may be used by nothing any more: just uploaded, or replaced by an edit. `retention` looks at each when it is
  // due and deletes it if nothing uses it (F52, DECISIONS #270). `held`: a photo the Super Admin took away. In no view.
  unused_media: opt(
    f.array(f.object({ key: f.string(200, { minLength: 1 }), due: f.instant(), held: opt(f.bool()) }), {
      max: UNUSED_MEDIA_MAX,
    }),
  ),
  ...timestamps,
  deleted_at: opt(f.instant()),
});

const masjidStats = documentSchema({
  _id: f.uuid(),
  followers: f.int(0, 2_000_000_000),
  ameens_7d: f.int(0, 2_000_000_000),
  updated_at: f.instant(),
});

const adminUsers = documentSchema({
  _id: f.uuid(),
  display_name: f.string(80, { minLength: 1 }),
  role: f.enum(ADMIN_ROLE),
  status: f.enum(ADMIN_STATUS),
  phone_enc: opt(f.string(400, { pattern: ENCRYPTED_PATTERN })),
  // E-mail sign-in (DECISIONS #199): encrypted address + peppered hash for lookup, set only once the admin proved it.
  email_enc: opt(f.string(600, { pattern: ENCRYPTED_PATTERN })),
  email_hash: opt(f.bytes(32)),
  email_verified_at: opt(f.instant()),
  ui_locale: f.enum(LOCALE),
  user_handle: f.bytes(32),
  undertaking_version: opt(f.string(20)),
  undertaking_accepted_at: opt(f.instant()),
  undertaking_history: f.array(f.object({ version: f.string(20), accepted_at: f.instant() }), { max: 50 }),
  last_login_at: opt(f.instant()),
  removed_at: opt(f.instant()),
  // The admin asked for the deletion of their account (05 §4, DECISIONS #249): a task for the Super Admin.
  deletion_requested_at: opt(f.instant()),
  ...timestamps,
});

/** `https://` links to Google Maps or OpenStreetMap only (DECISIONS #201) — never shown as a raw link elsewhere. */
export const MAP_URL_PATTERN =
  '^https://(maps\\.app\\.goo\\.gl|goo\\.gl/maps|(www\\.)?google\\.(com|co\\.in)/maps|maps\\.google\\.(com|co\\.in)|(www\\.)?openstreetmap\\.org)([/?#][^\\s]*)?$';

/**
 * A masjid's self-registration request (DECISIONS #199 D5e / #201). The applicant has no account yet: the proved
 * sign-in address rides encrypted (+ peppered hash), like `admin_users`; approval creates the masjid and its admin.
 */
const masjidRegistrations = documentSchema({
  _id: f.uuid(),
  status: f.enum(REGISTRATION_STATUS),
  masjid_name: f.string(120, { minLength: 1 }),
  area: f.string(80),
  city: f.string(80, { minLength: 1 }),
  state: f.string(80, { minLength: 1 }),
  address: f.string(300),
  map_url: opt(f.string(500, { pattern: MAP_URL_PATTERN })),
  applicant_name: f.string(80, { minLength: 1 }),
  applicant_role: f.enum(APPLICANT_ROLE),
  phone_enc: f.string(400, { pattern: ENCRYPTED_PATTERN }),
  email_enc: f.string(600, { pattern: ENCRYPTED_PATTERN }),
  email_hash: f.bytes(32),
  ui_locale: f.enum(LOCALE),
  note: opt(f.string(500)),
  created_at: f.instant(),
  decided_at: opt(f.instant()),
  decided_by: opt(f.uuid()),
  reject_reason: opt(f.string(300)),
  masjid_id: opt(f.uuid()),
  admin_id: opt(f.uuid()),
});

const masjidAdmins = documentSchema({
  _id: f.uuid(),
  masjid_id: f.uuid(),
  admin_id: f.uuid(),
  role: f.enum(MASJID_ADMIN_ROLE),
  added_by: f.uuid(),
  created_at: f.instant(),
});

const webauthnCredentials = documentSchema({
  _id: f.uuid(),
  admin_id: f.uuid(),
  credential_id: f.bytes(),
  public_key: f.bytes(),
  sign_count: f.long(0, 4_294_967_295),
  transports: f.array(f.string(20), { max: 10 }),
  aaguid: opt(f.uuid()),
  backed_up: f.bool(),
  device_type: f.string(32),
  label: f.string(60),
  created_at: f.instant(),
  last_used_at: opt(f.instant()),
  revoked_at: opt(f.instant()),
});

const adminInvites = documentSchema({
  _id: f.uuid(),
  admin_id: f.uuid(),
  purpose: f.enum(INVITE_PURPOSE),
  token_hash: f.bytes(32),
  expires_at: f.instant(),
  used_at: opt(f.instant()),
  open: f.bool(),
  created_by: f.uuid(),
  created_at: f.instant(),
});

const adminSessions = documentSchema({
  _id: f.uuid(),
  admin_id: f.uuid(),
  token_hash: f.bytes(32),
  created_at: f.instant(),
  last_seen_at: f.instant(),
  idle_expires_at: f.instant(),
  absolute_expires_at: f.instant(),
  step_up_at: opt(f.instant()),
  // The passkey that opened or last confirmed the session (DECISIONS #232); absent: e-mail code, Google, or before 0034.
  credential_id: opt(f.uuid()),
  ua_summary: opt(f.string(120)),
  revoked_at: opt(f.instant()),
  revoked_reason: opt(f.string(80)),
});

export const MASJID_COLLECTIONS: readonly CollectionSpec[] = [
  {
    name: 'masjids',
    ...masjids,
    indexes: [
      { name: 'follow_code_unique', key: { follow_code: 1 }, unique: true },
      { name: 'status_created', key: { status: 1, created_at: -1 } },
      { name: 'name', key: { name: 1 } },
      { name: 'city', key: { city: 1 } },
    ],
  },
  { name: 'masjid_stats', ...masjidStats, indexes: [] },
  {
    name: 'admin_users',
    ...adminUsers,
    indexes: [
      { name: 'role_status', key: { role: 1, status: 1 } },
      { name: 'user_handle_unique', key: { user_handle: 1 }, unique: true },
      // One admin per verified e-mail address (DECISIONS #199).
      {
        name: 'email_hash_unique',
        key: { email_hash: 1 },
        unique: true,
        partialFilterExpression: { email_hash: { $exists: true } },
      },
      // The Super Admin's list of deletion requests, oldest first (DECISIONS #249).
      {
        name: 'deletion_requested',
        key: { deletion_requested_at: 1 },
        partialFilterExpression: { deletion_requested_at: { $exists: true } },
      },
    ],
  },
  {
    name: 'masjid_admins',
    ...masjidAdmins,
    indexes: [
      { name: 'masjid_admin_unique', key: { masjid_id: 1, admin_id: 1 }, unique: true },
      { name: 'admin', key: { admin_id: 1 } },
    ],
  },
  {
    name: 'webauthn_credentials',
    ...webauthnCredentials,
    indexes: [
      { name: 'credential_id_unique', key: { credential_id: 1 }, unique: true },
      { name: 'admin', key: { admin_id: 1 } },
    ],
  },
  {
    name: 'admin_invites',
    ...adminInvites,
    indexes: [
      { name: 'token_hash_unique', key: { token_hash: 1 }, unique: true },
      // One open invite per (admin, purpose): a new invite closes the previous one in the same transaction.
      {
        name: 'open_invite_unique',
        key: { admin_id: 1, purpose: 1 },
        unique: true,
        partialFilterExpression: { open: true },
      },
    ],
  },
  {
    name: 'masjid_registrations',
    ...masjidRegistrations,
    indexes: [
      { name: 'status_created', key: { status: 1, created_at: -1 } },
      // One open request per proved address (DECISIONS #201).
      {
        name: 'open_email_unique',
        key: { email_hash: 1 },
        unique: true,
        partialFilterExpression: { status: 'open' },
      },
      { name: 'decided', key: { decided_at: 1 }, partialFilterExpression: { decided_at: { $exists: true } } },
    ],
  },
  {
    name: 'admin_sessions',
    ...adminSessions,
    indexes: [
      { name: 'token_hash_unique', key: { token_hash: 1 }, unique: true },
      { name: 'admin_revoked', key: { admin_id: 1, revoked_at: 1 } },
      { name: 'absolute_expires', key: { absolute_expires_at: 1 } },
    ],
  },
];
