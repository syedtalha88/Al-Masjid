import { expect, test } from '@mc/config/playwright';
import type { APIResponse } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';

// PHASE_00 T0.5 / 04 §7: the exact security headers on everything Caddy serves and on API responses, no inline
// script/style in the HTML (so the CSP needs no 'unsafe-inline'), and Trusted Types actually enforced. That the
// app (Motion, Tailwind, fonts, service worker) works under this CSP is proven by every other spec: the CSP
// guard fixture fails any test that causes a violation.

const COMMON = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-site',
  'x-frame-options': 'DENY',
};
const PERMISSIONS =
  'camera=(self), geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=(), payment=(), usb=(), bluetooth=()';
/**
 * The admin app records voice notes (B14, DECISIONS #128): the microphone for its own origin only; location and the
 * motion sensors are the musalli app's alone (Qibla, PHASE_07 T7.4).
 */
const ADMIN_PERMISSIONS =
  'camera=(self), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=(), microphone=(self), payment=(), usb=(), bluetooth=()';
/** The media origin serves only images and audio: no device feature at all (Phase 07 review L5). */
const MEDIA_URL = process.env['E2E_MEDIA_URL'] ?? 'https://media.localhost:8443';
if (process.env['E2E_MEDIA_URL'] === undefined && !new URL(APP_URL).hostname.endsWith('localhost'))
  throw new Error('E2E_APP_URL is set, but E2E_MEDIA_URL is not: the media origin of the same environment is needed');
const MEDIA_PERMISSIONS =
  'camera=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), bluetooth=()';

/** Parses a CSP header into directive → sources. */
function csp(response: APIResponse): Map<string, string[]> {
  const header = response.headers()['content-security-policy'] ?? '';
  return new Map(
    header
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter((tokens) => tokens[0] !== undefined && tokens[0] !== '')
      .map(([name = '', ...sources]) => [name, sources]),
  );
}

/**
 * The nightly job runs this spec against staging (`E2E_APP_URL`), where Cloudflare adds `Server: cloudflare` — the
 * only server name allowed; locally there is none (re-review V-20).
 */
const BEHIND_CLOUDFLARE = !new URL(APP_URL).hostname.endsWith('localhost');

function expectCommon(response: APIResponse) {
  const headers = response.headers();
  expect(headers).toMatchObject(COMMON);
  const permissions =
    response.url().startsWith(ADMIN_URL) && !response.url().includes('/api/') ? ADMIN_PERMISSIONS : PERMISSIONS;
  expect(headers['permissions-policy']?.replace(/\s/g, '')).toBe(permissions.replace(/\s/g, ''));
  if (BEHIND_CLOUDFLARE) expect(headers['server'] ?? 'cloudflare').toBe('cloudflare');
  else expect(headers).not.toHaveProperty('server');
  expect(headers).not.toHaveProperty('x-powered-by');
  expect(headers).not.toHaveProperty('via'); // names the proxy software (re-review L5/V-30)
}

test.describe('static responses (Caddy)', () => {
  for (const path of ['/', '/offline.html', '/manifest.webmanifest', '/boot.js', '/deep/link']) {
    test(`app ${path}: 04 §7 headers + app CSP`, async ({ request }) => {
      const response = await request.get(`${APP_URL}${path}`);
      expect(response.status()).toBe(200);
      expectCommon(response);
      // The local stack is configured like staging: not indexable (T0.14; production sends "all").
      expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
      const policy = csp(response);
      expect(policy.get('default-src')).toEqual(["'self'"]);
      expect(policy.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com']);
      expect(policy.get('style-src')).toEqual(["'self'"]);
      expect(policy.get('frame-src')).toEqual([
        'https://challenges.cloudflare.com',
        'https://www.youtube-nocookie.com',
      ]);
      expect(policy.get('object-src')).toEqual(["'none'"]);
      expect(policy.get('base-uri')).toEqual(["'none'"]);
      expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
      expect(policy.get('require-trusted-types-for')).toEqual(["'script'"]);
      expect(policy.get('trusted-types')).toEqual(['default']);
      expect(policy.has('upgrade-insecure-requests')).toBe(true);
      expect([...policy.values()].flat()).not.toContain("'unsafe-inline'");
      expect([...policy.values()].flat()).not.toContain("'unsafe-eval'");
    });
  }

  // DECISIONS #210: the worker fetches photos and voice notes itself; its fetch() is checked against connect-src of
  // sw.js. Without the media origin there, every photo stayed a blurred placeholder and every voice note "unavailable".
  test('app sw.js: connect-src allows the media origin (the worker fetches photos and voice notes)', async ({
    request,
  }) => {
    const response = await request.get(`${APP_URL}/sw.js`);
    expect(response.status()).toBe(200);
    const policy = csp(response);
    expect(policy.get('connect-src')).toContain(new URL(MEDIA_URL).origin);
    expect(policy.get('img-src')).toContain(new URL(MEDIA_URL).origin);
    expect(policy.get('media-src')).toContain(new URL(MEDIA_URL).origin);
  });

  test('app hashed asset carries the same headers', async ({ request }) => {
    const html = await (await request.get(APP_URL)).text();
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    expect(script).toBeDefined();
    const response = await request.get(`${APP_URL}${script ?? ''}`);
    expectCommon(response);
    expect(csp(response).get('trusted-types')).toEqual(['default']);
  });

  test('admin: same headers, no Turnstile/YouTube, noindex', async ({ request }) => {
    const response = await request.get(ADMIN_URL);
    expectCommon(response);
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
    const policy = csp(response);
    expect(policy.get('script-src')).toEqual(["'self'"]);
    expect(policy.get('frame-src')).toEqual(["'none'"]);
    expect(response.headers()['content-security-policy']).not.toMatch(/cloudflare|youtube/);
  });

  test('media: no device feature, nothing runs, not indexed (Phase 07 review L5)', async ({ request }) => {
    const response = await request.get(`${MEDIA_URL}/`);
    const headers = response.headers();
    expect(headers['permissions-policy']?.replace(/\s/g, '')).toBe(MEDIA_PERMISSIONS.replace(/\s/g, ''));
    expect(headers['content-security-policy']).toBe(
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-robots-tag']).toBe('noindex');
    expect(headers['strict-transport-security']).toBe(COMMON['strict-transport-security']);
  });

  // PHASE_09 T9.6: crawlers may fetch every page, so that they read the X-Robots-Tag that keeps some of them out.
  test('robots.txt is a real text file on both apps, and shared posts are never indexed', async ({ request }) => {
    for (const origin of [APP_URL, ADMIN_URL]) {
      const response = await request.get(`${origin}/robots.txt`);
      expect(response.status(), origin).toBe(200);
      expect(response.headers()['content-type'], origin).toBe('text/plain; charset=utf-8');
      expect(await response.text(), origin).toBe('User-agent: *\nDisallow:\n');
    }
    const shared = await request.get(`${APP_URL}/p/does-not-exist`);
    expect(shared.headers()['x-robots-tag']).toBe('noindex, nofollow');
  });

  test('entry scripts are always revalidated (no CDN override of no-cache — re-review L3)', async ({ request }) => {
    for (const url of [`${APP_URL}/boot.js`, `${APP_URL}/sw.js`, `${ADMIN_URL}/boot.js`, `${ADMIN_URL}/sw.js`]) {
      const response = await request.get(url);
      expect(response.status(), url).toBe(200);
      expect(response.headers()['cache-control'], url).toContain('no-cache');
    }
  });

  test('every script is our own: same-origin paths only, nothing injected (re-review L4)', async ({ request }) => {
    for (const url of [APP_URL, `${APP_URL}/offline.html`, ADMIN_URL, `${ADMIN_URL}/offline.html`]) {
      const html = await (await request.get(url)).text();
      const sources = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*)"/gi)].map((match) => match[1] ?? '');
      for (const src of sources) expect(src, url).toMatch(/^\/(?!\/)/);
      expect(html, url).not.toMatch(/cdn-cgi|cloudflareinsights|beacon\.min\.js/i);
    }
  });

  test('HTML has no inline script or style (no unsafe-inline needed)', async ({ request }) => {
    for (const url of [APP_URL, `${APP_URL}/offline.html`, ADMIN_URL, `${ADMIN_URL}/offline.html`]) {
      const html = await (await request.get(url)).text();
      expect(html, url).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(html, url).not.toMatch(/<style[\s>]/i);
      expect(html, url).not.toMatch(/\sstyle="/i);
      expect(html, url).not.toMatch(/\son[a-z]+="/i);
    }
  });
});

test.describe('API responses', () => {
  for (const url of [
    `${APP_URL}/api/v1/health`,
    `${APP_URL}/api/v1/does-not-exist`,
    `${APP_URL}/api/admin/health`, // not routed on the app origin → Caddy's own 404
    `${ADMIN_URL}/api/admin/health`,
  ]) {
    test(`${new URL(url).host}${new URL(url).pathname}: API CSP`, async ({ request }) => {
      const response = await request.get(url);
      expectCommon(response);
      // Exactly one robots header (the API's own copy is dropped by Caddy — re-review V-30).
      const robots = response.headers()['x-robots-tag'];
      if (robots !== undefined) expect(robots.split(',').map((v) => v.trim())).toHaveLength(robots === 'all' ? 1 : 2);
      expect(response.headers()['content-security-policy']?.replace(/\s/g, '')).toBe(
        "default-src'none';base-uri'none';form-action'none';frame-ancestors'none'",
      );
      expect(response.headers()['cache-control']).toBe('no-store');
    });
  }
});

test('Trusted Types are enforced: an HTML sink is blocked and reported', async ({ page, cspViolations }) => {
  await page.goto(APP_URL);
  await expect(page.locator('section[data-screen]:not([inert]) h1')).toBeVisible();
  const supported = await page.evaluate(() => 'trustedTypes' in window);
  test.skip(!supported, 'this engine has no Trusted Types');
  const outcome = await page.evaluate(() => {
    const probe = document.createElement('div');
    try {
      probe.innerHTML = '<img src=x>';
      return probe.childElementCount === 0 ? 'blocked' : 'injected';
    } catch {
      return 'blocked';
    }
  });
  expect(outcome).toBe('blocked');
  await expect.poll(() => cspViolations.some((line) => /trusted-types|require-trusted-types/.test(line))).toBe(true);
  cspViolations.length = 0; // planted on purpose; any other violation still fails the test
});
