// Map short links (DECISIONS #211): a phone's Share button gives `https://maps.app.goo.gl/…` (or `share.google/…`),
// which carries no coordinates — its redirect usually does (`/maps/place/…/@lat,lng…!3d…!4d…`, `/maps/search/lat,+lng`).
// api-admin reads only the redirect chain's `Location` headers: no page is downloaded or scraped, every hop must be
// `https` on one of Google's own hosts (no open proxy, no internal address — 04 §6 SSRF), at most 5 hops, 4 s each.
import { approximatePlace, type Coordinates, isMapRedirectHost, parseCoordinates, shortMapLink } from '@mc/domain/geo';

/** The part of `fetch` the resolver uses (tests pass a fake Google). */
export type MapLinkFetch = (
  url: string,
  init: { method: 'GET'; redirect: 'manual'; headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body?: unknown;
}>;

const MAX_HOPS = 5;
const HOP_TIMEOUT_MS = 4000;

export type MapLinkResult =
  | { readonly found: true; readonly lat: number; readonly lng: number; readonly approximate: boolean }
  | { readonly found: false; readonly reason: 'not_a_short_link' | 'no_coordinates' | 'unreachable' };

/** Releases a response body we never read (undici keeps the socket otherwise). */
async function discard(body: unknown): Promise<void> {
  if (body && typeof body === 'object' && 'cancel' in body && typeof body.cancel === 'function') {
    await (body as { cancel(): Promise<void> }).cancel().catch(() => undefined); // a ReadableStream (checked above)
  }
}

/**
 * Follows a map short link's redirects (Location headers only) until one carries coordinates. When none does but one
 * names a place, the position inside Google's id of that place is given as `approximate` (DECISIONS #250).
 *
 * @param text - what the admin pasted (the short link may sit inside other text).
 * @returns the coordinates, or why there are none: `not_a_short_link` (nothing to follow), `no_coordinates` (the link
 *   names a place without its position — share a dropped pin instead), `unreachable` (Google did not answer, or
 *   redirected somewhere else).
 */
export async function resolveMapShortLink(text: string, fetchImpl: MapLinkFetch): Promise<MapLinkResult> {
  const start = shortMapLink(text);
  if (!start) return { found: false, reason: 'not_a_short_link' };
  let url = new URL(start);
  // The pasted link itself is held to the rule for every hop (`https`, Google's host, no other port).
  if (!isMapRedirectHost(url)) return { found: false, reason: 'not_a_short_link' };
  let place: Coordinates | null = null;
  /** The end of the chain without coordinates: the named place, if a hop had one. */
  const without = (reason: 'no_coordinates' | 'unreachable'): MapLinkResult =>
    place ? { found: true, ...place, approximate: true } : { found: false, reason };
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    let response: Awaited<ReturnType<MapLinkFetch>>;
    try {
      response = await fetchImpl(url.href, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; masjid-map-link/1.0)' },
        signal: AbortSignal.timeout(HOP_TIMEOUT_MS),
      });
    } catch {
      return without('unreachable');
    }
    await discard(response.body);
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return without(hop === 0 ? 'unreachable' : 'no_coordinates');
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      return without('unreachable');
    }
    if (!isMapRedirectHost(next)) return without('unreachable');
    const coordinates: Coordinates | null = parseCoordinates(next.href);
    if (coordinates) return { found: true, ...coordinates, approximate: false };
    place ??= approximatePlace(next.href);
    url = next;
  }
  return without('no_coordinates');
}
