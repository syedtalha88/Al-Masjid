// How long a request body may take and who may hold an upload place (03 §0, DECISIONS #247), over real connections: the
// admin app behind `startHttpServer`, with short limits. What the parser does with broken bodies is in upload.test.ts.
import { once } from 'node:events';
import { connect, type Socket } from 'node:net';

import { adminScope, parseId, superScope } from '@mc/db';
import { STEP_UP_WINDOW_MS } from '@mc/db/state';
import { UPLOAD_TIMEOUT_MS } from '@mc/shared/http';
import type { Logger } from 'pino';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';

import { createAdminApp } from '../src/app.ts';
import type { AuthedSession } from '../src/auth/session.ts';
import { defineRoute } from '../src/http/define-route.ts';
import { type RunningServer, startHttpServer } from '../src/http/server.ts';
import { HANDLER_WARN_MS, UPLOAD_STALL_MS, UPLOAD_TIME_MS } from '../src/http/upload.ts';
import { captureLogger, silentLogger } from './helpers.ts';

const ORIGIN = 'https://admin.test';
const id = (last: string) => {
  const parsed = parseId(`00000000-0000-4000-8000-00000000000${last}`);
  if (!parsed) throw new Error('test id');
  return parsed;
};
const OWN = id('1').toHexString();
const OTHER = id('2').toHexString();

interface Rights {
  readonly masjid?: string;
  readonly role?: 'owner' | 'editor';
  readonly readOnly?: boolean;
  readonly undertakingCurrent?: boolean;
  readonly stepUpAt?: Date;
}
/** The session of the admin named in the test's own header; every one belongs to the masjid OWN. */
const sessionOf = (
  admin: string,
  { masjid = '1', role = 'owner', readOnly = false, undertakingCurrent = true, stepUpAt }: Rights = {},
): AuthedSession => {
  const masjids = [{ id: id(masjid), role }];
  return {
    scope: adminScope({ adminId: id(admin), masjids }),
    session: {
      sessionId: id(admin),
      adminId: id(admin),
      role: 'masjid_admin',
      displayName: 'Test Admin',
      uiLocale: 'en',
      undertakingVersion: 'v1',
      undertakingCurrent,
      stepUpAt,
      masjids,
      readOnly,
      maintenanceBanner: undefined,
    },
  };
};

/** The same admin as a Super Admin, who made a step-up `ageMs` ago. */
const superOf = (admin: string, ageMs = 1_000): AuthedSession => {
  const stepUpAt = new Date(Date.now() - ageMs);
  const { session } = sessionOf(admin, { stepUpAt });
  return { scope: superScope(id(admin), stepUpAt), session: { ...session, role: 'super_admin', masjids: [] } };
};

const BODY_MS = 250;
const STALL_MS = 250;
const TOTAL_MS = 1_200;
const HEAD = '--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\n';
const END = '\r\n--b--\r\n';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let running: RunningServer | undefined;
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await running?.shutdown(10);
  running = undefined;
});

async function start(logger: Logger = silentLogger(), { env = 'test' } = {}) {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const seen = { handled: 0, limited: 0, role: '' };
  /** What the server knows about the admin; a test changes it while an upload is on its way. */
  const access: { of: (admin: string) => AuthedSession | null | Promise<null> } = { of: sessionOf };
  const limits = { maxBytes: 1_000, stallMs: STALL_MS, timeMs: TOTAL_MS, handlerWarnMs: 100 };
  const uploadRoute = (path: string, auth: 'session_step_up' | 'super' | 'super_step_up') =>
    defineRoute({
      method: 'post',
      path,
      summary: 'test',
      auth,
      upload: limits,
      request: { params: z.object({ masjidId: z.string().optional() }) },
      responses: { 201: z.object({ size: z.number() }) },
      handler: ({ file, reply }) => {
        seen.handled += 1;
        return reply(201, { size: file?.bytes.length ?? -1 });
      },
    });
  const files = defineRoute({
    method: 'post',
    path: '/masjids/:masjidId/files',
    summary: 'test',
    auth: 'session',
    upload: limits,
    request: { params: z.object({ masjidId: z.string() }), query: z.object({ hold: z.string().optional() }) },
    responses: { 201: z.object({ size: z.number() }) },
    handler: async ({ auth, file, query, reply }) => {
      seen.handled += 1;
      seen.role = auth.scope.kind === 'admin' ? (auth.scope.masjids[0]?.role ?? '') : auth.scope.kind;
      if (query.hold) await released;
      return reply(201, { size: file?.bytes.length ?? -1 });
    },
  });
  const things = defineRoute({
    method: 'post',
    path: '/things',
    summary: 'test',
    auth: 'session',
    request: { body: z.object({ name: z.string() }) },
    responses: { 201: z.object({ name: z.string() }) },
    handler: ({ body, reply }) => reply(201, { name: body.name }),
  });
  const { app } = createAdminApp({
    logger,
    release: 't',
    trustedProxyMode: 'none',
    adminOrigin: ORIGIN,
    routes: [
      files,
      things,
      uploadRoute('/masjids/:masjidId/checked', 'session_step_up'),
      uploadRoute('/library', 'super'),
      uploadRoute('/library-checked', 'super_step_up'),
    ],
    authenticate: (req) => {
      const admin = req.get('x-test-admin');
      return Promise.resolve(admin === undefined ? null : access.of(admin));
    },
    rateLimiter: {
      consume: () => {
        seen.limited += 1;
        return Promise.resolve({ allowed: true });
      },
    },
  });
  app.set('env', env);
  running = await startHttpServer(app, 0, '127.0.0.1', logger, { uploads: true, bodyTimeMs: BODY_MS });
  const { port } = running;

  /** Opens a POST that announces `length` bytes; the test sends them itself. */
  const open = (
    path: string,
    length: number,
    { admin = '3', type = 'multipart/form-data; boundary=b', headers = '' } = {},
  ) => {
    const socket = connect(port, '127.0.0.1');
    sockets.push(socket);
    const state = { answer: '' };
    socket.on('error', () => undefined);
    const closed = new Promise((resolve) => socket.once('close', resolve)); // also after a reset
    socket.on('data', (chunk) => (state.answer += chunk.toString()));
    socket.write(
      `POST /api/admin${path} HTTP/1.1\r\nHost: test\r\nOrigin: ${ORIGIN}\r\nX-MC-CSRF: 1\r\n` +
        (admin === '' ? '' : `X-Test-Admin: ${admin}\r\n`) +
        `${headers}Content-Type: ${type}\r\nContent-Length: ${String(length)}\r\n\r\n`,
    );
    const opened = performance.now();
    return {
      socket,
      send: (text: string) => socket.write(text),
      /** Status and code of the answer, and the time since the request was opened. */
      answered: async () => {
        while (!state.answer.includes('\r\n\r\n') && !socket.closed) await Promise.race([once(socket, 'data'), closed]);
        const status = Number(state.answer.slice(9, 12));
        return { status, code: /"code":"([A-Z_]+)"/.exec(state.answer)?.[1], ms: performance.now() - opened };
      },
      closed: async () => {
        await closed;
        return performance.now() - opened;
      },
      text: () => state.answer,
    };
  };
  const files_ = (masjid: string, query = '') => `/masjids/${masjid}/files${query}`;
  /** A complete small upload. */
  const upload = async (admin: string, query = '') => {
    const body = `${HEAD}x${END}`;
    const request = open(files_(OWN, query), body.length, { admin });
    request.send(body);
    return (await request.answered()).status;
  };
  return { open, upload, path: files_, release, seen, access };
}

describe('how long a body may take', () => {
  it('an upload may take longer than every other request, as long as something arrives', async () => {
    const { open, path } = await start();
    const content = 'x'.repeat(8);
    const request = open(path(OWN), HEAD.length + content.length + END.length);
    request.send(HEAD);
    for (const byte of content) {
      await sleep(80);
      request.send(byte);
    }
    request.send(END);
    const { status, ms } = await request.answered();
    expect(status).toBe(201);
    expect(ms).toBeGreaterThan(BODY_MS * 2);
  });

  it('an upload of which nothing more arrives → 400, the connection is closed and the place is free', async () => {
    const { open, path, upload } = await start();
    const stalled = ['3', '4'].map((admin) => {
      const request = open(path(OWN), 500, { admin });
      request.send(HEAD);
      return request;
    });
    await sleep(60);
    expect(await upload('5')).toBe(503); // both places are taken
    for (const request of stalled) {
      const { status, code, ms } = await request.answered();
      expect([status, code]).toEqual([400, 'REQUEST_TIMEOUT']);
      expect(ms).toBeGreaterThan(STALL_MS - 20);
      expect(ms).toBeLessThan(TOTAL_MS);
      await request.closed();
      expect(request.text()).toMatch(/\r\nConnection: close\r\n/i);
    }
    expect(await upload('5')).toBe(201);
    expect(await upload('3')).toBe(201);
  });

  it('an upload that never ends, however steadily it sends → 400 at the limit for the whole', async () => {
    const { open, path, upload } = await start();
    const request = open(path(OWN), 900);
    request.send(HEAD);
    const drip = setInterval(() => request.send('x'), 50);
    const { status, code, ms } = await request.answered();
    clearInterval(drip);
    expect([status, code]).toEqual([400, 'REQUEST_TIMEOUT']);
    expect(ms).toBeGreaterThan(TOTAL_MS - 50);
    expect(await upload('3')).toBe(201);
  });

  it('any other slow body is still cut at the short limit, however steadily it arrives', async () => {
    const { open } = await start();
    const request = open('/things', 200, { type: 'application/json' });
    const drip = setInterval(() => request.send(' '), 50);
    const { status, code, ms } = await request.answered();
    await request.closed();
    clearInterval(drip);
    expect([status, code]).toEqual([400, 'REQUEST_TIMEOUT']);
    expect(ms).toBeGreaterThan(BODY_MS - 20);
    expect(ms).toBeLessThan(TOTAL_MS);
  });

  it('the answer names the request, like every other problem', async () => {
    const { open } = await start();
    const request = open('/things', 200, { type: 'application/json', headers: 'X-Request-Id: test-request-1\r\n' });
    await request.answered();
    await request.closed();
    expect(request.text()).toMatch(/\r\nX-Request-Id: test-request-1\r\n/i);
    expect(request.text()).toContain('"requestId":"test-request-1"');
  });

  it('what fails after that answer goes to the log, never as raw text to stderr', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => {
      stderr.mockRestore();
    });
    const { logger, lines } = captureLogger();
    const { open, path, access } = await start(logger, { env: 'production' }); // Express prints nothing in 'test'
    access.of = () => sleep(BODY_MS * 2).then(() => null); // the login check outlasts the limit, and then refuses
    const request = open(path(OWN), 200, { headers: 'X-Request-Id: test-request-2\r\n' });
    expect((await request.answered()).status).toBe(400);
    await request.closed();
    await vi.waitFor(() => {
      expect(lines().filter((line) => line['msg'] === 'error after the answer was sent')).toMatchObject([
        { level: 'warn', requestId: 'test-request-2' },
      ]);
    });
    expect(stderr).not.toHaveBeenCalled();
  });

  it('an expectation the server does not know → 417, and the connection is closed', async () => {
    const { open, seen } = await start();
    const request = open('/things', 200, { type: 'application/json', headers: 'Expect: something\r\n' });
    expect((await request.answered()).status).toBe(417);
    expect(await request.closed()).toBeLessThan(BODY_MS);
    expect(request.text()).toMatch(/\r\nConnection: close\r\n/i);
    expect(seen.limited).toBe(0);
  });

  it('100-continue is still answered, and the body then has the same limit', async () => {
    const { open } = await start();
    const request = open('/things', 200, { type: 'application/json', headers: 'Expect: 100-continue\r\n' });
    await request.closed();
    expect(request.text()).toMatch(/^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 400 /);
    expect(request.text()).toContain('"code":"REQUEST_TIMEOUT"');
  });

  it('so is the rest of a body whose request was refused: no login, or no multipart route', async () => {
    const { open, path } = await start();
    for (const [request, refusal] of [
      [open(path(OWN), 900, { admin: '' }), 401],
      [open('/things', 900), 415],
    ] as const) {
      request.send(HEAD);
      const drip = setInterval(() => request.send('x'), 50);
      expect((await request.answered()).status).toBe(refusal);
      const ms = await request.closed();
      clearInterval(drip);
      expect(ms).toBeLessThan(TOTAL_MS);
    }
  });

  it('a request that is complete keeps its connection after the limit', async () => {
    const { open } = await start();
    const body = '{"name":"x"}';
    const request = open('/things', body.length, { type: 'application/json' });
    request.send(body);
    expect((await request.answered()).status).toBe(201);
    await sleep(BODY_MS + 100);
    expect(request.socket.closed).toBe(false);
  });

  it('the limits fit together: the app waits longer than the API, the API longer than a gap in the mobile network', () => {
    expect(UPLOAD_TIMEOUT_MS).toBeGreaterThanOrEqual(UPLOAD_TIME_MS + 30_000); // the store's own limit (media/store.ts)
    expect(UPLOAD_STALL_MS).toBeGreaterThan(15_000);
    expect(HANDLER_WARN_MS).toBeGreaterThan(30_000);
  });
});

describe('who holds a place', () => {
  it('one admin, one place: the second upload → 503, somebody else can still upload', async () => {
    const { open, path, upload } = await start();
    const first = open(path(OWN), HEAD.length + 1 + END.length, { admin: '3' });
    first.send(HEAD);
    await sleep(60);
    expect(await upload('3')).toBe(503);
    expect(await upload('4')).toBe(201);
    first.send(`x${END}`);
    expect((await first.answered()).status).toBe(201);
    expect(await upload('3')).toBe(201);
  });

  it("another masjid's id, or none → 404 before the body is read, without a place", async () => {
    const { open, path, upload, seen } = await start();
    for (const masjid of [OTHER, OTHER, 'nonsense']) {
      const request = open(path(masjid), 900);
      const { status, code, ms } = await request.answered(); // not one byte of the body was sent
      expect([status, code]).toEqual([404, 'MASJID_NOT_FOUND']);
      expect(ms).toBeLessThan(BODY_MS);
    }
    expect(seen.handled).toBe(0);
    expect(await upload('3')).toBe(201); // the refused ones are still open
  });

  it('a file announced as too large holds no place; its client gets 413 when it has finished sending', async () => {
    const { open, path, upload } = await start();
    const body = HEAD + 'x'.repeat(40_000) + END;
    const large = ['3', '4', '5'].map((admin) => open(path(OWN), body.length, { admin }));
    for (const request of large) request.send(body.slice(0, -10));
    await sleep(60);
    expect(await upload('3')).toBe(201);
    for (const request of large) {
      request.send(body.slice(-10));
      const { status, code } = await request.answered();
      expect([status, code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    }
  });

  it('an upload refused halfway gives its place back at once, not when the rest has arrived', async () => {
    const { open, path, upload, release } = await start();
    const wrong = HEAD.replace('name="file"', 'name="other"');
    const refused = open(path(OWN), wrong.length + 1 + END.length);
    refused.send(`${wrong}x`);
    await sleep(60);
    expect(await upload('3')).toBe(201);
    refused.send(END);
    const { status, code } = await refused.answered();
    expect([status, code]).toEqual([400, 'UPLOAD_INVALID']);
    // Given back once, not twice: two at a time are still the most.
    const held = [upload('4', '?hold=1'), upload('5', '?hold=1')];
    await sleep(60);
    expect(await upload('6')).toBe(503);
    release();
    expect(await Promise.all(held)).toEqual([201, 201]);
  });

  it('a handler that hangs is reported once and keeps its place until it has settled', async () => {
    const { logger, lines } = captureLogger();
    const { release, upload } = await start(logger);
    const reports = () => lines().filter((line) => String(line['msg']).startsWith('upload: the handler'));
    expect(await upload('3')).toBe(201);
    const held = upload('3', '?hold=1');
    await sleep(60);
    expect(reports()).toEqual([]);
    await sleep(200);
    expect(reports()).toMatchObject([{ level: 'error', route: '/masjids/:masjidId/files' }]);
    expect(await upload('3')).toBe(503);
    release();
    expect(await held).toBe(201);
    expect(await upload('3')).toBe(201);
    expect(reports()).toHaveLength(1);
  });
});

describe('rights are checked again when the file has arrived', () => {
  it.each([
    ['the session was ended', () => null, 401, 'SESSION_REQUIRED'],
    ['the admin left this masjid', (admin: string) => sessionOf(admin, { masjid: '2' }), 404, 'MASJID_NOT_FOUND'],
    ['read-only mode was switched on', (admin: string) => sessionOf(admin, { readOnly: true }), 503, 'READ_ONLY_MODE'],
  ] as const)('%s meanwhile → refused, nothing is done with the file', async (_name, later, status, code) => {
    const { open, path, upload, seen, access } = await start();
    const request = open(path(OWN), HEAD.length + 1 + END.length);
    request.send(HEAD);
    await sleep(60);
    access.of = later;
    request.send(`x${END}`);
    expect(await request.answered()).toMatchObject({ status, code });
    expect(seen.handled).toBe(0);
    access.of = sessionOf;
    expect(await upload('3')).toBe(201); // the place was given back
  });

  it('a role that changes meanwhile is the one the handler gets', async () => {
    const { open, path, seen, access } = await start();
    const request = open(path(OWN), HEAD.length + 1 + END.length);
    request.send(HEAD);
    await sleep(60);
    access.of = (admin) => sessionOf(admin, { role: 'editor' });
    request.send(`x${END}`);
    expect((await request.answered()).status).toBe(201);
    expect(seen).toMatchObject({ handled: 1, role: 'editor' });
  });

  const checked = `/masjids/${OWN}/checked`;
  // A second ago: the check notes its own time first, and a step-up even a millisecond later counts as not done.
  const now = () => new Date(Date.now() - 1_000);
  const old = () => new Date(Date.now() - STEP_UP_WINDOW_MS - 1_000);
  type Of = (admin: string) => AuthedSession;
  it.each<[string, string, Of, Of, string]>([
    [
      'a new undertaking has to be accepted',
      `/masjids/${OWN}/files`,
      (admin) => sessionOf(admin),
      (admin) => sessionOf(admin, { undertakingCurrent: false }),
      'UNDERTAKING_REQUIRED',
    ],
    [
      'the step-up of a masjid admin ran out',
      checked,
      (admin) => sessionOf(admin, { stepUpAt: now() }),
      (admin) => sessionOf(admin, { stepUpAt: old() }),
      'STEP_UP_REQUIRED',
    ],
    [
      'the step-up of a Super Admin ran out',
      '/library-checked',
      (admin) => superOf(admin),
      (admin) => superOf(admin, STEP_UP_WINDOW_MS + 1_000),
      'STEP_UP_REQUIRED',
    ],
    [
      'the person is no Super Admin any more',
      '/library',
      (admin) => superOf(admin),
      (admin) => sessionOf(admin),
      'FORBIDDEN',
    ],
  ])('%s meanwhile → 403, nothing is done with the file', async (_name, target, before, after, code) => {
    const { open, seen, access } = await start();
    const send = async (then: Of) => {
      access.of = before;
      const request = open(target, HEAD.length + 1 + END.length);
      request.send(HEAD);
      await sleep(60);
      access.of = then;
      request.send(`x${END}`);
      return request.answered();
    };
    expect(await send(after)).toMatchObject({ status: 403, code });
    expect(seen.handled).toBe(0);
    expect((await send(before)).status).toBe(201); // without the change it is let in, and the place was given back
  });

  it('the rate limits count an upload once', async () => {
    const { upload, seen } = await start();
    expect(await upload('3')).toBe(201);
    expect(seen).toMatchObject({ handled: 1, limited: 1 });
  });
});

describe('an upload route for a session names its masjid', () => {
  it.each(['/files', '/masjids/:id/files', '/masjids/:masjidIdOther/files'])('%s → refused when defined', (path) => {
    expect(() =>
      defineRoute({
        method: 'post',
        path,
        summary: 'test',
        auth: 'session',
        upload: { maxBytes: 1 },
        responses: { 204: z.undefined() },
        handler: ({ reply }) => reply(204, undefined),
      }),
    ).toThrow(/:masjidId/);
  });
});
