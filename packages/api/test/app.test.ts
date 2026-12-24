import { once } from 'node:events';
import { type AddressInfo, connect } from 'node:net';
import { gzipSync } from 'node:zlib';

import { problemSchema } from '@mc/shared/contracts';
import request from 'supertest';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';

import { createAdminApp, createPublicApp } from '../src/app.ts';
import { defineRoute, type RouteDefinition } from '../src/http/define-route.ts';
import { ApiProblem } from '../src/http/problem.ts';
import { redactPath } from '../src/http/request-logger.ts';
import { MAX_UPLOADS_IN_FLIGHT } from '../src/http/upload.ts';
import { PROBE_TIMEOUT_MS } from '../src/routes/health.ts';
import { captureLogger, silentLogger } from './helpers.ts';

const publicApp = (routes: RouteDefinition[] = [], logger = silentLogger()) =>
  createPublicApp({ logger, release: 'test-sha', trustedProxyMode: 'none', routes }).app;
const adminApp = () => createAdminApp({ logger: silentLogger(), release: 'test-sha', trustedProxyMode: 'none' }).app;

const expectProblem = (response: request.Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(response.headers['cache-control']).toBe('no-store');
  const body = JSON.parse(response.text) as Record<string, unknown>; // problem+json body
  expect(body).toMatchObject({ status, code, type: expect.stringMatching(/^urn:masjid-connect:problem:/) as unknown });
  expect(body).not.toHaveProperty('stack');
  // The wire contract the clients parse (requestJson in @mc/shared/http).
  expect(problemSchema.safeParse(body).success).toBe(true);
  return body;
};

describe('health (03 §3, 01 §10)', () => {
  const withProbes = (db: () => Promise<boolean>, redis: () => Promise<boolean>) =>
    createPublicApp({ logger: silentLogger(), release: 'test-sha', trustedProxyMode: 'none', health: { db, redis } })
      .app;
  const up = () => Promise.resolve(true);

  it('GET /api/v1/health: both dependencies up → 200 with the build version and nothing else', async () => {
    const response = await request(withProbes(up, up)).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, service: 'api-public', version: 'test-sha', db: 'ok', redis: 'ok' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('a dependency down, throwing or hanging → 503 naming which one', async () => {
    const down = await request(withProbes(up, () => Promise.resolve(false))).get('/api/v1/health');
    expect(down.status).toBe(503);
    expect(down.body).toMatchObject({ ok: false, db: 'ok', redis: 'down' });
    const thrown = await request(withProbes(() => Promise.reject(new Error('boom')), up)).get('/api/v1/health');
    expect(thrown.status).toBe(503);
    expect(thrown.body).toMatchObject({ ok: false, db: 'down', redis: 'ok' });
    expect(JSON.stringify(thrown.body)).not.toContain('boom');
    const started = Date.now();
    const hanging = await request(withProbes(() => new Promise<boolean>(() => undefined), up)).get('/api/v1/health');
    expect(hanging.body).toMatchObject({ ok: false, db: 'down' });
    expect(Date.now() - started).toBeLessThan(PROBE_TIMEOUT_MS + 1_000);
  });

  it('GET /api/admin/health without probes (tests only) reports them unchecked', async () => {
    const response = await request(adminApp()).get('/api/admin/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ok: true,
      service: 'api-admin',
      version: 'test-sha',
      db: 'unchecked',
      redis: 'unchecked',
    });
  });

  it('GET /api/admin/health/jobs: yes or no only — 503 when a problem, an error or no monitor (T9.5)', async () => {
    const ask = (jobsHealth?: () => Promise<boolean>) =>
      request(
        createAdminApp({
          logger: silentLogger(),
          release: 'test-sha',
          trustedProxyMode: 'none',
          ...(jobsHealth ? { jobsHealth } : {}),
        }).app,
      ).get('/api/admin/health/jobs');
    const fine = await ask(up);
    expect(fine.status).toBe(200);
    expect(fine.body).toEqual({ ok: true });
    expect(fine.headers['cache-control']).toBe('no-store');
    for (const bad of [() => Promise.resolve(false), () => Promise.reject(new Error('boom')), undefined]) {
      const response = await ask(bad);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ ok: false });
    }
    // Only api-admin can see the worker's traces; the public API has no such route.
    expect((await request(publicApp()).get('/api/v1/health/jobs')).status).toBe(404);
  });
});

describe('security headers (04 §7 — API JSON responses)', () => {
  it('sets the exact API header set and nothing that reveals the stack', async () => {
    const response = await request(publicApp()).get('/api/v1/health');
    expect(response.headers).toMatchObject({
      'content-security-policy': "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'",
      'strict-transport-security': 'max-age=63072000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-site',
      'x-frame-options': 'DENY',
      'permissions-policy': expect.stringContaining('microphone=()') as unknown,
    });
    expect(response.headers).not.toHaveProperty('x-powered-by');
    expect(response.headers).not.toHaveProperty('x-robots-tag');
    expect(response.headers).not.toHaveProperty('etag');
    expect(Object.keys(response.headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
  });

  it('admin responses are noindex', async () => {
    const response = await request(adminApp()).get('/api/admin/health');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('error responses carry the same headers', async () => {
    const response = await request(adminApp()).get('/api/admin/nope');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});

describe('routing', () => {
  it('unknown API route → problem+json 404', async () => {
    expectProblem(await request(publicApp()).get('/api/v1/does-not-exist'), 404, 'NOT_FOUND');
    const guarded = createAdminApp({
      logger: silentLogger(),
      release: 'test-sha',
      trustedProxyMode: 'none',
      adminOrigin: 'https://admin.test',
    }).app;
    const csrf = { Origin: 'https://admin.test', 'X-MC-CSRF': '1' };
    expectProblem(await request(guarded).post('/api/admin/does-not-exist').set(csrf), 404, 'NOT_FOUND');
  });

  it('api-admin: unsafe requests need the exact Origin AND X-MC-CSRF: 1 (03 §1), checked before routing', async () => {
    const app = createAdminApp({
      logger: silentLogger(),
      release: 'test-sha',
      trustedProxyMode: 'none',
      adminOrigin: 'https://admin.test',
    }).app;
    const post = (headers: Record<string, string>) => request(app).post('/api/admin/anything').set(headers);
    expectProblem(await post({}), 403, 'ORIGIN_REJECTED');
    expectProblem(await post({ 'X-MC-CSRF': '1' }), 403, 'ORIGIN_REJECTED');
    expectProblem(await post({ Origin: 'https://admin.test' }), 403, 'ORIGIN_REJECTED');
    expectProblem(await post({ Origin: 'https://evil.test', 'X-MC-CSRF': '1' }), 403, 'ORIGIN_REJECTED');
    expectProblem(await post({ Origin: 'https://admin.test', 'X-MC-CSRF': 'true' }), 403, 'ORIGIN_REJECTED');
    expectProblem(await post({ Origin: 'https://admin.test', 'X-MC-CSRF': '1' }), 404, 'NOT_FOUND');
    expect((await request(app).get('/api/admin/health')).status).toBe(200); // safe methods pass
    // No configured origin → every unsafe request is refused (fails closed).
    expectProblem(await request(adminApp()).delete('/api/admin/x').set({ 'X-MC-CSRF': '1' }), 403, 'ORIGIN_REJECTED');
    // The public app has no such guard (cookie-less, device auth).
    expectProblem(await request(publicApp()).post('/api/v1/does-not-exist'), 404, 'NOT_FOUND');
  });

  it('routes are case-sensitive and strict about trailing slashes', async () => {
    expectProblem(await request(publicApp()).get('/api/v1/HEALTH'), 404, 'NOT_FOUND');
    expectProblem(await request(publicApp()).get('/api/v1/health/'), 404, 'NOT_FOUND');
  });

  it('the public app does not serve admin routes and vice versa', async () => {
    expectProblem(await request(publicApp()).get('/api/admin/health'), 404, 'NOT_FOUND');
    expectProblem(await request(adminApp()).get('/api/v1/health'), 404, 'NOT_FOUND');
  });

  it('CORS preflight → 403, no CORS headers', async () => {
    const response = await request(publicApp())
      .options('/api/v1/health')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expectProblem(response, 403, 'CORS_NOT_ALLOWED');
    expect(response.headers).not.toHaveProperty('access-control-allow-origin');
  });
});

describe('request id', () => {
  it('generates one when absent and echoes a well-formed incoming one', async () => {
    const generated = await request(publicApp()).get('/api/v1/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const echoed = await request(publicApp()).get('/api/v1/health').set('X-Request-Id', 'abc12345-from-caddy');
    expect(echoed.headers['x-request-id']).toBe('abc12345-from-caddy');
  });

  it('replaces a malformed incoming id (log-injection guard)', async () => {
    const response = await request(publicApp()).get('/api/v1/health').set('X-Request-Id', 'bad id\twith spaces');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('is included in problem bodies', async () => {
    const response = await request(publicApp()).get('/api/v1/nope').set('X-Request-Id', 'req-12345678');
    expect(expectProblem(response, 404, 'NOT_FOUND')['requestId']).toBe('req-12345678');
  });
});

describe('error mapper', () => {
  const throwing = defineRoute({
    method: 'get',
    path: '/boom',
    summary: 'test',
    auth: 'none',
    responses: { 200: z.object({}) },
    handler: () => {
      throw new Error('MongoServerError: connection to 10.0.0.5 failed for user mc_admin at /srv/db.ts:42');
    },
  });

  it('never returns stack traces or internal messages, and logs the error with the request id', async () => {
    const { logger, lines } = captureLogger();
    const response = await request(publicApp([throwing], logger))
      .get('/api/v1/boom')
      .set('X-Request-Id', 'req-boom-0001');
    const body = expectProblem(response, 500, 'INTERNAL_ERROR');
    expect(response.text).not.toMatch(/MongoServerError|10\.0\.0\.5|mc_admin|db\.ts|at /);
    expect(body).toEqual({
      type: 'urn:masjid-connect:problem:internal-error',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
      requestId: 'req-boom-0001',
    });
    const logged = lines().find((line) => line['msg'] === 'unhandled error');
    expect(logged).toMatchObject({ requestId: 'req-boom-0001', level: 'error' });
  });

  it('a database validation error is logged without its details (the rejected values) — DECISIONS #135', async () => {
    const { logger, lines } = captureLogger();
    const failing = defineRoute({
      method: 'get',
      path: '/invalid-document',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({}) },
      handler: () => {
        throw Object.assign(new Error('Document failed validation'), {
          name: 'MongoServerError',
          code: 121,
          codeName: 'DocumentValidationFailure',
          errInfo: { details: { consideredValue: '+910000000009' } },
        });
      },
    });
    expectProblem(await request(publicApp([failing], logger)).get('/api/v1/invalid-document'), 500, 'INTERNAL_ERROR');
    const logged = lines().find((line) => line['msg'] === 'unhandled error');
    expect(logged?.['err']).toMatchObject({
      name: 'MongoServerError',
      message: 'Document failed validation',
      code: 121,
      codeName: 'DocumentValidationFailure',
    });
    expect(JSON.stringify(lines())).not.toContain('+910000000009');
  });

  it('a ZodError from server-side parsing is a 500, not a client error', async () => {
    const route = defineRoute({
      method: 'get',
      path: '/bad-document',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({}) },
      handler: ({ reply }) => {
        z.object({ status: z.literal('active') }).parse({ status: 'corrupt' });
        return reply(200, {});
      },
    });
    const body = expectProblem(await request(publicApp([route])).get('/api/v1/bad-document'), 500, 'INTERNAL_ERROR');
    expect(body).not.toHaveProperty('errors');
  });

  it('renders ApiProblem with its status, code and safe detail', async () => {
    const route = defineRoute({
      method: 'get',
      path: '/teapot',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({}) },
      handler: () => {
        throw new ApiProblem(404, 'NOT_FOUND', 'No such masjid.');
      },
    });
    const body = expectProblem(await request(publicApp([route])).get('/api/v1/teapot'), 404, 'NOT_FOUND');
    expect(body['detail']).toBe('No such masjid.');
  });
});

describe('query parsing (R11)', () => {
  const echo = defineRoute({
    method: 'get',
    path: '/echo',
    summary: 'test',
    auth: 'none',
    request: { query: z.object({ 'a[$ne]': z.string().optional(), a: z.string().optional() }) },
    responses: { 200: z.object({ literalKeyType: z.string(), aType: z.string() }) },
    handler: ({ query, reply }) => reply(200, { literalKeyType: typeof query['a[$ne]'], aType: typeof query.a }),
  });

  it('`?a[$ne]=1` arrives as a plain string under a literal key, never as an operator object', async () => {
    const response = await request(publicApp([echo])).get('/api/v1/echo?a[$ne]=1');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ literalKeyType: 'string', aType: 'undefined' });
  });

  it('unknown query keys and repeated keys are rejected', async () => {
    const strictRoute = defineRoute({
      method: 'get',
      path: '/strict',
      summary: 'test',
      auth: 'none',
      request: { query: z.object({ a: z.string().optional() }) },
      responses: { 200: z.object({}) },
      handler: ({ reply }) => reply(200, {}),
    });
    const app = publicApp([strictRoute]);
    const injected = expectProblem(await request(app).get('/api/v1/strict?a[$ne]=1'), 400, 'VALIDATION_FAILED');
    expect(injected['errors']).toEqual([{ path: 'query', code: 'unrecognized_keys' }]);
    const repeated = expectProblem(await request(app).get('/api/v1/strict?a=1&a=2'), 400, 'VALIDATION_FAILED');
    expect(repeated['errors']).toEqual([{ path: 'query.a', code: 'invalid_type' }]);
  });
});

describe('JSON bodies', () => {
  const create = defineRoute({
    method: 'post',
    path: '/things',
    summary: 'test',
    auth: 'none',
    request: {
      body: z.object({ name: z.string().max(20), tags: z.array(z.object({ label: z.string() })).optional() }),
    },
    responses: { 201: z.object({ name: z.string() }) },
    handler: ({ body, reply }) => reply(201, { name: body.name }),
  });
  const app = () => publicApp([create]);

  it('accepts valid JSON', async () => {
    const response = await request(app()).post('/api/v1/things').send({ name: 'ok' });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ name: 'ok' });
  });

  it('rejects non-JSON bodies with 415', async () => {
    expectProblem(
      await request(app())
        .post('/api/v1/things')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send('name=ok'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  it('rejects malformed JSON with 400 and oversized bodies with 413', async () => {
    expectProblem(
      await request(app()).post('/api/v1/things').set('Content-Type', 'application/json').send('{"name":'),
      400,
      'INVALID_JSON',
    );
    const big = JSON.stringify({ name: 'x'.repeat(40 * 1024) });
    expectProblem(
      await request(app()).post('/api/v1/things').set('Content-Type', 'application/json').send(big),
      413,
      'PAYLOAD_TOO_LARGE',
    );
  });

  it('rejects unsupported charsets with 415', async () => {
    expectProblem(
      await request(app())
        .post('/api/v1/things')
        .set('Content-Type', 'application/json; charset=latin1')
        .send('{"name":"x"}'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  it('refuses compressed bodies with 415 — GHSA-27r3-jxmh-p828 (trailing bytes after gzip crash body-parser < 2.4)', async () => {
    let uncaught: unknown;
    const onUncaught = (error: unknown) => {
      uncaught = error;
    };
    process.on('uncaughtException', onUncaught);
    try {
      const body = Buffer.concat([gzipSync('{"name":"x"}'), Buffer.from('trailing')]);
      expectProblem(
        await request(app())
          .post('/api/v1/things')
          .set('Content-Type', 'application/json')
          .set('Content-Encoding', 'gzip')
          .send(body),
        415,
        'UNSUPPORTED_MEDIA_TYPE',
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(uncaught).toBeUndefined();
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });

  it('rejects $-prefixed and dotted keys anywhere (NoSQL operator injection)', async () => {
    const top = expectProblem(
      await request(app()).post('/api/v1/things').send({ name: 'x', $where: 'sleep(1)' }),
      400,
      'UNSAFE_INPUT',
    );
    expect(top['errors']).toEqual([{ path: 'body.$where', code: 'unsafe_key' }]);
    const nested = expectProblem(
      await request(app())
        .post('/api/v1/things')
        .send({ name: 'x', tags: [{ label: { $ne: 1 } }] }),
      400,
      'UNSAFE_INPUT',
    );
    expect(nested['errors']).toEqual([{ path: 'body.tags[0].label.$ne', code: 'unsafe_key' }]);
    expectProblem(await request(app()).post('/api/v1/things').send({ 'profile.name': 'x' }), 400, 'UNSAFE_INPUT');
  });

  // ZAP scan, 24 Dec 2026: a search with a NUL character reached a database pattern, which cannot hold one → 500.
  it('rejects a NUL character in any value, in the body and in the query', async () => {
    expectProblem(await request(app()).post('/api/v1/things').send({ name: 'a\0b' }), 400, 'UNSAFE_INPUT');
    const query = expectProblem(await request(app()).get('/api/v1/health?q=a%00b'), 400, 'UNSAFE_INPUT');
    expect(query['errors']).toEqual([{ path: 'query.q', code: 'unsafe_key' }]);
  });

  it('rejects unknown body fields (mass assignment) with field paths', async () => {
    const body = expectProblem(
      await request(app()).post('/api/v1/things').send({ name: 'x', role: 'owner' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(body['errors']).toEqual([{ path: 'body', code: 'unrecognized_keys' }]);
  });

  it('rejects a body on a route that declares none', async () => {
    const ping = defineRoute({
      method: 'post',
      path: '/ping',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({}) },
      handler: ({ reply }) => reply(200, {}),
    });
    const body = expectProblem(
      await request(publicApp([ping]))
        .post('/api/v1/ping')
        .send({ a: 1 }),
      400,
      'VALIDATION_FAILED',
    );
    expect(body['errors']).toEqual([{ path: 'body', code: 'invalid_type' }]);
    expect((await request(publicApp([ping])).post('/api/v1/ping')).status).toBe(200);
  });
});

describe('uploads (04 §6 "Files")', () => {
  const upload = defineRoute({
    method: 'post',
    path: '/files',
    summary: 'test',
    auth: 'none',
    upload: { maxBytes: 64 },
    responses: { 201: z.object({ size: z.number(), filename: z.string(), mimeType: z.string() }) },
    handler: ({ file, reply }) =>
      reply(201, { size: file?.bytes.length ?? -1, filename: file?.filename ?? '', mimeType: file?.mimeType ?? '' }),
  });
  const json = defineRoute({
    method: 'post',
    path: '/things',
    summary: 'test',
    auth: 'none',
    request: { body: z.object({ name: z.string() }) },
    responses: { 201: z.object({ name: z.string() }) },
    handler: ({ body, reply }) => reply(201, { name: body.name }),
  });
  const app = () => publicApp([upload, json]);

  it('reads one file of at most maxBytes into memory', async () => {
    const response = await request(app())
      .post('/api/v1/files')
      .attach('file', Buffer.from('{"ok":true}'), { filename: 'library.json', contentType: 'application/json' });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ size: 11, filename: 'library.json', mimeType: 'application/json' });
  });

  it('a file over maxBytes → 413', async () => {
    expectProblem(
      await request(app()).post('/api/v1/files').attach('file', Buffer.alloc(65), 'big.json'),
      413,
      'PAYLOAD_TOO_LARGE',
    );
  });

  it('no file, another field name, a second file or any text field → 400 UPLOAD_INVALID', async () => {
    const cases = [
      request(app()).post('/api/v1/files').field('note', 'x'),
      request(app()).post('/api/v1/files').attach('other', Buffer.from('x'), 'a.json'),
      request(app())
        .post('/api/v1/files')
        .attach('file', Buffer.from('x'), 'a.json')
        .attach('file', Buffer.from('y'), 'b.json'),
      request(app()).post('/api/v1/files').field('note', 'x').attach('file', Buffer.from('x'), 'a.json'),
    ];
    for (const response of await Promise.all(cases)) expectProblem(response, 400, 'UPLOAD_INVALID');
  });

  // ZAP scan and security review, 24 Dec 2026 (DECISIONS #247): such bodies ended the whole process. A few chosen cuts over
  // real connections; upload.test.ts cuts at every byte without a server. Keep the number of requests small here: with
  // 280 in a row Node 24.15 on Windows sometimes ended without a message (exit code 0xC0000409).
  it('a body cut in its first or second part → 400, a cut connection → no answer, and the next upload works', async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => {
      uncaught.push(error);
    };
    process.on('uncaughtException', onUncaught);
    const server = app().listen(0, '127.0.0.1');
    onTestFinished(() => {
      process.off('uncaughtException', onUncaught);
      server.close();
    });
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo; // a TCP server's address is an object
    const boundary = 'testboundary';
    const part = (disposition: string, content: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; ${disposition}\r\nContent-Type: text/plain\r\n\r\n${content}\r\n`;
    /** Sends `body` as it is; `reset` announces more bytes than it sends and then cuts the connection. */
    const send = (body: string, ending: 'end' | 'reset') =>
      new Promise<string>((resolve) => {
        const socket = connect(port, '127.0.0.1');
        let answer = '';
        socket.on('data', (chunk) => (answer += chunk.toString()));
        socket.on('error', () => undefined);
        socket.on('close', () => {
          resolve(answer);
        });
        const length = body.length + (ending === 'reset' ? 100 : 0);
        socket.write(
          `POST /api/v1/files HTTP/1.1\r\nHost: test\r\nConnection: close\r\nContent-Type: multipart/form-data; ` +
            `boundary=${boundary}\r\nContent-Length: ${String(length)}\r\n\r\n${body}`,
        );
        if (ending === 'reset') setTimeout(() => socket.resetAndDestroy(), 20);
      });
    const file = part('name="file"; filename="a.txt"', 'first content');
    const seconds = [part('name="file"; filename="b.txt"', 'second content'), part('name="note"', 'second content')];
    const cuts = [
      file.slice(0, file.indexOf('name=')),
      file.slice(0, file.indexOf('content')),
      ...seconds.flatMap((second) => [
        file + second.slice(0, second.indexOf('name=')),
        file + second.slice(0, second.indexOf('content')),
      ]),
    ];
    for (const cut of cuts) {
      const answer = await send(cut, 'end');
      expect([cut, answer.split('\r\n')[0]]).toEqual([cut, 'HTTP/1.1 400 Bad Request']);
      expect(answer).toContain('application/problem+json');
      expect(answer).toContain('"code":"UPLOAD_INVALID"');
      expect(await send(cut, 'reset')).toBe('');
    }
    expect(await send(`${file}--${boundary}--\r\n`, 'end')).toContain('HTTP/1.1 201 Created');
    expect(uncaught).toEqual([]);
  });

  it('a JSON body to an upload route, or multipart to a JSON route → 415', async () => {
    expectProblem(await request(app()).post('/api/v1/files').send({ name: 'x' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
    expectProblem(
      await request(app()).post('/api/v1/things').attach('file', Buffer.from('{"name":"x"}'), 'a.json'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  it('at most MAX_UPLOADS_IN_FLIGHT uploads are held at once; the next one → 503 with Retry-After until one ends', async () => {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const slow = defineRoute({
      method: 'post',
      path: '/slow',
      summary: 'test',
      auth: 'none',
      upload: { maxBytes: 64 },
      responses: { 201: z.object({ size: z.number() }) },
      handler: async ({ file, reply }) => {
        await gate;
        return reply(201, { size: file?.bytes.length ?? -1 });
      },
    });
    const held = publicApp([slow, upload]);
    const send = (path: string) => request(held).post(`/api/v1${path}`).attach('file', Buffer.from('x'), 'a.json');
    const pending = Array.from({ length: MAX_UPLOADS_IN_FLIGHT }, () => send('/slow').then((response) => response));
    await new Promise((resolve) => setTimeout(resolve, 200)); // both are inside the handler
    const refused = await send('/files');
    expectProblem(refused, 503, 'SERVICE_UNAVAILABLE');
    expect(refused.headers['retry-after']).toBe('5');
    open();
    for (const response of await Promise.all(pending)) expect(response.status).toBe(201);
    expect((await send('/files')).status).toBe(201);
  });

  it('uploads whose client leaves before the body is read, or whose body never ends well, take no slot for good', async () => {
    let waiting: () => void = () => undefined;
    const slowLimiter = {
      consume: async () => {
        waiting();
        await new Promise((resolve) => setTimeout(resolve, 100)); // the client leaves while the limits are checked
        return { allowed: true } as const;
      },
    };
    const quick = defineRoute({
      method: 'post',
      path: '/quick',
      summary: 'test',
      auth: 'none',
      upload: { maxBytes: 64, parserWaitMs: 50 },
      responses: { 204: z.undefined() },
      handler: ({ reply }) => reply(204, undefined),
    });
    const { app: slowApp } = createPublicApp({
      logger: silentLogger(),
      release: 'test-sha',
      trustedProxyMode: 'none',
      routes: [upload, quick],
      rateLimiter: slowLimiter,
    });
    const server = slowApp.listen(0, '127.0.0.1');
    onTestFinished(() => {
      server.closeAllConnections();
      server.close();
    });
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo; // a TCP server's address is an object
    const start = '--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nx';
    const head = (path: string, length: number) =>
      `POST /api/v1/${path} HTTP/1.1\r\nHost: test\r\nConnection: close\r\n` +
      `Content-Type: multipart/form-data; boundary=b\r\nContent-Length: ${String(length)}\r\n\r\n`;
    for (let i = 0; i <= MAX_UPLOADS_IN_FLIGHT; i += 1) {
      const reached = new Promise<void>((resolve) => (waiting = resolve));
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      socket.write(head('files', 500) + start);
      await reached;
      socket.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 250)); // every one of them is past the limits now
    const good = () => request(server).post('/api/v1/files').attach('file', Buffer.from('x'), 'a.json');
    expect((await good()).status).toBe(201);

    // The body has arrived in full, but the parser says nothing about it.
    const silent = `--b\r\n${'y'.repeat(20)}\r\n--b--\r\n`;
    for (let i = 0; i <= MAX_UPLOADS_IN_FLIGHT; i += 1) {
      const socket = connect(port, '127.0.0.1');
      let answer = '';
      socket.on('data', (chunk) => (answer += chunk.toString()));
      socket.write(head('quick', silent.length) + silent);
      await once(socket, 'close');
      expect(answer).toContain('HTTP/1.1 400 Bad Request');
      expect(answer).toContain('"code":"UPLOAD_INVALID"');
    }
    expect((await good()).status).toBe(201);
  });

  it('`upload` and a body schema cannot be combined', () => {
    expect(() =>
      defineRoute({
        method: 'post',
        path: '/both',
        summary: 'test',
        auth: 'none',
        upload: { maxBytes: 1 },
        request: { body: z.object({}) },
        responses: { 204: z.undefined() },
        handler: ({ reply }) => reply(204, undefined),
      }),
    ).toThrow(/exclude each other/);
  });
});

describe('response contracts', () => {
  it('strips undeclared fields so internal data cannot leak', async () => {
    const route = defineRoute({
      method: 'get',
      path: '/leaky',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({ name: z.string() }) },
      handler: ({ reply }) => {
        const document = { name: 'Test Masjid Alpha', secretHash: 'abc' };
        return reply(200, document);
      },
    });
    const response = await request(publicApp([route])).get('/api/v1/leaky');
    expect(response.body).toEqual({ name: 'Test Masjid Alpha' });
  });

  it('a response that breaks its schema is a 500, not a malformed success', async () => {
    const route = defineRoute({
      method: 'get',
      path: '/broken',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({ count: z.number() }) },
      handler: ({ reply }) => reply(200, { count: 'many' as unknown as number }),
    });
    expectProblem(await request(publicApp([route])).get('/api/v1/broken'), 500, 'INTERNAL_ERROR');
  });

  it('honours the declared Cache-Control and 204', async () => {
    const route = defineRoute({
      method: 'delete',
      path: '/thing',
      summary: 'test',
      auth: 'none',
      cacheControl: 'private, max-age=0',
      responses: { 204: z.undefined() },
      handler: ({ reply }) => reply(204, undefined),
    });
    const response = await request(publicApp([route])).delete('/api/v1/thing');
    expect(response.status).toBe(204);
    expect(response.headers['cache-control']).toBe('private, max-age=0');
  });

  it('an undeclared status is a 500', async () => {
    const route = defineRoute({
      method: 'get',
      path: '/odd',
      summary: 'test',
      auth: 'none',
      responses: { 200: z.object({}) },
      handler: ({ reply }) => reply(202 as 200, {}),
    });
    expectProblem(await request(publicApp([route])).get('/api/v1/odd'), 500, 'INTERNAL_ERROR');
  });
});

describe('access log', () => {
  it('logs method, path without query string, status and request id — never headers or IPs', async () => {
    const { logger, lines } = captureLogger();
    await request(publicApp([], logger))
      .get('/api/v1/health?token=SECRET-QUERY')
      .set('Authorization', 'Device SECRET-AUTH')
      .set('Cookie', 'a=SECRET-COOKIE')
      .set('X-Request-Id', 'req-log-0001');
    const raw = JSON.stringify(lines());
    expect(raw).not.toMatch(/SECRET-QUERY|SECRET-AUTH|SECRET-COOKIE|remoteAddress|127\.0\.0\.1|::1|::ffff/);
    // The unknown `token` query key is rejected (400) — the point here is what gets logged.
    const entry = lines().find((line) => line['msg'] === 'request completed');
    expect(entry).toMatchObject({
      req: { requestId: 'req-log-0001', method: 'GET', path: '/api/v1/health' },
      res: { status: 400 },
      level: 'warn',
    });
    expect(entry).toHaveProperty('durationMs');
  });

  it('redacts token-like path segments (an invite token in the path never reaches the log archive)', async () => {
    const { logger, lines } = captureLogger();
    const token = 'Zx9_-'.repeat(8) + 'abc'; // 43 base64url characters
    await request(publicApp([], logger)).get(`/api/v1/auth/invite/${token}`);
    expect(JSON.stringify(lines())).not.toContain(token);
    expect(lines().find((line) => line['msg'] === 'request completed')).toMatchObject({
      req: { path: '/api/v1/auth/invite/:redacted' },
    });
    expect(redactPath('/api/admin/masjids/8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70/items')).toBe(
      '/api/admin/masjids/8f14e45f-ceea-467a-9a1b-2b3c4d5e6f70/items',
    ); // ids stay readable
    expect(redactPath(`/a/${token}/b/${token}`)).toBe('/a/:redacted/b/:redacted');
  });
});

describe('error reporting hook (T0.13)', () => {
  const boom = defineRoute({
    method: 'get',
    path: '/boom',
    summary: 'throws',
    auth: 'none',
    responses: { 200: z.object({}) },
    handler: () => {
      throw new Error('kaboom');
    },
  });
  const notFoundProblem = defineRoute({
    method: 'get',
    path: '/missing',
    summary: 'expected problem',
    auth: 'none',
    responses: { 200: z.object({}) },
    handler: () => {
      throw new ApiProblem(404, 'NOT_FOUND');
    },
  });

  it('reports unexpected errors (500) with the request id, never expected problems', async () => {
    const reported: { error: unknown; requestId: string | undefined }[] = [];
    const { app } = createPublicApp({
      logger: silentLogger(),
      release: 'test-sha',
      trustedProxyMode: 'none',
      routes: [boom, notFoundProblem],
      reportError: (error, { requestId }) => {
        reported.push({ error, requestId });
      },
    });
    const failed = await request(app).get('/api/v1/boom').set('X-Request-Id', 'req-123');
    expect(failed.status).toBe(500);
    expect((await request(app).get('/api/v1/missing')).status).toBe(404);
    expect(reported).toHaveLength(1);
    expect(reported[0]?.requestId).toBe(failed.headers['x-request-id']);
    expect(reported[0]?.error).toBeInstanceOf(Error);
  });
});
