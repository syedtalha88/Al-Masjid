// The C2 location field (DECISIONS #211): coordinates typed or read from a pasted map link; a short link
// (`maps.app.goo.gl/…`, what a phone's Share button gives) is read by api-admin from its redirect.
import { approximatePlace, type Coordinates, isGoogleMapsLink, parseCoordinates, shortMapLink } from '@mc/domain/geo';
import { useQuery } from '@tanstack/react-query';

import { superApi } from '../api/super-api.ts';

/** Where the location field stands. */
export type MapLocationState =
  | { readonly status: 'empty' }
  /** `approximate`: read from the place's id — the Super Admin checks it on the map first (DECISIONS #250). */
  | { readonly status: 'found'; readonly coordinates: Coordinates; readonly approximate: boolean }
  | { readonly status: 'reading' }
  /** A link to a place without its position (share a dropped pin instead). */
  | { readonly status: 'place_only' }
  /** Google could not be asked, or the link went somewhere else. */
  | { readonly status: 'link_failed' }
  | { readonly status: 'invalid' };

/**
 * Coordinates from the location field's text.
 *
 * @returns the state; `found` carries the coordinates (not yet checked against India's bounds).
 */
export function useMapLocation(text: string): MapLocationState {
  const trimmed = text.trim();
  const parsed = trimmed ? parseCoordinates(trimmed) : null;
  const short = trimmed && !parsed ? shortMapLink(trimmed) : null;
  const resolved = useQuery({
    queryKey: ['super', 'map-link', short],
    queryFn: ({ signal }) =>
      short ? superApi.resolveMapLink(short, signal) : Promise.reject(new Error('no short link')),
    enabled: short !== null,
    staleTime: Infinity,
    retry: 1,
  });
  if (!trimmed) return { status: 'empty' };
  if (parsed) return { status: 'found', coordinates: parsed, approximate: false };
  if (!short) {
    const place = approximatePlace(trimmed);
    if (place) return { status: 'found', coordinates: place, approximate: true };
    return { status: isGoogleMapsLink(trimmed) ? 'place_only' : 'invalid' };
  }
  if (resolved.isPending) return { status: 'reading' };
  const answer = resolved.data;
  if (answer?.found) {
    return {
      status: 'found',
      coordinates: { lat: answer.lat, lng: answer.lng },
      approximate: answer.approximate,
    };
  }
  return { status: answer?.reason === 'no_coordinates' ? 'place_only' : 'link_failed' };
}
