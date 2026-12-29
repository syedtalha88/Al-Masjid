// F52 (DECISIONS #270) — files that a change replaced or that were never saved: noted on the masjid with the change, and
// due after seven days, when everything that is stored is asked whether it uses them. A file used elsewhere stays, and so
// does one of a deleted or removed post that is still kept. As the real process users; fake texts only (10 §Fixtures).
import type { Long, UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { UNUSED_MEDIA_MAX } from '../src/schema/index.ts';
import { adminScope, superScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import {
  addRuqyahEntry,
  createCampaign,
  deleteItem,
  editItem,
  forgetDueMedia,
  HELD_MEDIA_MS,
  listDueMedia,
  mediaForTakedown,
  publishAnnouncement,
  recordAudioUpload,
  recordImageUpload,
  type RuqyahEntryInput,
  setMasjidPhotoBySuper,
  UNUSED_MEDIA_MS,
  updateCampaign,
  updateMasjidProfile,
  updateRuqyahEntry,
  usedOf,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText, newId, parseId } from '../src/values.ts';

const NOW = new Date('2026-11-05T06:30:00Z');
const IN_A_WEEK = new Date(NOW.getTime() + UNUSED_MEDIA_MS);
const ALPHA = seedId('masjid-alpha');
const ADMIN = newId();

let test: TestDatabase | undefined;
const users = new Map<string, Awaited<ReturnType<typeof processUserHandle>>>();
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const as = (user: 'mc_admin' | 'mc_system'): DbHandle => {
  const found = users.get(user);
  if (!found) throw new Error(`no ${user} handle`);
  return found.handle;
};
const raw = (name: string) => t().db.collection<{ _id: UUID } & Record<string, unknown>>(name);
const alpha = adminScope({ adminId: ADMIN, masjids: [{ id: ALPHA, role: 'owner' }] });
const idOf = (text: string) => {
  const id = parseId(text);
  if (!id) throw new Error(`not an id: ${text}`);
  return id;
};
const image = () => `m/${idText(ALPHA)}/${idText(newId())}`;
const audio = () => `m/${idText(ALPHA)}/a/${idText(newId())}`;
const photo = (key: string) => ({ key, thumbhash: 'AAAA', rightsConfirmed: true as const });
const uploadImage = async () => {
  const key = image();
  await recordImageUpload(as('mc_admin'), alpha, { masjidId: ALPHA, key, purpose: 'announcement', now: NOW });
  return key;
};
const notice = (key?: string) => ({
  content: { kind: 'text', title: 'Test notice', body: 'Sample text.', locale: 'en' } as const,
  category: 'general' as const,
  isImportant: false,
  ...(key ? { image: photo(key) } : {}),
});
const publish = async (key: string) => {
  const { item } = await publishAnnouncement(as('mc_admin'), alpha, {
    masjidId: ALPHA,
    announcement: { ...notice(key), notify: false },
    now: NOW,
  });
  return idOf(item.id);
};
/** The noted keys → whether they are used, as `retention` sees them at `at`. */
const due = async (at = IN_A_WEEK) => {
  const files = await listDueMedia(as('mc_system'), systemScope(), { now: at });
  const used = await usedOf(as('mc_system'), systemScope(), { files, now: at });
  return new Map(files.map((file) => [file.key, used.has(file.key)]));
};
const noted = async () =>
  ((await raw('masjids').findOne({ _id: ALPHA }))?.['unused_media'] ?? []) as {
    key: string;
    due: Date;
    held?: boolean;
  }[]; // by schema

beforeAll(async () => {
  test = await createTestDatabase('unused-media');
  await runMigrations(t().db, MIGRATIONS);
  for (const user of ['mc_admin', 'mc_system'] as const) users.set(user, await processUserHandle(t(), user));
  await writeDevSeed(as('mc_system'), systemScope(), buildDevSeed({ now: NOW, today: '2026-11-05' }));
});
afterAll(async () => {
  for (const user of users.values()) await user.dispose();
  await test?.dispose();
});

describe('noting', () => {
  it('an upload is noted without a version bump and due after seven days: unused when it was never saved', async () => {
    const version = async () =>
      ((await raw('masjids').findOne({ _id: ALPHA }, { promoteLongs: false }))?.['content_version'] as Long).toNumber();
    const before = await version();
    const key = await uploadImage();
    const recording = audio();
    await recordAudioUpload(as('mc_admin'), alpha, { masjidId: ALPHA, key: recording, durationS: 5, now: NOW });
    expect(await version()).toBe(before);
    expect((await due(new Date(IN_A_WEEK.getTime() - 1))).size).toBe(0);
    const found = await listDueMedia(as('mc_system'), systemScope(), { now: IN_A_WEEK });
    expect(found.map(({ key: k, kind }) => [k, kind])).toEqual([
      [key, 'images'],
      [recording, 'audio'],
    ]);
    expect([...(await due()).values()]).toEqual([false, false]);
  });

  it('an upload that was saved is used; once an edit replaces it, it is not', async () => {
    const key = await uploadImage();
    const itemId = await publish(key);
    expect((await due()).get(key)).toBe(true);
    const next = await uploadImage();
    const later = new Date(NOW.getTime() + 60_000);
    const edit = { type: 'announcement', announcement: notice(next) } as const;
    await editItem(as('mc_admin'), alpha, { masjidId: ALPHA, itemId, ifMatch: NOW.toISOString(), edit, now: later });
    const [entry, ...more] = (await noted()).filter((file) => file.key === key);
    expect(more).toEqual([]); // one note per file, and its week starts again
    const at = new Date(IN_A_WEEK.getTime() + 60_000);
    expect(entry?.due).toEqual(at);
    expect((await due(at)).get(key)).toBe(false);
    expect((await due(at)).get(next)).toBe(true);
  });

  it('the old cover of a drive, masjid photo and Ruqyah recording', async () => {
    // Active UPI details, which a drive needs (the change-lock itself is payment.int.test.ts).
    await raw('payment_profiles').insertOne({
      _id: newId(),
      masjid_id: ALPHA,
      vpa: 'test.masjid@okbank',
      open: false,
      requested_by: ADMIN,
      effective_at: NOW,
      masjid_visible: true,
      payee_name: 'Test Masjid Alpha',
      status: 'active',
      created_at: NOW,
      updated_at: NOW,
    });
    const { item } = await createCampaign(as('mc_admin'), alpha, {
      masjidId: ALPHA,
      campaign: {
        title: 'Test roof repair',
        description: 'Placeholder description',
        purpose: 'repair',
        targetPaise: 10_000_000,
        startsOn: '2026-11-05',
      },
      notify: false,
      now: NOW,
    });
    const [cover, first, second, voice] = [image(), image(), image(), audio()];
    const patch = (value: ReturnType<typeof photo> | null) =>
      updateCampaign(as('mc_admin'), alpha, {
        masjidId: ALPHA,
        itemId: idOf(item.id),
        patch: { cover: value },
        now: NOW,
      });
    await patch(photo(cover));
    await patch(null);
    await updateMasjidProfile(as('mc_admin'), alpha, { masjidId: ALPHA, patch: { photo: photo(first) }, now: NOW });
    await updateMasjidProfile(as('mc_admin'), alpha, { masjidId: ALPHA, patch: { photo: photo(second) }, now: NOW });
    const entry = (key: string): RuqyahEntryInput => ({
      category: 'general',
      source: 'audio',
      title: 'Sample recording — test only',
      audio: { key, durationS: 9, rightsConfirmed: true },
    });
    const { id } = await addRuqyahEntry(as('mc_admin'), alpha, { masjidId: ALPHA, entry: entry(voice), now: NOW });
    const change = { masjidId: ALPHA, id: idOf(id), now: NOW };
    await updateRuqyahEntry(as('mc_admin'), alpha, { ...change, entry: { ...entry(voice), title: 'Sample title' } });
    expect((await due()).has(voice)).toBe(false); // the same recording
    await updateRuqyahEntry(as('mc_admin'), alpha, { ...change, entry: entry(audio()) });
    const files = await due();
    expect([cover, first, voice].map((key) => files.get(key))).toEqual([false, false, false]);
    expect(files.has(second)).toBe(false);
  });

  it('keys that are not the masjid’s uploads are left out, and the list is bounded', async () => {
    const other = `m/${idText(newId())}/${idText(newId())}`;
    await recordImageUpload(as('mc_admin'), alpha, { masjidId: ALPHA, key: other, purpose: 'masjid', now: NOW });
    expect((await noted()).map((file) => file.key)).not.toContain(other);
    const before = await noted();
    const full = Array.from({ length: UNUSED_MEDIA_MAX }, () => ({ key: image(), due: NOW }));
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { unused_media: full } });
    const newest = await uploadImage();
    const after = await noted();
    expect(after).toHaveLength(UNUSED_MEDIA_MAX);
    expect(after.at(-1)?.key).toBe(newest);
    expect(after.map((file) => file.key)).not.toContain(full[0]?.key);
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { unused_media: before } });
  });
});

describe('a photo the Super Admin takes away', () => {
  const IN_180_DAYS = new Date(NOW.getTime() + HELD_MEDIA_MS);
  const noteOf = async (key: string) => (await noted()).find((file) => file.key === key);
  const replace = (key: string) =>
    setMasjidPhotoBySuper(as('mc_admin'), superScope(seedId('admin-super')), {
      masjidId: ALPHA,
      photo: { key, thumbhash: 'AAAA' },
      now: NOW,
    });
  const own = (key: string) =>
    updateMasjidProfile(as('mc_admin'), alpha, { masjidId: ALPHA, patch: { photo: photo(key) }, now: NOW });
  const restricted = () => mediaForTakedown(as('mc_system'), systemScope(), { masjidId: ALPHA });

  it('is held for 180 days and to be restricted at once; one the masjid replaced itself is neither', async () => {
    const [mine, taken, next] = [image(), image(), image()];
    await own(mine);
    await own(taken);
    expect(await replace(next)).toEqual({ replaced: true });
    expect(await replace(next)).toEqual({ replaced: false }); // the same photo
    expect(await noteOf(taken)).toEqual({ key: taken, due: IN_180_DAYS, held: true });
    expect(await noteOf(mine)).toEqual({ key: mine, due: IN_A_WEEK });
    expect(await restricted()).toEqual({ images: [taken], audio: [], restrict: true });
    expect((await due(new Date(IN_180_DAYS.getTime() - 1))).has(taken)).toBe(false);
    expect((await due(IN_180_DAYS)).get(taken)).toBe(false);
  });

  it('a later note never brings its day forward, a full list drops others first, and live use is respected', async () => {
    const [taken, next] = [image(), image()];
    await own(taken);
    await replace(next);
    const again = { key: taken, due: IN_180_DAYS, held: true };
    // The masjid takes the same file again and replaces it itself.
    await own(taken);
    expect((await restricted()).images).not.toContain(taken); // followers see it, so it is not restricted
    await own(next);
    expect(await noteOf(taken)).toEqual(again);
    expect((await restricted()).images).toContain(taken);
    const before = await noted();
    const full = Array.from({ length: UNUSED_MEDIA_MAX - 1 }, () => ({ key: image(), due: IN_A_WEEK }));
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { unused_media: [again, ...full] } });
    await uploadImage();
    expect(await noted()).toHaveLength(UNUSED_MEDIA_MAX);
    expect(await noteOf(taken)).toEqual(again);
    await raw('masjids').updateOne({ _id: ALPHA }, { $set: { unused_media: before } });
  });

  it('keeps the file for whoever else would delete it', async () => {
    const [taken, next] = [image(), image()];
    await own(taken);
    await replace(next);
    const files = [{ masjidId: ALPHA, key: taken, kind: 'images' as const }];
    const used = (now: Date) => usedOf(as('mc_system'), systemScope(), { files, now });
    expect([...(await used(IN_A_WEEK))]).toEqual([taken]);
    expect((await used(IN_180_DAYS)).size).toBe(0);
  });
});

describe('what stays', () => {
  it('a replaced file that something else uses, and one of a deleted post that is still kept', async () => {
    const [shared, preserved] = [await uploadImage(), await uploadImage()];
    const [first] = [await publish(shared), await publish(shared)];
    await editItem(as('mc_admin'), alpha, {
      masjidId: ALPHA,
      itemId: first,
      ifMatch: NOW.toISOString(),
      edit: { type: 'announcement', announcement: notice() },
      now: NOW,
    });
    const kept = await publish(preserved);
    await deleteItem(as('mc_admin'), alpha, { masjidId: ALPHA, itemId: kept, now: NOW });
    const files = await due();
    expect([files.get(shared), files.get(preserved)]).toEqual([true, true]);
  });
});

describe('forgetting', () => {
  it('takes the note away, unless the file was noted again meanwhile; only the system may ask', async () => {
    const [done, again] = [await uploadImage(), await uploadImage()];
    const forget = (key: string) =>
      forgetDueMedia(as('mc_system'), systemScope(), { masjidId: ALPHA, key, now: IN_A_WEEK });
    await recordImageUpload(as('mc_admin'), alpha, {
      masjidId: ALPHA,
      key: again,
      purpose: 'announcement',
      now: new Date(NOW.getTime() + 1),
    });
    await forget(done);
    await forget(again);
    const keys = (await noted()).map((file) => file.key);
    expect([keys.includes(done), keys.includes(again)]).toEqual([false, true]);
    await expect(listDueMedia(as('mc_admin'), alpha, { now: NOW })).rejects.toThrow(StateError);
    await expect(usedOf(as('mc_admin'), alpha, { files: [], now: NOW })).rejects.toThrow(StateError);
    await expect(forgetDueMedia(as('mc_admin'), alpha, { masjidId: ALPHA, key: again, now: NOW })).rejects.toThrow(
      StateError,
    );
  });
});
