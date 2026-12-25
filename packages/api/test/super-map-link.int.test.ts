// DECISIONS #211: the C2 location field — api-admin reads a map short link's redirect for the Super Admin only; no
// request leaves for text without a short link; a redirect off Google is never followed.
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import type { MapLinkFetch } from '../src/maps/short-link.ts';
import { CSRF, superHarness } from './super-harness.ts';

const asked: string[] = [];
const fakeGoogle: MapLinkFetch = (url) => {
  asked.push(url);
  const location =
    url === 'https://maps.app.goo.gl/AbC'
      ? 'https://www.google.com/maps/place/Masjid/@17.3,78.4,17z/data=!3d17.3616!4d78.4747'
      : 'https://evil.example/maps/@17.3,78.4,17z';
  return Promise.resolve({ status: 302, headers: { get: (name) => (name === 'location' ? location : null) } });
};
const { app, asSuper } = superHarness('super_map_link', undefined, { mapLinkFetch: fakeGoogle });

describe('POST /api/super/geo/resolve-link', () => {
  it('answers the coordinates behind a short link in shared text', async () => {
    const response = await asSuper('post', '/geo/resolve-link').send({ text: 'Masjid\nhttps://maps.app.goo.gl/AbC' });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ found: true, lat: 17.3616, lng: 78.4747, approximate: false });
  });

  it('does not follow a redirect off Google; asks nothing without a short link', async () => {
    asked.length = 0;
    expect((await asSuper('post', '/geo/resolve-link').send({ text: 'https://maps.app.goo.gl/Evil' })).body).toEqual({
      found: false,
      reason: 'unreachable',
    });
    expect(asked).toEqual(['https://maps.app.goo.gl/Evil']);
    asked.length = 0;
    expect((await asSuper('post', '/geo/resolve-link').send({ text: 'http://127.0.0.1:27017/' })).body).toEqual({
      found: false,
      reason: 'not_a_short_link',
    });
    expect(asked).toEqual([]);
    expect((await asSuper('post', '/geo/resolve-link').send({ text: 'x'.repeat(501) })).status).toBe(400);
  });

  it('is for the Super Admin only', async () => {
    const response = await request(app())
      .post('/api/super/geo/resolve-link')
      .set(CSRF)
      .send({ text: 'https://maps.app.goo.gl/AbC' });
    expect(response.status).toBe(401);
  });
});
