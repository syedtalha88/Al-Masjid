// An alert was tapped (F123): which masjid the app should open. The app keeps the id until somebody is logged in, because
// only then it is known whether the masjid is theirs. Session storage, not memory: Google sign-in leaves the page.
import { uuidText } from '@mc/shared/contracts/public';

import { readMasjidLink } from './masjid-link.ts';

const STORAGE_KEY = 'mc.admin.linked-masjid';
/** Where session storage is blocked: enough for every login that stays on the page. */
let held: string | null = null;

function store(id: string | null): void {
  held = id;
  try {
    if (id === null) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Kept in memory above.
  }
}

/**
 * Takes the masjid of an alert out of the address bar, before the router reads it: a reload later must not undo a
 * masjid chosen in the meantime.
 */
export function keepLinkedMasjid(): void {
  const { masjidId, rest } = readMasjidLink(window.location.href);
  if (rest === null) return;
  store(masjidId);
  window.history.replaceState(window.history.state, '', rest);
}

/**
 * The masjid the app was opened for, once: it is forgotten with the answer, whoever is logged in.
 *
 * @returns an id that nobody checked against the person's masjids yet, or `null`.
 */
export function takeLinkedMasjid(): string | null {
  let stored: string | null = held;
  try {
    stored = window.sessionStorage.getItem(STORAGE_KEY) ?? held;
  } catch {
    // Blocked: what is in memory.
  }
  if (stored === null) return null;
  store(null);
  const id = uuidText.safeParse(stored);
  return id.success ? id.data : null;
}
