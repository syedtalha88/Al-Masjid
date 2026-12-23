// The data of the load tests (PHASE_09 T9.2): many copies of the four dev-seed masjids (placeholder texts only), a few
// big ones that the same phones all follow, and one signed-in admin for each masjid that writes. Written raw, with the
// collections' validators on.
import { createECDH, randomBytes } from 'node:crypto';

import { hashToken } from '@mc/api';
import { idText, newId, newPublicId, toInt64 } from '@mc/db';
import { seedId } from '@mc/db/seed';
import type { TestDatabase } from '@mc/db/testing';

type Db = TestDatabase['db'];
type Doc = Record<string, unknown>;

export interface LoadSizes {
  readonly masjids: number;
  /** Masjids that every phone follows; one is used up by each fan-out test. */
  readonly big: number;
  readonly followers: number;
  readonly itemsPerMasjid: number;
  /** Ordinary masjids with a signed-in admin. */
  readonly admins: number;
}

export interface LoadTargets {
  readonly masjids: readonly { id: string; code: string; v: number; items: string[] }[];
  readonly admins: readonly { n: number; masjidId: string; session: string; big: boolean }[];
}

/** One phone in this many has a subscription the push service no longer knows (0.5 %, as in the Phase 4 test). */
export const GONE_EVERY = 200;
const LOCALES = ['en', 'en', 'en', 'hi', 'hi', 'ur', 'te'] as const;
const CHUNK = 5000;
const HOUR = 3_600_000;

/** Collections whose documents belong to one masjid by `masjid_id` and are copied with it. */
const OWNED = [
  'special_timings',
  'ruqyah_entries',
  'masjid_contacts',
  'payment_live',
  'chanda_weeks',
  'beneficiaries',
] as const;

/** Writes the load data. @returns what the k6 scripts need to know of it. */
export async function seedLoad(db: Db, pepper: Buffer, sizes: LoadSizes): Promise<LoadTargets> {
  const raw = (name: string) => db.collection<Doc & { _id: unknown }>(name);
  const insert = async (name: string, docs: (Doc & { _id: unknown })[]) => {
    for (let start = 0; start < docs.length; start += CHUNK)
      await raw(name).insertMany(docs.slice(start, start + CHUNK));
  };
  const now = new Date();

  // --- masjids: copies of the seed's four -------------------------------------------------------------------------
  const templates = await Promise.all(
    (['alpha', 'beta', 'gamma', 'delta'] as const).map(async (key) => {
      const id = seedId(`masjid-${key}`);
      // Int64 stays Int64: as plain numbers the copies would fail the validators.
      const only = async (name: string, filter: Doc) => raw(name).find(filter, { promoteLongs: false }).toArray();
      const [masjid] = await only('masjids', { _id: id });
      const [timings] = await only('masjid_timings', { _id: id });
      const items = await only('items', { masjid_id: id });
      const owned = await Promise.all(OWNED.map(async (name) => ({ name, docs: await only(name, { masjid_id: id }) })));
      if (!masjid || !timings || items.length === 0) throw new Error(`load seed: the dev seed has no masjid ${key}`);
      return { masjid, timings, items, owned };
    }),
  );
  const masjids: (Doc & { _id: unknown })[] = [];
  const timings: (Doc & { _id: unknown })[] = [];
  const stats: (Doc & { _id: unknown })[] = [];
  const items: (Doc & { _id: unknown })[] = [];
  const owned = new Map<string, (Doc & { _id: unknown })[]>(OWNED.map((name) => [name, []]));
  const targets: { id: string; code: string; v: number; items: string[] }[] = [];
  const ids = Array.from({ length: sizes.masjids }, () => newId());
  for (const [n, id] of ids.entries()) {
    const template = templates[n % templates.length];
    if (!template) throw new Error('load seed: no template');
    const code = `XT${String(n).padStart(6, '0')}`;
    masjids.push({
      ...template.masjid,
      _id: id,
      follow_code: code,
      name: `Test Load Masjid ${String(n)}`,
      push_daily_quota: 50,
      content_version: toInt64(1),
      admin_count: n < sizes.big + sizes.admins ? 1 : 0,
    });
    timings.push({ ...template.timings, _id: id });
    stats.push({ _id: id, followers: n < sizes.big ? sizes.followers : 0, ameens_7d: 0, updated_at: now });
    const publicIds: string[] = [];
    for (let i = 0; i < sizes.itemsPerMasjid; i += 1) {
      const publicId = newPublicId();
      const at = new Date(now.getTime() - (i * 7 + 1) * HOUR);
      const source = template.items[i % template.items.length];
      items.push({ ...source, _id: newId(), public_id: publicId, masjid_id: id, published_at: at, created_at: at });
      if (i < 10 && source?.['audience'] === 'everyone') publicIds.push(publicId);
    }
    targets.push({ id: idText(id), code, v: 1, items: publicIds });
    for (const { name, docs } of template.owned) {
      for (const doc of docs) {
        const own = name === 'beneficiaries' ? { public_id: newPublicId() } : {};
        owned.get(name)?.push({ ...doc, ...own, _id: newId(), masjid_id: id });
      }
    }
  }
  await insert('masjids', masjids);
  await insert('masjid_timings', timings);
  await insert('masjid_stats', stats);
  await insert('items', items);
  for (const [name, docs] of owned) await insert(name, docs);

  // --- phones: each follows every big masjid ------------------------------------------------------------------------
  const devices: (Doc & { _id: unknown })[] = [];
  const follows: (Doc & { _id: unknown })[] = [];
  // One browser key for all: the worker's encryption costs the same.
  const browser = createECDH('prime256v1');
  const point = browser.generateKeys().toString('base64url');
  for (let n = 0; n < sizes.followers; n += 1) {
    const id = newId();
    const shared = { locale: LOCALES[n % LOCALES.length], audience_pref: n % 2 === 0 ? 'brothers' : 'sisters' };
    devices.push({
      _id: id,
      secret_hash: randomBytes(32),
      ...shared,
      platform: 'android',
      push_status: 'active',
      push_endpoint: `https://fcm.googleapis.com/fcm/send/${n % GONE_EVERY === 0 ? 'gone' : 'load'}-${idText(id)}`,
      push_p256dh: point,
      push_auth: randomBytes(16).toString('base64url'),
      privacy_version: 'draft-1',
      follow_count: sizes.big,
      created_at: now,
      last_seen_at: now,
    });
    for (const masjidId of ids.slice(0, sizes.big)) {
      const follow = { _id: newId(), device_id: id, masjid_id: masjidId, muted: false, ...shared };
      follows.push({ ...follow, push_active: true, created_at: now });
    }
  }
  await insert('devices', devices);
  await insert('device_follows', follows);

  // --- admins, already signed in ------------------------------------------------------------------------------------
  const admins: { n: number; masjidId: string; session: string; big: boolean }[] = [];
  const users: (Doc & { _id: unknown })[] = [];
  const members: (Doc & { _id: unknown })[] = [];
  const sessions: (Doc & { _id: unknown })[] = [];
  for (const [n, masjidId] of ids.slice(0, sizes.big + sizes.admins).entries()) {
    const adminId = newId();
    const session = randomBytes(32).toString('base64url');
    users.push({
      _id: adminId,
      display_name: `Test Load Admin ${String(n)}`,
      role: 'masjid_admin',
      status: 'active',
      ui_locale: 'en',
      user_handle: randomBytes(32),
      undertaking_version: 'draft-1',
      undertaking_accepted_at: now,
      undertaking_history: [{ version: 'draft-1', accepted_at: now }],
      created_at: now,
      updated_at: now,
    });
    members.push({
      _id: newId(),
      masjid_id: masjidId,
      admin_id: adminId,
      role: 'owner',
      added_by: adminId,
      created_at: now,
    });
    const later = new Date(now.getTime() + 24 * HOUR);
    sessions.push({
      _id: newId(),
      admin_id: adminId,
      token_hash: hashToken(session, pepper),
      created_at: now,
      last_seen_at: now,
      idle_expires_at: later,
      absolute_expires_at: later,
    });
    admins.push({ n, masjidId: idText(masjidId), session, big: n < sizes.big });
  }
  await insert('admin_users', users);
  await insert('masjid_admins', members);
  await insert('admin_sessions', sessions);
  return { masjids: targets, admins };
}
