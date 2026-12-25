import { readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { MEMBER_ACTIONS, TILES } from '../../features/home/tiles.tsx';
import { mayOpenScreen } from '../screen-access.ts';

/** `/notice/fill` for `notice.fill.tsx`: every screen the app has. */
const SCREENS = readdirSync(new URL('../../routes', import.meta.url))
  .filter((file) => file.endsWith('.tsx') && !file.startsWith('__') && !file.startsWith('['))
  .map(
    (file) =>
      `/${file
        .replace(/\.tsx$/, '')
        .replace(/(^|\.)index$/, '')
        .replaceAll('.', '/')}`,
  );

// DECISIONS #253: no way to a screen outside the role, not even by typing its address.
describe('mayOpenScreen', () => {
  it('a community member opens only what the role posts, their own posts and their account', () => {
    expect(SCREENS.filter((id) => mayOpenScreen(id, 'masjid_admin', 'member')).sort()).toEqual([
      '/',
      '/account',
      '/account_/data',
      '/blood-camp',
      '/daily',
      '/daily/note',
      '/daily/preview',
      '/dua',
      '/dua/attach',
      '/dua/details',
      '/dua/preview',
      '/guide',
      '/legal/$doc',
      '/notice',
      '/notice/fill',
      '/notice/preview',
      '/posts',
      '/soon/$tile',
    ]);
  });

  it('every action on a member’s Home opens', () => {
    const routes = TILES.filter((tile) => MEMBER_ACTIONS.includes(tile.key)).map((tile) => tile.route ?? 'none');
    expect(routes).toHaveLength(MEMBER_ACTIONS.length);
    expect(routes.every((route) => mayOpenScreen(route, 'masjid_admin', 'member'))).toBe(true);
  });

  it('owners and editors open everything of the masjid, but nothing of the Super Admin', () => {
    for (const role of ['owner', 'editor'] as const) {
      expect(SCREENS.filter((id) => !mayOpenScreen(id, 'masjid_admin', role))).toEqual(
        SCREENS.filter((id) => id.startsWith('/super')),
      );
    }
  });

  it('somebody without a masjid (just removed) opens only their account, the guide and the legal texts', () => {
    expect(SCREENS.filter((id) => mayOpenScreen(id, 'masjid_admin', undefined)).sort()).toEqual([
      '/',
      '/account',
      '/account_/data',
      '/guide',
      '/legal/$doc',
      '/soon/$tile',
    ]);
  });

  it('the Super Admin opens every screen; an unknown role counts as a member', () => {
    expect(SCREENS.every((id) => mayOpenScreen(id, 'super_admin', undefined))).toBe(true);
    expect(mayOpenScreen('/payment', 'masjid_admin', 'later' as 'owner')).toBe(false); // a newer server's role
  });
});
