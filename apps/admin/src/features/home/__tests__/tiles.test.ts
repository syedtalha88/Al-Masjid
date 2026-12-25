import { describe, expect, it } from 'vitest';

import { CURRENT_PHASE, MEMBER_ACTIONS, QUICK_ACTIONS, TILES, visibleGroups, visibleTiles } from '../tiles.tsx';

// PHASE_03 T3.1: later phases' tiles are "Coming soon" in dev/staging builds and absent from production builds.

describe('Admin Home tiles', () => {
  it('production shows only tiles of phases built so far; dev/staging shows all, in order', () => {
    const production = visibleTiles(false).map((tile) => tile.key);
    expect(production).toContain('donation'); // T5.3
    expect(production).toContain('needy'); // T5.8
    expect(production).toContain('chanda'); // T5.5
    expect(production).toContain('prayerTimes');
    expect(visibleTiles(false).every((tile) => tile.phase <= CURRENT_PHASE && tile.route !== null)).toBe(true);
    expect(visibleTiles(true).map((tile) => tile.key)).toEqual(TILES.map((tile) => tile.key));
  });

  it('keys are unique (they name routes and strings)', () => {
    expect(new Set(TILES.map((tile) => tile.key)).size).toBe(TILES.length);
  });
});

// Demo plan D3 (DECISIONS #197, DECISIONS #251): five groups instead of fourteen tiles; nothing lost, nothing twice.
describe('home groups', () => {
  it.each([true, false])(
    'every visible tile is in exactly one group, or only a quick action (coming soon shown: %s)',
    (soon) => {
      const grouped = visibleGroups(soon).flatMap((group) => group.tiles.map((tile) => tile.key));
      expect(grouped).not.toContain('needy');
      expect(QUICK_ACTIONS).toContain('needy');
      expect([...grouped, 'needy'].sort()).toEqual(
        visibleTiles(soon)
          .map((tile) => tile.key)
          .sort(),
      );
    },
  );

  it('five groups, none empty; the quick actions are real tiles', () => {
    const groups = visibleGroups(false);
    expect(groups).toHaveLength(5);
    expect(groups.every((group) => group.tiles.length > 0)).toBe(true);
    expect(QUICK_ACTIONS.every((key) => TILES.some((tile) => tile.key === key))).toBe(true);
  });

  it('a community member gets what the role may post and their own posts (DECISIONS #253)', () => {
    expect(MEMBER_ACTIONS).toEqual(['notice', 'hadithAyah', 'dua', 'myPosts']);
    expect(MEMBER_ACTIONS.every((key) => visibleTiles(false).some((tile) => tile.key === key))).toBe(true);
  });
});
