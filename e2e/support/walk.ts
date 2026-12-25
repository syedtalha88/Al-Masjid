// The main screens of both apps for the T9.4 focus walk, and helpers its other specs share. Needs the dev seed; the admin
// part also needs the runtime-test stack. `a11y/text-scaling.spec.ts` still has its own copy of these lists.
import { type AppLocale, expect, settle } from '@mc/config/playwright';
import { type Browser, devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import { CSRF, label, registerWithInvite, stepUp, virtualAuthenticator } from '../admin/helpers.ts';

export interface Screen {
  readonly name: string;
  readonly path: string;
  /** Opens a sheet on the screen first (its button's text: namespace and key). */
  readonly sheet?: readonly [namespace: Parameters<typeof label>[1], key: string];
}
const screens = (list: readonly (readonly [string, string])[]): Screen[] =>
  list.map(([name, path]) => ({ name, path }));

export const APP_SCREENS = (masjid: string): readonly Screen[] => [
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

export const SUPER_SCREENS = (masjid: string): readonly Screen[] => [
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

export const ADMIN_SCREENS: readonly Screen[] = [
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

/** Opens a screen by its address and waits until its content, fonts and motion are there. */
export async function open(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url);
  } catch (error: unknown) {
    // The app's own start-up navigation can abort the first one (as in e2e/demo/sweep.spec.ts); WebKit words it its way.
    if (!(error instanceof Error) || !/ERR_ABORTED|interrupted by another navigation/.test(error.message)) throw error;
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
export const speak = (page: Page, locale: AppLocale) =>
  page.evaluate((value) => {
    localStorage.setItem('mc.locale', value);
  }, locale);

/** A signed-in owner of the seed's Test Masjid Delta on their own phone (UPI, drives, chanda, needy people, posts); `prepare` runs before its first page loads. */
export async function deltaOwner(
  superPage: Page,
  browser: Browser,
  prepare: (page: Page) => Promise<void> = () => Promise.resolve(),
): Promise<Page> {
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
  await prepare(page);
  await registerWithInvite(page, inviteUrl, 'Test Treasurer', 'en');
  await page.getByRole('checkbox', { name: label('en', 'admin', 'undertaking.agree') }).check();
  await page.getByRole('button', { name: label('en', 'admin', 'undertaking.continue') }).click();
  await expect(page.getByRole('heading', { name: label('en', 'admin', 'home.quickActions') })).toBeVisible();
  return page;
}
