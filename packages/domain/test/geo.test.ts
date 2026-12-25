import { describe, expect, it } from 'vitest';

import {
  approximatePlace,
  findMapUrl,
  isGoogleMapsLink,
  isMapRedirectHost,
  parseCoordinates,
  shortMapLink,
} from '../src/geo.ts';

describe('parseCoordinates (C2 coordinates input)', () => {
  it('reads plain pairs', () => {
    expect(parseCoordinates('17.3850, 78.4867')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(parseCoordinates(' 17.385 78.4867 ')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(parseCoordinates('17,78')).toEqual({ lat: 17, lng: 78 });
  });

  it('reads Google Maps URL forms, preferring the pin over the map centre', () => {
    expect(parseCoordinates('https://www.google.com/maps/@17.3850,78.4867,17z')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(parseCoordinates('https://maps.google.com/?q=17.39,78.47')).toEqual({ lat: 17.39, lng: 78.47 });
    expect(parseCoordinates('https://www.google.com/maps/search/?api=1&query=17.4%2C78.5')).toEqual({
      lat: 17.4,
      lng: 78.5,
    });
    expect(parseCoordinates('https://maps.google.com/maps?ll=12.97,77.59&z=15')).toEqual({ lat: 12.97, lng: 77.59 });
    expect(parseCoordinates('https://www.google.com/maps/dir/?api=1&destination=13.08,80.27')).toEqual({
      lat: 13.08,
      lng: 80.27,
    });
    expect(
      parseCoordinates(
        'https://www.google.com/maps/place/Some+Place/@17.40,78.40,15z/data=!3m1!4b1!4m6!3d17.4123!4d78.4456',
      ),
    ).toEqual({ lat: 17.4123, lng: 78.4456 });
  });

  it('returns null for text without coordinates, short links and impossible values', () => {
    expect(parseCoordinates('Tolichowki, Hyderabad')).toBeNull();
    expect(parseCoordinates('https://maps.app.goo.gl/AbCdEf123')).toBeNull();
    expect(parseCoordinates('95, 78')).toBeNull();
    expect(parseCoordinates('17, 200')).toBeNull();
    expect(parseCoordinates('')).toBeNull();
  });
});

describe('parseCoordinates — links as phones share them (DECISIONS #211)', () => {
  it('finds the link inside the text a Share button copies', () => {
    expect(
      parseCoordinates('Masjid-e-Noor\nTolichowki, Hyderabad\nhttps://www.google.com/maps/@17.3850,78.4867,17z.'),
    ).toEqual({ lat: 17.385, lng: 78.4867 });
  });

  it('reads dropped-pin search paths, place paths and directions (the last pair is the destination)', () => {
    expect(parseCoordinates('https://www.google.com/maps/search/17.385,+78.4867?entry=tts')).toEqual({
      lat: 17.385,
      lng: 78.4867,
    });
    expect(parseCoordinates('https://www.google.com/maps/place/17.385,78.4867/@17.3,78.4,15z')).toEqual({
      lat: 17.385,
      lng: 78.4867,
    });
    expect(parseCoordinates('https://www.google.com/maps/dir/17.1,78.1/17.385,78.4867/@17.2,78.2,12z')).toEqual({
      lat: 17.385,
      lng: 78.4867,
    });
    expect(parseCoordinates('https://maps.google.com/?q=@17.39,78.47')).toEqual({ lat: 17.39, lng: 78.47 });
    expect(parseCoordinates('https://maps.google.com/maps?daddr=17.39,78.47')).toEqual({ lat: 17.39, lng: 78.47 });
  });

  it('reads the encoded place form', () => {
    expect(
      parseCoordinates(
        'https://www.google.com/maps/place/X/data=%214m6%213m5%211s0x1:0x2%218m2%213d17.4123%214d78.4456',
      ),
    ).toEqual({ lat: 17.4123, lng: 78.4456 });
  });

  it('reads geo: URIs and OpenStreetMap links', () => {
    expect(parseCoordinates('geo:17.385,78.4867')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(parseCoordinates('geo:0,0?q=17.385,78.4867(Masjid)')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(parseCoordinates('https://www.openstreetmap.org/?mlat=17.385&mlon=78.4867#map=17/17.385/78.4867')).toEqual({
      lat: 17.385,
      lng: 78.4867,
    });
    expect(parseCoordinates('https://www.openstreetmap.org/#map=17/17.385/78.4867')).toEqual({
      lat: 17.385,
      lng: 78.4867,
    });
  });

  it('a broken %-escape in a pasted link is kept as text, never an error', () => {
    expect(parseCoordinates('https://www.google.com/maps/place/%E0%A4/17.38,78.48')).toEqual({
      lat: 17.38,
      lng: 78.48,
    });
    expect(parseCoordinates('https://www.google.com/maps/place/%E0%A4')).toBeNull();
    expect(parseCoordinates('geo:17.38,78.48?q=%E0%A4')).toEqual({ lat: 17.38, lng: 78.48 });
  });

  it('a place link with only a name has no coordinates', () => {
    expect(parseCoordinates('https://maps.google.com/?q=Masjid+e+Noor&ftid=0x3bcb:0x1')).toBeNull();
  });
});

describe('findMapUrl / shortMapLink / isMapRedirectHost', () => {
  it('takes the first link out of text, without trailing punctuation', () => {
    expect(findMapUrl('See (https://maps.app.goo.gl/AbC123).')).toBe('https://maps.app.goo.gl/AbC123');
    expect(findMapUrl('no link here')).toBeNull();
  });

  it('a link that is not a valid URL is no link', () => {
    expect(findMapUrl('see http://[::1 here')).toBeNull();
  });

  it('skips impossible values and keeps looking; other g.co links and plain text are no short links', () => {
    expect(parseCoordinates('https://www.openstreetmap.org/?mlat=99.5&mlon=78.48')).toBeNull();
    expect(parseCoordinates('https://www.google.com/maps/place/99.5,78.48/@17.38,78.48,15z')).toEqual({
      lat: 17.38,
      lng: 78.48,
    });
    expect(shortMapLink('https://g.co/other/abc')).toBeNull();
    expect(shortMapLink('no link here')).toBeNull();
  });

  it('recognises short links only', () => {
    expect(shortMapLink('Masjid https://maps.app.goo.gl/AbC123?g_st=aw')).toBe(
      'https://maps.app.goo.gl/AbC123?g_st=aw',
    );
    expect(shortMapLink('https://share.google/xYz')).toBe('https://share.google/xYz');
    expect(shortMapLink('https://goo.gl/maps/AbC')).toBe('https://goo.gl/maps/AbC');
    expect(shortMapLink('https://goo.gl/other')).toBeNull();
    expect(shortMapLink('http://maps.app.goo.gl/AbC')).toBeNull();
    expect(shortMapLink('https://www.google.com/maps/@17,78,15z')).toBeNull();
  });

  it('follows redirects only to Google hosts over https on the default port', () => {
    expect(isMapRedirectHost(new URL('https://www.google.com/maps/place/X'))).toBe(true);
    expect(isMapRedirectHost(new URL('http://www.google.com/maps'))).toBe(false);
    expect(isMapRedirectHost(new URL('https://www.google.com:8443/maps'))).toBe(false);
    expect(isMapRedirectHost(new URL('https://google.com.evil.example/maps'))).toBe(false);
    expect(isMapRedirectHost(new URL('https://169.254.169.254/latest'))).toBe(false);
  });
});

describe('approximatePlace / isGoogleMapsLink — links that only name a place (DECISIONS #250)', () => {
  /** Public landmarks: Google's place id and the known position of the pin. */
  const PLACES = [
    ['0x3bcb978a6e1a939b:0xdeb37b2e3ed9efe5', 17.3616, 78.4747],
    ['0x39747121d702ff6d:0xdd2ae4803f767dde', 27.1751, 78.0422],
    ['0x390ce2daa9eb4d0b:0x717971125923e5d', 28.6129, 77.2295],
    ['0x3be7d1c73a0d5cad:0xc70a25a7209c733c', 18.922, 72.8347],
  ] as const;

  it.each(PLACES)('reads the position inside the place id %s', (id, lat, lng) => {
    for (const link of [
      `https://www.google.com/maps/place/Some+Place/data=!4m2!3m1!1s${id}?entry=gps`,
      `https://www.google.com/maps/place/Some+Place/data=%214m2%213m1%211s${id}`,
      `Some Place\nhttps://maps.google.com/?q=Some+Place&ftid=${id}&hl=en`,
    ]) {
      const found = approximatePlace(link);
      expect(Math.abs((found?.lat ?? 0) - lat)).toBeLessThan(0.003);
      expect(Math.abs((found?.lng ?? 0) - lng)).toBeLessThan(0.003);
    }
  });

  it('reads nothing from other links, other ids or plain text', () => {
    expect(approximatePlace('no link here')).toBeNull();
    expect(approximatePlace('https://maps.google.com/?q=Masjid&ftid=0x3bcb:0x1')).toBeNull();
    // Eiffel Tower: another face of the globe
    expect(approximatePlace('https://maps.google.com/?ftid=0x47e66e2964e34e2d:0x8ddca9ee380ef7e0')).toBeNull();
    expect(approximatePlace('https://evil.example/maps/?ftid=0x3bcb978a6e1a939b:0x1')).toBeNull();
  });

  it('knows a Google Maps link, whatever it says about the position', () => {
    for (const link of [
      'https://maps.app.goo.gl/AbC',
      'https://www.google.com/maps/place/Masjid+e+Noor',
      'https://www.google.co.in/maps?q=Masjid',
      'https://maps.google.com/?cid=123',
    ]) {
      expect(isGoogleMapsLink(link)).toBe(true);
    }
    for (const text of ['Tolichowki', 'https://www.google.com/search?q=masjid', 'https://example.org/maps/1']) {
      expect(isGoogleMapsLink(text)).toBe(false);
    }
  });

  it('accepts a map link that lost its https://', () => {
    expect(findMapUrl('Masjid maps.app.goo.gl/AbC123.')).toBe('https://maps.app.goo.gl/AbC123');
    expect(shortMapLink('maps.app.goo.gl/AbC123')).toBe('https://maps.app.goo.gl/AbC123');
    expect(parseCoordinates('www.google.com/maps/@17.385,78.4867,17z')).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(findMapUrl('evil.maps.app.goo.gl/AbC')).toBeNull();
    expect(findMapUrl('google.com/search?q=x')).toBeNull();
  });
});
