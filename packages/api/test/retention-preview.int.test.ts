// F108 — the retention dry run is a true preview: with something due for every step it names the same steps with the same
// counts as the real run after it, and changes nothing. A step added later without a preview fails here, because the real
// run then counts something the dry run does not; a step without a due document here fails too, so a new one has to be
// added to `DUE`. Placeholder data only.
import { createHash, randomBytes } from 'node:crypto';

import { newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { ManualClock } from '@mc/shared/clock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { processRetention } from '../src/jobs/retention/run.ts';
import { silentLogger } from './helpers.ts';

const NOW = new Date('2026-11-13T06:30:00Z');
const LONG_AGO = new Date(NOW.getTime() - 4 * 366 * 24 * 60 * 60 * 1000); // past every period of 02 §6
const MASJID = newId();
const CAMPAIGN = newId();
const DEVICE = newId();

/** One due document per step (key = the step's name in the counts), with the collection it is in. */
const DUE: Readonly<Record<string, readonly [collection: string, document: Record<string, unknown>]>> = {
  beneficiaries: ['beneficiaries', { public_id: 'previewAAAAA', purge_after: LONG_AGO }],
  alertSubscriptions: ['admin_push_subscriptions', { admin_id: newId(), endpoint: 'https://push.example.invalid/a' }],
  items: ['items', { public_id: 'previewBBBBB', type: 'announcement', status: 'removed', purge_after: LONG_AGO }],
  devices: ['devices', { _id: DEVICE, last_seen_at: LONG_AGO }],
  reportDevices: ['reports', { device_id: DEVICE, status: 'open' }],
  deadPush: ['devices', { last_seen_at: NOW, push_status: 'dead', push_updated_at: LONG_AGO }],
  adminSessions: ['admin_sessions', { token_hash: randomBytes(32), revoked_at: LONG_AGO }],
  revokedPasskeys: ['webauthn_credentials', { credential_id: randomBytes(16), revoked_at: LONG_AGO }],
  adminInvites: ['admin_invites', { token_hash: randomBytes(32), used_at: LONG_AGO }],
  registrations: ['masjid_registrations', { status: 'rejected', decided_at: LONG_AGO }],
  reports: ['reports', { status: 'dismissed', closed_at: LONG_AGO }],
  grievances: ['grievances', { public_ref: 'GR-2022-000001', status: 'resolved', resolved_at: LONG_AGO }],
  audit: ['audit_log', { at: LONG_AGO, action: 'test.old' }],
  notificationJobs: ['notification_jobs', { created_at: LONG_AGO }],
  pushQuota: ['push_quota_usage', { masjid_id: MASJID, day: '2022-01-01', count: 1 }],
  campaignHistory: ['campaign_amount_history', { campaign_item_id: CAMPAIGN }],
  removedAdmins: [
    'admin_users',
    { role: 'masjid_admin', status: 'disabled', display_name: 'Test Removed', removed_at: LONG_AGO },
  ],
  deviceAudit: ['audit_log', { at: NOW, actor_type: 'device', action: 'device.follow' }],
  stats: ['stats_snapshots', { created_at: LONG_AGO }],
  specialDates: ['special_timings', { masjid_id: MASJID, deleted_at: LONG_AGO }],
  contacts: ['masjid_contacts', { masjid_id: MASJID, status: 'deleted', deleted_at: LONG_AGO }],
  ruqyah: ['ruqyah_entries', { masjid_id: MASJID, status: 'deleted', deleted_at: LONG_AGO }],
  // Used as the photo, so that it is settled without a media store.
  unusedMedia: ['masjids', { photo_key: 'm/x/y', unused_media: [{ key: 'm/x/y', due: LONG_AGO }] }],
  legalOrders: ['legal_orders', { status: 'closed', updated_at: LONG_AGO }],
};

/** Documents two steps would count: the first deletes them, so the second finds nothing left. */
const OVERLAPS: readonly (readonly [collection: string, document: Record<string, unknown>])[] = [
  ['devices', { last_seen_at: LONG_AGO, push_status: 'dead', push_updated_at: LONG_AGO }],
  ['audit_log', { at: LONG_AGO, actor_type: 'device', action: 'device.follow' }],
];

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const run = (dryRun: boolean) => {
  if (!asSystem) throw new Error('no mc_system handle');
  return processRetention({ db: asSystem.handle, clock: new ManualClock(NOW), logger: silentLogger() }, { dryRun });
};
/** A fingerprint per collection; the run's own summary in the audit log is left out. */
const contents = async () => {
  const found: Record<string, string> = {};
  for (const { name } of await t().db.listCollections({ type: 'collection' }).toArray()) {
    if (name.startsWith('system.')) continue;
    const docs = await t()
      .db.collection(name)
      .find({ action: { $ne: 'retention.run' } })
      .sort({ _id: 1 })
      .toArray();
    found[name] = createHash('sha256').update(JSON.stringify(docs)).digest('hex');
  }
  return found;
};

beforeAll(async () => {
  test = await createTestDatabase('retention-preview');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  const insert = (name: string, document: Record<string, unknown>) =>
    t()
      .db.collection<{ _id: unknown } & Record<string, unknown>>(name)
      .insertOne({ _id: newId(), ...document }, { bypassDocumentValidation: true });
  await insert('items', {
    _id: CAMPAIGN,
    public_id: 'previewCCCCC',
    type: 'campaign',
    status: 'published',
    campaign: { status: 'completed' },
    updated_at: LONG_AGO,
  });
  for (const [name, document] of [...Object.values(DUE), ...OVERLAPS]) await insert(name, document);
  // The documents hold only what retention looks at. Four steps change theirs instead of deleting it, and an incomplete
  // document may not be changed while the validators run.
  for (const name of ['reports', 'devices', 'admin_users', 'masjids'])
    await t().db.command({ collMod: name, validationLevel: 'off' });
});
afterAll(async () => {
  await asSystem?.dispose();
  await test?.dispose();
});

describe('retention preview (F108)', () => {
  it('the dry run counts every step of the real run, with the same numbers, and changes nothing', async () => {
    const before = await contents();
    const preview = (await run(true)).counts;
    expect(await contents()).toEqual(before);

    const real = (await run(false)).counts;
    expect(preview).toEqual(real);
    // Every step had something to do, so equal numbers mean something; a new step needs its document in `DUE`.
    expect(Object.keys(real).sort()).toEqual(Object.keys(DUE).sort());
    expect(Object.entries(real).filter(([, count]) => count === 0)).toEqual([]);
  });
});
