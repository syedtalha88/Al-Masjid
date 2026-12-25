import { type AppLocale, expect, test } from '@mc/config/playwright';
import { type Browser, devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import {
  CSRF,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from '../admin/helpers.ts';
import { followByCode } from '../support/device.ts';

// Demo plan D8 (DECISIONS #202, #204) — "nothing looks unfinished": every screen of the musalli app, the masjid admin
// (of the demo masjid) and the Super Admin, in all four languages, against the database staging shows at the demo
// (`pnpm db:reset && pnpm db:seed:demo --without-test-masjids`, runtime-test stack). Each screen is screenshotted
// (`screens/<locale>/<name>.png`) and checked for placeholder words, raw template / `undefined` text and broken or
// empty images. The list of findings is attached as `findings.json`; the test fails when it is not empty. Only with
// E2E_DEMO_SWEEP=1: the regular e2e database holds the four Test masjids on purpose.

const SWEEP = process.env['E2E_DEMO_SWEEP'] === '1';
const LOCALES: readonly AppLocale[] = ['en', 'hi', 'ur', 'te'];
const DEMO_CODE = 'N00R2026';

/** Words that must never reach a demo screen (English: the other languages' copy comes from the checked catalogues). */
const PLACEHOLDER =
  /\b(test|lorem|ipsum|placeholder|sample|dummy|todo|tbd|fixme|foo|bar baz)\b|dev[ -]only|coming soon|\bundefined\b|\bNaN\b|\[object |\{\{|\}\}|\{[a-z]+\}/i;

interface Finding {
  readonly locale: AppLocale;
  readonly screen: string;
  readonly problem: string;
}

const active = (page: Page) => page.locator('section[data-screen]:not([inert])').last();

/** `page.goto`, once more when the app's own navigation (after an invite, a reload) aborted it. */
async function go(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('ERR_ABORTED')) throw error;
    await page.waitForLoadState('load');
    await page.goto(url);
  }
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('section[data-screen]:not([inert]) .skeleton')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(400); // screen transition + lazy images
}

/** What looks unfinished on the current screen. */
async function inspect(page: Page): Promise<string[]> {
  return page.evaluate((source) => {
    const pattern = new RegExp(source, 'i');
    const problems: string[] = [];
    const screens = [...document.querySelectorAll<HTMLElement>('section[data-screen]:not([inert])')];
    const root = screens.at(-1) ?? document.body;
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
    for (const node of [root, ...dialogs]) {
      for (const line of node.innerText.split('\n')) {
        const text = line.trim();
        if (text && pattern.test(text)) problems.push(`text: "${text.slice(0, 120)}"`);
      }
    }
    for (const image of document.querySelectorAll('img')) {
      if (!image.checkVisibility()) continue;
      const src = image.getAttribute('src') ?? '';
      if (!src) problems.push(`image without src (alt "${image.alt}")`);
      else if (image.complete && image.naturalWidth === 0) problems.push(`broken image ${src.slice(0, 100)}`);
    }
    return [...new Set(problems)];
  }, PLACEHOLDER.source);
}

function recorder(findings: Finding[], locale: AppLocale) {
  return async (page: Page, screen: string) => {
    await settle(page);
    const file = await page.screenshot({
      path: test.info().outputPath(`screens/${locale}/${screen}.png`),
      fullPage: true,
    });
    if (locale === 'en') await test.info().attach(screen, { body: file, contentType: 'image/png' });
    for (const problem of await inspect(page)) findings.push({ locale, screen, problem });
  };
}

async function finish(findings: readonly Finding[]): Promise<void> {
  await test.info().attach('findings.json', {
    body: Buffer.from(JSON.stringify(findings, null, 2)),
    contentType: 'application/json',
  });
  expect(findings).toEqual([]);
}

async function demoMasjidId(page: Page): Promise<string> {
  const resolved = await page.request.get(`${APP_URL}/api/v1/masjids/resolve/${DEMO_CODE}`);
  expect(resolved.status(), 'the demo masjid is missing: pnpm db:seed:demo --without-test-masjids').toBe(200);
  return ((await resolved.json()) as { masjid: { id: string } }).masjid.id;
}

const MASJID_SECTIONS = [
  'timings',
  'announcements',
  'hadith',
  'duas',
  'adhkar',
  'ruqyah',
  'bayans',
  'campaigns',
  'chanda',
  'needy',
  'ilm',
] as const;
const SETTINGS_PAGES = [
  'notifications',
  'saved',
  'zakat',
  'data',
  'about',
  'privacy',
  'terms',
  'content-policy',
  'grievance',
  'licenses',
] as const;

/** A masjid admin of the demo masjid on their own phone (invited by the signed-in Super Admin). */
async function demoAdmin(browser: Browser, superPage: Page, locale: AppLocale, masjidId: string) {
  await stepUp(superPage); // adding an admin is ★
  const invited = await superPage.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName: 'Imran Qureshi', uiLocale: locale, masjidId, role: 'owner' },
  });
  expect(invited.status()).toBe(201);
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const page = await phone.newPage();
  await virtualAuthenticator(page);
  await registerWithInvite(page, inviteUrl, 'Imran Qureshi', locale);
  await page.getByRole('checkbox', { name: label(locale, 'admin', 'undertaking.agree') }).check();
  await page.getByRole('button', { name: label(locale, 'admin', 'undertaking.continue') }).click();
  await expect(page.getByRole('heading', { name: label(locale, 'admin', 'home.quickActions') })).toBeVisible();
  return { phone, page };
}

for (const locale of LOCALES) {
  test.describe(`demo sweep (${locale})`, () => {
    test.skip(!SWEEP, 'demo sweep: E2E_DEMO_SWEEP=1 against `pnpm db:seed:demo --without-test-masjids`');
    test.use({ appLocale: locale });

    test('musalli app: every screen of the demo masjid', async ({ page }) => {
      test.setTimeout(240_000);
      const findings: Finding[] = [];
      const shot = recorder(findings, locale);
      await page.goto(APP_URL);
      const [masjidId] = await followByCode(page, APP_URL, [DEMO_CODE]);
      const pages: [string, string][] = [
        ['a1-home', '/'],
        ['a2-masjids', '/masjids'],
        ['a3-updates', '/updates'],
        ['a5-masjid', `/masjid/${masjidId ?? ''}`],
        ...MASJID_SECTIONS.map((section): [string, string] => [
          `a5-${section}`,
          `/masjid/${masjidId ?? ''}/${section}`,
        ]),
        ['a7-qibla', '/qibla'],
        ['a8-scan', '/scan'],
        ['a9-landing', `/m/${DEMO_CODE}`],
        ['a11-settings', '/settings'],
        ...SETTINGS_PAGES.map((name): [string, string] => [`a11-${name}`, `/settings/${name}`]),
      ];
      for (const [name, path] of pages) {
        await go(page, `${APP_URL}${path}`);
        await shot(page, name);
      }
      // One post of each kind the feed shows, opened.
      await page.goto(`${APP_URL}/updates`);
      await settle(page);
      const posts = active(page).getByRole('article');
      const count = Math.min(await posts.count(), 4);
      for (let index = 0; index < count; index += 1) {
        await page.goto(`${APP_URL}/updates`);
        await settle(page);
        await active(page).getByRole('article').nth(index).click();
        await shot(page, `a4-post-${String(index + 1)}`);
      }
      await finish(findings);
    });

    test('Super Admin and the demo masjid admin: every screen', async ({ page, browser, browserName }) => {
      test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
      test.setTimeout(300_000);
      const findings: Finding[] = [];
      const shot = recorder(findings, locale);
      await resetRateLimits(page.request);
      const masjidId = await demoMasjidId(page);

      await virtualAuthenticator(page);
      const token = await seedSuperAdminInvite(page.request, 'Abdul Rahman', locale);
      await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Abdul Rahman', locale);
      for (const [name, path] of [
        ['c0-home', '/'],
        ['c1-dashboard', '/super'],
        ['c2-masjids', '/super/masjids'],
        ['c2-masjid', `/super/masjids/${masjidId}`],
        ['c2-masjid-new', '/super/masjids/new'],
        ['c3-registrations', '/super/registrations'],
        ['c4-payments', '/super/payments'],
        ['c5-reports', '/super/reports'],
        ['c6-grievances', '/super/grievances'],
        ['c7-legal-orders', '/super/legal-orders'],
        ['c8-library', '/super/library'],
        ['c8-library-review', '/super/library/review'],
        ['c9-templates', '/super/templates'],
        ['c10-settings', '/super/settings'],
        ['c11-audit', '/super/audit'],
        ['c12-stats', '/super/stats'],
        ['c13-account', '/account'],
      ] as const) {
        await go(page, `${ADMIN_URL}${path}`);
        await shot(page, name);
      }

      const { phone, page: admin } = await demoAdmin(browser, page, locale, masjidId);
      try {
        for (const [name, path] of [
          ['b3-home', '/'],
          ['b4-timings', '/timings'],
          ['b5-special', '/special'],
          ['b6-notice', '/notice'],
          ['b7-daily', '/daily'],
          ['b10-dua', '/dua'],
          ['b8-donation', '/donation'],
          ['b8-payment', '/payment'],
          ['b9-chanda', '/chanda'],
          ['b11-videos', '/videos'],
          ['b16-adhkar', '/adhkar'],
          ['b17-ruqyah', '/ruqyah'],
          ['b18-blood-camp', '/blood-camp'],
          ['b19-needy', '/needy'],
          ['b12-posts', '/posts'],
          ['b14-profile', '/profile'],

          ['b20-notifications', '/notifications'],
          ['b13-account', '/account'],
        ] as const) {
          await go(admin, `${ADMIN_URL}${path}`);
          await shot(admin, name);
        }
      } finally {
        await phone.close();
      }
      await finish(findings);
    });
  });
}
