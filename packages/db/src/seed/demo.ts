// The demo masjid (demo plan D6, DECISIONS #200): one fully used masjid for showing the app to clients — every module
// with realistic Indian community content, real upcoming Ramadan / Eid dates (from the Hijri calendar), and religious
// content ONLY from verified Content Library entries (CLAUDE.md §2.3: nothing here writes Quran, hadith or dua text —
// daily posts, dua attachments, adhkar and Ruqyah point at library entries a scholar verified; until then they are
// left out). Local and staging only — the job and script refuse production. Written through `writeDevSeed` (upserts by
// fixed ids, never deletes), so a re-run refreshes the demo and keeps anything the owner added on top.
import { recentChandaWeeks } from '@mc/domain/chanda';
import { toHijri } from '@mc/domain/hijri';
import { addDays } from '@mc/domain/time';
import { type Document, Long, UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { type DevSeed, seedId, writeDevSeed } from './index.ts';

/** Follow code of the demo masjid: musallis may type "NOOR-2026" (O → 0 when typed). */
export const DEMO_FOLLOW_CODE = 'N00R2026';
export const DEMO_MASJID_ID = seedId('masjid-demo-noor');
/** The demo drive with its own cover photo (`assets/demo/books.jpg`, demo plan D8). */
export const DEMO_BOOKS_DRIVE = 'Books for the children’s madrasa';
const DEMO_ADMIN = seedId('admin-demo');
const PAYMENT_ID = seedId('payment-demo-noor');
const WEEK_START = 5; // Friday

/** Verified library entries the demo may quote, found by the writer (`null` = none verified of that kind yet). */
export interface DemoLibrary {
  readonly hadith: readonly UUID[];
  readonly ayah: readonly UUID[];
  readonly illnessDua: UUID | null;
  readonly inteqalDua: UUID | null;
  readonly dhikr: readonly UUID[];
  readonly ruqyah: readonly UUID[];
}

/** The masjid photo stored through the image pipeline (the job uploads it), or none. */
export interface DemoPhoto {
  readonly key: string;
  readonly thumbhash: string;
}

/**
 * The demo bayans (owner, O64, 19 Dec 2026): public lectures from the speaker's official channel, chosen and checked by
 * the owner (each plays embedded — oEmbed 200). Claude Code picked none. Their thumbnails are YouTube's own
 * (`assets/demo/bayan-<id>.jpg`, the copy the app keeps for any bayan link); the job uploads them once.
 */
export const DEMO_BAYANS = [
  { youtubeId: 'l_Iq8rc5Vas', title: 'Special bayan at Kartarpur', audience: 'everyone', hoursAgo: 30 },
  { youtubeId: 'qdPTjJcEETY', title: 'Exclusive bayan, 27 July 2021', audience: 'everyone', hoursAgo: 75 },
  { youtubeId: 'zvZA9gJ4jVg', title: 'In remembrance of Asim Jamil', audience: 'sisters', hoursAgo: 120 },
] as const satisfies readonly {
  youtubeId: string;
  title: string;
  audience: 'everyone' | 'brothers' | 'sisters';
  hoursAgo: number;
}[];
export const DEMO_BAYAN_SPEAKER = 'Maulana Tariq Jamil';

/** A demo bayan's stored thumbnail, by YouTube id (a bayan without one is left out: the thumbnail is required). */
export type DemoBayanThumbs = Readonly<Record<string, DemoPhoto>>;

/** The next Gregorian date (from `today`, within ~400 days) whose Hijri date is `month`/`day`. */
export function nextHijriDate(today: string, month: number, day: number): string | null {
  for (let offset = 0; offset < 400; offset += 1) {
    const date = addDays(today, offset);
    const hijri = toHijri(date);
    if (hijri && hijri.month === month && hijri.day === day) return date;
  }
  return null;
}

/**
 * Builds the demo masjid's documents relative to `now`.
 *
 * @param input.library - verified entries to quote; kinds with none are simply left out.
 * @param input.photo - the stored photo, if the job could upload one.
 */
export function buildDemoSeed(input: {
  readonly now: Date;
  readonly today: string;
  readonly library: DemoLibrary;
  readonly photo?: DemoPhoto | undefined;
  /** The "Books for the children's madrasa" drive's cover, stored by the job (demo plan D8). */
  readonly booksCover?: DemoPhoto | undefined;
  /** The bayans' stored thumbnails (O64); a bayan without one is left out. */
  readonly bayanThumbs?: DemoBayanThumbs | undefined;
}): DevSeed {
  const { now, today, library, photo, booksCover } = input;
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000);
  const masjidId = DEMO_MASJID_ID;
  const ramadanStart = nextHijriDate(today, 9, 1);
  const ramadanEnd = ramadanStart ? addDays(ramadanStart, 29) : null;
  const eidFitr = nextHijriDate(today, 10, 1);
  const eidAdha = nextHijriDate(today, 12, 10);
  const barat = nextHijriDate(today, 8, 15);
  const qadr = ramadanStart ? addDays(ramadanStart, 26) : null;

  const masjids = [
    {
      _id: masjidId,
      follow_code: DEMO_FOLLOW_CODE,
      name: 'Masjid-e-Noor (Demo)',
      name_i18n: { hi: 'मस्जिद-ए-नूर (डेमो)', ur: 'مسجدِ نور (ڈیمو)', te: 'మస్జిద్-ఎ-నూర్ (డెమో)' },
      area: 'Tolichowki',
      city: 'Hyderabad',
      state: 'Telangana',
      address: 'Road No. 7, Tolichowki, Hyderabad, Telangana 500008',
      lat: 17.3984,
      lng: 78.4194,
      ...(photo ? { photo_key: photo.key, photo_thumbhash: photo.thumbhash } : {}),
      status: 'active',
      verified_at: at(24 * 60),
      calc_method: 'karachi',
      asr_madhab: 'hanafi',
      show_chanda: true,
      chanda_week_start: WEEK_START,
      ...(ramadanStart && ramadanEnd ? { ramadan_start: ramadanStart, ramadan_end: ramadanEnd } : {}),
      sehri_precaution_min: 5,
      iftar_precaution_min: 2,
      push_daily_quota: 8,
      ...(library.dhikr.length > 0 ? { adhkar: { enabled: true, library_ids: [...library.dhikr] } } : {}),
      content_version: Long.fromNumber(1),
      admin_count: 0,
      created_at: at(24 * 90),
      updated_at: now,
    },
  ];

  const timings = [
    {
      _id: masjidId,
      prayers: {
        fajr: { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'offset', jamaat_offset_min: 20 },
        dhuhr: { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'fixed', jamaat_time: '13:30' },
        asr: { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'offset', jamaat_offset_min: 15 },
        maghrib: { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'offset', jamaat_offset_min: 5 },
        isha: { adhan_mode: 'auto', adhan_adjust_min: 0, jamaat_mode: 'fixed', jamaat_time: '20:45' },
      },
      jumuah: [
        { seq: 1, khutbah_time: '13:15', jamaat_time: '13:30' },
        { seq: 2, jamaat_time: '14:15' },
      ],
      masjid_visible: true,
      rev: 1,
      updated_by: DEMO_ADMIN,
      updated_at: now,
    },
  ];

  const special = (type: string, date: string | null, times: Document[], label?: string, note?: string) =>
    date
      ? [
          {
            _id: seedId(`special-demo-${type}`),
            masjid_id: masjidId,
            type,
            date,
            ...(label ? { label } : {}),
            times,
            ...(note ? { note } : {}),
            masjid_visible: true,
            created_by: DEMO_ADMIN,
            created_at: now,
            updated_at: now,
          },
        ]
      : [];
  const specialTimings = [
    ...special('shab_e_barat', barat, [{ time: '21:30', label: 'Bayan' }]),
    ...special('taraweeh', ramadanStart ? addDays(ramadanStart, -1) : null, [{ time: '21:15' }], 'Taraweeh'),
    ...special('shab_e_qadr', qadr, [{ time: '22:00', label: 'Night programme' }]),
    ...special(
      'eid_ul_fitr',
      eidFitr,
      [
        { time: '07:00', label: '1st Jamaat' },
        { time: '08:30', label: '2nd Jamaat' },
      ],
      undefined,
      'Please bring your own prayer mat. Parking is available on the school ground.',
    ),
    ...special('eid_ul_adha', eidAdha, [
      { time: '07:15', label: '1st Jamaat' },
      { time: '08:30', label: '2nd Jamaat' },
    ]),
  ];

  let serial = 0;
  const base = (hoursAgo: number) => {
    const published = at(hoursAgo);
    serial += 1;
    return {
      _id: seedId(`item-demo-${String(serial)}`),
      // 12 characters: "demoNr" + 6 digits.
      public_id: `demoNr${String(serial).padStart(6, '0')}`,
      masjid_id: masjidId,
      status: 'published',
      notify: false,
      masjid_visible: true,
      published_at: published,
      published_version: Long.fromNumber(1),
      created_by: DEMO_ADMIN,
      created_at: published,
      updated_at: published,
    };
  };
  const template = (hoursAgo: number, key: string, params: Document, category: string, important = false) => ({
    ...base(hoursAgo),
    type: category === 'timing' ? 'timing_update' : 'announcement',
    audience: 'everyone',
    template_key: key,
    template_params: params,
    is_important: important,
    announcement: { category },
  });
  const notice = (
    hoursAgo: number,
    spec: {
      category: 'general' | 'event' | 'facilities' | 'timing';
      title: string;
      body: string;
      audience?: 'everyone' | 'brothers' | 'sisters';
      important?: boolean;
      eventInDays?: number;
      withPhoto?: boolean;
    },
  ) => ({
    ...base(hoursAgo),
    type: 'announcement',
    audience: spec.audience ?? 'everyone',
    title: spec.title,
    body: spec.body,
    content_locale: 'en',
    is_important: spec.important ?? false,
    ...(spec.withPhoto && photo ? { image_key: photo.key, image_thumbhash: photo.thumbhash } : {}),
    announcement: {
      category: spec.category,
      ...(spec.eventInDays === undefined
        ? {}
        : { event_at: new Date(`${addDays(today, spec.eventInDays)}T13:30:00Z`) }),
    },
  });

  const items: Document[] = [
    template(3, 'jumuah_timing', { time: '13:30' }, 'timing'),
    notice(8, {
      category: 'event',
      title: 'Weekend classes for children',
      body: 'Classes for children aged 6 to 14 every Saturday and Sunday after Asr, in the masjid hall. Please register at the office after any salah.',
      eventInDays: 2,
      withPhoto: true,
    }),
    template(
      20,
      'blood_donation_camp',
      {
        date: addDays(today, 6),
        hours: { start: '09:00', end: '14:00' },
        place: 'Masjid community hall',
        contact: '+910000000013',
      },
      'event',
      true,
    ),
    template(30, 'bayan_event', { date: addDays(today, 3), time: '20:45', speaker: 'Maulana Abdul Hakeem' }, 'event'),
    notice(44, {
      category: 'general',
      title: 'Sisters’ halaqa on Thursday',
      body: 'The weekly sisters’ halaqa is on Thursday at 11:00 in the upstairs hall. Children are welcome.',
      audience: 'sisters',
    }),
    notice(52, {
      category: 'event',
      title: 'Volunteers needed for the cleanliness drive',
      body: 'Brothers who can help on Sunday morning, please give your name to the muezzin after Fajr.',
      audience: 'brothers',
    }),
    template(70, 'cleanliness_drive', { date: addDays(today, 4), time: '07:30' }, 'event'),
    notice(96, {
      category: 'facilities',
      title: 'New wudu area is open',
      body: 'The new wudu area next to the main gate is open. Please keep it clean and close the taps after use.',
      withPhoto: true,
    }),
    template(120, 'no_water_time_range', { hours: { start: '10:00', end: '13:00' } }, 'facilities'),
    template(150, 'lost_and_found', { item: 'A black umbrella and a pair of reading glasses' }, 'general'),
    ...(eidFitr ? [template(170, 'eid_salah_timing', { date: eidFitr, time: '07:00' }, 'timing', true)] : []),
    template(200, 'general_thanks', {}, 'general'),
  ];

  // Daily hadith / ayah — verified library entries only.
  library.hadith.slice(0, 3).forEach((id, index) => {
    items.push({
      ...base(14 + index * 24),
      type: 'daily_content',
      audience: 'everyone',
      is_important: false,
      daily: { library_id: id, kind: 'hadith' },
    });
  });
  library.ayah.slice(0, 2).forEach((id, index) => {
    items.push({
      ...base(26 + index * 24),
      type: 'daily_content',
      audience: 'everyone',
      is_important: false,
      daily: { library_id: id, kind: 'ayah' },
    });
  });
  // Dua requests — the attached dua must be a verified library entry.
  if (library.illnessDua) {
    items.push({
      ...base(10),
      type: 'dua_request',
      audience: 'everyone',
      body: 'Please make dua for the quick recovery of Br. Mohammed Irfan, who is in hospital after an operation.',
      content_locale: 'en',
      is_important: false,
      dua: {
        category: 'illness',
        person_name: 'Br. Mohammed Irfan',
        name_private: false,
        library_id: library.illnessDua,
      },
    });
    items.push({
      ...base(60),
      type: 'dua_request',
      audience: 'everyone',
      body: 'A member of our community is unwell. Please remember them in your duas.',
      content_locale: 'en',
      is_important: false,
      dua: { category: 'illness', name_private: true, library_id: library.illnessDua },
    });
  }
  if (library.inteqalDua) {
    items.push({
      ...base(6),
      type: 'dua_request',
      audience: 'everyone',
      body: 'Janab Abdul Rasheed Sahab, a long-time member of our jamaat, has passed away. Please make dua for him and his family.',
      content_locale: 'en',
      is_important: true,
      dua: {
        category: 'inteqal',
        person_name: 'Janab Abdul Rasheed Sahab',
        name_private: false,
        library_id: library.inteqalDua,
        janaza_at: new Date(at(6).getTime() + 5 * 3_600_000),
        janaza_place: 'Masjid-e-Noor, after Asr',
      },
    });
  }

  // Donation drives (UPI to the masjid's own — here obviously fake — UPI ID).
  const campaign = (
    hoursAgo: number,
    spec: {
      title: string;
      body: string;
      purpose: 'renovation' | 'repair' | 'utilities' | 'welfare' | 'other';
      target: number;
      received: number;
      startsInDays: number;
      endsInDays?: number;
      status: 'active' | 'completed' | 'closed';
      cover?: DemoPhoto | undefined;
    },
  ) => ({
    ...base(hoursAgo),
    type: 'campaign',
    audience: 'everyone',
    title: spec.title,
    body: spec.body,
    content_locale: 'en',
    is_important: false,
    campaign: {
      purpose: spec.purpose,
      target_paise: Long.fromNumber(spec.target * 100),
      received_paise: Long.fromNumber(spec.received * 100),
      received_updated_at: at(Math.max(1, hoursAgo - 20)),
      received_updated_by: DEMO_ADMIN,
      starts_on: addDays(today, spec.startsInDays),
      ...(spec.endsInDays === undefined ? {} : { ends_on: addDays(today, spec.endsInDays) }),
      status: spec.status,
      payment_profile_id: PAYMENT_ID,
      ...(spec.cover ? { cover_key: spec.cover.key, cover_thumbhash: spec.cover.thumbhash } : {}),
    },
  });
  items.push(
    campaign(36, {
      title: 'Roof repair before the monsoon',
      body: 'The roof over the main hall leaks during heavy rain. The committee has an estimate of ₹3,50,000 for waterproofing and repairs.',
      purpose: 'repair',
      target: 350_000,
      received: 142_500,
      startsInDays: -20,
      endsInDays: 40,
      status: 'active',
      cover: photo, // the masjid's own building (D8: no cover slot left as an icon)
    }),
    campaign(300, {
      title: DEMO_BOOKS_DRIVE,
      body: 'New books and notebooks for 60 children in the weekend madrasa.',
      purpose: 'welfare',
      target: 50_000,
      received: 50_000,
      startsInDays: -60,
      endsInDays: -10,
      status: 'completed',
      cover: booksCover,
    }),
  );
  // Bayans (O64): fixed ids of their own, so the numbered items above keep theirs.
  DEMO_BAYANS.forEach((bayan, index) => {
    const thumb = input.bayanThumbs?.[bayan.youtubeId];
    if (!thumb) return;
    items.push({
      ...base(bayan.hoursAgo),
      _id: seedId(`item-demo-bayan-${bayan.youtubeId}`),
      public_id: `demoBy${String(index + 1).padStart(6, '0')}`,
      type: 'video',
      audience: bayan.audience,
      title: bayan.title,
      content_locale: 'en',
      is_important: false,
      rights_confirmed: true,
      video: {
        youtube_id: bayan.youtubeId,
        speaker: DEMO_BAYAN_SPEAKER,
        thumb_key: thumb.key,
        thumb_thumbhash: thumb.thumbhash,
      },
    });
  });

  // Weekly chanda: the last 8 weeks.
  const amounts = [24_500, 21_800, 26_300, 19_900, 23_400, 22_100, 25_750, 20_600];
  const weeks = recentChandaWeeks(today, WEEK_START, amounts.length).reverse();
  const chanda = amounts.flatMap((rupees, index) => {
    const weekStart = weeks[index];
    if (weekStart === undefined) return [];
    const entered = at(4 + index * 7 * 24);
    const weekId = seedId(`chanda-demo-${weekStart}`);
    const itemId = seedId(`item-demo-chanda-${weekStart}`);
    const amount = Long.fromNumber(rupees * 100);
    return [
      {
        week: {
          _id: weekId,
          masjid_id: masjidId,
          week_start: weekStart,
          amount_paise: amount,
          item_id: itemId,
          visible: true,
          masjid_visible: true,
          created_by: DEMO_ADMIN,
          created_at: entered,
          updated_at: entered,
        },
        item: {
          _id: itemId,
          public_id: `demoDc${weekStart.slice(2).replaceAll('-', '')}`, // 12 characters
          masjid_id: masjidId,
          type: 'chanda_update',
          status: 'published',
          audience: 'everyone',
          is_important: false,
          notify: false,
          masjid_visible: true,
          chanda: { chanda_week_id: weekId, week_start: weekStart, amount_paise: amount, visible: true },
          published_at: entered,
          published_version: Long.fromNumber(1),
          created_by: DEMO_ADMIN,
          created_at: entered,
          updated_at: entered,
        },
      },
    ];
  });

  const owned = {
    masjid_id: masjidId,
    status: 'active',
    masjid_visible: true,
    created_by: DEMO_ADMIN,
    created_at: now,
    updated_at: now,
  };
  const ruqyah = library.ruqyah.slice(0, 3).map((id, sort) => ({
    _id: seedId(`ruqyah-demo-${String(sort)}`),
    ...owned,
    category: sort === 0 ? 'shifa' : sort === 1 ? 'protection' : 'general',
    source: 'library',
    library_id: id,
    sort,
  }));
  const contacts = [
    {
      _id: seedId('contact-demo-0'),
      ...owned,
      name: 'Maulana Abdul Hakeem',
      role: 'Imam',
      topics: 'Salah, nikah, family questions',
      whatsapp: '+910000000011',
      audience: 'brothers',
      consent_confirmed: true,
      sort: 0,
    },
    {
      _id: seedId('contact-demo-1'),
      ...owned,
      name: 'Sister Ayesha',
      role: 'Sisters’ halaqa',
      topics: 'Questions from sisters',
      whatsapp: '+910000000012',
      audience: 'sisters',
      consent_confirmed: true,
      sort: 1,
    },
  ];
  const effective = at(24 * 45);
  const payments = [
    {
      _id: PAYMENT_ID,
      masjid_id: masjidId,
      vpa: 'masjidenoor.demo@okexample',
      payee_name: 'Masjid-e-Noor Committee',
      status: 'active',
      open: false,
      requested_by: DEMO_ADMIN,
      reviewed_by: DEMO_ADMIN,
      reviewed_at: new Date(effective.getTime() - 24 * 3_600_000),
      effective_at: effective,
      masjid_visible: true,
      created_at: new Date(effective.getTime() - 48 * 3_600_000),
      updated_at: effective,
    },
  ];
  const needy = [
    {
      name: 'A. Begum',
      category: 'widow',
      reason: 'Monthly rations for a widow and her two children.',
      cap: 6_000,
      received: 3_500,
      zakat: true,
    },
    {
      name: 'R. Khan',
      category: 'student',
      reason: 'College fees for the second year of a B.Com course.',
      cap: 18_000,
      received: 9_000,
      zakat: true,
    },
    {
      name: 'S. Ali',
      category: 'illness',
      reason: 'Medicines after a heart operation.',
      cap: 25_000,
      received: 4_000,
      zakat: false,
    },
  ] as const;
  const beneficiaries = needy.map((person, index) => {
    const cap = person.cap * 100;
    const received = person.received * 100;
    const added = at(24 * (index + 3));
    return {
      _id: seedId(`needy-demo-${String(index)}`),
      public_id: `demoNd${String(index).padStart(6, '0')}`, // 12 characters
      masjid_id: masjidId,
      display_name: person.name,
      category: person.category,
      reason: person.reason,
      reason_locale: 'en',
      vpa: `demoneedy${String(index + 1)}@okexample`,
      payee_name: person.name,
      cap_paise: Long.fromNumber(cap),
      received_paise: Long.fromNumber(received),
      ...(received > 0 ? { received_updated_at: at(10 + index) } : {}),
      funded_permille: Math.min(1000, Math.floor((received * 1000) / cap)),
      zakat_eligible: person.zakat,
      consent_confirmed: true,
      status: 'active',
      masjid_visible: true,
      created_by: DEMO_ADMIN,
      created_at: added,
      updated_at: added,
    };
  });

  return {
    masjids,
    masjidStats: [{ _id: masjidId, followers: 0, ameens_7d: 0, updated_at: now }],
    timings,
    specialTimings,
    library: [],
    templates: [],
    items: [...items, ...chanda.map((entry) => entry.item)],
    ruqyah,
    contacts,
    payments,
    chandaWeeks: chanda.map((entry) => entry.week),
    beneficiaries,
  };
}

/**
 * Finds the verified library entries the demo quotes: hadith and ayat by reference order (Al-Fatiha / Ayat al-Kursi
 * first when verified), the first verified illness and inteqal duas, up to 5 dhikr, and duas tagged `ruqyah`.
 */
export async function findDemoLibrary(handle: DbHandle, scope: Scope): Promise<DemoLibrary> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const library = (await handle.db()).collection('content_library');
  const ids = async (filter: Document, limit: number, sort: Document = { reference: 1 }) =>
    (await library.find({ status: 'verified', ...filter }, { projection: { _id: 1 }, sort, limit }).toArray())
      .map((doc): unknown => doc['_id'])
      .filter((id): id is UUID => id instanceof UUID);
  const preferred = await ids({ kind: 'ayah', reference: { $in: ['Quran 2:255', 'Quran 1:1'] } }, 2);
  const otherAyat = await ids({ kind: 'ayah', reference: { $regex: '^Quran 67:' } }, 2);
  const [illnessDua] = await ids({ kind: 'dua', dua_category: 'illness' }, 1);
  const [inteqalDua] = await ids({ kind: 'dua', dua_category: 'inteqal' }, 1);
  return {
    hadith: await ids({ kind: 'hadith' }, 3),
    ayah: [...preferred, ...otherAyat].slice(0, 2),
    illnessDua: illnessDua ?? null,
    inteqalDua: inteqalDua ?? null,
    dhikr: await ids({ kind: 'dhikr' }, 5),
    ruqyah: await ids({ kind: 'dua', tags: 'ruqyah' }, 3),
  };
}

/**
 * Writes (or refreshes) the demo masjid as the system. Idempotent: the same documents by id; the masjid's version moves
 * on so caches refetch.
 *
 * @returns how many documents were written.
 * @throws StateError FORBIDDEN unless the system scope.
 */
export async function writeDemoSeed(
  handle: DbHandle,
  scope: Scope,
  input: {
    readonly now: Date;
    readonly today: string;
    readonly photo?: DemoPhoto | undefined;
    readonly booksCover?: DemoPhoto | undefined;
    readonly bayanThumbs?: DemoBayanThumbs | undefined;
  },
): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const library = await findDemoLibrary(handle, scope);
  const seed = buildDemoSeed({ ...input, library });
  const exists = await (
    await handle.db()
  )
    .collection<{ _id: UUID }>('masjids')
    .countDocuments({ _id: DEMO_MASJID_ID }, { limit: 1 });
  // A refresh keeps the admin counter: the Super Admin may have added real demo admins since (02 §5 "Admin limit").
  const masjids = exists > 0 ? seed.masjids.map(({ admin_count: _kept, ...rest }) => rest) : seed.masjids;
  return writeDevSeed(handle, scope, { ...seed, masjids });
}
