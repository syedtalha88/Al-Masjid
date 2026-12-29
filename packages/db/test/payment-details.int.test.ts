// 04 R1, DECISIONS #160 (review of 26 Dec 2026, M1): no text a masjid writes and followers read may name a UPI ID — every
// field of every kind, when it is added and when it is changed, as the real `mc_admin` user; the masjid's own name and
// address too, which only the Super Admin writes. Donation drives, chanda notes and the other texts of needy people have
// the same check in their own files. Fake UPI IDs and texts only (10 §Fixtures).
import type { UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import type { DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import { adminScope, superScope, systemScope } from '../src/scope.ts';
import { buildDevSeed, seedId, writeDevSeed } from '../src/seed/index.ts';
import {
  addContact,
  addRuqyahEntry,
  type AnnouncementInput,
  type BeneficiaryInput,
  type ContactInput,
  createBeneficiary,
  createMasjid,
  type DailyContentInput,
  type DuaRequestInput,
  editItem,
  editVideo,
  type ItemEdit,
  type NewMasjid,
  publishAnnouncement,
  publishDailyContent,
  publishDuaRequest,
  publishVideo,
  requestPaymentChange,
  type RuqyahEntryInput,
  saveSpecialDate,
  type SpecialDateInput,
  updateBeneficiary,
  updateContact,
  updateMasjid,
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

  it('the values of a ready notice are read in the order of the template, not of the request', async () => {
    const key = 'test_two_texts';
    const param = (name: string) => ({ name, type: 'short_text', required: true });
    await raw('notice_templates').insertOne({
      ...(await raw('notice_templates').findOne({ _id: 'blood_donation_camp' as unknown as UUID })),
      _id: key as unknown as UUID,
      params: [param('first'), param('second')],
    });
    const post = (params: Record<string, string>) =>
      publish(notice({ content: { kind: 'template', key, params }, category: 'general', isImportant: false }));
    expect(await code(post({ second: 'ybl', first: 'Test other.person@' }))).toBe(REFUSED);
    expect(await code(post({ second: 'Test other.person@', first: 'ybl' }))).toBe('ok'); // nobody reads it as an ID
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

  it('the payee name of a needy person, when they are added and when they are changed', async () => {
    const good: BeneficiaryInput = {
      displayName: 'Test Person',
      category: 'widow',
      reason: 'Placeholder reason for a test',
      reasonLocale: 'en',
      vpa: 'person.one@okexample',
      payeeName: 'Test Payee',
      capPaise: 100_000,
      zakatEligible: false,
      consentConfirmed: true,
    };
    const bad = { ...good, payeeName: PAY };
    const before = await raw('beneficiaries').countDocuments({ masjid_id: ALPHA });
    expect(await code(createBeneficiary(adm(), own, { ...base, person: bad }))).toBe(REFUSED);
    expect(await raw('beneficiaries').countDocuments({ masjid_id: ALPHA })).toBe(before);
    const { id } = await createBeneficiary(adm(), own, { ...base, person: good });
    expect(await code(updateBeneficiary(adm(), own, { ...base, id: idOf(id), person: bad }))).toBe(REFUSED);
    expect(await raw('beneficiaries').findOne({ _id: idOf(id) })).toMatchObject({ payee_name: 'Test Payee' });
  });

  it('an IFSC code and a payment link; a phone number is allowed (DECISIONS #266)', async () => {
    const id = await publish(notice(NOTICE));
    const ifMatch = await updatedAt(id);
    const says = (body: string) =>
      notice({ ...NOTICE, content: { kind: 'text', title: 'Test title', body, locale: 'en' } });
    for (const body of ['Test: account 1234, IFSC TEST0001234', 'Test: https://rzp.io/i/test']) {
      expect(await code(publish(says(body))), body).toBe(REFUSED);
      const edit = editItem(adm(), own, { ...base, itemId: idOf(id), ifMatch, edit: says(body) });
      expect(await code(edit), body).toBe(REFUSED);
    }
    expect(await code(publish(says('Test: call +91 00000 00009')))).toBe('ok');
  });

  it('a UPI ID split over the title and the text, as a push shows them', async () => {
    const split = (title: string, body: string) =>
      notice({ ...NOTICE, content: { kind: 'text', title, body, locale: 'en' } });
    const id = await publish(notice(NOTICE));
    const ifMatch = await updatedAt(id);
    for (const bad of [split('Test: other.person@', 'ybl'), split('Test: other.person', '@paytm, thank you')]) {
      expect(await code(publish(bad)), 'publish').toBe(REFUSED);
      expect(await code(editItem(adm(), own, { ...base, itemId: idOf(id), ifMatch, edit: bad })), 'edit').toBe(REFUSED);
    }
    expect(await code(publish(dua({ voice, title: 'Test: other.person@', message: 'ybl' })))).toBe(REFUSED);
    expect(await code(publish(daily({ voice, title: 'Test: other.person@', note: 'ybl' })))).toBe(REFUSED);
    expect(await code(publish(split('Test title', '5 @ the gate')))).toBe('ok');
  });

  it.each<Partial<NewMasjid>>([
    { name: PAY },
    { nameI18n: { ur: PAY } },
    { area: PAY },
    { city: PAY },
    { state: PAY },
    { address: PAY },
  ])('the masjid itself, when it is made and when it is changed: %o', async (bad) => {
    const good: NewMasjid = {
      name: 'Test Masjid Epsilon',
      area: 'Test Area',
      city: 'Test City',
      state: 'Telangana',
      address: 'Test address',
      lat: 17.385,
      lng: 78.4867,
    };
    const boss = superScope(newId(), new Date());
    const before = await raw('masjids').countDocuments({});
    expect(await code(createMasjid(adm(), boss, { ...good, ...bad }))).toBe(REFUSED);
    expect(await raw('masjids').countDocuments({})).toBe(before);
    const { id } = await createMasjid(adm(), boss, good);
    expect(await code(updateMasjid(adm(), boss, { masjidId: id, patch: bad }))).toBe(REFUSED);
    expect(JSON.stringify(await raw('masjids').findOne({ _id: id }))).not.toContain('okexample');
    expect(await code(updateMasjid(adm(), boss, { masjidId: id, patch: { address: 'Test address 2' } }))).toBe('ok');
  });

  it('an email address stays allowed', async () => {
    expect(await code(publish(dua({ message: 'Write to info@masjid.example' })))).toBe('ok');
  });
});
