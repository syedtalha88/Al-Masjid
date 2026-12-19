// `@mc/db/seed` — the dev / staging seed (PHASE_02 T2.2): 3 fake masjids (Hyderabad, Delhi, Chennai) with timings,
// Jumu'ah, a special Eid date, Ramadan mode on one masjid, 13 placeholder library entries (3 `dhikr`: the alpha
// masjid's adhkar set), 8 notice templates, 30 published items (+ Delta: campaigns, weekly chanda and four needy people) and two Ruqyah entries (alpha: a library dua and a
// masjid-entered text) and two Ilm contacts on alpha (brothers, sisters — fake numbers). RELIGIOUS CONTENT POLICY (CLAUDE.md §2.3, 10 §5):
// library entries use the fixture placeholders verbatim — no Quran, hadith or dua text, translation or reference
// anywhere. Names are obviously fake.
// Pure document builders plus one writer; scripts/jobs call the writer with `systemScope()` (only they may build one).
import { createHash } from 'node:crypto';

import { recentChandaWeeks } from '@mc/domain/chanda';
import { librarySearchText } from '@mc/domain/search';
import { rgbaToThumbHash } from '@mc/domain/thumbhash';
import { STARTER_TEMPLATES } from '@mc/i18n/templates';
import { type Document, Long, UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';

// --- deterministic ids (re-seeding replaces the same documents) ---------------------------------------------------

/** A stable UUID v4 for a seed name (version/variant bits set, so the API's UUID v4 parser accepts it). */
export function seedId(name: string): UUID {
  const bytes = createHash('sha256').update(`mc-seed:${name}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return new UUID(Buffer.from(bytes));
}

/** 10 §5 fixture placeholders — verbatim. */
export const PLACEHOLDER = {
  arabic: 'نص تجريبي للعرض فقط',
  transliteration: 'Sample transliteration — DEV ONLY',
  translation: {
    en: 'Sample translation text for development. Not a real hadith.',
    hi: 'विकास के लिए नमूना अनुवाद। यह वास्तविक हदीस नहीं है।',
    ur: 'ترقی کے لیے نمونہ ترجمہ۔ یہ اصل حدیث نہیں ہے۔',
    te: 'అభివృద్ధి కోసం నమూనా అనువాదం. ఇది నిజమైన హదీస్ కాదు.',
  },
  sourceName: 'Development fixture',
  sourceLicense: 'N/A — not for production',
} as const;

/** The seed masjids' follow codes (Crockford Base32, canonical) — e2e journeys and the owner guide use them. */
export const SEED_FOLLOW_CODES = { alpha: 'TESTA001', beta: 'TESTB002', gamma: 'TESTC003', delta: 'TESTD004' } as const;
export type SeedMasjidKey = keyof typeof SEED_FOLLOW_CODES;

const SEED_ADMIN = seedId('admin');
const IMPORT_BATCH = seedId('library-batch');

// --- calendar helpers (UTC arithmetic on "YYYY-MM-DD") -----------------------------------------------------------

const shiftDate = (date: string, days: number): string => {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

// --- masjids ---------------------------------------------------------------------------------------------------------

interface SeedMasjid {
  readonly key: SeedMasjidKey;
  readonly name: string;
  readonly nameI18n: { readonly hi: string; readonly ur: string; readonly te: string };
  readonly area: string;
  readonly city: string;
  readonly state: string;
  readonly address: string;
  readonly lat: number;
  readonly lng: number;
}

/**
 * Seed "photos" are generated sky gradients (top colour → bottom colour, RGB) — never real masjid photos (T2.2). No
 * file exists: a two-colour gradient is reproduced almost exactly by its ThumbHash, so the app paints the placeholder
 * for `seed/` keys and requests nothing (DECISIONS #91). Real keys load from the media origin (Phase 3).
 */
export const SEED_PHOTO_GRADIENTS: Readonly<Record<SeedMasjidKey, readonly [readonly number[], readonly number[]]>> = {
  alpha: [
    [43, 58, 103],
    [244, 162, 89],
  ],
  beta: [
    [27, 67, 50],
    [233, 196, 106],
  ],
  gamma: [
    [61, 52, 139],
    [242, 132, 130],
  ],
  delta: [
    [22, 78, 99],
    [244, 211, 94],
  ],
};

/** RGBA pixels of a seed gradient (`w` × `h`, top to bottom). */
export function seedGradientRgba(key: SeedMasjidKey, w: number, h: number): Uint8Array {
  const [top, bottom] = SEED_PHOTO_GRADIENTS[key];
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const t = h === 1 ? 0 : y / (h - 1);
    for (let x = 0; x < w; x += 1) {
      const offset = (y * w + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const from = top[channel] ?? 0;
        const to = bottom[channel] ?? 0;
        rgba[offset + channel] = Math.round(from + (to - from) * t);
      }
      rgba[offset + 3] = 255;
    }
  }
  return rgba;
}

/** Media key and ThumbHash of a seed masjid's photo (16:10, like the Masjid Detail hero). */
export function seedPhoto(key: SeedMasjidKey): { key: string; thumbhash: string } {
  const hash = rgbaToThumbHash(80, 50, seedGradientRgba(key, 80, 50));
  return { key: `seed/masjid-${key}`, thumbhash: Buffer.from(hash).toString('base64') };
}

const MASJIDS: readonly SeedMasjid[] = [
  {
    key: 'alpha',
    name: 'Test Masjid Alpha',
    nameI18n: { hi: 'टेस्ट मस्जिद अल्फ़ा', ur: 'ٹیسٹ مسجد الفا', te: 'టెస్ట్ మస్జిద్ ఆల్ఫా' },
    area: 'Banjara Hills',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Road No. 1 (test address), Banjara Hills, Hyderabad, Telangana',
    lat: 17.4126,
    lng: 78.4482,
  },
  {
    key: 'beta',
    name: 'Test Masjid Beta',
    nameI18n: { hi: 'टेस्ट मस्जिद बीटा', ur: 'ٹیسٹ مسجد بیٹا', te: 'టెస్ట్ మస్జిద్ బీటా' },
    area: 'Daryaganj',
    city: 'Delhi',
    state: 'Delhi',
    address: 'Test Lane (test address), Daryaganj, New Delhi, Delhi',
    lat: 28.6448,
    lng: 77.2423,
  },
  {
    key: 'gamma',
    name: 'Test Masjid Gamma',
    nameI18n: { hi: 'टेस्ट मस्जिद गामा', ur: 'ٹیسٹ مسجد گاما', te: 'టెస్ట్ మస్జిద్ గామా' },
    area: 'Triplicane',
    city: 'Chennai',
    state: 'Tamil Nadu',
    address: 'Test Street (test address), Triplicane, Chennai, Tamil Nadu',
    lat: 13.0588,
    lng: 80.2756,
  },
  // Donations (PHASE_05 T5.4): active UPI details and campaigns in every state. No other e2e spec follows it, so the
  // earlier screens' baselines stay as they are.
  {
    key: 'delta',
    name: 'Test Masjid Delta',
    nameI18n: { hi: 'टेस्ट मस्जिद डेल्टा', ur: 'ٹیسٹ مسجد ڈیلٹا', te: 'టెస్ట్ మస్జిద్ డెల్టా' },
    area: 'Mohammed Ali Road',
    city: 'Mumbai',
    state: 'Maharashtra',
    address: 'Test Road (test address), Mohammed Ali Road, Mumbai, Maharashtra',
    lat: 18.9535,
    lng: 72.8336,
  },
];

type Prayer = 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
type Jamaat = { jamaat_mode: 'fixed'; jamaat_time: string } | { jamaat_mode: 'offset'; jamaat_offset_min: number };
const auto = (jamaat: Jamaat, adjust = 0) => ({ adhan_mode: 'auto', adhan_adjust_min: adjust, ...jamaat });
const fixed = (time: string): Jamaat => ({ jamaat_mode: 'fixed', jamaat_time: time });
const offset = (minutes: number): Jamaat => ({ jamaat_mode: 'offset', jamaat_offset_min: minutes });

// Fixed jamaats are later than the latest calculated adhan of the year at that place (validated rule jamaat ≥ adhan).
const TIMINGS: Readonly<Record<SeedMasjidKey, { prayers: Record<Prayer, Document>; jumuah: Document[] }>> = {
  alpha: {
    prayers: {
      fajr: auto(offset(20)),
      dhuhr: auto(fixed('13:30')),
      asr: auto(offset(15)),
      maghrib: auto(offset(5)),
      isha: auto(fixed('20:30')),
    },
    jumuah: [
      { seq: 1, khutbah_time: '13:15', jamaat_time: '13:30' },
      { seq: 2, jamaat_time: '14:30' },
    ],
  },
  beta: {
    prayers: {
      fajr: auto(offset(30)),
      dhuhr: auto(fixed('13:45')),
      asr: auto(offset(15), 2),
      maghrib: auto(offset(3)),
      isha: { adhan_mode: 'manual', adhan_time: '21:00', adhan_adjust_min: 0, ...fixed('21:15') },
    },
    jumuah: [{ seq: 1, khutbah_time: '13:30', jamaat_time: '13:45' }],
  },
  gamma: {
    prayers: {
      fajr: auto(offset(15)),
      dhuhr: auto(offset(20)),
      asr: auto(offset(10)),
      maghrib: auto(offset(5)),
      isha: auto(offset(20)),
    },
    jumuah: [
      { seq: 1, jamaat_time: '13:15' },
      { seq: 2, jamaat_time: '14:15' },
    ],
  },
  delta: {
    prayers: {
      fajr: auto(offset(20)),
      dhuhr: auto(offset(15)),
      asr: auto(offset(15)),
      maghrib: auto(offset(5)),
      isha: auto(offset(15)),
    },
    jumuah: [{ seq: 1, khutbah_time: '13:30', jamaat_time: '13:45' }],
  },
};

// --- library (placeholders only) ---------------------------------------------------------------------------------

const LIBRARY: readonly {
  kind: 'hadith' | 'ayah' | 'dua' | 'dhikr';
  dua?: 'illness' | 'inteqal' | 'other';
  repeat?: number;
  tags: string[];
}[] = [
  { kind: 'hadith', tags: ['sample'] },
  { kind: 'hadith', tags: ['sample'] },
  { kind: 'hadith', tags: ['sample'] },
  { kind: 'hadith', tags: ['sample'] },
  { kind: 'ayah', tags: ['sample'] },
  { kind: 'ayah', tags: ['sample'] },
  { kind: 'ayah', tags: ['sample'] },
  { kind: 'dua', dua: 'illness', tags: ['shifa', 'illness'] },
  { kind: 'dua', dua: 'inteqal', tags: ['maghfirah', 'inteqal'] },
  { kind: 'dua', dua: 'other', tags: ['sample'] },
  // "Adhkar after salah" (T3.14): the alpha masjid's set.
  { kind: 'dhikr', repeat: 33, tags: ['sample'] },
  { kind: 'dhikr', repeat: 33, tags: ['sample'] },
  { kind: 'dhikr', repeat: 1, tags: ['sample'] },
];
/** The `dhikr` placeholders, in the alpha masjid's order. */
const DHIKR_SEED = [10, 11, 12] as const;
const libraryId = (index: number) => seedId(`library-${String(index)}`);

// --- notice templates ---------------------------------------------------------------------------------------------

/**
 * The starter templates (`@mc/i18n/templates`, 00 §4.3) — active on dev and staging so every flow can be tried; on a new
 * production database they arrive as `draft` (migration 0011) until the Super Admin has reviewed every language.
 */
export const SEED_TEMPLATES = STARTER_TEMPLATES;

// --- items -----------------------------------------------------------------------------------------------------------

type ItemSpec =
  | {
      kind: 'free';
      category: 'general' | 'event' | 'facilities' | 'timing';
      title: string;
      body: string;
      locale?: 'en' | 'hi' | 'ur' | 'te';
      important?: boolean;
      audience?: 'everyone' | 'brothers' | 'sisters';
      eventInDays?: number;
      /** A generated gradient "photo" (like the masjid photos — no file; the app paints its ThumbHash). */
      image?: SeedMasjidKey;
    }
  | { kind: 'template'; template: string; params: Document }
  | { kind: 'daily'; library: number; daily: 'hadith' | 'ayah'; note?: string }
  | {
      kind: 'dua';
      library: number;
      category: 'illness' | 'inteqal' | 'other';
      message: string;
      person?: string;
      /** Janaza 5 hours after the request was published. */
      janaza?: { place: string };
      /** Archived by the 30-day rule (07 A9 "Older"). */
      archived?: boolean;
    }
  | {
      kind: 'campaign';
      title: string;
      body: string;
      purpose: 'renovation' | 'repair' | 'utilities' | 'welfare' | 'other';
      targetRupees: number;
      receivedRupees: number;
      /** When the masjid last reported the amount (none: never). */
      receivedHoursAgo?: number;
      /** Calendar days from today (negative = in the past). */
      startsInDays: number;
      endsInDays?: number;
      status: 'active' | 'completed' | 'closed';
    }
  | {
      /** A bayan (PHASE_06): a made-up YouTube id; the thumbnail is the masjid's gradient "photo" (ThumbHash only). */
      kind: 'video';
      title: string;
      youtubeId: string;
      speaker?: string;
      body?: string;
      audience: 'everyone' | 'brothers' | 'sisters';
      startS?: number;
    };

/**
 * 31 items, 10 per masjid + one archived dua request (Gamma), Delta's 5 donation campaigns and 2 bayans; `hoursAgo` spreads them
 * over the last weeks.
 */
const ITEMS: Readonly<Record<SeedMasjidKey, readonly (ItemSpec & { hoursAgo: number })[]>> = {
  alpha: [
    {
      hoursAgo: 2,
      kind: 'template',
      template: 'no_water_time_range',
      params: { hours: { start: '10:00', end: '14:00' } },
    },
    {
      hoursAgo: 5,
      kind: 'dua',
      library: 7,
      category: 'illness',
      message: 'Please remember Test Person A in your duas. He is unwell and in hospital.',
      person: 'Test Person A',
    },
    { hoursAgo: 20, kind: 'daily', library: 0, daily: 'hadith', note: 'Sample note from the masjid — dev only.' },
    {
      hoursAgo: 30,
      kind: 'free',
      category: 'event',
      title: 'Children’s weekend class',
      body: 'A weekend class for children starts this Saturday after Asr. Parents are requested to register at the office.',
      eventInDays: 2,
      image: 'alpha',
    },
    {
      hoursAgo: 52,
      kind: 'template',
      template: 'bayan_event',
      params: { date: 'IN_3_DAYS', time: '20:45', speaker: 'Test Speaker' },
    },
    { hoursAgo: 75, kind: 'daily', library: 4, daily: 'ayah' },
    {
      hoursAgo: 100,
      kind: 'free',
      category: 'general',
      title: 'Sisters’ section open on Fridays',
      body: 'The sisters’ prayer area is open for Jumu’ah. Please use the side entrance.',
      audience: 'sisters',
    },
    {
      hoursAgo: 130,
      kind: 'dua',
      library: 8,
      category: 'inteqal',
      message: 'Please make dua for the maghfirah of a brother from our community who passed away.',
      janaza: { place: 'Test Masjid Alpha' },
    },
    {
      hoursAgo: 200,
      kind: 'free',
      category: 'facilities',
      title: 'Parking area temporarily closed',
      body: 'The parking area will be closed for repair work. Please park on the main road.',
    },
    { hoursAgo: 400, kind: 'daily', library: 1, daily: 'hadith' },
  ],
  beta: [
    {
      hoursAgo: 3,
      kind: 'template',
      template: 'jamaat_time_changed',
      params: { prayer: 'isha', time: '21:15', from: 'TODAY' },
    },
    { hoursAgo: 9, kind: 'daily', library: 2, daily: 'hadith' },
    {
      hoursAgo: 26,
      kind: 'free',
      category: 'general',
      title: 'Iftar arrangement',
      body: 'Iftar will be served in the courtyard every day of Ramadan. Volunteers can contact the office.',
      important: true,
    },
    {
      hoursAgo: 48,
      kind: 'dua',
      library: 9,
      category: 'other',
      message: 'Please make dua for students appearing in their exams this month.',
    },
    {
      hoursAgo: 70,
      kind: 'template',
      template: 'electricity_cut_time_range',
      params: { hours: { start: '09:00', end: '12:00' } },
    },
    {
      hoursAgo: 96,
      kind: 'free',
      category: 'general',
      title: 'मस्जिद में नया वुज़ू खाना',
      body: 'नया वुज़ू खाना अगले हफ़्ते से खुल जाएगा। (टेस्ट संदेश)',
      locale: 'hi',
    },
    { hoursAgo: 150, kind: 'daily', library: 5, daily: 'ayah', note: 'Sample note — dev only.' },
    { hoursAgo: 190, kind: 'template', template: 'cleanliness_drive', params: { date: 'IN_5_DAYS', time: '07:30' } },
    {
      hoursAgo: 260,
      kind: 'free',
      category: 'event',
      title: 'Brothers’ volunteer meeting',
      body: 'A short meeting for brothers who want to help with Ramadan arrangements, after Isha.',
      audience: 'brothers',
    },
    { hoursAgo: 470, kind: 'daily', library: 3, daily: 'hadith' },
  ],
  gamma: [
    { hoursAgo: 1, kind: 'template', template: 'eid_salah_timing', params: { date: 'IN_2_DAYS', time: '07:00' } },
    {
      hoursAgo: 12,
      kind: 'dua',
      library: 7,
      category: 'illness',
      message: 'Please make dua for the quick recovery of an elder of our community.',
    },
    { hoursAgo: 24, kind: 'template', template: 'jumuah_timing', params: { time: '13:15' } },
    { hoursAgo: 40, kind: 'daily', library: 6, daily: 'ayah' },
    {
      hoursAgo: 60,
      kind: 'free',
      category: 'facilities',
      title: 'مسجد میں نئے پنکھے',
      body: 'مسجد میں نئے پنکھے لگا دیے گئے ہیں۔ (ٹیسٹ پیغام)',
      locale: 'ur',
    },
    {
      hoursAgo: 90,
      kind: 'template',
      template: 'parking_closed_date_range',
      params: { days: { start: 'TODAY', end: 'IN_5_DAYS' } },
    },
    {
      hoursAgo: 120,
      kind: 'free',
      category: 'general',
      title: 'మస్జిద్ కార్యాలయ సమయాలు',
      body: 'మస్జిద్ కార్యాలయం ఉదయం 10 నుండి సాయంత్రం 6 వరకు తెరిచి ఉంటుంది. (పరీక్ష సందేశం)',
      locale: 'te',
    },
    {
      hoursAgo: 170,
      kind: 'dua',
      library: 8,
      category: 'inteqal',
      message: 'Please make dua for Test Person B who passed away yesterday.',
      person: 'Test Person B',
      janaza: { place: 'Test Masjid Gamma' },
    },
    { hoursAgo: 300, kind: 'daily', library: 0, daily: 'hadith' },
    {
      hoursAgo: 480,
      kind: 'free',
      category: 'general',
      title: 'Thank you for your support',
      body: 'JazakAllah Khair to everyone who helped with the masjid cleaning last week.',
    },
    {
      hoursAgo: 800,
      kind: 'dua',
      library: 7,
      category: 'illness',
      message: 'Please continue to remember the sick of our community in your duas.',
      archived: true,
    },
  ],
  // Donation campaigns (07 A10): two active (one without an end date), one completed above its goal, one closed 10 days
  // ago (still listed) and one closed 40 days ago (no longer listed — 00 §4.3). Fake data: never donate to it.
  delta: [
    {
      hoursAgo: 72,
      kind: 'campaign',
      title: 'Test Masjid Renovation Fund',
      body: 'Sample campaign description for development — roof, lights and wudu area. Fake data: do not donate.',
      purpose: 'renovation',
      targetRupees: 100_000,
      receivedRupees: 72_000,
      receivedHoursAgo: 20,
      startsInDays: -3,
      endsInDays: 21,
      status: 'active',
    },
    {
      hoursAgo: 30,
      kind: 'campaign',
      title: 'Test electricity bills',
      body: 'Sample description for development. Fake data: do not donate.',
      purpose: 'utilities',
      targetRupees: 50_000,
      receivedRupees: 12_500,
      receivedHoursAgo: 6,
      startsInDays: -1,
      status: 'active',
    },
    {
      hoursAgo: 24 * 12,
      kind: 'campaign',
      title: 'Test roof repair',
      body: 'Sample description for development. Fake data: do not donate.',
      purpose: 'repair',
      targetRupees: 25_000,
      receivedRupees: 31_000,
      receivedHoursAgo: 24 * 2,
      startsInDays: -12,
      endsInDays: 10,
      status: 'completed',
    },
    {
      hoursAgo: 24 * 40,
      kind: 'campaign',
      title: 'Test winter blankets',
      body: 'Sample description for development. Fake data: do not donate.',
      purpose: 'welfare',
      targetRupees: 60_000,
      receivedRupees: 40_000,
      receivedHoursAgo: 24 * 11,
      startsInDays: -40,
      endsInDays: -10,
      status: 'closed',
    },
    {
      hoursAgo: 24 * 70,
      kind: 'campaign',
      title: 'Test old drive',
      body: 'Sample description for development. Fake data: do not donate.',
      purpose: 'other',
      targetRupees: 10_000,
      receivedRupees: 10_000,
      startsInDays: -70,
      endsInDays: -40,
      status: 'closed',
    },
    // Bayans (07 A12, PHASE_06): one for everyone, one for sisters only (never shown to a brothers device). Made-up ids.
    {
      hoursAgo: 8,
      kind: 'video',
      title: 'Test bayan for everyone',
      youtubeId: 'TestBayan01',
      speaker: 'Test Speaker',
      body: 'Sample description for development. Not a real bayan.',
      audience: 'everyone',
    },
    {
      hoursAgo: 4,
      kind: 'video',
      title: 'Test bayan for sisters',
      youtubeId: 'TestBayan02',
      speaker: 'Test Speaker',
      audience: 'sisters',
      startS: 90,
    },
  ],
};

/**
 * Delta's weekly chanda (07 A11, PHASE_05 T5.6): the masjid shows its chanda; totals in rupees for the last 7 weeks,
 * newest first — `null` is a week nobody entered (the chart draws a flat stub). Fake figures.
 */
const SEED_CHANDA: readonly ({ rupees: number; note?: string } | null)[] = [
  { rupees: 18_500, note: 'Sample chanda note — DEV ONLY' },
  { rupees: 16_200 },
  { rupees: 21_000 },
  null,
  { rupees: 14_750 },
  { rupees: 19_300 },
  { rupees: 17_800 },
];
/** Weeks start on Friday (02 masjids.chanda_week_start default). */
const SEED_CHANDA_WEEK_START = 5;
/** Hours before the seed time at which the newest week's total was entered (each older week: 7 days earlier). */
const SEED_CHANDA_ENTERED_HOURS_AGO = 3;

/** The delta masjid's live UPI details — the 10 §5 fixture VPA (an invalid bank handle on purpose). */
const SEED_PAYMENT = {
  id: seedId('payment-delta'),
  vpa: 'testmasjid@okexample',
  payeeName: 'Test Masjid Delta Committee',
  /** Changed 10 days ago: the QR sheet shows "Payment details changed on …" (07 A10). */
  effectiveDaysAgo: 10,
} as const;

/**
 * Delta's needy people (07 A23, PHASE_05 T5.8): fake people with the 10 §5 fixture bank handle (invalid on purpose —
 * no payment can reach anyone). Different funded shares, so "least-funded first" shows; two carry the zakat tag.
 */
const SEED_NEEDY: readonly {
  readonly name: string;
  readonly category: 'widow' | 'illness' | 'student' | 'elderly';
  readonly capRupees: number;
  readonly receivedRupees: number;
  readonly zakat: boolean;
}[] = [
  { name: 'Test A.', category: 'widow', capRupees: 3_000, receivedRupees: 1_200, zakat: true },
  { name: 'Test B.', category: 'illness', capRupees: 25_000, receivedRupees: 0, zakat: false },
  { name: 'T. C.', category: 'student', capRupees: 8_000, receivedRupees: 6_000, zakat: true },
  { name: 'Test D.', category: 'elderly', capRupees: 5_000, receivedRupees: 2_500, zakat: false },
];

/** `public_id` of the n-th item of a seed masjid (12 URL-safe characters). */
export const seedPublicId = (masjid: SeedMasjidKey, index: number): string =>
  `seed${masjid.slice(0, 1).toUpperCase()}${String(index).padStart(7, '0')}`;

// --- the seed ----------------------------------------------------------------------------------------------------------

export interface DevSeed {
  readonly masjids: readonly Document[];
  readonly masjidStats: readonly Document[];
  readonly timings: readonly Document[];
  readonly specialTimings: readonly Document[];
  readonly library: readonly Document[];
  readonly templates: readonly Document[];
  readonly items: readonly Document[];
  readonly ruqyah: readonly Document[];
  readonly contacts: readonly Document[];
  readonly payments: readonly Document[];
  readonly chandaWeeks: readonly Document[];
  readonly beneficiaries: readonly Document[];
}

const replaceDate = (value: unknown, today: string): unknown => {
  if (value === 'TODAY') return today;
  const match = typeof value === 'string' ? /^IN_(\d+)_DAYS$/.exec(value) : null;
  if (match) return shiftDate(today, Number(match[1]));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, replaceDate(inner, today)]));
  }
  return value;
};

/**
 * Builds the seed documents (valid against the 02 validators) relative to `now`.
 *
 * @param input.now - the moment the seed is written; item times and the Ramadan/Eid dates follow it.
 * @param input.today - IST calendar date of `now` ("YYYY-MM-DD").
 */
export function buildDevSeed(input: { readonly now: Date; readonly today: string }): DevSeed {
  const { now, today } = input;
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000);
  const masjidId = (key: SeedMasjidKey) => seedId(`masjid-${key}`);
  const masjids = MASJIDS.map((masjid) => ({
    _id: masjidId(masjid.key),
    follow_code: SEED_FOLLOW_CODES[masjid.key],
    name: masjid.name,
    name_i18n: masjid.nameI18n,
    area: masjid.area,
    city: masjid.city,
    state: masjid.state,
    address: masjid.address,
    lat: masjid.lat,
    lng: masjid.lng,
    photo_key: seedPhoto(masjid.key).key,
    photo_thumbhash: seedPhoto(masjid.key).thumbhash,
    status: 'active',
    verified_at: at(24 * 30),
    calc_method: 'karachi',
    asr_madhab: 'hanafi',
    ...(masjid.key === 'gamma' ? { hijri_offset: -1 } : {}),
    show_chanda: masjid.key === 'delta',
    chanda_week_start: SEED_CHANDA_WEEK_START,
    // Ramadan mode on for the Delhi masjid (Home's Ramadan card; dev data only).
    ...(masjid.key === 'beta' ? { ramadan_start: shiftDate(today, -5), ramadan_end: shiftDate(today, 24) } : {}),
    sehri_precaution_min: masjid.key === 'beta' ? 5 : 0,
    iftar_precaution_min: masjid.key === 'beta' ? 2 : 0,
    push_daily_quota: 8,
    ...(masjid.key === 'alpha' ? { adhkar: { enabled: true, library_ids: DHIKR_SEED.map(libraryId) } } : {}),
    content_version: Long.fromNumber(1),
    admin_count: 0,
    created_at: at(24 * 40),
    updated_at: now,
  }));
  const timings = MASJIDS.map((masjid) => ({
    _id: masjidId(masjid.key),
    prayers: TIMINGS[masjid.key].prayers,
    jumuah: TIMINGS[masjid.key].jumuah,
    masjid_visible: true,
    rev: 1,
    updated_by: SEED_ADMIN,
    updated_at: now,
  }));
  const special = (
    key: SeedMasjidKey,
    type: string,
    days: number,
    times: Document[],
    label?: string,
    note?: string,
  ) => ({
    _id: seedId(`special-${key}-${type}-${String(days)}`),
    masjid_id: masjidId(key),
    type,
    date: shiftDate(today, days),
    ...(label ? { label } : {}),
    times,
    ...(note ? { note } : {}),
    masjid_visible: true,
    created_by: SEED_ADMIN,
    created_at: now,
    updated_at: now,
  });
  const specialTimings = [
    // Eid within the next 3 days → Home's Eid card (00 §4.2).
    special(
      'gamma',
      'eid_ul_fitr',
      2,
      [
        { time: '07:00', label: '1st Jamaat' },
        { time: '08:30', label: '2nd Jamaat' },
      ],
      undefined,
      'Please bring your own prayer mat.',
    ),
    special('beta', 'taraweeh', 0, [{ time: '21:30' }], 'Taraweeh'),
    special('alpha', 'other', 10, [{ time: '20:45' }], 'Annual gathering'),
  ];
  const library = LIBRARY.map((entry, index) => ({
    _id: libraryId(index),
    kind: entry.kind,
    arabic: PLACEHOLDER.arabic,
    transliteration: { en: PLACEHOLDER.transliteration },
    translation: { ...PLACEHOLDER.translation },
    reference: `DEV-SAMPLE-${String(index + 1).padStart(3, '0')}`,
    source_name: PLACEHOLDER.sourceName,
    source_license: PLACEHOLDER.sourceLicense,
    tags: entry.tags,
    ...(entry.dua ? { dua_category: entry.dua } : {}),
    ...(entry.repeat === undefined ? {} : { repeat: entry.repeat, occasions: ['after_salah'] }),
    verified_by: 'Development fixture',
    verified_at: now,
    status: 'verified',
    import_batch_id: IMPORT_BATCH,
    search_text: librarySearchText({
      arabic: PLACEHOLDER.arabic,
      transliteration: { en: PLACEHOLDER.transliteration },
      translation: PLACEHOLDER.translation,
      reference: `DEV-SAMPLE-${String(index + 1).padStart(3, '0')}`,
      tags: entry.tags,
    }),
    created_at: now,
    updated_at: now,
  }));
  const templates = SEED_TEMPLATES.map((template) => ({
    _id: template.key,
    category: template.category,
    icon: template.icon,
    is_important_default: template.important,
    title: { ...template.title },
    body: { ...template.body },
    params: template.params.map((param) => ({ ...param })),
    status: 'active',
    translation_reviewed: false,
    system: template.system,
    created_at: now,
    updated_at: now,
  }));
  const templateOf = new Map(SEED_TEMPLATES.map((template) => [template.key, template]));
  const items = MASJIDS.flatMap((masjid) =>
    ITEMS[masjid.key].map((spec, index) => {
      const published = at(spec.hoursAgo);
      const base = {
        _id: seedId(`item-${masjid.key}-${String(index)}`),
        public_id: seedPublicId(masjid.key, index),
        masjid_id: masjidId(masjid.key),
        status: 'published',
        notify: false,
        masjid_visible: true,
        published_at: published,
        published_version: Long.fromNumber(1),
        created_by: SEED_ADMIN,
        created_at: published,
        updated_at: published,
      };
      switch (spec.kind) {
        case 'free':
          return {
            ...base,
            type: 'announcement',
            audience: spec.audience ?? 'everyone',
            title: spec.title,
            body: spec.body,
            content_locale: spec.locale ?? 'en',
            is_important: spec.important ?? false,
            ...(spec.image
              ? { image_key: `seed/notice-${spec.image}`, image_thumbhash: seedPhoto(spec.image).thumbhash }
              : {}),
            announcement: {
              category: spec.category,
              ...(spec.eventInDays === undefined
                ? {}
                : { event_at: new Date(`${shiftDate(today, spec.eventInDays)}T11:30:00Z`) }),
            },
          };
        case 'template': {
          const template = templateOf.get(spec.template);
          if (!template) throw new Error(`seed: unknown template ${spec.template}`);
          return {
            ...base,
            type: template.category === 'timing' ? 'timing_update' : 'announcement',
            audience: 'everyone',
            template_key: template.key,
            template_params: replaceDate(spec.params, today),
            is_important: template.important,
            announcement: { category: template.category },
          };
        }
        case 'daily':
          return {
            ...base,
            type: 'daily_content',
            audience: 'everyone',
            is_important: false,
            daily: { library_id: libraryId(spec.library), kind: spec.daily, ...(spec.note ? { note: spec.note } : {}) },
          };
        case 'dua':
          return {
            ...base,
            type: 'dua_request',
            audience: 'everyone',
            body: spec.message,
            content_locale: 'en',
            is_important: spec.category === 'inteqal',
            dua: {
              category: spec.category,
              ...(spec.person ? { person_name: spec.person } : {}),
              name_private: spec.person === undefined,
              library_id: libraryId(spec.library),
              ...(spec.janaza ? { janaza_at: at(spec.hoursAgo - 5), janaza_place: spec.janaza.place } : {}),
              ...(spec.archived ? { archived_at: at(spec.hoursAgo - 30 * 24) } : {}),
            },
          };
        case 'campaign':
          return {
            ...base,
            type: 'campaign',
            audience: 'everyone',
            title: spec.title,
            body: spec.body,
            content_locale: 'en',
            is_important: false,
            campaign: {
              purpose: spec.purpose,
              target_paise: Long.fromNumber(spec.targetRupees * 100),
              received_paise: Long.fromNumber(spec.receivedRupees * 100),
              ...(spec.receivedHoursAgo === undefined
                ? {}
                : { received_updated_at: at(spec.receivedHoursAgo), received_updated_by: SEED_ADMIN }),
              starts_on: shiftDate(today, spec.startsInDays),
              ...(spec.endsInDays === undefined ? {} : { ends_on: shiftDate(today, spec.endsInDays) }),
              status: spec.status,
              payment_profile_id: SEED_PAYMENT.id,
            },
          };
        case 'video': {
          const thumb = seedPhoto(masjid.key);
          return {
            ...base,
            type: 'video',
            audience: spec.audience,
            title: spec.title,
            ...(spec.body ? { body: spec.body } : {}),
            content_locale: 'en',
            is_important: false,
            rights_confirmed: true,
            video: {
              youtube_id: spec.youtubeId,
              ...(spec.startS === undefined ? {} : { start_s: spec.startS }),
              ...(spec.speaker ? { speaker: spec.speaker } : {}),
              thumb_key: thumb.key,
              thumb_thumbhash: thumb.thumbhash,
            },
          };
        }
      }
    }),
  );
  const masjidStats = MASJIDS.map((masjid) => ({
    _id: masjidId(masjid.key),
    followers: 0,
    ameens_7d: 0,
    updated_at: now,
  }));
  // Ruqyah (T3.15): Test Masjid Alpha has a library dua under "Healing" and its own text under "Nazar".
  const ruqyahBase = {
    masjid_id: masjidId('alpha'),
    status: 'active',
    masjid_visible: true,
    created_by: SEED_ADMIN,
    created_at: now,
    updated_at: now,
  };
  const ruqyah = [
    {
      _id: seedId('ruqyah-alpha-0'),
      ...ruqyahBase,
      category: 'shifa',
      source: 'library',
      library_id: libraryId(7),
      sort: 0,
    },
    {
      _id: seedId('ruqyah-alpha-1'),
      ...ruqyahBase,
      category: 'nazar',
      source: 'text',
      title: 'Sample masjid entry — DEV ONLY',
      text: {
        arabic: PLACEHOLDER.arabic,
        translation: 'Sample text entered by the masjid for development. Not a real dua.',
        translation_locale: 'en',
        reference: 'DEV-MASJID-001',
      },
      instructions: 'Sample instruction from the masjid — dev only.',
      instructions_locale: 'en',
      sort: 1,
    },
  ];
  // Ilm contacts (T3.16): alpha lists one contact for brothers and one for sisters (fake numbers, dev only).
  const contacts = (['brothers', 'sisters'] as const).map((audience, sort) => ({
    _id: seedId(`contact-alpha-${String(sort)}`),
    ...ruqyahBase,
    name: `Test Contact ${audience === 'brothers' ? 'Brother' : 'Sister'}`,
    role: 'Sample role — DEV ONLY',
    topics: 'Sample topics',
    whatsapp: `+91000000000${String(sort + 1)}`,
    audience,
    consent_confirmed: true,
    sort,
  }));
  const effective = at(24 * SEED_PAYMENT.effectiveDaysAgo);
  const payments = [
    {
      _id: SEED_PAYMENT.id,
      masjid_id: masjidId('delta'),
      vpa: SEED_PAYMENT.vpa,
      payee_name: SEED_PAYMENT.payeeName,
      status: 'active',
      open: false,
      requested_by: SEED_ADMIN,
      reviewed_by: SEED_ADMIN,
      reviewed_at: new Date(effective.getTime() - 24 * 3_600_000),
      effective_at: effective,
      masjid_visible: true,
      created_at: new Date(effective.getTime() - 48 * 3_600_000),
      updated_at: effective,
    },
  ];
  // Weekly chanda (Delta): one week document and its `chanda_update` feed item per entered week. Ids follow the week's
  // date, so a re-seed in a later week adds the new week and keeps the older ones as history.
  const weekStarts = recentChandaWeeks(today, SEED_CHANDA_WEEK_START, SEED_CHANDA.length).reverse(); // newest first
  const chanda = SEED_CHANDA.flatMap((entry, index) => {
    const weekStart = weekStarts[index];
    if (!entry || weekStart === undefined) return [];
    const entered = at(SEED_CHANDA_ENTERED_HOURS_AGO + index * 7 * 24);
    const weekId = seedId(`chanda-delta-${weekStart}`);
    const itemId = seedId(`item-delta-chanda-${weekStart}`);
    const amount = Long.fromNumber(entry.rupees * 100);
    return [
      {
        week: {
          _id: weekId,
          masjid_id: masjidId('delta'),
          week_start: weekStart,
          amount_paise: amount,
          ...(entry.note ? { note: entry.note } : {}),
          item_id: itemId,
          visible: true,
          masjid_visible: true,
          created_by: SEED_ADMIN,
          created_at: entered,
          updated_at: entered,
        },
        item: {
          _id: itemId,
          public_id: `seedDc${weekStart.slice(2).replaceAll('-', '')}`, // "seedDc" + YYMMDD = 12 characters
          masjid_id: masjidId('delta'),
          type: 'chanda_update',
          status: 'published',
          audience: 'everyone',
          is_important: false,
          notify: false,
          masjid_visible: true,
          chanda: { chanda_week_id: weekId, week_start: weekStart, amount_paise: amount, visible: true },
          published_at: entered,
          published_version: Long.fromNumber(1),
          created_by: SEED_ADMIN,
          created_at: entered,
          updated_at: entered,
        },
      },
    ];
  });
  const beneficiaries = SEED_NEEDY.map((person, index) => {
    const received = person.receivedRupees * 100;
    const cap = person.capRupees * 100;
    const added = at(24 * (index + 2));
    return {
      _id: seedId(`needy-delta-${String(index)}`),
      public_id: `seedDn${String(index).padStart(6, '0')}`, // 12 characters
      masjid_id: masjidId('delta'),
      display_name: person.name,
      category: person.category,
      reason: 'Sample reason for help — DEV ONLY',
      reason_locale: 'en',
      vpa: `testperson${String(index + 1)}@okexample`,
      payee_name: `Test Person ${String(index + 1)}`,
      cap_paise: Long.fromNumber(cap),
      received_paise: Long.fromNumber(received),
      ...(received > 0 ? { received_updated_at: at(5 + index) } : {}),
      funded_permille: Math.min(1000, Math.floor((received * 1000) / cap)),
      zakat_eligible: person.zakat,
      consent_confirmed: true,
      status: 'active',
      masjid_visible: true,
      created_by: SEED_ADMIN,
      created_at: added,
      updated_at: added,
    };
  });
  return {
    masjids,
    masjidStats,
    timings,
    specialTimings,
    library,
    templates,
    items: [...items, ...chanda.map((entry) => entry.item)],
    ruqyah,
    contacts,
    payments,
    chandaWeeks: chanda.map((entry) => entry.week),
    beneficiaries,
  };
}

/** A seed document: string ids for templates, UUIDs elsewhere. */
type SeedDoc = Document & { _id: UUID | string };

/**
 * Writes the seed (replacing earlier seed documents by id, so it is idempotent) and bumps each seed masjid's version
 * so caches refetch. System scope only — `scripts/seed-dev.ts` and the staging seed job build it.
 *
 * @returns how many documents were written.
 * @throws StateError FORBIDDEN unless `scope` is the system scope.
 */
export async function writeDevSeed(handle: DbHandle, scope: Scope, seed: DevSeed): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  let written = 0;
  const idOf = (doc: Document): UUID | string => {
    const id: unknown = doc['_id'];
    if (id instanceof UUID || typeof id === 'string') return id;
    throw new Error('seed document without an id');
  };
  const put = async (name: string, docs: readonly Document[]) => {
    for (const doc of docs) {
      await db.collection<SeedDoc>(name).replaceOne({ _id: idOf(doc) }, doc, { upsert: true });
      written += 1;
    }
  };
  // Masjids keep their version history: replace everything else, then bump.
  for (const masjid of seed.masjids) {
    const { content_version: _ignored, ...rest } = masjid;
    await db
      .collection<SeedDoc>('masjids')
      .updateOne(
        { _id: idOf(masjid) },
        { $set: rest, $setOnInsert: { content_version: Long.fromNumber(1) } },
        { upsert: true },
      );
    await db
      .collection<SeedDoc>('masjids')
      .updateOne({ _id: idOf(masjid) }, { $inc: { content_version: Long.fromNumber(1) } });
    written += 1;
  }
  await put('masjid_timings', seed.timings);
  await put('special_timings', seed.specialTimings);
  await put('content_library', seed.library);
  await put('notice_templates', seed.templates);
  await put('items', seed.items);
  await put('ruqyah_entries', seed.ruqyah);
  await put('masjid_contacts', seed.contacts);
  // UPI details: only while no other profile is live for that masjid (someone may have tried the change-lock on
  // staging — a second active profile would break the unique index and the daily re-seed with it).
  for (const payment of seed.payments) {
    const masjid: unknown = payment['masjid_id'];
    if (!(masjid instanceof UUID)) throw new Error('seed payment profile without a masjid id');
    const live = await db
      .collection<SeedDoc>('payment_profiles')
      .countDocuments({ masjid_id: masjid, status: 'active', _id: { $ne: idOf(payment) } });
    if (live === 0) {
      await put('payment_profiles', [payment]);
      // F70: what donors see is the live copy (the seed acts as the worker would at activation).
      await db.collection<SeedDoc>('payment_live').updateOne(
        { masjid_id: masjid },
        {
          $set: {
            profile_id: payment['_id'],
            vpa: payment['vpa'],
            payee_name: payment['payee_name'],
            effective_at: payment['effective_at'],
            updated_at: payment['updated_at'],
          },
          // One live record per masjid; Delta keeps its historical id (demo plan D6 adds a second masjid).
          $setOnInsert: {
            _id: seedId(
              idOf(payment).toString() === SEED_PAYMENT.id.toString()
                ? 'payment-live-delta'
                : `payment-live-${idOf(payment).toString()}`,
            ),
          },
        },
        { upsert: true },
      );
    }
  }
  // Chanda weeks: one per masjid and week (unique index) — a week somebody entered by hand on staging stays theirs,
  // and the seed's feed item for that week is taken out again.
  for (const week of seed.chandaWeeks) {
    const masjid: unknown = week['masjid_id'];
    const weekStart: unknown = week['week_start'];
    const item: unknown = week['item_id'];
    if (!(masjid instanceof UUID) || typeof weekStart !== 'string' || !(item instanceof UUID)) {
      throw new Error('seed chanda week without its masjid, week or item');
    }
    const taken = await db
      .collection<SeedDoc>('chanda_weeks')
      .countDocuments({ masjid_id: masjid, week_start: weekStart, _id: { $ne: idOf(week) } });
    if (taken === 0) await put('chanda_weeks', [week]);
    else await db.collection<SeedDoc>('items').deleteOne({ _id: item });
  }
  // Needy people: back to the seed's state on every run (staging: a person someone fulfilled or closed is listed again).
  await put('beneficiaries', seed.beneficiaries);
  for (const stats of seed.masjidStats) {
    await db
      .collection<SeedDoc>('masjid_stats')
      .updateOne({ _id: idOf(stats) }, { $setOnInsert: stats }, { upsert: true });
  }
  return written;
}

/** Rows that belong to exactly one masjid (by `masjid_id`): they go with a removed seed masjid (02 §2). */
const MASJID_OWNED = [
  'items',
  'masjid_timings',
  'special_timings',
  'chanda_weeks',
  'payment_profiles',
  'payment_live',
  'ruqyah_entries',
  'masjid_contacts',
  'beneficiaries',
  'beneficiary_amount_history',
  'campaign_amount_history',
  'masjid_admins',
  'admin_invites',
  'device_follows',
  'ameens',
  'notification_jobs',
  'push_quota_usage',
] as const;

const seedDocId = (doc: Document): UUID | string => {
  const id: unknown = doc['_id'];
  if (id instanceof UUID || typeof id === 'string') return id;
  throw new Error('seed document without an id');
};

/**
 * Staging "demo profile" (demo plan D8, DECISIONS #204): takes the dev seed out again — the exact inverse of
 * `writeDevSeed`. Removes the seed masjids with every row that only exists for them (timings, items, UPI details,
 * chanda, needy people, admin memberships and invites, follows, ameens, push jobs and quota) and the placeholder
 * library entries; anything else that quotes a placeholder (an item, a Ruqyah entry, an adhkar list — e.g. the demo
 * masjid written while placeholders were in the library) is taken out too and that masjid's version moves on, so no
 * placeholder text can reach a screen. Never touches the audit log, reports, grievances, legal orders, registrations,
 * admin accounts or the notice templates (the starter templates are real copy). Idempotent.
 *
 * @param seed - `buildDevSeed(...)`: only its masjid and library ids are used, so any `now` gives the same result.
 * @returns how many documents were deleted (0 when the seed is already gone).
 * @throws StateError FORBIDDEN unless `scope` is the system scope.
 */
export async function removeDevSeed(handle: DbHandle, scope: Scope, seed: DevSeed): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const masjidIds = seed.masjids.map(seedDocId);
  const libraryIds = seed.library.map(seedDocId);
  let removed = 0;
  const drop = async (name: string, filter: Document) => {
    removed += (await db.collection<SeedDoc>(name).deleteMany(filter)).deletedCount;
  };
  const itemIdsOf = async (filter: Document) =>
    (
      await db
        .collection<SeedDoc>('items')
        .find(filter, { projection: { _id: 1 } })
        .toArray()
    ).map(seedDocId);

  // 1. The seed masjids and what is theirs (ameen counters are keyed by the dua item's id).
  await drop('ameen_counters', { _id: { $in: await itemIdsOf({ masjid_id: { $in: masjidIds } }) } });
  for (const name of MASJID_OWNED) await drop(name, { masjid_id: { $in: masjidIds } });
  await drop('masjid_stats', { _id: { $in: masjidIds } });
  await drop('masjids', { _id: { $in: masjidIds } });

  // 2. Whatever still quotes a placeholder entry, in any other masjid.
  const quotingItems = {
    $or: [{ 'daily.library_id': { $in: libraryIds } }, { 'dua.library_id': { $in: libraryIds } }],
  };
  const touched = new Set<string>();
  const masjidsOf = async (name: string, filter: Document) => {
    for (const id of await db.collection<SeedDoc>(name).distinct('masjid_id', filter)) {
      if (id instanceof UUID) touched.add(id.toHexString());
    }
  };
  await masjidsOf('items', quotingItems);
  await masjidsOf('ruqyah_entries', { library_id: { $in: libraryIds } });
  const quotingIds = await itemIdsOf(quotingItems);
  await drop('ameen_counters', { _id: { $in: quotingIds } });
  await drop('notification_jobs', { item_id: { $in: quotingIds } });
  await drop('items', { _id: { $in: quotingIds } });
  await drop('ruqyah_entries', { library_id: { $in: libraryIds } });
  const masjids = db.collection<SeedDoc>('masjids');
  const placeholder = new Set(libraryIds.map(String));
  for (const masjid of await masjids.find({ 'adhkar.library_ids': { $in: libraryIds } }).toArray()) {
    const id = seedDocId(masjid);
    if (id instanceof UUID) touched.add(id.toHexString());
    const adhkar: unknown = masjid['adhkar'];
    const listed: unknown = typeof adhkar === 'object' && adhkar !== null ? Reflect.get(adhkar, 'library_ids') : [];
    const kept = Array.isArray(listed) ? listed.filter((entry) => !placeholder.has(String(entry))) : [];
    // A list that only held placeholders is switched off rather than left enabled and empty.
    await masjids.updateOne(
      { _id: id },
      kept.length > 0 ? { $set: { 'adhkar.library_ids': kept } } : { $unset: { adhkar: '' } },
    );
  }
  const touchedIds = [...touched].map((hex) => UUID.createFromHexString(hex));
  await masjids.updateMany(
    { _id: { $in: touchedIds } },
    { $inc: { content_version: Long.fromNumber(1) }, $set: { updated_at: new Date() } },
  );
  await drop('content_library', { _id: { $in: libraryIds } });
  return removed;
}
