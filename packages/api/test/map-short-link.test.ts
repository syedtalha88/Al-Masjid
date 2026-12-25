import { describe, expect, it } from 'vitest';

import { type MapLinkFetch, resolveMapShortLink } from '../src/maps/short-link.ts';

/** A fake Google: each URL answers a redirect to the next, or 200. Records the URLs asked. */
function fakeGoogle(hops: Readonly<Record<string, string | number>>) {
  const asked: string[] = [];
  const fetchImpl: MapLinkFetch = (url, init) => {
    asked.push(url);
    expect(init.redirect).toBe('manual');
    const next = hops[url];
    if (next === undefined) return Promise.reject(new Error('network'));
    if (typeof next === 'number') return Promise.resolve({ status: next, headers: { get: () => null } });
    return Promise.resolve({
      status: 302,
      headers: { get: (name: string) => (name.toLowerCase() === 'location' ? next : null) },
    });
  };
  return { asked, fetchImpl };
}

describe('resolveMapShortLink (DECISIONS #211)', () => {
  it('reads the coordinates from the redirect of a shared link (text around it)', async () => {
    const google = fakeGoogle({
      'https://maps.app.goo.gl/AbC123?g_st=aw':
        'https://www.google.com/maps/place/Masjid/@17.30,78.40,17z/data=!4m6!3m5!8m2!3d17.3616!4d78.4747',
    });
    await expect(
      resolveMapShortLink('Masjid-e-Noor\nhttps://maps.app.goo.gl/AbC123?g_st=aw', google.fetchImpl),
    ).resolves.toEqual({ found: true, lat: 17.3616, lng: 78.4747, approximate: false });
    expect(google.asked).toEqual(['https://maps.app.goo.gl/AbC123?g_st=aw']);
  });

  it('follows a relative redirect and a dropped-pin search path', async () => {
    const google = fakeGoogle({
      'https://share.google/xYz': 'https://www.google.com/share?id=1',
      'https://www.google.com/share?id=1': '/maps/search/17.385,+78.4867?entry=tts',
    });
    await expect(resolveMapShortLink('https://share.google/xYz', google.fetchImpl)).resolves.toEqual({
      found: true,
      lat: 17.385,
      lng: 78.4867,
      approximate: false,
    });
  });

  it('a place link without a position → no_coordinates', async () => {
    const google = fakeGoogle({
      'https://maps.app.goo.gl/Place': 'https://maps.google.com/?q=Masjid+e+Noor&ftid=0x3bcb:0x1',
      'https://maps.google.com/?q=Masjid+e+Noor&ftid=0x3bcb:0x1': 200,
    });
    await expect(resolveMapShortLink('https://maps.app.goo.gl/Place', google.fetchImpl)).resolves.toEqual({
      found: false,
      reason: 'no_coordinates',
    });
  });

  it('never asks a pasted link on another port or over http', async () => {
    for (const link of ['https://maps.app.goo.gl:8443/AbC123', 'http://maps.app.goo.gl/AbC123']) {
      const google = fakeGoogle({ [link]: 'https://www.google.com/maps/@17.3,78.4,15z' });
      await expect(resolveMapShortLink(link, google.fetchImpl), link).resolves.toEqual({
        found: false,
        reason: 'not_a_short_link',
      });
      expect(google.asked).toEqual([]);
    }
  });

  it('never follows a redirect off Google, to http, or to an internal address', async () => {
    for (const target of [
      'https://evil.example/maps/@17.3,78.4,15z',
      'http://www.google.com/maps/@17.3,78.4,15z',
      'https://169.254.169.254/latest/meta-data',
      'https://www.google.com:8080/maps/@17.3,78.4,15z',
    ]) {
      const google = fakeGoogle({ 'https://maps.app.goo.gl/X': target });
      await expect(resolveMapShortLink('https://maps.app.goo.gl/X', google.fetchImpl)).resolves.toEqual({
        found: false,
        reason: 'unreachable',
      });
      expect(google.asked).toHaveLength(1);
    }
  });

  it('stops after 5 hops; a network failure or a non-redirect first answer → unreachable', async () => {
    const loop = fakeGoogle({
      'https://maps.app.goo.gl/L': 'https://www.google.com/a',
      'https://www.google.com/a': 'https://www.google.com/b',
      'https://www.google.com/b': 'https://www.google.com/a',
    });
    await expect(resolveMapShortLink('https://maps.app.goo.gl/L', loop.fetchImpl)).resolves.toEqual({
      found: false,
      reason: 'no_coordinates',
    });
    expect(loop.asked).toHaveLength(5);
    await expect(resolveMapShortLink('https://maps.app.goo.gl/N', fakeGoogle({}).fetchImpl)).resolves.toEqual({
      found: false,
      reason: 'unreachable',
    });
    await expect(
      resolveMapShortLink('https://maps.app.goo.gl/G', fakeGoogle({ 'https://maps.app.goo.gl/G': 404 }).fetchImpl),
    ).resolves.toEqual({ found: false, reason: 'unreachable' });
  });

  it('asks nothing for text without a short link', async () => {
    const google = fakeGoogle({});
    await expect(resolveMapShortLink('https://www.google.com/maps/@17,78,15z', google.fetchImpl)).resolves.toEqual({
      found: false,
      reason: 'not_a_short_link',
    });
    expect(google.asked).toEqual([]);
  });

  const PLACE = 'https://www.google.com/maps/place/Masjid/data=!4m2!3m1!1s0x3bcb978a6e1a939b:0xdeb37b2e3ed9efe5';

  it('a link that names a place gives the approximate position in its id (DECISIONS #250)', async () => {
    const google = fakeGoogle({ 'https://maps.app.goo.gl/P': PLACE, [PLACE]: 200 });
    await expect(resolveMapShortLink('https://maps.app.goo.gl/P', google.fetchImpl)).resolves.toEqual({
      found: true,
      lat: 17.361389,
      lng: 78.474444,
      approximate: true,
    });
  });

  it('prefers exact coordinates of a later hop; keeps the place when a later hop fails or leaves Google', async () => {
    const exact = fakeGoogle({ 'https://maps.app.goo.gl/P': PLACE, [PLACE]: '/maps/@17.3616,78.4747,17z' });
    await expect(resolveMapShortLink('https://maps.app.goo.gl/P', exact.fetchImpl)).resolves.toEqual({
      found: true,
      lat: 17.3616,
      lng: 78.4747,
      approximate: false,
    });
    for (const later of [undefined, 'https://evil.example/maps/@1,1,15z', 'http://[broken']) {
      const google = fakeGoogle({ 'https://maps.app.goo.gl/P': PLACE, ...(later ? { [PLACE]: later } : {}) });
      await expect(resolveMapShortLink('https://maps.app.goo.gl/P', google.fetchImpl)).resolves.toMatchObject({
        found: true,
        approximate: true,
      });
      expect(google.asked.some((url) => url.includes('evil'))).toBe(false);
    }
  });
});
