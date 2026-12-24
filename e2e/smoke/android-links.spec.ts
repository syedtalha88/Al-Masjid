import { expect, test } from '@mc/config/playwright';

import { ANDROID_APP, ASSET_LINKS_FILE, assetLinks } from '../../packages/shared/src/android.ts';
import { APP_URL } from '../../playwright.config.ts';

// PHASE_09 T9.7 (DECISIONS #237): what the Android app on Google Play needs from the web: its link statement and a public
// privacy policy. Neither may ever be answered by the app shell or by the service worker. Which half of the first test
// runs follows from the settings; `infra/caddy/test/assetlinks.test.sh` always checks both.

const STATEMENT = `${APP_URL}/${ASSET_LINKS_FILE}`;

/** Waits until the service worker controls the page: from then on it sees every navigation. */
const CONTROLLED = () => navigator.serviceWorker.controller !== null;

test('link statement: application/json with our certificates, or a plain 404 while none is set', async ({
  request,
}) => {
  const response = await request.get(STATEMENT, { maxRedirects: 0 });
  const headers = response.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['content-security-policy']).toBe(
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  if (ANDROID_APP.fingerprints.length === 0) {
    expect(response.status()).toBe(404);
    expect(await response.text()).toBe('');
    return;
  }
  expect(response.status()).toBe(200);
  expect(headers['content-type']).toBe('application/json');
  expect(await response.json()).toEqual(assetLinks());
});

test('other /.well-known addresses are a 404, not the app shell', async ({ request }) => {
  for (const path of ['/.well-known', '/.well-known/', '/.well-known/apple-app-site-association']) {
    const response = await request.get(`${APP_URL}${path}`, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toBe('');
  }
});

test('the service worker leaves the link statement and the privacy page to the server', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'reads whether a page came from the worker (Chromium)');
  await page.goto(APP_URL);
  await page.waitForFunction(CONTROLLED, undefined, { timeout: 20_000 });

  const policy = await page.goto(`${APP_URL}/legal/privacy.html`);
  expect(policy?.fromServiceWorker()).toBe(false);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy Policy');

  await page.goto(APP_URL);
  // A 404 without a body is an error page in Chromium, so `goto` may throw: ask for the answer itself.
  const [answer] = await Promise.all([page.waitForResponse(STATEMENT), page.goto(STATEMENT).catch(() => null)]);
  expect(answer.fromServiceWorker()).toBe(false);
  expect(answer.status()).toBe(ANDROID_APP.fingerprints.length === 0 ? 404 : 200);
});

test('privacy policy: readable without the app, onboarding or JavaScript, in four languages', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  for (const [file, lang, dir] of [
    ['privacy.html', 'en', 'ltr'],
    ['privacy-hi.html', 'hi', 'ltr'],
    ['privacy-ur.html', 'ur', 'rtl'],
    ['privacy-te.html', 'te', 'ltr'],
  ] as const) {
    const response = await page.goto(`${APP_URL}/legal/${file}`);
    expect(response?.status(), file).toBe(200);
    expect(response?.headers()['cache-control'], file).toBe('no-cache');
    await expect(page.locator('html'), file).toHaveAttribute('lang', lang);
    await expect(page.locator('html'), file).toHaveAttribute('dir', dir);
    expect(await page.locator('main li').count(), file).toBeGreaterThan(10);
  }
  await context.close();
});
