// Coordinates typed or pasted by the Super Admin (PHASE_01 T1.11, C2) or an applicant (DECISIONS #201): plain
// "lat, lng", a `geo:` URI, or a map URL — also inside the text a phone's Share button copies ("Masjid-e-Noor
// https://maps.app.goo.gl/…"). Google Maps: `@lat,lng,zoom`, the `!3d<lat>!4d<lng>` place form, `q=` / `query=` /
// `ll=` / `sll=` / `destination=` / `daddr=` / `center=`, and `/maps/search|place|dir/…/<lat>,<lng>` paths;
// OpenStreetMap: `mlat`/`mlon` and `#map=<zoom>/<lat>/<lng>`. Short links (maps.app.goo.gl, share.google…) carry no
// coordinates: `shortMapLink` finds them so api-admin can read their redirect (DECISIONS #211).

export interface Coordinates {
  readonly lat: number;
  readonly lng: number;
}

const NUMBER = String.raw`[-+]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`^\s*(?:@|loc:)?(${NUMBER})\s*[,\s]\s*(${NUMBER})\s*$`);
const PAIR_IN_PATH = new RegExp(String.raw`^@?(${NUMBER}),\s*\+?(${NUMBER})$`);

function valid(lat: number, lng: number): Coordinates | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function pair(text: string): Coordinates | null {
  const match = PAIR.exec(text);
  return match ? valid(Number(match[1]), Number(match[2])) : null;
}

/** Characters a sentence may put right after a link ("…/AbC123." or "(…/AbC123)"). */
const TRAILING = /[.,;:!?)\]}>'"”’]+$/;

/**
 * The first `http(s)://` link inside pasted text (a phone's Share button adds the place's name, address or a line
 * break before it).
 *
 * @returns the link without trailing punctuation, or `null` when the text holds none.
 */
export function findMapUrl(input: string): string | null {
  const match = /https?:\/\/[^\s<>"]+/i.exec(input);
  if (!match) return null;
  const link = match[0].replace(TRAILING, '');
  try {
    return new URL(link).href;
  } catch {
    return null;
  }
}

/** `geo:17.38,78.48` / `geo:0,0?q=17.38,78.48(Name)` (Android "share location" and some apps). */
function geoUri(text: string): Coordinates | null {
  const match = /^geo:([^?;]+)(?:[;?](.*))?$/i.exec(text.trim());
  if (!match) return null;
  const query = /(?:^|&)q=([^&(]+)/.exec(match[2] ?? '');
  const fromQuery = query?.[1] ? pair(decoded(query[1].replace(/\+/g, ' '))) : null;
  const point = pair(String(match[1]));
  // `geo:0,0?q=…` means "search" — the point is in the query.
  if (fromQuery && (!point || (point.lat === 0 && point.lng === 0))) return fromQuery;
  return point;
}

/** `decodeURIComponent` that keeps text with a broken escape ("%E0%A4") as it is instead of throwing. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function fromUrl(url: URL): Coordinates | null {
  // Place form first: it is the pin itself, while `@…` is only the map's centre.
  const place = new RegExp(String.raw`!3d(${NUMBER})!4d(${NUMBER})`).exec(decoded(url.pathname) + url.search);
  if (place) return valid(Number(place[1]), Number(place[2]));
  for (const name of ['q', 'query', 'll', 'sll', 'destination', 'daddr', 'center']) {
    const value = url.searchParams.get(name);
    const found = value ? pair(value) : null;
    if (found) return found;
  }
  const mlat = url.searchParams.get('mlat');
  const mlon = url.searchParams.get('mlon');
  if (mlat && mlon) {
    const found = pair(`${mlat},${mlon}`);
    if (found) return found;
  }
  // `/maps/search/17.38,+78.48`, `/maps/place/17.38,78.48`, `/maps/dir/<from>/<to>` — the last pair is the
  // destination (the masjid).
  const segments = url.pathname.split('/').map(decoded);
  if (segments.includes('maps')) {
    for (const segment of [...segments].reverse()) {
      const match = PAIR_IN_PATH.exec(segment.replace(/\s+/g, ''));
      if (match) {
        const found = valid(Number(match[1]), Number(match[2]));
        if (found) return found;
      }
    }
  }
  const at = new RegExp(String.raw`@(${NUMBER}),(${NUMBER})`).exec(url.pathname);
  if (at) return valid(Number(at[1]), Number(at[2]));
  const osm = new RegExp(String.raw`(?:^|&)map=\d{1,2}/(${NUMBER})/(${NUMBER})`).exec(url.hash.slice(1));
  return osm ? valid(Number(osm[1]), Number(osm[2])) : null;
}

/**
 * Extracts coordinates from "17.3850, 78.4867", a `geo:` URI, or a map URL — on its own or inside pasted text.
 *
 * @returns the coordinates (not yet checked against India's bounds — the caller does that), or `null` when the text
 *   holds none (including short links — see `shortMapLink`).
 */
export function parseCoordinates(input: string): Coordinates | null {
  const text = input.trim();
  if (text === '') return null;
  const plain = pair(text);
  if (plain) return plain;
  const geo = geoUri(text);
  if (geo) return geo;
  const link = findMapUrl(text);
  if (!link) return null;
  return fromUrl(new URL(link)); // findMapUrl returned a parsed href
}

/** Hosts of map short links: the link itself has no coordinates, its redirect usually has (DECISIONS #211). */
const SHORT_LINK = (url: URL): boolean =>
  url.hostname === 'maps.app.goo.gl' ||
  url.hostname === 'share.google' ||
  (url.hostname === 'goo.gl' && url.pathname.startsWith('/maps/')) ||
  (url.hostname === 'g.co' && url.pathname.startsWith('/kgs/'));

/**
 * The map short link inside pasted text (`https://maps.app.goo.gl/…`, `https://share.google/…`,
 * `https://goo.gl/maps/…`, `https://g.co/kgs/…`), `https` only.
 *
 * @returns the link, or `null` when the text holds no short link.
 */
export function shortMapLink(input: string): string | null {
  const link = findMapUrl(input);
  if (!link) return null;
  const url = new URL(link);
  return url.protocol === 'https:' && SHORT_LINK(url) ? url.href : null;
}

/**
 * Hosts a short link may redirect through or to (Google's own). api-admin follows a redirect only to these
 * (no open proxy, no internal address — 04 §6 SSRF).
 */
export const MAP_REDIRECT_HOSTS: readonly string[] = [
  'maps.app.goo.gl',
  'share.google',
  'goo.gl',
  'g.co',
  'google.com',
  'www.google.com',
  'maps.google.com',
  'google.co.in',
  'www.google.co.in',
  'maps.google.co.in',
];

/** Whether `url` is an `https` link on one of `MAP_REDIRECT_HOSTS` (default port only). */
export function isMapRedirectHost(url: URL): boolean {
  return url.protocol === 'https:' && url.port === '' && MAP_REDIRECT_HOSTS.includes(url.hostname);
}
