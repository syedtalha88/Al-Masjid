// F83 (DECISIONS #270) — takedown of what is not a post, as the real process users: the Super Admin (★) removes a Ruqyah
// entry or an Ilm contact; followers stop seeing it at once, the masjid sees only when and why and can't change it, the
// audit has the category and never the note; the record stays 180 days (one the masjid deleted: 30). Fake texts only
// (10 §Fixtures).
import type { Long, UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import {
  getPublicContacts,
  getPublicRuqyah,
  listContactsForAdmin,
  listRuqyahForAdmin,
  listSectionsForSuper,
} from '../src/repos/index.ts';
import { adminScope, type Scope, superScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import {
  addContact,
  addRuqyahEntry,
  deleteContact,
  deleteRuqyahEntry,
  listExpiredRuqyah,
  mediaForTakedown,
  removeSectionEntry,
  runRetention,
  updateContact,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText, newId, parseId } from '../src/values.ts';

const NOW = new Date('2026-11-05T06:30:00Z');
const DAY = 24 * 60 * 60 * 1000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const ALPHA = seedId('masjid-alpha');
const SUPER = seedId('admin-super');
const [OWNER, EDITOR] = [newId(), newId()];
const NOTE = 'Placeholder private note';

let test: TestDatabase | undefined;
const users = new Map<string, Awaited<ReturnType<typeof processUserHandle>>>();
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const as = (user: 'mc_admin' | 'mc_public' | 'mc_system'): DbHandle => {
  const found = users.get(user);
  if (!found) throw new Error(`no ${user} handle`);
  return found.handle;
};
const raw = (name: string) => t().db.collection<{ _id: UUID } & Record<string, unknown>>(name);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};
const idOf = (text: string) => {
  const id = parseId(text);
  if (!id) throw new Error(`not an id: ${text}`);
  return id;
};
const alpha = adminScope({ adminId: newId(), masjids: [{ id: ALPHA, role: 'owner' }] });
const stepped = () => superScope(SUPER, NOW);
const version = async () =>
  ((await raw('masjids').findOne({ _id: ALPHA }, { promoteLongs: false }))?.['content_version'] as Long).toNumber();

const recording = () => `m/${idText(ALPHA)}/a/${idText(newId())}`;
const newContact = async () =>
  idOf(
    (
      await addContact(as('mc_admin'), alpha, {
        masjidId: ALPHA,
        contact: {
          name: 'Test Contact',
          role: 'Sample role',
          topics: 'Sample topics',
          whatsapp: '+910000000009',
          audience: 'sisters',
          consentConfirmed: true,
        },
        now: NOW,
      })
    ).id,
  );
const newRecording = async (key = recording()) =>
  idOf(
    (
      await addRuqyahEntry(as('mc_admin'), alpha, {
        masjidId: ALPHA,
        entry: {
          category: 'general',
          source: 'audio',
          title: 'Sample recording — test only',
          audio: { key, durationS: 90, peaks: [1, 2, 3], rightsConfirmed: true },
        },
        now: NOW,
      })
    ).id,
  );
const remove = (kind: 'ruqyah' | 'contact', id: UUID, scope: Scope = stepped()) =>
  removeSectionEntry(as('mc_admin'), scope, {
    kind,
    id,
    category: 'private_info',
    note: NOTE,
    now: NOW,
    requestId: 'req',
  });

beforeAll(async () => {
  test = await createTestDatabase('section-removal');
  await runMigrations(t().db, MIGRATIONS);
  for (const user of ['mc_admin', 'mc_public', 'mc_system'] as const) {
    users.set(user, await processUserHandle(t(), user));
  }
  await writeDevSeed(as('mc_system'), systemScope(), buildDevSeed({ now: NOW, today: '2026-11-05' }));
  await raw('masjid_admins').insertMany(
    (
      [
        [OWNER, 'owner'],
        [EDITOR, 'editor'],
        [newId(), 'member'],
      ] as const
    ).map(([adminId, role]) => ({
      _id: newId(),
      masjid_id: ALPHA,
      admin_id: adminId,
      role,
      created_at: NOW,
    })),
    { bypassDocumentValidation: true },
  );
});

afterAll(async () => {
  for (const user of users.values()) await user.dispose();
  await test?.dispose();
});

describe('removal', () => {
  it('a contact: gone for followers, version bumped, admins returned, audited without the note or the name', async () => {
    const id = await newContact();
    const before = await version();
    const result = await remove('contact', id);
    expect(result).toMatchObject({ already: false });
    expect(result.masjidId.equals(ALPHA)).toBe(true);
    expect(result.adminIds.map(idText).sort()).toEqual([OWNER, EDITOR].map(idText).sort());
    expect(await version()).toBe(before + 1);
    expect((await getPublicContacts(as('mc_public'), ALPHA)).map((row) => row.id)).not.toContain(idText(id));
    const audit = await raw('audit_log').findOne({ action: 'contact.remove', target_id: idText(id) });
    expect(audit?.['meta']).toEqual({ category: 'private_info' });
    expect(JSON.stringify(audit)).not.toMatch(/Placeholder private|Test Contact/);
    expect(await raw('masjid_contacts').findOne({ _id: id })).toMatchObject({
      status: 'deleted',
      removed_reason: 'private_info',
      removed_note: NOTE,
    });
  });

  it('a Ruqyah entry: gone for followers and from the Super Admin’s list; a second removal changes nothing', async () => {
    const id = await newRecording();
    const listed = async () =>
      (await listSectionsForSuper(as('mc_admin'), superScope(SUPER), ALPHA)).ruqyah.map((row) => row.id);
    expect(await listed()).toContain(idText(id));
    expect(await remove('ruqyah', id)).toMatchObject({ already: false });
    expect(await listed()).not.toContain(idText(id));
    expect(JSON.stringify(await getPublicRuqyah(as('mc_public'), ALPHA))).not.toContain(idText(id));
    const before = await version();
    expect(await remove('ruqyah', id)).toMatchObject({ already: true, adminIds: [] });
    expect(await version()).toBe(before);
    expect(await raw('audit_log').countDocuments({ action: 'ruqyah.remove', target_id: idText(id) })).toBe(1);
  });

  it('the masjid sees when and why, not what it was or the note, and can neither change nor delete it', async () => {
    const id = await newContact();
    const entry = await newRecording();
    await remove('contact', id);
    await remove('ruqyah', entry);
    const contacts = await listContactsForAdmin(as('mc_admin'), alpha, ALPHA);
    expect(contacts.contacts.map((row) => row.id)).not.toContain(idText(id));
    expect(contacts.removed).toContainEqual({ id: idText(id), removedAt: NOW.toISOString(), reason: 'private_info' });
    const ruqyah = await listRuqyahForAdmin(as('mc_admin'), alpha, ALPHA);
    expect(ruqyah.removed).toContainEqual({ id: idText(entry), removedAt: NOW.toISOString(), reason: 'private_info' });
    expect(JSON.stringify([contacts, ruqyah])).not.toContain(NOTE);
    expect(
      await code(
        updateContact(as('mc_admin'), alpha, {
          masjidId: ALPHA,
          id,
          contact: {
            name: 'Test Contact',
            topics: 'Sample topics',
            whatsapp: '+910000000009',
            audience: 'sisters',
            consentConfirmed: true,
          },
          now: NOW,
        }),
      ),
    ).toBe('CONTACT_NOT_FOUND');
    expect(await code(deleteContact(as('mc_admin'), alpha, { masjidId: ALPHA, id, now: NOW }))).toBe(
      'CONTACT_NOT_FOUND',
    );
    expect(await code(deleteRuqyahEntry(as('mc_admin'), alpha, { masjidId: ALPHA, id: entry, now: NOW }))).toBe(
      'RUQYAH_NOT_FOUND',
    );
  });

  it('is refused without step-up, for a masjid admin, and for what is unknown or already deleted by the masjid', async () => {
    const id = await newContact();
    expect(await code(remove('contact', id, superScope(SUPER)))).toBe('STEP_UP_REQUIRED');
    expect(await code(remove('contact', id, alpha))).toBe('FORBIDDEN');
    expect(await code(remove('ruqyah', id))).toBe('RUQYAH_NOT_FOUND');
    expect(await code(listSectionsForSuper(as('mc_admin'), alpha, ALPHA))).toBe('FORBIDDEN');
    expect(await code(listSectionsForSuper(as('mc_admin'), stepped(), newId()))).toBe('MASJID_NOT_FOUND');
    await deleteContact(as('mc_admin'), alpha, { masjidId: ALPHA, id, now: NOW });
    expect(await code(remove('contact', id))).toBe('CONTACT_NOT_FOUND');
  });

  it('a linked legal order gets a line; an unknown one stops the removal', async () => {
    const id = await newContact();
    const removal = { kind: 'contact', id, category: 'illegal', now: NOW } as const;
    expect(await code(removeSectionEntry(as('mc_admin'), stepped(), { ...removal, legalOrderId: newId() }))).toBe(
      'LEGAL_ORDER_NOT_FOUND',
    );
    expect(await raw('masjid_contacts').findOne({ _id: id })).toMatchObject({ status: 'active' });
  });
});

describe('the recording', () => {
  it('follows the entry: restricted once removed, unless something followers see still uses it', async () => {
    const key = recording();
    const id = await newRecording(key);
    const other = await newRecording(key);
    const files = () => mediaForTakedown(as('mc_system'), systemScope(), { ruqyahId: id });
    expect(await files()).toEqual({ images: [], audio: [key], restrict: false });
    await remove('ruqyah', id);
    expect(await files()).toEqual({ images: [], audio: [], restrict: true });
    await remove('ruqyah', other);
    expect(await files()).toEqual({ images: [], audio: [key], restrict: true });
    expect(await code(mediaForTakedown(as('mc_system'), systemScope(), { ruqyahId: newId() }))).toBe(
      'RUQYAH_NOT_FOUND',
    );
  });
});

describe('retention', () => {
  it('30 days after the masjid deleted it, 180 days after moderation removed it', async () => {
    const [deleted, removed] = [await newContact(), await newContact()];
    const [deletedEntry, removedEntry] = [await newRecording(), await newRecording()];
    await deleteContact(as('mc_admin'), alpha, { masjidId: ALPHA, id: deleted, now: NOW });
    await deleteRuqyahEntry(as('mc_admin'), alpha, { masjidId: ALPHA, id: deletedEntry, now: NOW });
    await remove('contact', removed);
    await remove('ruqyah', removedEntry);
    const due = async (at: Date) =>
      (await listExpiredRuqyah(as('mc_system'), systemScope(), { now: at })).map((row) => idText(row.id));
    const kept = async (id: UUID) => (await raw('masjid_contacts').countDocuments({ _id: id })) === 1;
    expect(await due(later(31))).toContain(idText(deletedEntry));
    expect(await due(later(179))).not.toContain(idText(removedEntry));
    expect(await due(later(181))).toContain(idText(removedEntry));
    await runRetention(as('mc_system'), systemScope(), {
      now: later(179),
      dryRun: false,
      deadline: new Date(Date.now() + 60_000),
    });
    expect([await kept(deleted), await kept(removed)]).toEqual([false, true]);
    await runRetention(as('mc_system'), systemScope(), {
      now: later(181),
      dryRun: false,
      deadline: new Date(Date.now() + 60_000),
    });
    expect(await kept(removed)).toBe(false);
  });

  it('what was removed for a legal order stays while that order is open; the masjid never sees the order', async () => {
    const orderId = newId();
    const order = (status: string) =>
      raw('legal_orders').updateOne({ _id: orderId }, { $set: { status } }, { bypassDocumentValidation: true });
    await raw('legal_orders').insertOne(
      { _id: orderId, status: 'received', actions: [], updated_at: NOW },
      { bypassDocumentValidation: true },
    );
    await t().db.command({ collMod: 'legal_orders', validationLevel: 'off' }); // the document above is not a whole order
    const [contact, entry] = [await newContact(), await newRecording()];
    for (const [kind, id] of [
      ['contact', contact],
      ['ruqyah', entry],
    ] as const) {
      const removal = { kind, id, category: 'illegal', legalOrderId: orderId, now: NOW } as const;
      await removeSectionEntry(as('mc_admin'), stepped(), removal);
    }
    const shown = [
      await listContactsForAdmin(as('mc_admin'), alpha, ALPHA),
      await listRuqyahForAdmin(as('mc_admin'), alpha, ALPHA),
    ];
    expect(JSON.stringify(shown)).toContain(idText(contact));
    expect(JSON.stringify(shown)).not.toContain(idText(orderId));
    const settle = async () => {
      const now = later(200);
      const deadline = new Date(Date.now() + 60_000);
      await runRetention(as('mc_system'), systemScope(), { now, dryRun: false, deadline });
      const ruqyah = await listExpiredRuqyah(as('mc_system'), systemScope(), { now });
      return [
        (await raw('masjid_contacts').countDocuments({ _id: contact })) === 1,
        !ruqyah.some((row) => row.id.equals(entry)),
      ];
    };
    for (const status of ['received', 'actioned', 'contested']) {
      await order(status);
      expect(await settle()).toEqual([true, true]);
    }
    await order('closed');
    expect(await settle()).toEqual([false, false]);
  });
});
