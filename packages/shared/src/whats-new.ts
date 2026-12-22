// "What's new" (T9.8, DECISIONS #218): the number of the newest release notes a phone has seen. It stays on the phone
// (musalli: the device document in IndexedDB; admin: localStorage) and is validated on every read (CLAUDE.md §6).
import * as z from 'zod/mini';

/** A release-notes number: 0 (none seen) … 9999. */
export const whatsNewReleaseSchema = z.int().check(z.minimum(0), z.maximum(9999));

/**
 * Reads a stored release number (localStorage text).
 *
 * @returns the number, or `null` when nothing valid is stored (missing, corrupt or tampered with).
 */
export function parseWhatsNewRelease(stored: string | null): number | null {
  if (stored === null || !/^\d{1,4}$/.test(stored)) return null;
  return whatsNewReleaseSchema.parse(Number(stored));
}
