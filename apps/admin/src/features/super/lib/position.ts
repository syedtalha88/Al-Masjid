import { ltrIsolate } from '@mc/i18n/template-args';

/** A place as "latitude, longitude": one left-to-right piece, or the two numbers change places in Urdu. */
export const positionText = ({ lat, lng }: { readonly lat: number; readonly lng: number }): string =>
  ltrIsolate(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
