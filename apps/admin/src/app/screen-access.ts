// Which screens open for whom (DECISIONS #253). For the eye only: the server refuses the data and every change in any
// case. Without this, a typed or saved address showed an empty form that could not be saved.
import type { AdminMe } from '@mc/shared/contracts';

type MasjidRole = AdminMe['masjids'][number]['role'];

/** First part of the address of the screens that belong to no masjid; Home is the empty part. */
const OWN_SCREENS = ['', 'account', 'guide', 'legal', 'soon', '_dev'];
/** ... and with those a community member may open. */
const MEMBER_SCREENS = [...OWN_SCREENS, 'notice', 'blood-camp', 'daily', 'dua', 'posts'];

/**
 * Whether a screen is part of what this admin may do.
 *
 * @param routeId the route's id, e.g. `/notice/fill` or `/account_/data` (the `_` belongs to the router).
 * @param masjidRole the role in the masjid that is selected now; `undefined` without a masjid.
 * @returns `false` for a Super Admin screen opened by anybody else, for a masjid screen outside a member's role, and for
 *   every masjid screen without a masjid (e.g. just removed from it). A role this version does not know counts as a member.
 */
export function mayOpenScreen(
  routeId: string,
  role: AdminMe['admin']['role'],
  masjidRole: MasjidRole | undefined,
): boolean {
  if (role === 'super_admin') return true;
  const area = (routeId.split('/')[1] ?? '').replace(/_$/, '');
  if (area === 'super') return false;
  if (masjidRole === 'owner' || masjidRole === 'editor') return true;
  return (masjidRole === undefined ? OWN_SCREENS : MEMBER_SCREENS).includes(area);
}
