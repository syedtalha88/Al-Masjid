// The three tabs of a masjid's Hadith & Quran page (07 A8, DECISIONS #254).
import type { FeedItem } from '@mc/shared/contracts/public';

export type DailyKind = 'hadith' | 'ayah' | 'dua';
/** In the order of the tabs. */
const KINDS: readonly DailyKind[] = ['hadith', 'ayah', 'dua'];

type DailyItem = Pick<FeedItem, 'daily' | 'voice'>;

/** The posts of one tab: a library entry, or the masjid's voice note alone (DECISIONS #213). */
export const dailyOfKind = <Item extends DailyItem>(items: readonly Item[], kind: DailyKind): Item[] =>
  items.filter((item) => (item.daily?.library ?? item.voice) && item.daily?.kind === kind);

/** The tab the page opens on: the first one that has something, else Hadith (F122). */
export const firstDailyKind = (items: readonly DailyItem[]): DailyKind =>
  KINDS.find((kind) => dailyOfKind(items, kind).length > 0) ?? 'hadith';
