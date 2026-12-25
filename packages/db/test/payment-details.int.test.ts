// 04 R1, DECISIONS #160 (review of 26 Dec 2026, M1): no text a masjid writes and followers read may name a UPI ID — every
// field of every kind, when it is added and when it is changed, as the real `mc_admin` user. Donation drives, chanda
// notes and needy people have the same check in their own files. Fake UPI IDs and texts only (10 §Fixtures).
import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import {
  addContact,
  addRuqyahEntry,
  type AnnouncementInput,
  type ContactInput,
  type DailyContentInput,
  type DuaRequestInput,
  editItem,
  editVideo,
  type ItemEdit,
  publishAnnouncement,
  publishDailyContent,
  publishDuaRequest,
  publishVideo,
  requestPaymentChange,
  type RuqyahEntryInput,
  saveSpecialDate,
  type SpecialDateInput,
  updateContact,
  updateRuqyahEntry,
} from '../src/state/index.ts';
import { createTestDatabase, processUserHandle, type TestDatabase } from '../src/testing/index.ts';
import { idText, newId, parseId } from '../src/values.ts';

const NOW = new Date('2026-11-04T06:30:00Z'); // 12:00 IST
const ALPHA = seedId('masjid-alpha');
const HADITH = seedId('library-0');
const MAGHFIRAH = seedId('library-8'); // a dua (inteqal)
/** What a follower could pay to, inside otherwise harmless text. */
const PAY = 'Test: pay other.person@okexample';
const REFUSED = 'PAYMENT_DETAILS_IN_TEXT';

let test: TestDatabase | undefined;
let asAdmin: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const adm = (): DbHandle => {
  if (!asAdmin) throw new Error('no mc_admin handle');
  return asAdmin.handle;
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
const own = adminScope({ adminId: newId(), masjids: [{ id: ALPHA, role: 'owner' }] });
const idOf = (text: string): UUID => {
  const id = parseId(text);
  if (!id) throw new Error(`not an id: ${text}`);
  return id;
};
const base = { masjidId: ALPHA, now: NOW };
const voice = { key: `m/${idText(ALPHA)}/a/${idText(newId())}`, durationS: 5, peaks: [1, 2, 3] };

const DUA: Omit<DuaRequestInput, 'notify'> = {
  category: 'inteqal',
  message: 'Test message',
  locale: 'en',
  personName: 'Testperson',
  namePrivate: false,
  libraryId: MAGHFIRAH,
  janazaPlace: 'Test place',
};
const DAILY: Omit<DailyContentInput, 'notify'> = { libraryId: HADITH, note: 'Test note' };
const NOTICE: Omit<AnnouncementInput, 'notify'> = {
  content: { kind: 'text', title: 'Test title', body: 'Test body', locale: 'en' },
  category: 'general',
  isImportant: false,
};
const camp = (place: string): Omit<AnnouncementInput, 'notify'> => ({
  content: {
    kind: 'template',
    key: 'blood_donation_camp',
    params: { date: '2026-11-20', hours: { start: '10:00', end: '14:00' }, place, contact: '+910000000009' },
  },
  category: 'event',
  isImportant: false,
});
const dua = (extra: Partial<DuaRequestInput>): ItemEdit => ({ type: 'dua_request', dua: { ...DUA, ...extra } });
const daily = (extra: Partial<DailyContentInput>): ItemEdit => ({
  type: 'daily_content',
  daily: { ...DAILY, ...extra },
});
const notice = (announcement: Omit<AnnouncementInput, 'notify'>): ItemEdit => ({ type: 'announcement', announcement });

async function publish(post: ItemEdit): Promise<string> {
  switch (post.type) {
    case 'announcement': {
      const announcement = { ...post.announcement, notify: false };
      return (await publishAnnouncement(adm(), own, { ...base, announcement })).item.id;
    }
    case 'daily_content':
      return (await publishDailyContent(adm(), own, { ...base, daily: { ...post.daily, notify: false } })).item.id;
    case 'dua_request':
      return (await publishDuaRequest(adm(), own, { ...base, dua: { ...post.dua, notify: false } })).item.id;
  }
}
const updatedAt = async (id: string) =>
  ((await raw('items').findOne({ _id: idOf(id) }))?.['updated_at'] as Date).toISOString(); // a Date (validator)

beforeAll(async () => {
  test = await createTestDatabase('payment-details');
  await runMigrations(t().db, MIGRATIONS);
  asAdmin = await processUserHandle(t(), 'mc_admin');
  asSystem = await processUserHandle(t(), 'mc_system');
  await writeDevSeed(asSystem.handle, systemScope(), buildDevSeed({ now: NOW, today: '2026-11-04' }));
});

afterAll(async () => {
  await asAdmin?.dispose();
  await asSystem?.dispose();
  await test?.dispose();
});

describe('no UPI ID in text that followers read (DECISIONS #160)', () => {
  it.each<[string, ItemEdit, ItemEdit]>([
    ['a dua request: message', dua({}), dua({ message: PAY })],
    ['a dua request: name', dua({}), dua({ personName: PAY })],
    ['a dua request: a name kept private', dua({}), dua({ personName: PAY, namePrivate: true })],
    ['a dua request: janaza place', dua({}), dua({ janazaPlace: PAY })],
    ["a dua request: the voice note's title", dua({ voice }), dua({ voice, title: PAY })],
    ['a hadith: note', daily({}), daily({ note: PAY })],
    ["a hadith: the voice note's title", daily({ voice }), daily({ voice, title: PAY })],
    [
      'a voice note alone: note',
      daily({ libraryId: undefined, kind: 'ayah', voice }),
      daily({ libraryId: undefined, kind: 'ayah', voice, note: PAY }),
    ],
    [
      'a notice: title',
      notice(NOTICE),
      notice({ ...NOTICE, content: { kind: 'text', title: PAY, body: 'Test body', locale: 'en' } }),
    ],
    [
      'a notice: text',
      notice(NOTICE),
      notice({ ...NOTICE, content: { kind: 'text', title: 'Test title', body: PAY, locale: 'en' } }),
    ],
    ['a blood donation camp: place', notice(camp('Test hall')), notice(camp(PAY))],
    [
      "a blood donation camp: the voice note's title",
      notice({ ...camp('Test hall'), voice }),
      notice({ ...camp('Test hall'), voice, title: PAY }),
    ],
  ])('%s', async (_name, good, bad) => {
    const id = await publish(good);
    const before = await raw('items').countDocuments({ masjid_id: ALPHA });
    expect(await code(publish(bad)), 'publish').toBe(REFUSED);
    expect(await raw('items').countDocuments({ masjid_id: ALPHA })).toBe(before);
    const ifMatch = await updatedAt(id);
    const edit = (post: ItemEdit) => editItem(adm(), own, { ...base, itemId: idOf(id), ifMatch, edit: post });
    expect(await code(edit(bad)), 'edit').toBe(REFUSED);
    expect(JSON.stringify(await raw('items').findOne({ _id: idOf(id) }))).not.toContain('okexample');
    expect(await code(edit(good)), 'edit without it').toBe('ok');
  });

  it.each([{ title: PAY }, { speaker: PAY }, { description: PAY }])('a bayan: %o', async (bad) => {
    const texts = { title: 'Test bayan', speaker: 'Test Speaker', description: 'Test description' };
    const publishBayan = (extra: Partial<typeof texts>) =>
      publishVideo(adm(), own, {
        ...base,
        notify: false,
        video: {
          ...texts,
          ...extra,
          youtubeId: 'AbC_123-xYz',
          audience: 'everyone',
          locale: 'en',
          thumb: { key: `m/${idText(ALPHA)}/11111111-1111-4111-8111-111111111111`, thumbhash: 'AAAA' },
          rightsConfirmed: true,
        },
      });
    expect(await code(publishBayan(bad))).toBe(REFUSED);
    const { item } = await publishBayan({});
    const ifMatch = await updatedAt(item.id);
    expect(await code(editVideo(adm(), own, { ...base, itemId: idOf(item.id), ifMatch, ...texts, ...bad }))).toBe(
      REFUSED,
    );
  });

  it.each<Partial<SpecialDateInput>>([
    { label: PAY },
    { note: PAY },
    { times: [{ time: '07:30' }, { time: '08:30', label: PAY }] },
  ])('a special date: %o', async (bad) => {
    const good: SpecialDateInput = { type: 'eid_ul_adha', date: '2026-11-20', times: [{ time: '07:30' }] };
    const save = (entry: SpecialDateInput, id?: string) =>
      saveSpecialDate(adm(), own, { ...base, entry, notify: false, ...(id ? { id: idOf(id) } : {}) });
    expect(await code(save({ ...good, ...bad }))).toBe(REFUSED);
    const { id } = await save(good);
    expect(await code(save({ ...good, ...bad }, id))).toBe(REFUSED);
  });

  it.each<Partial<ContactInput>>([{ name: PAY }, { role: PAY }, { topics: PAY }])('a contact: %o', async (bad) => {
    const good: ContactInput = {
      name: 'Test Contact',
      whatsapp: '+910000000009',
      audience: 'sisters',
      consentConfirmed: true,
    };
    expect(await code(addContact(adm(), own, { ...base, contact: { ...good, ...bad } }))).toBe(REFUSED);
    const { id } = await addContact(adm(), own, { ...base, contact: good });
    expect(await code(updateContact(adm(), own, { ...base, id: idOf(id), contact: { ...good, ...bad } }))).toBe(
      REFUSED,
    );
  });

  it('a Ruqyah entry: title, note and each of its own texts', async () => {
    const text = { arabic: 'Test text', translation: 'Test translation', translationLocale: 'en' as const };
    const good: RuqyahEntryInput = { category: 'general', source: 'text', text };
    const { id } = await addRuqyahEntry(adm(), own, { ...base, entry: good });
    const bad: readonly RuqyahEntryInput[] = [
      { ...good, title: PAY },
      { ...good, instructions: { text: PAY, locale: 'en' } },
      { ...good, text: { ...text, arabic: PAY } },
      { ...good, text: { ...text, translation: PAY } },
      { ...good, text: { ...text, reference: PAY } },
      { category: 'general', source: 'library', libraryId: HADITH, instructions: { text: PAY, locale: 'en' } },
    ];
    for (const entry of bad) {
      expect(await code(addRuqyahEntry(adm(), own, { ...base, entry })), JSON.stringify(entry)).toBe(REFUSED);
      expect(await code(updateRuqyahEntry(adm(), own, { ...base, id: idOf(id), entry })), JSON.stringify(entry)).toBe(
        REFUSED,
      );
    }
  });

  it("the payee name of the masjid's own UPI details", async () => {
    const ask = (payeeName: string) =>
      requestPaymentChange(adm(), own, { ...base, vpa: 'alpha.masjid@okexample', payeeName });
    expect(await code(ask(PAY))).toBe(REFUSED);
    expect(await raw('payment_profiles').countDocuments({ masjid_id: ALPHA, open: true })).toBe(0);
  });

  it('an email address stays allowed', async () => {
    expect(await code(publish(dua({ message: 'Write to info@masjid.example' })))).toBe('ok');
  });
});
