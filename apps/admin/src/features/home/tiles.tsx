import type { Tone } from '@mc/ui/components';
import {
  BookOpenIcon,
  ChartBarIcon,
  ClockIcon,
  CrescentIcon,
  DropIcon,
  GearIcon,
  HandsPrayingIcon,
  HeartIcon,
  ListBulletsIcon,
  MegaphoneIcon,
  MoonStarsIcon,
  PlayCircleIcon,
  ShieldCheckIcon,
  UsersIcon,
} from '@mc/ui/icons';
import type { ReactNode } from 'react';

/**
 * The Admin Home tiles in their final order, icons and colors (07 B3, 06 §2 category mapping; Ruqyah, Blood Camp and
 * Help the Needy from DECISIONS #104; Adhkar after salah, B16 — DECISIONS #129). `phase`: the phase that builds the screen — later phases are "Coming soon" in
 * dev/staging builds and hidden in production (PHASE_03 T3.1). `route`: where the tile opens once its task has landed
 * (`null` → "Coming soon" for now).
 */
const TILE_LIST = [
  { key: 'prayerTimes', icon: <ClockIcon size={28} />, tone: 'primary', phase: 3, route: '/timings' },
  { key: 'notice', icon: <MegaphoneIcon size={28} />, tone: 'danger', phase: 3, route: '/notice' },
  { key: 'hadithAyah', icon: <BookOpenIcon size={28} />, tone: 'info', phase: 3, route: '/daily' },
  { key: 'dua', icon: <HandsPrayingIcon size={28} />, tone: 'rose', phase: 3, route: '/dua' },
  { key: 'donation', icon: <HeartIcon size={28} filled />, tone: 'heart', phase: 5, route: '/donation' },
  { key: 'chanda', icon: <ChartBarIcon size={28} />, tone: 'purple', phase: 5, route: '/chanda' },
  { key: 'video', icon: <PlayCircleIcon size={28} />, tone: 'primary', phase: 6, route: '/videos' },
  { key: 'specialDates', icon: <CrescentIcon size={28} />, tone: 'sun', phase: 3, route: '/special' },
  { key: 'adhkar', icon: <MoonStarsIcon size={28} />, tone: 'primary', phase: 3, route: '/adhkar' },
  { key: 'ruqyah', icon: <ShieldCheckIcon size={28} />, tone: 'info', phase: 3, route: '/ruqyah' },
  { key: 'bloodCamp', icon: <DropIcon size={28} />, tone: 'danger', phase: 3, route: '/blood-camp' },
  { key: 'needy', icon: <UsersIcon size={28} />, tone: 'heart', phase: 5, route: '/needy' },
  { key: 'myPosts', icon: <ListBulletsIcon size={28} />, tone: 'neutral', phase: 3, route: '/posts' },
  { key: 'profile', icon: <GearIcon size={28} />, tone: 'slate', phase: 3, route: '/profile' },
] as const satisfies readonly {
  key: string;
  icon: ReactNode;
  tone: Tone;
  phase: number;
  route: string | null;
}[];

export type TileKey = (typeof TILE_LIST)[number]['key'];

export interface Tile {
  readonly key: TileKey;
  readonly icon: ReactNode;
  readonly tone: Tone;
  readonly phase: number;
  /** Set when the tile's task lands; until then the tile opens "Coming soon". */
  readonly route: string | null;
}

export const TILES: readonly Tile[] = TILE_LIST;

/** The phase being built now: tiles of later phases are placeholders. */
export const CURRENT_PHASE = 6;

export const isTileKey = (value: string): value is TileKey => TILES.some((tile) => tile.key === value);

/**
 * Tiles to show: in production only built screens (a tile of the current phase whose task has not landed yet stays
 * hidden); "Coming soon" placeholders only where they are allowed (dev / staging).
 */
export const visibleTiles = (showComingSoon: boolean) =>
  TILES.filter((tile) => showComingSoon || (tile.phase <= CURRENT_PHASE && tile.route !== null));

/**
 * Admin Home groups (demo plan D3, DECISIONS #197): five cards instead of fourteen tiles. Each card names what is inside
 * (its hint) and opens a sheet of its features, each with a one-line "what it is for". Every tile is in exactly one
 * group, except "Needy people": only a Quick action, so it isn't there twice (DECISIONS #251; unit test).
 */
const GROUP_LIST = [
  { key: 'prayer', icon: <ClockIcon size={28} />, tone: 'primary', tiles: ['prayerTimes', 'specialDates'] },
  {
    key: 'announcements',
    icon: <MegaphoneIcon size={28} />,
    tone: 'danger',
    tiles: ['notice', 'dua', 'video', 'bloodCamp'],
  },
  { key: 'deen', icon: <BookOpenIcon size={28} />, tone: 'info', tiles: ['hadithAyah', 'adhkar', 'ruqyah'] },
  { key: 'donations', icon: <HeartIcon size={28} filled />, tone: 'heart', tiles: ['donation', 'chanda'] },
  { key: 'myMasjid', icon: <GearIcon size={28} />, tone: 'slate', tiles: ['myPosts', 'profile'] },
] as const satisfies readonly { key: string; icon: ReactNode; tone: Tone; tiles: readonly TileKey[] }[];

export type GroupKey = (typeof GROUP_LIST)[number]['key'];

export interface TileGroup {
  readonly key: GroupKey;
  readonly icon: ReactNode;
  readonly tone: Tone;
  /** The group's visible tiles, in order. */
  readonly tiles: readonly Tile[];
}

/** The groups with their visible tiles; a group with none is left out. */
export const visibleGroups = (showComingSoon: boolean): readonly TileGroup[] => {
  const shown = visibleTiles(showComingSoon);
  return GROUP_LIST.map((group) => ({
    key: group.key,
    icon: group.icon,
    tone: group.tone,
    tiles: group.tiles.flatMap((key) => shown.filter((tile) => tile.key === key)),
  })).filter((group) => group.tiles.length > 0);
};

/**
 * The everyday tasks, one tap from Home (07 B3 usability: ≤ 6 taps for the five core tasks — the groups add a tap, so
 * the first three stay here; deleting a post goes through "My masjid"), and Needy people in place of Dua Request, which
 * is under Announcements now (owner, 25 Dec 2026, DECISIONS #251).
 */
export const QUICK_ACTIONS: readonly TileKey[] = ['notice', 'prayerTimes', 'hadithAyah', 'needy'];

/**
 * A community member's Home (DECISIONS #253): what the role may post, and their own posts. No groups: the server
 * refuses every other feature.
 */
export const MEMBER_ACTIONS: readonly TileKey[] = ['notice', 'hadithAyah', 'dua', 'myPosts'];
