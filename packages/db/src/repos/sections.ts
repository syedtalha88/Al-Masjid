// What the Super Admin can remove besides posts (C2 "Ruqyah and contacts", DECISIONS #270).
import type { UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { activeContacts } from './contacts.ts';
import { activeRuqyah } from './ruqyah.ts';

/**
 * A masjid's active Ruqyah entries and Ilm contacts, as its followers see them (also while it is suspended).
 *
 * @throws StateError FORBIDDEN unless the Super Admin; MASJID_NOT_FOUND.
 */
export async function listSectionsForSuper(handle: DbHandle, scope: Scope, masjidId: UUID) {
  if (scope.kind !== 'super') throw new StateError('FORBIDDEN');
  const ctx = { scope, db: await handle.db() };
  if ((await scoped(ctx, 'masjids').count({ _id: masjidId })) !== 1) throw new StateError('MASJID_NOT_FOUND');
  // One whose library entry is no longer verified shows nothing to followers.
  const ruqyah = (await activeRuqyah(ctx, masjidId)).filter((entry) => entry.source !== 'library' || entry.library);
  return { ruqyah, contacts: await activeContacts(ctx, masjidId) };
}
