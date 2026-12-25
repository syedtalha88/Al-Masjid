import { APP_LOCALES, type AppLocale, expect, type McFixtures, settle, test } from '@mc/config/playwright';
import { type Browser, devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from '../admin/helpers.ts';
import { followByCode } from '../support/device.ts';
import { layoutProblems, scaleText, unmeasuredColors } from '../support/layout-audit.ts';

// T9.4 (06 §3, WCAG 1.4.4): text at 200 % on the main screens of both apps in the four languages — every line readable,
// nothing over anything else, no sideways scrolling (`layoutProblems`) — and every colour pair on them is one whose
// contrast is computed (`unmeasuredColors`). One browser session per app walks all screens in all languages; the test
// fails at the end with the whole list. Needs the dev seed.

const TEXT_PERCENT = 200;
/** A low-end Android phone: narrower than both device profiles, so the least room the musalli app gets. */
const SMALL_PHONE = { width: 360, height: 760 };

interface Screen {
  readonly name: string;
  readonly path: string;
  /** Opens a sheet on the screen first (its button's text: namespace and key). */
  readonly sheet?: readonly [namespace: Parameters<typeof label>[1], key: string];
}
const screens = (list: readonly (readonly [string, string])[]): Screen[] =>
  list.map(([name, path]) => ({ name, path }));

const APP_SCREENS = (masjid: string): readonly Screen[] => [
  ...screens([
    ['home', '/'],
    ['my-masjids', '/masjids'],
    ['updates', '/updates'],
    ['masjid', `/masjid/${masjid}`],
    ...[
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
    ].map((section) => [section, `/masjid/${masjid}/${section}`] as const),
    ['campaign', '/items/seedD0000000'],
    ['bayan', '/items/seedD0000005'],
    ['qibla', '/qibla'],
    ['scan', '/scan'],
    ['settings', '/settings'],
    ...['notifications', 'zakat', 'data', 'about', 'privacy', 'grievance'].map(
      (name) => [`settings-${name}`, `/settings/${name}`] as const,
    ),
  ]),
  { name: 'sheet-enter-code', path: '/scan', sheet: ['follow', 'scan.enterCode'] },
  { name: 'sheet-language', path: '/settings', sheet: ['settings', 'language'] },
  { name: 'sheet-donate', path: '/items/seedD0000000', sheet: ['content', 'campaign.donateNow'] },
];

const SUPER_SCREENS = (masjid: string): readonly Screen[] => [
  ...screens([
    ['super-home', '/'],
    ['super-dashboard', '/super'],
    ['super-masjids', '/super/masjids'],
    ['super-masjid', `/super/masjids/${masjid}`],
    ['super-masjid-new', '/super/masjids/new'],
    ['super-registrations', '/super/registrations'],
    ['super-deletion-requests', '/super/deletion-requests'],
    ['super-payments', '/super/payments'],
    ['super-reports', '/super/reports'],
    ['super-grievances', '/super/grievances'],
    ['super-legal-orders', '/super/legal-orders'],
    ['super-library', '/super/library'],
    ['super-templates', '/super/templates'],
    ['super-settings', '/super/settings'],
    ['super-audit', '/super/audit'],
    ['super-stats', '/super/stats'],
  ]),
  { name: 'sheet-super-admins', path: '/super/settings', sheet: ['super', 'supers.title'] },
];

const ADMIN_SCREENS: readonly Screen[] = [
  ...screens([
    ['admin-home', '/'],
    ['admin-timings', '/timings'],
    ['admin-special', '/special'],
    ['admin-special-new', '/special/new'],
    ['admin-notice', '/notice'],
    ['admin-daily', '/daily'],
    ['admin-dua', '/dua'],
    ['admin-donation', '/donation'],
    ['admin-donation-new', '/donation/new'],
    ['admin-payment', '/payment'],
    ['admin-chanda', '/chanda'],
    ['admin-videos', '/videos'],
    ['admin-videos-new', '/videos/new'],
    ['admin-adhkar', '/adhkar'],
    ['admin-ruqyah', '/ruqyah'],
    ['admin-blood-camp', '/blood-camp'],
    ['admin-needy', '/needy'],
    ['admin-needy-new', '/needy/new'],
    ['admin-posts', '/posts'],
    ['admin-profile', '/profile'],
    ['admin-notifications', '/notifications'],
    ['admin-account', '/account'],
    ['admin-my-data', '/account/data'],
    ['admin-guide', '/guide'],
  ]),
  { name: 'sheet-jamaat', path: '/timings', sheet: ['admin', 'timings.jamaat'] },
  { name: 'sheet-donation', path: '/donation', sheet: ['admin', 'donation.updateAmount'] },
];

async function open(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url);
  } catch (error: unknown) {
    // The app's own start-up navigation can abort the first one (as in e2e/demo/sweep.spec.ts); WebKit words it otherwise.
    if (!(error instanceof Error) || !/ERR_ABORTED|is interrupted by another navigation/.test(error.message))
      throw error;
    await page.waitForLoadState('load');
    await page.goto(url);
  }
  await page.waitForLoadState('networkidle');
  const screen = page.locator('section[data-screen]:not([inert])');
  await expect(screen.locator('h1').first()).toBeAttached();
  await expect(screen.locator('.skeleton')).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settle(page);
}

/** The language both apps read at start (`mc.locale`); it takes effect with the next page load. */
const speak = (page: Page, locale: AppLocale) =>
  page.evaluate((value) => {
    localStorage.setItem('mc.locale', value);
  }, locale);

/** Keeps a picture of the open screen. */
type Shoot = (locale: AppLocale, name: string) => Promise<unknown>;

/**
 * Pictures of the test's own page, through `capture`: Playwright puts a style of its own into the page for a screenshot, the
 * CSP refuses it and WebKit reports that; `capture` drops exactly these reports.
 */
const shootWith =
  (capture: McFixtures['capture']): Shoot =>
  (_locale, name) =>
    capture(`large-text-${name}`);

/** The problems on the open screen as `<locale>/<screen> — <problem>`; keeps a screenshot. */
async function audit(page: Page, shoot: Shoot, locale: AppLocale, name: string): Promise<string[]> {
  await shoot(locale, name);
  await settle(page); // a countdown's minute can change while the picture is taken
  const problems = [...(await layoutProblems(page)), ...(await unmeasuredColors(page))];
  return problems.map((problem) => `${locale}/${name} — ${problem}`);
}

/** Opens every screen in every language; returns `<locale>/<screen> — <problem>` lines. */
async function walk(page: Page, shoot: Shoot, origin: string, list: readonly Screen[]): Promise<string[]> {
  const found: string[] = [];
  for (const locale of APP_LOCALES) {
    await speak(page, locale);
    for (const { name, path, sheet } of list) {
      await open(page, `${origin}${path}`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      if (sheet) {
        const button = new RegExp(`^${label(locale, ...sheet)}`, 'u');
        await page.locator('section[data-screen]:not([inert])').getByRole('button', { name: button }).first().click();
        await expect(page.locator('dialog[open]')).toBeVisible();
        await settle(page);
      }
      found.push(...(await audit(page, shoot, locale, name)));
    }
  }
  return found;
}

/**
 * 125 %, just below the large-text mode: the longest switch labels (Telugu, Super Admin → Reports) are wider than their
 * share of the row, so the options have to stand below each other.
 */
async function switchesFit(page: Page): Promise<string[]> {
  await speak(page, 'te');
  await open(page, `${ADMIN_URL}/super/reports`);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%';
    window.dispatchEvent(new Event('resize')); // the large-text mode is measured again
  });
  await expect(page.locator('html')).not.toHaveAttribute('data-large-text');
  await expect(page.getByRole('radiogroup').first()).toHaveAttribute('data-stacked');
  await settle(page);
  // Titles and previews may end in "…" at this size, as they do at 100 %.
  const problems = (await layoutProblems(page)).filter((problem) => !problem.startsWith('truncated'));
  return problems.map((problem) => `te/super-reports at 125 % — ${problem}`);
}

/** Starts the app in the language and waits for its first page (onboarding, login: outside the screen stack). */
async function restart(page: Page, locale: AppLocale): Promise<void> {
  await speak(page, locale);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settle(page);
}

test('musalli app: every main screen is readable at 200 %', async ({ page, capture }) => {
  test.setTimeout(600_000);
  await page.setViewportSize(SMALL_PHONE);
  await scaleText(page, TEXT_PERCENT);
  await page.goto(APP_URL);
  const [delta] = await followByCode(page, APP_URL, ['TESTD004', 'TESTA001', 'TESTB002']);
  expect(await walk(page, shootWith(capture), APP_URL, APP_SCREENS(delta ?? ''))).toEqual([]);
});

/** A signed-in owner of the seed's Test Masjid Delta on their own phone (UPI, drives, chanda, needy people, posts). */
async function deltaOwner(superPage: Page, browser: Browser): Promise<Page> {
  const resolved = await superPage.request.get(`${APP_URL}/api/v1/masjids/resolve/TESTD004`);
  const { masjid } = (await resolved.json()) as { masjid: { id: string } };
  // Delta takes ≤ 5 admins: the ones earlier runs left go first (as in admin/screens.spec.ts).
  const listed = await superPage.request.get(`${ADMIN_URL}/api/super/admins?masjidId=${masjid.id}`);
  const { admins } = (await listed.json()) as { admins: { id: string; displayName: string }[] };
  const earlier = admins.filter((entry) => entry.displayName === 'Test Treasurer');
  await stepUp(superPage); // removing and adding an admin are ★
  for (const entry of earlier) {
    const removed = await superPage.request.delete(`${ADMIN_URL}/api/super/admins/${entry.id}/masjids/${masjid.id}`, {
      headers: CSRF,
    });
    expect(removed.status()).toBe(204);
  }
  const invited = await superPage.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName: 'Test Treasurer', uiLocale: 'en', masjidId: masjid.id, role: 'owner' },
  });
  expect(invited.status()).toBe(201);
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const page = await phone.newPage();
  await virtualAuthenticator(page);
  await scaleText(page, TEXT_PERCENT);
  await registerWithInvite(page, inviteUrl, 'Test Treasurer', 'en');
  await page.getByRole('checkbox', { name: label('en', 'admin', 'undertaking.agree') }).check();
  await page.getByRole('button', { name: label('en', 'admin', 'undertaking.continue') }).click();
  await expect(page.getByRole('heading', { name: label('en', 'admin', 'home.quickActions') })).toBeVisible();
  return page;
}

test.describe('first launch', () => {
  test.use({ appDevice: 'fresh' });

  test('musalli app: onboarding is readable at 200 %', async ({ page, capture }) => {
    test.setTimeout(120_000);
    const shoot = shootWith(capture);
    await page.setViewportSize(SMALL_PHONE);
    await scaleText(page, TEXT_PERCENT);
    await page.goto(APP_URL);
    const current = page.locator('[data-page][aria-hidden="false"]');
    const found: string[] = [];
    for (const locale of APP_LOCALES) {
      await restart(page, locale);
      found.push(...(await audit(page, shoot, locale, 'welcome')));
      for (const name of ['language', 'audience', 'privacy']) {
        if (name === 'privacy') await current.locator('label').first().click();
        await current.getByRole('button').last().click();
        // The page slides in on a spring: measure it where it comes to rest.
        await expect.poll(async () => Math.round(Math.abs((await current.boundingBox())?.x ?? 999))).toBe(0);
        await settle(page);
        found.push(...(await audit(page, shoot, locale, `onboarding-${name}`)));
      }
    }
    expect(found).toEqual([]);
  });
});

test.describe('admin app', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.skip(({ browserName }) => browserName !== 'chromium', 'the virtual authenticator is a Chromium feature');

  test('Super Admin and masjid admin: every main screen is readable at 200 %', async ({ page, browser, capture }) => {
    test.setTimeout(900_000);
    const shoot = shootWith(capture);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    await scaleText(page, TEXT_PERCENT);
    await page.goto(ADMIN_URL);
    const problems: string[] = [];
    for (const locale of APP_LOCALES) {
      await restart(page, locale);
      problems.push(...(await audit(page, shoot, locale, 'login')));
    }
    await speak(page, 'en');
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const admin = await deltaOwner(page, browser);
    try {
      const masjids = await page.request.get(`${ADMIN_URL}/api/super/masjids?q=TESTD004`);
      const { masjids: found } = (await masjids.json()) as { masjids: { id: string }[] };
      problems.push(...(await switchesFit(page)));
      problems.push(...(await walk(page, shoot, ADMIN_URL, SUPER_SCREENS(found[0]?.id ?? ''))));
      // The admin's phone is a context of its own, without the CSP guard: plain screenshots.
      const shootAdmin: Shoot = (locale, name) =>
        admin.screenshot({ path: test.info().outputPath(`${locale}-${name}.png`) });
      problems.push(...(await walk(admin, shootAdmin, ADMIN_URL, ADMIN_SCREENS)));
      expect(problems).toEqual([]);
    } finally {
      await admin.context().close();
    }
  });
});
