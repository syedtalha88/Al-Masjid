// PHASE_09 T9.1, docs/security/ABUSE_TESTS.md A1 — IDOR on every admin route, over HTTP as api-admin's own database user.
// The list of routes comes from the route definitions: a new route without a case here fails the first test.
//   1. Another masjid's admin on a masjid's own path → the uniform 404 `MASJID_NOT_FOUND`.
//   2. Another masjid's row id on the attacker's own masjid path → 404 `…_NOT_FOUND`, as for an unknown id.
//   3. Another masjid's photo, recording or row id inside a body → refused.
//   After every attack the whole database is as before. Then the rightful admin sends the same requests and succeeds:
//   the ids were real and the bodies valid, so nothing above was refused for another reason.
//   A community member of the masjid (DECISIONS #253): 403 on every route not marked `members`, and never another
//   person's post.
//   Another role in a masjid (F119) opens and closes only that masjid's routes, from the next request on.
//   4. Every `/api/super` route → 403 for a masjid admin, 401 without a session.
// Placeholder texts only.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { processUserHandle } from '@mc/db/testing';
import { LIBRARY_IMPORT_FORMAT } from '@mc/shared/contracts';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { HttpMethod } from '../src/http/define-route.ts';
import { processPaymentActivate } from '../src/jobs/payments/activate.ts';
import { fileMediaStore } from '../src/media/store.ts';
import type { JobQueues } from '../src/queue/queues.ts';
import { mockVideoLookup, type VideoLookup } from '../src/video/youtube.ts';
import { silentLogger } from './helpers.ts';
import { CSRF, superHarness } from './super-harness.ts';

const noQueues = { enqueue: () => Promise.resolve() } as unknown as JobQueues; // only `enqueue` is called
let mediaDir = '';
let lookup: VideoLookup | undefined;
const { app, routes, asSuper, stepUp, register, db, testDatabase, clock, activatePaymentNotice } = superHarness(
  'tenant_isolation',
  undefined,
  {
    paymentHoldMinutes: 1,
    video: {
      lookup: (id) => {
        if (!lookup) throw new Error('no lookup');
        return lookup.lookup(id);
      },
    },
    media: {
      get store() {
        return fileMediaStore(mediaDir);
      },
      origin: 'https://media.test',
    },
  },
);

/** What the second masjid owns: one real row of every kind that a route names by id. */
interface Ids {
  special: string;
  item: string;
  ruqyah: string;
  contact: string;
  campaign: string;
  beneficiary: string;
  /** A second person: a closed one can't be deleted. */
  beneficiaryToClose: string;
  video: string;
  /** Verified entries of the shared library (not a tenant's). */
  dua: string;
  dhikr: string;
  hadith: string;
}
interface Case {
  /** The row behind `:id` / `:itemId`. */
  readonly row?: Exclude<keyof Ids, 'dua' | 'dhikr' | 'hadith'>;
  readonly weekStart?: string;
  readonly query?: string;
  /** `rev`: the timings' first saved version; `updatedAt`: of a post, made at the test clock's time. */
  readonly ifMatch?: 'rev' | 'updatedAt';
  readonly body?: object | ((ids: Ids) => object);
  readonly file?: 'photo' | 'voice';
}

const offset = (jamaatOffsetMin: number) => ({
  adhanMode: 'auto',
  adhanAdjustMin: 0,
  jamaatMode: 'offset',
  jamaatOffsetMin,
});
const TIMINGS = {
  prayers: { fajr: offset(20), dhuhr: offset(15), asr: offset(15), maghrib: offset(5), isha: offset(15) },
  jumuah: [{ seq: 1, jamaatTime: '13:30' }],
  notify: false,
};
const SPECIAL = {
  type: 'taraweeh',
  date: '2026-11-20',
  label: 'Test label',
  times: [{ time: '20:30' }],
  notify: false,
};
const NOTICE = {
  content: { kind: 'text', title: 'Test post title', body: 'Test post body', locale: 'en' },
  category: 'general',
  isImportant: false,
};
const RUQYAH = {
  category: 'nazar',
  source: 'text',
  text: {
    arabic: 'نص تجريبي للاختبار',
    translation: 'Sample masjid text — test only.',
    translationLocale: 'en',
    reference: 'DEV-1',
  },
};
const CONTACT = {
  name: 'Test Contact',
  role: 'Sample role',
  topics: 'Sample topics',
  whatsapp: '+910000000001',
  audience: 'brothers',
  consentConfirmed: true,
};
const CAMPAIGN = {
  title: 'Test roof repair',
  purpose: 'repair',
  targetPaise: 10_000_000,
  startsOn: '2026-10-28',
  notify: false,
};
const PERSON = {
  displayName: 'Test A.',
  category: 'widow',
  reason: 'Sample reason for development — not a real person.',
  reasonLocale: 'en',
  vpa: 'testperson@okexample',
  payeeName: 'Test Person A',
  capPaise: 300_000,
  zakatEligible: false,
  consentConfirmed: true,
};
const VIDEO = {
  url: 'https://youtu.be/AbC_123-xYz',
  title: 'Test bayan title',
  speaker: 'Test Speaker',
  audience: 'everyone',
  locale: 'en',
  rightsConfirmed: true,
  notify: false,
};
const dua = (ids: Ids) => ({
  category: 'illness',
  message: 'Test dua request message.',
  locale: 'en',
  namePrivate: false,
  libraryId: ids.dua,
  notify: false,
});
const PEAKS = Array.from({ length: 48 }, (_, index) => (index * 5) % 256).join(',');

/**
 * One valid request for every route below `/masjids/:masjidId`, in an order that the rightful admin can send them in
 * (deletes last). A route that is missing here fails the test "every route has a case".
 */
const M = '/masjids/:masjidId';
const CASES: Readonly<Record<string, Case>> = {
  [`get ${M}`]: {},
  [`patch ${M}`]: { body: { hijriOffset: 1 } },
  [`get ${M}/stats`]: {},
  [`get ${M}/notifications/quota`]: {},
  [`get ${M}/notifications/jobs`]: {},
  [`get ${M}/timings`]: {},
  [`put ${M}/timings`]: { body: TIMINGS, ifMatch: 'rev' },
  [`get ${M}/timings/preview`]: { query: '?date=2026-10-29' },
  [`get ${M}/special`]: {},
  [`post ${M}/special`]: { body: { ...SPECIAL, date: '2026-11-21' } },
  [`patch ${M}/special/:id`]: { row: 'special', body: SPECIAL },
  [`post ${M}/images`]: { file: 'photo', query: '?purpose=announcement&rightsConfirmed=true' },
  [`post ${M}/photo`]: { file: 'photo', query: '?rightsConfirmed=true' },
  [`post ${M}/audio`]: { file: 'voice', query: `?rightsConfirmed=true&durationS=12.4&peaks=${PEAKS}` },
  [`get ${M}/templates`]: {},
  [`get ${M}/items`]: {},
  [`post ${M}/items/announcement`]: { body: { ...NOTICE, notify: false } },
  [`post ${M}/items/daily-content`]: {
    body: (ids) => ({ libraryId: ids.hadith, note: 'Test note', notify: false }),
  },
  [`post ${M}/items/dua`]: { body: dua },
  [`patch ${M}/items/:itemId`]: { row: 'item', ifMatch: 'updatedAt', body: { type: 'announcement', ...NOTICE } },
  [`post ${M}/change-requests`]: { body: { note: 'Test change request' } },
  [`get ${M}/ramadan`]: {},
  [`put ${M}/ramadan`]: { body: { start: '2027-02-08', end: '2027-03-09', sehriPrecaution: 10, iftarPrecaution: 3 } },
  [`get ${M}/library`]: {},
  [`get ${M}/library/suggestion`]: { query: '?kind=hadith' },
  [`get ${M}/adhkar`]: {},
  [`put ${M}/adhkar`]: { body: (ids) => ({ enabled: true, libraryIds: [ids.dhikr] }) },
  [`get ${M}/ruqyah`]: {},
  [`put ${M}/ruqyah/order`]: { body: (ids) => ({ ids: [ids.ruqyah] }) },
  [`post ${M}/ruqyah`]: { body: RUQYAH },
  [`patch ${M}/ruqyah/:id`]: { row: 'ruqyah', body: RUQYAH },
  [`get ${M}/contacts`]: {},
  [`post ${M}/contacts`]: { body: { ...CONTACT, whatsapp: '+910000000002' } },
  [`patch ${M}/contacts/:id`]: { row: 'contact', body: CONTACT },
  [`get ${M}/payment`]: {},
  [`post ${M}/payment/requests`]: { body: { vpa: 'test.masjid@okbank', payeeName: 'Test Masjid Committee' } },
  [`get ${M}/campaigns`]: {},
  [`post ${M}/campaigns`]: { body: { ...CAMPAIGN, title: 'Test second drive' } },
  [`patch ${M}/campaigns/:id`]: { row: 'campaign', body: { targetPaise: 20_000_000 } },
  [`post ${M}/campaigns/:id/received`]: { row: 'campaign', body: { receivedPaise: 1_000_000, notify: false } },
  [`post ${M}/campaigns/:id/complete`]: { row: 'campaign', body: {} },
  [`get ${M}/chanda`]: {},
  [`put ${M}/chanda/:weekStart`]: { weekStart: '2026-10-23', body: { amountPaise: 1_850_000, notify: false } },
  [`patch ${M}/chanda/settings`]: { body: { show: true } },
  [`get ${M}/beneficiaries`]: {},
  [`post ${M}/beneficiaries`]: { body: { ...PERSON, displayName: 'Test B.' } },
  [`get ${M}/beneficiaries/:id/private`]: { row: 'beneficiary' },
  [`patch ${M}/beneficiaries/:id`]: { row: 'beneficiary', body: PERSON },
  [`post ${M}/beneficiaries/:id/received`]: { row: 'beneficiary', body: { receivedPaise: 1_000 } },
  [`post ${M}/beneficiaries/:id/close`]: { row: 'beneficiaryToClose' },
  [`get ${M}/videos`]: {},
  [`post ${M}/videos/preview`]: { body: { url: VIDEO.url } },
  [`post ${M}/videos`]: { body: { ...VIDEO, url: 'https://youtu.be/AbC_123-xYy' } },
  [`patch ${M}/videos/:id`]: { row: 'video', ifMatch: 'updatedAt', body: { title: 'Test new title' } },
  [`delete ${M}/special/:id`]: { row: 'special' },
  [`delete ${M}/items/:itemId`]: { row: 'item' },
  [`delete ${M}/ruqyah/:id`]: { row: 'ruqyah' },
  [`delete ${M}/contacts/:id`]: { row: 'contact' },
  [`delete ${M}/beneficiaries/:id`]: { row: 'beneficiary' },
};

/**
 * Routes that name no masjid: they work before a login, or only on the caller's own account and session. The two that
 * take an id are attacked below; `admin-passkeys.int`, `admin-email.int`, `admin-google.int` and
 * `admin-registration.int` test the others.
 */
const OWN_ACCOUNT: readonly string[] = [
  'get /auth/invite/:token',
  'get /auth/me',
  'get /auth/sessions',
  'delete /auth/sessions',
  'delete /auth/sessions/:id',
  'post /auth/undertaking',
  'get /auth/passkeys',
  'get /auth/my-data',
  'post /auth/deletion-request',
  'delete /auth/deletion-request',
  'patch /auth/passkeys/:id',
  'delete /auth/passkeys/:id',
  'post /auth/passkeys/invite',
  'post /auth/logout',
  'put /auth/push',
  'delete /auth/push',
  'post /auth/register/options',
  'post /auth/register/verify',
  'post /auth/login/options',
  'post /auth/login/verify',
  'post /auth/step-up/options',
  'post /auth/step-up/verify',
  'get /auth/methods',
  'post /auth/email/start',
  'post /auth/email/verify',
  'post /auth/invite/email/start',
  'post /auth/invite/email/verify',
  'post /auth/step-up/email/start',
  'post /auth/step-up/email/verify',
  'get /auth/sign-in-methods',
  'post /auth/email/add/start',
  'post /auth/email/add/verify',
  'delete /auth/email',
  'post /auth/google/start',
  'get /auth/google/callback',
  'post /auth/register/email/start',
  'post /auth/register/email/verify',
  'get /auth/register/status',
  'post /auth/register',
];

let photo: Buffer | undefined;
const voice = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(64)]);
let attacker = { masjidId: '', cookie: '' };
let victim = { masjidId: '', cookie: '' };
/** A community member of the victim masjid (DECISIONS #253). */
let memberCookie = '';
let ids: Ids | undefined;
const victimIds = (): Ids => {
  if (!ids) throw new Error('no rows yet');
  return ids;
};
const outcome = (response: request.Response) => [response.status, (response.body as { code?: string }).code];

const updatedAt = () => `"${clock.now().toISOString()}"`;

/** Sends the case of `route` to `masjidId`'s path with `cookie`; `:id` is the victim's row. */
function send(route: string, masjidId: string, cookie: string | undefined) {
  const [method = '', path = ''] = route.split(' ');
  const { row, weekStart, query = '', ifMatch, body, file } = CASES[route] ?? {};
  const url = path
    .replace(':masjidId', masjidId)
    .replace(/:id|:itemId/u, row ? victimIds()[row] : '')
    .replace(':weekStart', weekStart ?? '');
  let call = request(app())[method as HttpMethod](`/api/admin${url}${query}`); // `method` comes from the route list
  if (cookie !== undefined) call = call.set('Cookie', cookie);
  if (method !== 'get') call = call.set(CSRF);
  if (ifMatch !== undefined) call = call.set('If-Match', ifMatch === 'rev' ? '"1"' : updatedAt());
  if (file)
    return call.attach('file', file === 'photo' ? (photo ?? voice) : voice, `test.${file === 'photo' ? 'jpg' : 'ogg'}`);
  return body === undefined ? call : call.send(typeof body === 'function' ? body(victimIds()) : body);
}

/** Everything in the database but what every request may write: the session's last use and the audit trail. */
async function snapshot(): Promise<string> {
  const names = (await db().listCollections({ type: 'collection' }).toArray()).map(({ name }) => name).sort();
  const kept = names.filter((name) => !['admin_sessions', 'audit_log'].includes(name) && !name.startsWith('system.'));
  const rows = await Promise.all(kept.map((name) => db().collection(name).find().sort({ _id: 1 }).toArray()));
  return JSON.stringify(Object.fromEntries(kept.map((name, index) => [name, rows[index]])));
}

/** A new active masjid with its owner. */
async function activeMasjid(name: string) {
  const masjid = await asSuper('post', '/masjids').send({
    name,
    area: 'Test Area',
    city: 'Hyderabad',
    state: 'Telangana',
    address: 'Test address',
    lat: 17.385,
    lng: 78.4867,
  });
  const masjidId = (masjid.body as { id: string }).id;
  await stepUp(true);
  const invited = await asSuper('post', '/admins').send({
    displayName: 'Test Imam',
    uiLocale: 'en',
    masjidId,
    role: 'owner',
  });
  const cookie = await register((invited.body as { inviteUrl: string }).inviteUrl);
  const { undertakingVersion } = (await asSuper('get', '/settings')).body as { undertakingVersion: string };
  const as = (method: 'post' | 'put', path: string) =>
    request(app())[method](`/api/admin${path}`).set('Cookie', cookie).set(CSRF);
  await as('post', '/auth/undertaking').send({ version: undertakingVersion });
  const timings = await as('put', `/masjids/${masjidId}/timings`).set('If-Match', '"0"').send(TIMINGS);
  expect(timings.status).toBe(200);
  expect((await asSuper('post', `/masjids/${masjidId}/activate`)).status).toBe(204);
  // An approved UPI ID: without one no campaign can start, and a refusal would prove nothing.
  const asked = await as('post', `/masjids/${masjidId}/payment/requests`).send({
    vpa: 'first.masjid@okbank',
    payeeName: 'Test Masjid Committee',
  });
  await stepUp(true);
  const approved = await asSuper('post', `/payments/${(asked.body as { id: string }).id}/approve`).send({});
  expect(approved.status).toBe(200);
  return { masjidId, cookie };
}

/** Placeholder library entries, imported and verified by the Super Admin; answers their ids by kind. */
async function library(kinds: readonly ('dhikr' | 'dua' | 'hadith')[]) {
  const entries = kinds.map((kind) => ({
    kind,
    arabic: 'نص تجريبي للاختبار',
    transliteration: { en: 'Sample transliteration — DEV ONLY' },
    translation: { en: 'Sample translation text for development. Not a real hadith.' },
    reference: `DEV-ISOLATION-${kind}`,
    source_name: 'Development fixture',
    source_license: 'N/A — not for production',
    tags: ['isolationtest'],
    ...(kind === 'dua' ? { dua_category: 'illness' } : {}),
  }));
  await stepUp(true);
  const bytes = Buffer.from(JSON.stringify({ format: LIBRARY_IMPORT_FORMAT, version: 1, entries }));
  await asSuper('post', '/library/import').attach('file', bytes, {
    filename: 'l.json',
    contentType: 'application/json',
  });
  const found: string[] = [];
  for (const { reference } of entries) {
    const listed = await asSuper('get', `/library?q=${encodeURIComponent(reference)}`);
    const id = (listed.body as { entries: { id: string }[] }).entries[0]?.id ?? '';
    expect((await asSuper('post', `/library/${id}/verify`).send({ verifiedBy: 'Test Reviewer' })).status).toBe(200);
    found.push(id);
  }
  return found;
}

beforeAll(async () => {
  mediaDir = await mkdtemp(join(tmpdir(), 'mc-isolation-'));
  photo = await sharp({ create: { width: 480, height: 360, channels: 3, background: '#607870' } })
    .jpeg()
    .toBuffer();
  lookup = mockVideoLookup(photo);
  await activatePaymentNotice();
  attacker = await activeMasjid('Test Masjid Attacker');
  victim = await activeMasjid('Test Masjid Victim');
  await stepUp(true);
  const invited = await asSuper('post', '/admins').send({
    displayName: 'Test Member',
    uiLocale: 'en',
    masjidId: victim.masjidId,
    role: 'member',
  });
  memberCookie = await register((invited.body as { inviteUrl: string }).inviteUrl);
  const { undertakingVersion } = (await asSuper('get', '/settings')).body as { undertakingVersion: string };
  await request(app())
    .post('/api/admin/auth/undertaking')
    .set('Cookie', memberCookie)
    .set(CSRF)
    .send({ version: undertakingVersion });
  // The worker's part after the waiting time: both UPI IDs become the live ones.
  clock.set(new Date(clock.now().getTime() + 60_000));
  const system = await processUserHandle(testDatabase(), 'mc_system');
  try {
    await processPaymentActivate({ db: system.handle, queues: noQueues, clock, logger: silentLogger() });
  } finally {
    await system.dispose();
  }
  const [duaId = '', dhikrId = '', hadithId = ''] = await library(['dua', 'dhikr', 'hadith']);
  const create = async (path: string, body: object) => {
    const response = await request(app())
      .post(`/api/admin/masjids/${victim.masjidId}${path}`)
      .set('Cookie', victim.cookie)
      .set(CSRF)
      .send(body);
    const created = response.body as { id?: string; item?: { id: string }; entry?: { id: string } };
    const id = created.id ?? created.item?.id ?? created.entry?.id;
    if (response.status !== 201 || id === undefined)
      throw new Error(`${path}: ${String(response.status)} ${JSON.stringify(response.body)}`);
    return id;
  };
  ids = {
    dua: duaId,
    dhikr: dhikrId,
    hadith: hadithId,
    special: await create('/special', SPECIAL),
    item: await create('/items/announcement', { ...NOTICE, notify: false }),
    ruqyah: await create('/ruqyah', RUQYAH),
    contact: await create('/contacts', CONTACT),
    campaign: await create('/campaigns', CAMPAIGN),
    beneficiary: await create('/beneficiaries', PERSON),
    beneficiaryToClose: await create('/beneficiaries', { ...PERSON, displayName: 'Test C.' }),
    video: await create('/videos', VIDEO),
  };
});

afterAll(async () => {
  await rm(mediaDir, { recursive: true, force: true });
});

const names = Object.keys(CASES);

describe('A1 — another masjid is out of reach on every admin route', () => {
  it('every admin route has a case here (a new route must be added to CASES or OWN_ACCOUNT)', () => {
    const defined = routes().routes.map((route) => `${route.method} ${route.path}`);
    expect([...names, ...OWN_ACCOUNT].sort()).toEqual([...defined].sort());
    // Only a route without a masjid may skip the attack, and a second id must name the row it stands for.
    expect(OWN_ACCOUNT.filter((route) => route.includes('masjid'))).toEqual([]);
    for (const route of names)
      expect(CASES[route]?.row !== undefined, route).toBe(/:id|:itemId/u.test(route.replace(':masjidId', '')));
  });

  it.each(names)('%s: 404 for the admin of another masjid, 401 without a session, nothing changes', async (route) => {
    const before = await snapshot();
    expect(outcome(await send(route, victim.masjidId, attacker.cookie))).toEqual([404, 'MASJID_NOT_FOUND']);
    expect(outcome(await send(route, victim.masjidId, undefined))).toEqual([401, 'SESSION_REQUIRED']);
    expect(await snapshot()).toBe(before);
  });

  it.each(names.filter((route) => CASES[route]?.row !== undefined))(
    "%s: another masjid's id on the own masjid's path is an unknown id",
    async (route) => {
      const before = await snapshot();
      const [status, code] = outcome(await send(route, attacker.masjidId, attacker.cookie));
      expect(status).toBe(404);
      expect(code).toMatch(/^(?!MASJID)[A-Z_]+_NOT_FOUND$/u);
      expect(await snapshot()).toBe(before);
    },
  );

  it("another masjid's photo, recording or entry inside a body is refused", async () => {
    const image = {
      key: `m/${victim.masjidId}/0b7f6c2e-1d4a-4f3b-9c8e-000000000001`,
      thumbhash: 'A'.repeat(28),
      rightsConfirmed: true,
    };
    const recording = { key: `m/${victim.masjidId}/a/0b7f6c2e-1d4a-4f3b-9c8e-000000000001`, durationS: 12 };
    const note = { ...recording, peaks: PEAKS.split(',').map(Number) };
    const own = await request(app())
      .post(`/api/admin/masjids/${attacker.masjidId}/items/announcement`)
      .set('Cookie', attacker.cookie)
      .set(CSRF)
      .send({ ...NOTICE, notify: false });
    const ownItem = (own.body as { item: { id: string } }).item.id;
    const before = await snapshot();
    const attempts = [
      ['post', '/items/announcement', { ...NOTICE, category: 'event', image, notify: false }],
      ['post', '/items/announcement', { ...NOTICE, voice: note, notify: false }],
      ['patch', `/items/${ownItem}`, { type: 'announcement', ...NOTICE, category: 'event', image }],
      ['post', '/items/dua', { ...dua(victimIds()), voice: note }],
      ['post', '/campaigns', { ...CAMPAIGN, cover: image }],
      [
        'post',
        '/ruqyah',
        { category: 'general', source: 'audio', title: 'Test title', audio: { ...recording, rightsConfirmed: true } },
      ],
      ['put', '/ruqyah/order', { ids: [victimIds().ruqyah] }],
    ] as const;
    const attempt = ([method, path]: (typeof attempts)[number], body: unknown) =>
      request(app())
        [method](`/api/admin/masjids/${attacker.masjidId}${path}`)
        .set('Cookie', attacker.cookie)
        .set(CSRF)
        .set('If-Match', updatedAt())
        .send(body as object);
    for (const entry of attempts) {
      const response = await attempt(entry, entry[2]);
      expect([400, 404, 409], `${entry[1]} ${JSON.stringify(response.body)}`).toContain(response.status);
    }
    expect(await snapshot()).toBe(before);
    // Control: with files of the own masjid the same bodies are fine, so it was the owner that was refused.
    for (const entry of attempts.filter(([, path]) => path !== '/ruqyah/order')) {
      const body: unknown = JSON.parse(JSON.stringify(entry[2]).replaceAll(victim.masjidId, attacker.masjidId));
      const response = await attempt(entry, body);
      expect(response.status, `${entry[1]} ${JSON.stringify(response.body)}`).toBeLessThan(300);
    }
  });

  it("another admin's session and passkey cannot be ended or renamed", async () => {
    const as = (cookie: string, method: 'get' | 'patch' | 'delete', path: string) =>
      request(app())[method](`/api/admin/auth${path}`).set('Cookie', cookie).set(CSRF);
    const firstId = (body: unknown) => /"id":"([^"]+)"/u.exec(JSON.stringify(body))?.[1] ?? '';
    const session = firstId((await as(victim.cookie, 'get', '/sessions')).body);
    const passkey = firstId((await as(victim.cookie, 'get', '/passkeys')).body);
    expect([session, passkey]).not.toContain('');
    const before = await snapshot();
    // 204 as for an unknown id; the session goes on, as the last line shows.
    expect((await as(attacker.cookie, 'delete', `/sessions/${session}`)).status).toBe(204);
    expect((await as(attacker.cookie, 'patch', `/passkeys/${passkey}`).send({ label: 'Mine' })).status).toBe(404);
    // Deleting needs a fresh step-up first, so it stops even earlier; with one, see admin-passkeys.int.
    expect([403, 404]).toContain((await as(attacker.cookie, 'delete', `/passkeys/${passkey}`)).status);
    expect(await snapshot()).toBe(before);
    expect((await as(victim.cookie, 'get', '/me')).status).toBe(200);
  });

  /** What a community member may use: written down here, not read from the code (DECISIONS #253). */
  const MEMBER_ROUTES: readonly string[] = [
    `get ${M}`,
    `get ${M}/stats`,
    `get ${M}/notifications/quota`,
    `get ${M}/timings`,
    `get ${M}/templates`,
    `get ${M}/library`,
    `get ${M}/library/suggestion`,
    `get ${M}/items`,
    `post ${M}/images`,
    `post ${M}/audio`,
    `post ${M}/items/announcement`,
    `post ${M}/items/daily-content`,
    `post ${M}/items/dua`,
    `patch ${M}/items/:itemId`,
    `delete ${M}/items/:itemId`,
  ];

  it('a community member: exactly the listed routes are open', () => {
    const open = routes().routes.filter((route) => route.members);
    expect(open.map((route) => `${route.method} ${route.path}`).sort()).toEqual([...MEMBER_ROUTES].sort());
  });

  it.each(names.filter((route) => !MEMBER_ROUTES.includes(route)))(
    '%s: 403 for a community member, nothing changes',
    async (route) => {
      const before = await snapshot();
      expect(outcome(await send(route, victim.masjidId, memberCookie))).toEqual([403, 'FORBIDDEN']);
      expect(await snapshot()).toBe(before);
    },
  );

  it("a community member neither sees, edits nor deletes someone else's post", async () => {
    const before = await snapshot();
    const listed = await send(`get ${M}/items`, victim.masjidId, memberCookie);
    expect((listed.body as { items: unknown[] }).items).toEqual([]);
    for (const route of [`patch ${M}/items/:itemId`, `delete ${M}/items/:itemId`]) {
      expect(outcome(await send(route, victim.masjidId, memberCookie)), route).toEqual([404, 'ITEM_NOT_FOUND']);
    }
    expect(await snapshot()).toBe(before);
  });

  it('a community member posts, then edits and deletes their own post; the other listed routes answer', async () => {
    for (const route of MEMBER_ROUTES.filter((entry) => !entry.includes(':itemId'))) {
      const response = await send(route, victim.masjidId, memberCookie);
      expect(response.status, `${route} ${JSON.stringify(response.body)}`).toBeLessThan(300);
    }
    const own = (await send(`get ${M}/items`, victim.masjidId, memberCookie)).body as {
      items: { id: string; item: { type: string } }[];
    };
    expect(own.items.map((entry) => entry.item.type).sort()).toEqual(['announcement', 'daily_content', 'dua_request']);
    const notice = own.items.find((entry) => entry.item.type === 'announcement')?.id ?? '';
    const change = (method: 'patch' | 'delete') =>
      request(app())
        [method](`/api/admin/masjids/${victim.masjidId}/items/${notice}`)
        .set('Cookie', memberCookie)
        .set(CSRF)
        .set('If-Match', updatedAt());
    const edited = await change('patch').send({ type: 'announcement', ...NOTICE, category: 'event' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await change('delete')).status).toBe(204);
  });

  it('control: the same requests succeed for the rightful admin', async () => {
    for (const route of names) {
      const response = await send(route, victim.masjidId, victim.cookie);
      expect(response.status, `${route} ${JSON.stringify(response.body)}`).toBeLessThan(300);
    }
  });
});

describe('another role (F119)', () => {
  it('applies from the next request on, in that masjid only', async () => {
    const people = (
      (await asSuper('get', `/admins?masjidId=${victim.masjidId}`)).body as { admins: { id: string; role: string }[] }
    ).admins;
    const id = (role: string) => people.find((person) => person.role === role)?.id ?? '';
    const [ownerId, memberId] = [id('owner'), id('member')];
    await stepUp(true);
    const change = (adminId: string, masjidId: string, role: string) =>
      asSuper('patch', `/admins/${adminId}/masjids/${masjidId}`).send({ role });
    const chanda = async (masjidId: string, cookie: string) =>
      (await request(app()).get(`/api/admin/masjids/${masjidId}/chanda`).set('Cookie', cookie)).status;
    const askUpi = async () =>
      outcome(
        await request(app())
          .post(`/api/admin/masjids/${victim.masjidId}/payment/requests`)
          .set('Cookie', memberCookie)
          .set(CSRF)
          .send({ vpa: 'second.masjid@okbank', payeeName: 'Test Masjid Committee' }),
      );

    expect(await chanda(victim.masjidId, memberCookie)).toBe(403);
    // Not through a masjid they don't belong to.
    expect(outcome(await change(memberId, attacker.masjidId, 'owner'))).toEqual([404, 'NOT_MEMBER']);
    expect(await chanda(victim.masjidId, memberCookie)).toBe(403);

    expect((await change(memberId, victim.masjidId, 'editor')).status).toBe(204);
    expect(await chanda(victim.masjidId, memberCookie)).toBe(200);
    expect(await chanda(attacker.masjidId, memberCookie)).toBe(404);
    expect(await askUpi()).toEqual([403, 'PAYMENT_OWNER_ONLY']);

    // The handover: an owner who can log in, then the first one steps down and loses what a member may not see.
    expect(outcome(await change(ownerId, victim.masjidId, 'member'))).toEqual([409, 'LAST_OWNER']);
    expect((await change(memberId, victim.masjidId, 'owner')).status).toBe(204);
    expect((await change(ownerId, victim.masjidId, 'member')).status).toBe(204);
    expect(await chanda(victim.masjidId, victim.cookie)).toBe(403);
    expect(await chanda(victim.masjidId, memberCookie)).toBe(200);
    expect(await chanda(attacker.masjidId, attacker.cookie)).toBe(200);
    const theirs = (await send(`get ${M}/items`, victim.masjidId, victim.cookie)).body as {
      items: { item: { type: string }; author?: unknown }[];
    };
    // Who posted what is for owners and editors only (F120).
    for (const row of theirs.items) expect(row).not.toHaveProperty('author');
    const all = (await send(`get ${M}/items`, victim.masjidId, memberCookie)).body as { items: { author?: unknown }[] };
    expect(all.items.length).toBeGreaterThan(theirs.items.length);
    for (const row of all.items) expect(row.author).toEqual({ name: expect.any(String) as string });
    expect(theirs.items.length).toBeGreaterThan(0);
    // Of their own posts only the kinds a member may post; the campaign and the special date are out of reach.
    for (const { item } of theirs.items) expect(['announcement', 'daily_content', 'dua_request']).toContain(item.type);
  });
});

describe('A1 — the Super Admin routes', () => {
  it('every one answers 403 to a masjid admin and 401 without a session', async () => {
    const defined = routes().superRoutes;
    expect(defined.length).toBeGreaterThan(50);
    const before = await snapshot();
    for (const { method, path } of defined) {
      const url = `/api/super${path.replace(/:[A-Za-z]+/gu, victimIds().item)}`;
      const plain = () => request(app())[method](url).set(CSRF);
      expect(outcome(await plain().set('Cookie', attacker.cookie)), `${method} ${path}`).toEqual([403, 'FORBIDDEN']);
      expect(outcome(await plain()), `${method} ${path}`).toEqual([401, 'SESSION_REQUIRED']);
    }
    expect(await snapshot()).toBe(before);
  });
});
