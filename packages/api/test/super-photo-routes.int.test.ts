// Demo plan D4 (DECISIONS #198): the Super Admin sets a masjid's photo on C3 through the same image pipeline as an
// admin (sanitized, re-encoded, QR refused), and the dashboard shows what waits ("Needs your attention") and the latest
// audit entries.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';

import { fileMediaStore } from '../src/media/store.ts';
import { recordedPurges, superHarness } from './super-harness.ts';

const dir = await mkdtemp(join(tmpdir(), 'mc-super-photo-'));
const { cdn, checked } = recordedPurges();
const { asSuper, db } = superHarness('super_photo_routes', undefined, {
  media: { store: fileMediaStore(dir), origin: 'https://media.test' },
  cdn,
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const MASJID = {
  name: 'Test Masjid Photo',
  area: 'Test Area',
  city: 'Hyderabad',
  state: 'Telangana',
  address: 'Test address',
  lat: 17.385,
  lng: 78.4867,
};
const jpeg = () =>
  sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 20, g: 90, b: 60 } } })
    .jpeg()
    .toBuffer();

describe('POST /masjids/:id/photo (C3)', () => {
  it('stores the sanitized photo on the masjid; refuses a non-image, a missing rights flag and an unknown masjid', async () => {
    const created = await asSuper('post', '/masjids').send(MASJID);
    const id = (created.body as { id: string }).id;
    const upload = (path: string, bytes: Buffer) =>
      asSuper('post', path).attach('file', bytes, { filename: 'photo.jpg', contentType: 'image/jpeg' });

    const done = await upload(`/masjids/${id}/photo?rightsConfirmed=true`, await jpeg());
    expect([done.status, done.body]).toEqual([200, { cdnPurgeQueued: true }]); // no old photo, nothing to restrict
    expect(checked()).toEqual([]);
    const doc = await db().collection('masjids').findOne({ name: MASJID.name });
    expect(doc?.['photo_key']).toMatch(new RegExp(`^m/${id}/`));
    expect(typeof doc?.['photo_thumbhash']).toBe('string');

    expect((await upload(`/masjids/${id}/photo?rightsConfirmed=true`, Buffer.from('not an image'))).body).toMatchObject(
      {
        code: 'IMAGE_INVALID',
      },
    );
    // Replacing it is the takedown of a photo (DECISIONS #270): held, and restricted by the worker.
    const replaced = await upload(`/masjids/${id}/photo?rightsConfirmed=true`, await jpeg());
    expect([replaced.status, replaced.body]).toEqual([200, { cdnPurgeQueued: true }]);
    expect(checked()).toEqual([`photo ${id}`]);
    const after = await db().collection('masjids').findOne({ name: MASJID.name });
    expect(after?.['unused_media']).toMatchObject([{ key: String(doc?.['photo_key']), held: true }]);
    expect((await upload(`/masjids/${id}/photo`, await jpeg())).status).toBe(400);
    expect((await upload(`/masjids/${'0'.repeat(32)}/photo?rightsConfirmed=true`, await jpeg())).status).toBe(404);
  });
});

describe('GET /dashboard — attention and recent activity', () => {
  it('counts what waits and lists the newest audit entries', async () => {
    const body = (await asSuper('get', '/dashboard')).body as {
      attention: Record<string, number>;
      recentAudit: { action: string; at: string }[];
    };
    expect(body.attention).toEqual({
      payments: expect.any(Number) as unknown,
      reports: expect.any(Number) as unknown,
      grievances: expect.any(Number) as unknown,
      libraryDrafts: expect.any(Number) as unknown,
      registrations: expect.any(Number) as unknown,
      deletionRequests: expect.any(Number) as unknown,
    });
    expect(body.recentAudit.length).toBeGreaterThan(0);
    expect(body.recentAudit.length).toBeLessThanOrEqual(8);
    expect(body.recentAudit[0]?.action).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });
});
