// Home's view model (07 A2) — pure functions from bundles + the corrected "now" to what the screen shows. All prayer
// maths is `@mc/domain`; this file only picks the day, the highlighted strip cell, and the Ramadan / Eid / adhkar cards.
import { type Countdown, countdown } from '@mc/domain/countdown';
import {
  adhkarWindow,
  dailySlots,
  isRamadanActive,
  type JamaatSlot,
  type MasjidSchedule,
  nextJamaat,
  nextRamadanEvent,
  type PrayerName,
  ramadanTimes,
  resolveSchedule,
} from '@mc/domain/prayer';
import { addDays, calendarDateInZone, compareCalendarDates } from '@mc/domain/time';
import type { ActiveMasjidBundle, FeedItem, LibraryEntry, SpecialDate } from '@mc/shared/contracts/public';

import { isUnseen, NO_READ } from '../../../lib/read-items.ts';

/** The schedule the domain resolves, or `null` until the masjid's admin has set timings. */
export function scheduleOf(bundle: ActiveMasjidBundle): MasjidSchedule | null {
  if (!bundle.timings) return null;
  return {
    coordinates: { lat: bundle.masjid.lat, lng: bundle.masjid.lng },
    method: bundle.masjid.calcMethod,
    madhab: bundle.masjid.asrMadhab,
    prayers: bundle.timings.prayers,
    jumuah: bundle.timings.jumuah,
  };
}

export interface PrayerView {
  /** The day the strip shows: today, or tomorrow once today's last jamaat is over (its Fajr is next). */
  readonly date: string;
  readonly slots: readonly JamaatSlot[];
  /** Index of the highlighted (next) cell, or `null` when no jamaat is held. */
  readonly activeIndex: number | null;
  readonly next: {
    readonly prayer: PrayerName | 'jumuah';
    readonly time: string;
    readonly at: Date;
    readonly countdown: Countdown;
  } | null;
  /** Today's Maghrib (calculated) — the Hijri date rolls over then. */
  readonly maghrib: string;
}

/**
 * The prayer strip and next-jamaat panel of one masjid at `now`.
 *
 * @returns `null` when the masjid has no timings yet.
 */
export function prayerView(bundle: ActiveMasjidBundle, now: Date): PrayerView | null {
  const schedule = scheduleOf(bundle);
  if (!schedule) return null;
  const today = calendarDateInZone(now);
  const todayDay = resolveSchedule(schedule, today);
  const tomorrowDay = resolveSchedule(schedule, addDays(today, 1));
  const next = nextJamaat(todayDay, tomorrowDay, now);
  const day = next && next.date !== today ? tomorrowDay : todayDay;
  const slots = dailySlots(day);
  const index = next ? slots.findIndex((slot) => slot.prayer === next.prayer) : -1;
  return {
    date: day.date,
    slots,
    activeIndex: index >= 0 ? index : null,
    next: next ? { prayer: next.prayer, time: next.time, at: next.at, countdown: countdown(next.at, now) } : null,
    maghrib: todayDay.calculated.maghrib,
  };
}

export interface RamadanView {
  readonly masjidId: string;
  readonly sehriEnds: string;
  readonly iftar: string;
  readonly next: { readonly kind: 'sehri' | 'iftar'; readonly time: string; readonly countdown: Countdown } | null;
}

/** The Ramadan card: the first followed masjid in Ramadan mode today (07 A2), or `null`. */
export function ramadanView(bundles: readonly ActiveMasjidBundle[], now: Date): RamadanView | null {
  const today = calendarDateInZone(now);
  for (const bundle of bundles) {
    const ramadan = bundle.ramadan;
    const schedule = scheduleOf(bundle);
    if (!ramadan || !schedule || !isRamadanActive(today, ramadan.start, ramadan.end)) continue;
    const timesOn = (date: string) =>
      ramadanTimes(resolveSchedule(schedule, date).calculated, ramadan.sehriPrecautionMin, ramadan.iftarPrecautionMin);
    const tomorrow = addDays(today, 1);
    const todayTimes = timesOn(today);
    const next = nextRamadanEvent(
      { date: today, times: todayTimes },
      isRamadanActive(tomorrow, ramadan.start, ramadan.end) ? { date: tomorrow, times: timesOn(tomorrow) } : null,
      now,
    );
    return {
      masjidId: bundle.masjid.id,
      sehriEnds: todayTimes.sehriEnds,
      iftar: todayTimes.iftar,
      next: next ? { kind: next.kind, time: next.time, countdown: countdown(next.at, now) } : null,
    };
  }
  return null;
}

export interface AdhkarView {
  readonly masjidId: string;
  readonly prayer: PrayerName | 'jumuah';
  /** Identifies this prayer's window — "Dismiss" hides the card until the next one (07 A20). */
  readonly key: string;
  readonly end: Date;
  /** The first dhikr of the set (the card shows its Arabic). */
  readonly first: LibraryEntry;
}

/**
 * The "Adhkar after salah" card (07 A20): the first followed masjid with a set, during the 30 minutes after one of its
 * fard prayers (jamaat, else adhan — `@mc/domain/prayer`); yesterday counts too, for an Isha that runs past midnight.
 *
 * @returns `null` between windows, when no followed masjid has a set, or when that masjid has no timings yet.
 */
export function adhkarView(bundles: readonly ActiveMasjidBundle[], now: Date): AdhkarView | null {
  const bundle = bundles.find((candidate) => candidate.adhkar !== null);
  const first = bundle?.adhkar?.entries[0];
  const schedule = bundle ? scheduleOf(bundle) : null;
  if (!bundle || !first || !schedule) return null;
  const today = calendarDateInZone(now);
  const days = [addDays(today, -1), today].map((date) => resolveSchedule(schedule, date));
  const open = adhkarWindow(days, now);
  if (!open) return null;
  return {
    masjidId: bundle.masjid.id,
    prayer: open.prayer,
    key: `${bundle.masjid.id}/${open.date}/${open.time}`,
    end: open.end,
    first,
  };
}

/** Eid card window: today and the next 3 days (07 A2). */
export const EID_WINDOW_DAYS = 3;
const EID_TYPES: ReadonlySet<SpecialDate['type']> = new Set(['eid_ul_fitr', 'eid_ul_adha']);

export interface EidView {
  readonly masjidId: string;
  readonly special: SpecialDate;
  /** 0 = today, 1 = tomorrow, … */
  readonly inDays: number;
}

/** The nearest Eid salah announced by a followed masjid within the window, or `null`. */
export function eidView(bundles: readonly ActiveMasjidBundle[], now: Date): EidView | null {
  const today = calendarDateInZone(now);
  const last = addDays(today, EID_WINDOW_DAYS);
  let best: EidView | null = null;
  for (const bundle of bundles) {
    for (const special of bundle.specialDates) {
      if (!EID_TYPES.has(special.type) || special.times.length === 0) continue;
      if (compareCalendarDates(special.date, today) < 0 || compareCalendarDates(special.date, last) > 0) continue;
      if (best && compareCalendarDates(special.date, best.special.date) >= 0) continue;
      let inDays = 0;
      while (addDays(today, inDays) !== special.date) inDays += 1;
      best = { masjidId: bundle.masjid.id, special, inDays };
    }
  }
  return best;
}

/** Newest first across masjids, at most `limit` (Home shows 5 — 07 A2); ties keep a stable order by id. */
export function mergeRecent(pages: readonly (readonly FeedItem[])[], limit: number): FeedItem[] {
  return pages
    .flat()
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.publicId.localeCompare(b.publicId))
    .slice(0, limit);
}

/** Any item newer than when the Updates tab was last opened and not opened since (the bell's red dot — 07 A2, DECISIONS #212). */
export function hasUnseen(
  items: readonly FeedItem[],
  seenAt: string | undefined,
  read: ReadonlySet<string> = NO_READ,
): boolean {
  return items.some((item) => isUnseen(item, seenAt, read));
}

/** On top of Home the dua of the day comes first, then a hadith, then an ayah (DECISIONS #254). */
const DAILY_RANK = { dua: 0, hadith: 1, ayah: 2 } as const;

/**
 * What a followed masjid shared today (IST) as its dua, hadith or ayah of the day: one item for the top of Home.
 *
 * @returns the newest dua, else the newest hadith, else the newest ayah; `null` when nobody shared one today (a post
 *   without its library text and without a voice note has nothing to show and is left out).
 */
export function dailyToday(items: readonly FeedItem[], now: Date): FeedItem | null {
  const today = calendarDateInZone(now);
  let best: FeedItem | null = null;
  for (const item of items) {
    if (!item.daily || (!item.daily.library && !item.voice)) continue;
    if (calendarDateInZone(new Date(item.publishedAt)) !== today) continue;
    const rank = best?.daily ? DAILY_RANK[item.daily.kind] - DAILY_RANK[best.daily.kind] : -1;
    if (rank < 0 || (rank === 0 && best !== null && item.publishedAt > best.publishedAt)) best = item;
  }
  return best;
}
