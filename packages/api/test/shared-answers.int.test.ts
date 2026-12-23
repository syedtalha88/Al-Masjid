// DECISIONS #234 (T9.2) — answers shared for a second must not outlive a takedown, a switched-off UPI ID or a suspension.
// The real admin routes make the change (mc_admin), the real public app answers (mc_public), and the public answers are
// asked for right before and right after, without waiting out the second.
import { idText, isId } from '@mc/db';
import { seedId, seedPublicId } from '@mc/db/seed';
import { processUserHandle } from '@mc/db/testing';
import { feedPageSchema, masjidBundleSchema } from '@mc/shared/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPublicApp } from '../src/app.ts';
import { deviceAuthenticator } from '../src/auth/device.ts';
import { memoryRateLimiter } from '../src/http/rate-limit.ts';
import { runDevSeed } from '../src/jobs/seed.ts';
import { apiPublicRoutes } from '../src/routes/index.ts';
import { silentLogger } from './helpers.ts';
import { superHarness } from './super-harness.ts';

const NOW = new Date('2026-11-13T06:30:00Z');
const ALPHA = idText(seedId('masjid-alpha'));
const DELTA = idText(seedId('masjid-delta')); // the seed's masjid with UPI details
const { asSuper, stepUp, clock, db, testDatabase } = superHarness('shared-answers', NOW);

let asPublic: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let publicApp: ReturnType<typeof createPublicApp>['app'] | undefined;
const get = async (path: string) => {
  if (!publicApp) throw new Error('no public app');
  const response = await request(publicApp).get(`/api/v1/masjids/${path}`);
  expect(response.status, path).toBe(200);
  return response.body as unknown;
};
/** The masjid as a phone reads it now: its version, then twenty phones at once, who share the builds. */
async function read(masjidId = ALPHA) {
  const v = (await get(`versions?ids=${masjidId}`)) as Record<string, { v: number }>;
  const version = String(v[masjidId]?.v);
  const answers = await Promise.all(
    Array.from({ length: 20 }, async () => ({
      bundle: masjidBundleSchema.parse(await get(`${masjidId}/bundle?v=${version}`)),
      feed: feedPageSchema.parse(await get(`${masjidId}/feed?v=${version}`)),
    })),
  );
  const [first] = answers;
  if (!first) throw new Error('no answer');
  for (const answer of answers) expect(answer).toEqual(first);
  return {
    vpa: first.bundle.status === 'active' ? first.bundle.payment?.vpa : undefined,
    status: first.bundle.status,
    posts: first.feed.items.map((item) => item.publicId),
  };
}
const idOf = async (collection: string, filter: Record<string, unknown>) => {
  const id: unknown = (await db().collection(collection).findOne(filter))?.['_id'];
  if (!isId(id)) throw new Error(`nothing in ${collection}`);
  return idText(id);
};

beforeAll(async () => {
  const asSystem = await processUserHandle(testDatabase(), 'mc_system');
  try {
    await runDevSeed(asSystem.handle, 'local', NOW);
  } finally {
    await asSystem.dispose();
  }
  asPublic = await processUserHandle(testDatabase(), 'mc_public');
  publicApp = createPublicApp({
    logger: silentLogger(),
    release: 't',
    trustedProxyMode: 'none',
    clock,
    rateLimiter: memoryRateLimiter(),
    authenticateDevice: deviceAuthenticator({ db: asPublic.handle, clock }),
    routes: apiPublicRoutes({ db: asPublic.handle, turnstile: () => Promise.resolve(true) }),
  }).app;
  await stepUp(true);
});

afterAll(async () => {
  await asPublic?.dispose();
});

describe('shared answers and what must disappear at once', () => {
  it('a removed post is in no answer after the removal', async () => {
    const publicId = seedPublicId('alpha', 0);
    expect((await read()).posts).toContain(publicId);
    const id = await idOf('items', { public_id: publicId });
    const removed = await asSuper('post', `/items/${id}/remove`).send({ category: 'misleading' });
    expect(removed.status).toBe(200);
    expect((await read()).posts).not.toContain(publicId);
  });

  it('a switched-off UPI ID is in no answer after the switch', async () => {
    const id = await idOf('payment_profiles', { masjid_id: seedId('masjid-delta'), status: 'active' });
    expect((await read(DELTA)).vpa).toEqual(expect.any(String));
    // Phones keep asking while it is switched off: a build that began before must not serve the new version.
    const [stopped] = await Promise.all([
      asSuper('post', `/payments/${id}/stop`).send({ reason: 'Wrong account' }),
      read(DELTA).catch(() => undefined), // the version moves under them: a redirect is right
    ]);
    expect(stopped.status).toBe(200);
    expect((await read(DELTA)).vpa).toBeUndefined();
  });

  it('a suspended masjid answers "suspended" with an empty feed at once', async () => {
    expect((await read()).posts.length).toBeGreaterThan(0);
    const suspended = await asSuper('post', `/masjids/${ALPHA}/suspend`).send({ reason: 'Placeholder reason' });
    expect(suspended.status).toBe(204);
    expect(await read()).toEqual({ vpa: undefined, status: 'suspended', posts: [] });
  });
});
