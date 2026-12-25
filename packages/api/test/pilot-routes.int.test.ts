// T9.8 (DECISIONS #220) — pilot masjids end to end: the Super Admin marks a masjid (audited), the masjid list and the
// dashboard can be limited to the marked ones, and the word never leaves the Super Admin's API — not in any answer of
// api-public (as `mc_public`) nor in what the masjid's own admin gets.
import { idText } from '@mc/db';
import { seedId } from '@mc/db/seed';
import { processUserHandle } from '@mc/db/testing';
import { superDashboardSchema, superMasjidDetailSchema, superMasjidListSchema } from '@mc/shared/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPublicApp } from '../src/app.ts';
import { deviceAuthenticator } from '../src/auth/device.ts';
import { memoryRateLimiter } from '../src/http/rate-limit.ts';
import { runDevSeed } from '../src/jobs/seed.ts';
import { apiPublicRoutes } from '../src/routes/index.ts';
import { silentLogger } from './helpers.ts';
import { CSRF, superHarness } from './super-harness.ts';

const NOW = new Date('2026-12-23T06:30:00Z');
const harness = superHarness('pilot-routes', NOW);
const { asSuper, stepUp, app, clock } = harness;
const ALPHA = idText(seedId('masjid-alpha'));
const BETA = idText(seedId('masjid-beta'));

let asPublic: Awaited<ReturnType<typeof processUserHandle>> | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const publicApp = () => {
  if (!asPublic) throw new Error('no mc_public handle');
  const db = asPublic.handle;
  return createPublicApp({
    logger: silentLogger(),
    release: 't',
    trustedProxyMode: 'none',
    clock,
    rateLimiter: memoryRateLimiter(),
    authenticateDevice: deviceAuthenticator({ db, clock }),
    routes: apiPublicRoutes({ db, turnstile: () => Promise.resolve(true) }),
  }).app;
};
const mark = (id: string, pilot: unknown) => asSuper('patch', `/masjids/${id}/pilot`).send({ pilot });
const pilotIds = async (query: string) =>
  superMasjidListSchema.parse((await asSuper('get', `/masjids${query}`)).body).masjids.map((row) => row.id);

beforeAll(async () => {
  asPublic = await processUserHandle(harness.testDatabase(), 'mc_public');
  asSystem = await processUserHandle(harness.testDatabase(), 'mc_system');
  await runDevSeed(asSystem.handle, 'local', NOW);
});
afterAll(async () => {
  await asPublic?.dispose();
  await asSystem?.dispose();
});

describe('pilot masjids (T9.8)', () => {
  it('marking: strict body, unknown masjid 404, no step-up needed; answers whether it changed; audited', async () => {
    expect((await mark(ALPHA, 'yes')).status).toBe(400);
    expect((await asSuper('patch', `/masjids/${ALPHA}/pilot`).send({ pilot: true, status: 'active' })).status).toBe(
      400,
    );
    expect((await mark('8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70', true)).status).toBe(404);
    expect((await mark('not-a-uuid', true)).status).toBe(404);
    // The profile edit cannot carry it.
    const patched = await asSuper('patch', `/masjids/${ALPHA}`).send({ area: 'Test Area', pilot: true });
    expect(patched.status).toBe(400);

    const first = await mark(ALPHA, true);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ pilot: true, changed: true });
    expect((await mark(ALPHA, true)).body).toEqual({ pilot: true, changed: false });
    const audit = await asSuper('get', `/audit?masjid=${ALPHA}&action=masjid.pilot`);
    expect(audit.body).toMatchObject({
      entries: [{ action: 'masjid.pilot', actorType: 'super_admin', masjidId: ALPHA, meta: { pilot: true } }],
    });
  });

  it('the masjid page, the list filter and the dashboard filter', async () => {
    const detail = async (id: string) =>
      superMasjidDetailSchema.parse((await asSuper('get', `/masjids/${id}`)).body).masjid.pilot;
    expect([await detail(ALPHA), await detail(BETA)]).toEqual([true, false]);
    expect(await pilotIds('?pilot=true')).toEqual([ALPHA]);
    expect(await pilotIds('?pilot=true&status=suspended')).toEqual([]);
    expect(await pilotIds('')).toEqual(expect.arrayContaining([ALPHA, BETA]));
    for (const path of ['/masjids', '/dashboard']) {
      expect((await asSuper('get', `${path}?pilot=false`)).status, path).toBe(400); // absent = all; nothing else
    }

    const all = superDashboardSchema.parse((await asSuper('get', '/dashboard')).body);
    const pilot = superDashboardSchema.parse((await asSuper('get', '/dashboard?pilot=true')).body);
    expect(pilot.counts).toEqual({ pending: 0, active: 1, suspended: 0, deleted: 0 });
    expect(all.counts.active).toBe(4);
    expect(pilot.recentAudit.every((entry) => entry.masjidId === ALPHA)).toBe(true);
    expect(pilot.attention).toEqual(all.attention);
    expect(pilot.sla).toEqual(all.sla);
  });

  it('never in an api-public answer about the marked masjid', async () => {
    const versions = await request(publicApp()).get(`/api/v1/masjids/versions?ids=${ALPHA}`);
    const v = String((versions.body as Record<string, { v: number }>)[ALPHA]?.v);
    const paths = [
      '/api/v1/config',
      '/api/v1/masjids/resolve/TESTA001',
      `/api/v1/masjids/versions?ids=${ALPHA}`,
      `/api/v1/masjids/${ALPHA}/bundle?v=${v}`,
      `/api/v1/masjids/${ALPHA}/feed?v=${v}&aud=brothers`,
    ];
    for (const path of paths) {
      const response = await request(publicApp()).get(path);
      expect(response.status, path).toBe(200);
      expect(response.text, path).not.toMatch(/pilot/iu);
    }
  });

  it("never in what the masjid's own admin gets; the admin cannot set it", async () => {
    await stepUp(true);
    const created = await asSuper('post', '/admins').send({
      displayName: 'Test Imam',
      uiLocale: 'en',
      masjidId: ALPHA,
      role: 'owner',
    });
    const cookie = await harness.register((created.body as { inviteUrl: string }).inviteUrl);
    for (const path of ['/auth/me', `/masjids/${ALPHA}`, `/masjids/${ALPHA}/stats`, `/masjids/${ALPHA}/items`]) {
      const response = await request(app()).get(`/api/admin${path}`).set('Cookie', cookie);
      expect(response.status, path).toBe(200);
      expect(response.text, path).not.toMatch(/pilot/iu);
    }
    const refused = await request(app())
      .patch(`/api/super/masjids/${ALPHA}/pilot`)
      .set(CSRF)
      .set('Cookie', cookie)
      .send({ pilot: false });
    expect(refused.status).toBe(403);
    expect((await mark(ALPHA, false)).body).toEqual({ pilot: false, changed: true });
    expect(await pilotIds('?pilot=true')).toEqual([]);
  });
});
