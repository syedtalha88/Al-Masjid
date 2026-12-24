// `pnpm smoke:production` — PHASE_09 T9.6: looks at a running environment from the outside and says what is not as it
// must be. READ-ONLY by construction: every request goes through `look()`, which sends only GET, no cookie, no login and
// no body — nothing on production can change. About 20 requests, far below the rate limits.
//
//   node scripts/smoke-production.mjs --app https://app.<domain> --admin https://admin.<domain> \
//        --media https://media.<domain> [--release <commit SHA>]
//
// Staging and local addresses work too; what only production must fulfil is then shown as SKIP. `--self-test` runs the
// checks against a small pretend server, once healthy and once per planted fault, and requires every fault to be found.
import http from 'node:http';
import https from 'node:https';
import { parseArgs } from 'node:util';

const print = (/** @type {string} */ line) => process.stdout.write(`${line}\n`);
const ONE_YEAR_SECONDS = 31_536_000;
const TIMEOUT_MS = 15_000;

/** @typedef {{ status: number, headers: Record<string, string>, body: string }} Answer status 0 = no answer */
/** @typedef {{ app: string, admin: string, media: string, release?: string | undefined, production: boolean }} Target */

/**
 * The only way this script talks to a server. `*.localhost` is this computer by definition: not every system resolves
 * it, and the local stack's certificate is self-made. Every other certificate must be valid.
 * @param {string} address
 * @returns {Promise<Answer>}
 */
function look(address) {
  const url = new URL(address);
  const local = /(?:^|\.)localhost$/.test(url.hostname);
  return new Promise((resolve) => {
    const request = (url.protocol === 'http:' ? http : https).request(
      {
        method: 'GET',
        host: local ? '127.0.0.1' : url.hostname,
        servername: url.hostname,
        rejectUnauthorized: !local,
        path: url.pathname,
        port: url.port === '' ? undefined : url.port,
        headers: { host: url.host, 'user-agent': 'masjid-connect-smoke' },
        timeout: TIMEOUT_MS,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (body += String(chunk)));
        response.on('end', () => {
          const headers = Object.fromEntries(
            Object.entries(response.headers).map(([name, value]) => [name, String(value)]),
          );
          resolve({ status: response.statusCode ?? 0, headers, body });
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error('no answer in time')));
    request.on('error', (error) => {
      resolve({ status: 0, headers: {}, body: error.message });
    });
    request.end();
  });
}

/** @param {string} text @returns {any} the parsed JSON, or an empty object */
function json(text) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

/**
 * All checks. `why` says what was seen instead (never a whole answer).
 * @param {Target} target
 * @returns {Promise<{ result: 'PASS' | 'FAIL' | 'SKIP', label: string, why: string }[]>}
 */
async function smoke({ app, admin, media, release, production }) {
  /** @type {{ result: 'PASS' | 'FAIL' | 'SKIP', label: string, why: string }[]} */
  const results = [];
  const check = (/** @type {string} */ label, /** @type {boolean} */ ok, /** @type {unknown} */ seen) => {
    results.push({ result: ok ? 'PASS' : 'FAIL', label, why: ok ? '' : `seen: ${String(seen).slice(0, 120)}` });
  };
  const onlyProduction = (/** @type {string} */ label, /** @type {boolean} */ ok, /** @type {unknown} */ seen) => {
    if (production) check(label, ok, seen);
    else results.push({ result: 'SKIP', label, why: 'production only' });
  };

  const [appPage, adminPage, mediaPage, shared, appHealth, adminHealth, jobs, config] = await Promise.all([
    look(`${app}/`),
    look(`${admin}/`),
    look(`${media}/`),
    look(`${app}/p/smoke-test`), // no such post: the plain preview, with the headers of every shared post
    look(`${app}/api/v1/health`),
    look(`${admin}/api/admin/health`),
    look(`${admin}/api/admin/health/jobs`),
    look(`${app}/api/v1/config`),
  ]);

  // 1. It runs, and it is the release that was meant.
  for (const [name, answer] of /** @type {const} */ ([
    ['app', appHealth],
    ['admin', adminHealth],
  ])) {
    const health = json(answer.body);
    check(
      `${name}: healthy, database and Redis reachable`,
      answer.status === 200 && health.ok === true && health.db === 'ok' && health.redis === 'ok',
      `${answer.status} ${answer.body}`,
    );
    if (release !== undefined) check(`${name}: runs release ${release}`, health.version === release, health.version);
  }
  const versions = [json(appHealth.body).version, json(adminHealth.body).version];
  check('app and admin run the same release', versions[0] !== undefined && versions[0] === versions[1], versions);
  check('background jobs run', jobs.status === 200 && json(jobs.body).ok === true, `${jobs.status} ${jobs.body}`);
  check('app opens', appPage.status === 200 && appPage.body.includes('<script'), `${appPage.status} ${appPage.body}`);
  check(
    'admin app opens',
    adminPage.status === 200 && adminPage.body.includes('<script'),
    `${adminPage.status} ${adminPage.body}`,
  );
  check('media host answers, without a listing', mediaPage.status === 404, `${mediaPage.status} ${mediaPage.body}`);

  // 2. Security headers (04 §7).
  for (const [name, { headers }] of /** @type {const} */ ([
    ['app', appPage],
    ['admin', adminPage],
    ['media', mediaPage],
  ])) {
    const hsts = headers['strict-transport-security'] ?? '';
    check(
      `${name}: HTTPS only for at least a year, subdomains included (HSTS)`,
      Number(/max-age=(\d+)/.exec(hsts)?.[1] ?? 0) >= ONE_YEAR_SECONDS && /includeSubDomains/i.test(hsts),
      hsts,
    );
    const csp = headers['content-security-policy'] ?? '';
    check(`${name}: strict content policy`, csp !== '' && !/unsafe-inline|unsafe-eval'/.test(noWasm(csp)), csp);
    check(
      `${name}: no type guessing`,
      headers['x-content-type-options'] === 'nosniff',
      headers['x-content-type-options'],
    );
    const leaks = ['x-powered-by', 'via'].filter((header) => header in headers);
    check(`${name}: names no server software`, leaks.length === 0, leaks);
  }
  for (const [name, { headers }] of /** @type {const} */ ([
    ['app', appPage],
    ['admin', adminPage],
  ])) {
    const csp = headers['content-security-policy'] ?? '';
    check(
      `${name}: photos come from ${media}`,
      (csp.split('img-src')[1] ?? '').split(';')[0]?.split(' ').includes(media) === true,
      csp,
    );
    check(`${name}: cannot be framed`, headers['x-frame-options'] === 'DENY', headers['x-frame-options']);
  }

  // 3. Search engines: only the public app, never a shared post, the admin app or a photo.
  const robots = (/** @type {Answer} */ answer) => answer.headers['x-robots-tag'] ?? 'missing';
  onlyProduction('app: may be found by search engines', robots(appPage) === 'all', robots(appPage));
  if (!production) check('app: kept out of search engines', robots(appPage).includes('noindex'), robots(appPage));
  check('shared posts: kept out of search engines', robots(shared).includes('noindex'), robots(shared));
  check('admin: kept out of search engines', robots(adminPage).includes('noindex'), robots(adminPage));
  check('media: kept out of search engines', robots(mediaPage).includes('noindex'), robots(mediaPage));

  // 4. Nothing is reachable that must not be. The test hooks exist in the local test stack only.
  const absent = [
    ['app: no admin API', `${app}/api/admin/health`],
    ['app: no Super Admin API', `${app}/api/super/masjids`],
    ['admin: no public API', `${admin}/api/v1/health`],
    ['app: no source maps', `${app}/assets/index.js.map`],
    ['admin: no source maps', `${admin}/assets/index.js.map`],
  ];
  const [robotsApp, robotsAdmin, hook, assetLinks, plain, ...gone] = await Promise.all([
    look(`${app}/robots.txt`),
    look(`${admin}/robots.txt`),
    look(`${admin}/api/admin/test/push-captured`),
    look(`${app}/.well-known/assetlinks.json`),
    production ? look(`${app.replace('https:', 'http:')}/`) : undefined,
    ...absent.map(([, address]) => look(address ?? '')),
  ]);
  for (const [name, answer] of /** @type {const} */ ([
    ['app', robotsApp],
    ['admin', robotsAdmin],
  ])) {
    const type = answer.headers['content-type'] ?? '';
    check(`${name}: robots.txt is a text file`, answer.status === 200 && type.startsWith('text/plain'), type);
  }
  absent.forEach(([label = ''], index) => {
    check(label, gone[index]?.status === 404, gone[index]?.status);
  });
  onlyProduction('no test hooks', hook.status === 404, hook.status);
  const location = plain?.headers['location'] ?? '';
  onlyProduction(
    'http:// leads to https://',
    [301, 308].includes(plain?.status ?? 0) && location.startsWith(app),
    `${plain?.status} ${location}`,
  );
  check(
    'Android link file is JSON or absent, never a page',
    assetLinks.status === 404 || Array.isArray(json(assetLinks.body)),
    `${assetLinks.status} ${assetLinks.body}`,
  );

  // 5. Legal (05 §10): the reviewed texts and a real grievance contact.
  const { legalVersions, grievanceOfficer } = json(config.body);
  const legal = Object.values(legalVersions ?? {}).map(String);
  onlyProduction('legal texts are final', legal.length > 0 && !legal.some((v) => v.includes('draft')), legal);
  const contact = Object.values(grievanceOfficer ?? {}).map(String);
  onlyProduction('grievance contact is filled in', contact.length > 0 && !contact.includes('NOT SET'), 'NOT SET');
  return results;
}

/** `'wasm-unsafe-eval'` compiles the QR reader's WebAssembly and is allowed (DECISIONS #94). @param {string} csp */
function noWasm(csp) {
  return csp.replaceAll("'wasm-unsafe-eval'", '');
}

/** @param {string} value @returns {string} the origin @throws when it is not a plain https address */
function origin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search !== '')
    throw new Error(`not an https origin: ${value}`);
  return url.origin;
}

/** A pretend production; `fault` breaks one thing. @param {string} fault @returns {Promise<string[]>} failed labels */
async function pretend(fault) {
  const is = (/** @type {string} */ name) => fault === name;
  const server = http.createServer((request, response) => {
    const [site = ''] = (request.headers.host ?? '').split('.');
    const path = request.url ?? '';
    const port = String(request.socket.localPort);
    const send = (/** @type {number} */ status, /** @type {string} */ type, /** @type {string} */ body) => {
      response.writeHead(status, {
        'content-type': type,
        'strict-transport-security': is('hsts') ? 'max-age=300' : 'max-age=63072000; includeSubDomains',
        'content-security-policy': `script-src 'self' 'wasm-unsafe-eval'${is('csp') ? " 'unsafe-inline'" : ''}; img-src 'self' http://${is('media origin') ? 'other' : 'media'}.localhost:${port}`,
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'x-robots-tag':
          site === 'app' && (!path.startsWith('/p/') || is('shared post')) && !is('staging robots') ? 'all' : 'noindex',
        ...(is('via') ? { via: '1.1 proxy' } : {}),
      });
      response.end(body);
    };
    const data = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      send(status, 'application/json', JSON.stringify(body));
    };
    const health = { ok: true, db: is('database') ? 'down' : 'ok', redis: 'ok', version: 'abc' };
    if (path === '/robots.txt') send(200, is('robots.txt') ? 'text/html' : 'text/plain', 'User-agent: *');
    else if (site === 'app' && path === '/api/v1/health') data(200, health);
    else if (site === 'admin' && path === '/api/admin/health')
      data(200, { ...health, version: is('version') ? 'old' : 'abc' });
    else if (path === '/api/admin/health/jobs') data(is('jobs') ? 503 : 200, { ok: !is('jobs') });
    else if (path === '/api/v1/config') {
      data(200, {
        legalVersions: { privacy: is('draft') ? 'draft-1' : '1' },
        grievanceOfficer: { name: is('grievance') ? 'NOT SET' : 'Test Person' },
      });
    } else if (path === '/api/admin/test/push-captured' && is('test hooks')) data(200, []);
    else if (path.endsWith('.map') && is('source maps')) data(200, {});
    else if (path === '/api/super/masjids' && is('wrong host')) data(401, {});
    else if (path === '/.well-known/assetlinks.json' && is('assetlinks')) send(200, 'text/html', '<html>');
    else if (site === 'media' || /^\/(?:api|assets|\.well-known)\//.test(path)) data(404, {});
    else send(200, 'text/html', '<script src="/boot.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const at = (/** @type {string} */ site) => `http://${site}.localhost:${port}`;
  const results = await smoke({
    app: at('app'),
    admin: at('admin'),
    media: at('media'),
    release: is('release') ? 'def' : 'abc',
    production: true,
  });
  server.close();
  // The pretend server speaks http only, so this one check cannot pass here.
  return results.filter((r) => r.result === 'FAIL' && r.label !== 'http:// leads to https://').map((r) => r.label);
}

async function selfTest() {
  const healthy = await pretend('');
  if (healthy.length > 0) throw new Error(`self-test: the healthy server failed: ${healthy.join('; ')}`);
  const faults =
    'hsts|csp|media origin|shared post|staging robots|via|database|version|release|jobs|robots.txt|draft|grievance|test hooks|source maps|wrong host|assetlinks'.split(
      '|',
    );
  for (const fault of faults) {
    if ((await pretend(fault)).length === 0) throw new Error(`self-test: the planted fault "${fault}" was not found`);
  }
  print(`self-test: healthy server passes, all ${String(faults.length)} planted faults are found`);
}

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    admin: { type: 'string' },
    media: { type: 'string' },
    release: { type: 'string' },
    'self-test': { type: 'boolean' },
  },
});

if (values['self-test'] === true) {
  await selfTest();
} else {
  const { app, admin, media, release } = values;
  if (app === undefined || admin === undefined || media === undefined) {
    print(
      'usage: smoke-production.mjs --app <https origin> --admin <https origin> --media <https origin> [--release <SHA>]',
    );
    process.exit(2);
  }
  const production = !/(?:^|[.-])staging\.|(?:^|\.)localhost$/.test(new URL(app).hostname);
  const results = await smoke({ app: origin(app), admin: origin(admin), media: origin(media), release, production });
  for (const { result, label, why } of results) print(`${result}  ${label}${why === '' ? '' : ` — ${why}`}`);
  const failed = results.filter((r) => r.result === 'FAIL').length;
  print(`== ${String(failed)} failure(s) of ${String(results.length)}${production ? '' : ' (not production)'}`);
  process.exitCode = failed === 0 ? 0 : 1;
}
