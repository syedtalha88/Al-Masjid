// The masjid an alert is about, in the address it opens (F123): `/payment?masjid=<id>`. Shared by the service worker, which
// writes it, and the app, which reads it. No DOM here: the worker has none.
import { uuidText } from '@mc/shared/contracts/public';

const PARAM = 'masjid';

/** `path` with the masjid; without one, or with something that is no id, just the path. */
export function withMasjid(path: string, masjidId: unknown): string {
  const id = uuidText.safeParse(masjidId);
  return id.success ? `${path}?${PARAM}=${id.data}` : path;
}

/**
 * Reads the masjid out of an address.
 *
 * @returns `masjidId`: `null` when there is none or it is no id; `rest`: the whole address without it, or `null` when the
 *   address had no such part. Whole, not from the path on: `//name/x` alone would be read as another site, which
 *   `replaceState` refuses.
 */
export function readMasjidLink(address: string): { readonly masjidId: string | null; readonly rest: string | null } {
  const url = new URL(address);
  if (!url.searchParams.has(PARAM)) return { masjidId: null, rest: null };
  const id = uuidText.safeParse(url.searchParams.get(PARAM));
  url.searchParams.delete(PARAM);
  return { masjidId: id.success ? id.data : null, rest: url.href };
}
