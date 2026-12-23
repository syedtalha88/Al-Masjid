import { expect, settle, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import {
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from '../admin/helpers.ts';
import { followByCode } from '../support/device.ts';
import { focusOrderProblems, focusPlace } from '../support/focus-audit.ts';
import { ADMIN_SCREENS, APP_SCREENS, deltaOwner, open, type Screen, speak, SUPER_SCREENS } from '../support/walk.ts';

// T9.4 part 2 (06 §7, WCAG 2.4.3 / 2.4.7 / 2.4.11, DECISIONS #227): Tab walks every main screen of both apps in reading
// order — mirrored in Urdu —, reaches every control, always shows where it is and never lands on a covered screen; and
// after a screen, sheet, dialog, tab or modal opens or closes the focus is on the title or back on the opener, never on
// nothing. Needs the dev seed; the admin part the runtime-test stack.

const screen = (page: Page) => page.locator('section[data-screen]:not([inert])');

/** Walks the screens in one language; returns `<locale>/<screen> — <problem>` lines. */
async function walk(page: Page, origin: string, list: readonly Screen[], locale: 'en' | 'ur'): Promise<string[]> {
  const found: string[] = [];
  await speak(page, locale);
  for (const { name, path, sheet } of list) {
    await open(page, `${origin}${path}`);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
    if (sheet) {
      const button = new RegExp(`^${label(locale, ...sheet)}`, 'u');
      await screen(page).or(page.locator('[role="dialog"]')).getByRole('button', { name: button }).first().click();
      await expect(page.locator('dialog[open]')).toBeVisible();
      await settle(page);
      if ((await focusPlace(page)) !== 'dialog') found.push(`${locale}/${name} — opened, but the focus is outside it`);
    }
    found.push(...(await focusOrderProblems(page)).map((problem) => `${locale}/${name} — ${problem}`));
  }
  return found;
}

test.describe('focus: the Tab key (T9.4)', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Safari’s Tab skips buttons unless a system setting is on',
  );

  test('musalli app: reading order, a visible ring, every control — English and Urdu', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(APP_URL);
    const [delta = ''] = await followByCode(page, APP_URL, ['TESTD004', 'TESTA001', 'TESTB002']);
    const screens = APP_SCREENS(delta);
    expect([...(await walk(page, APP_URL, screens, 'en')), ...(await walk(page, APP_URL, screens, 'ur'))]).toEqual([]);
  });

  test('admin and Super Admin: reading order, a visible ring, every control', async ({ page, browser }) => {
    test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
    test.setTimeout(420_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const admin = await deltaOwner(page, browser);
    const masjids = await page.request.get(`${ADMIN_URL}/api/super/masjids?q=TESTD004`);
    const { masjids: found } = (await masjids.json()) as { masjids: { id: string }[] };
    expect([
      ...(await walk(admin, ADMIN_URL, ADMIN_SCREENS, 'en')),
      ...(await walk(admin, ADMIN_URL, ADMIN_SCREENS, 'ur')),
      ...(await walk(page, ADMIN_URL, SUPER_SCREENS(found[0]?.id ?? ''), 'en')),
    ]).toEqual([]);
    await admin.context().close();
  });
});

test('focus moves with the screen: into it, and back to what opened it (T9.4)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(APP_URL);
  await followByCode(page, APP_URL, ['TESTD004', 'TESTA001']);
  await open(page, APP_URL);
  const dialog = page.locator('dialog[open]');
  /** Presses a button of the open screen and remembers it as the opener. */
  const press = async (name: string | RegExp) => {
    const button = screen(page).getByRole('button', { name }).first();
    await button.evaluate((node) => {
      document.querySelector('[data-e2e-opener]')?.removeAttribute('data-e2e-opener');
      node.setAttribute('data-e2e-opener', '');
    });
    await button.click();
  };
  const at = (place: string, why: string) => expect.poll(() => focusPlace(page), why).toBe(place);

  await press(/^Test Masjid Delta/);
  await at('title', 'a pushed screen: its title');
  await press('Share');
  await at('dialog', 'a sheet: inside it');
  await page.keyboard.press('Escape');
  await at('opener', 'the closed sheet: its opener');
  // The menu's row opens a confirm dialog; the row is gone when that closes, "More options" is not.
  await press('More options');
  await dialog.getByRole('button', { name: /^Unfollow/ }).click();
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /^Unfollow/ }))).toBeVisible();
  await at('dialog', 'the confirm dialog: inside it');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await at('opener', 'menu → confirm → cancelled: the menu button');
  await page.goBack();
  await expect(screen(page).locator('h1')).toHaveText('Assalamu Alaikum');
  // Back: the card that was pressed.
  await expect(
    screen(page)
      .getByRole('button', { name: /^Test Masjid Delta/ })
      .first(),
  ).toBeFocused();

  // "See all" shows another tab: into its screen, and back to the button.
  await press('See All');
  await expect(screen(page).locator('h1')).toHaveText('My Masjids');
  await at('title', 'another tab, from a button in the screen: its title');
  await page.goBack();
  await expect(screen(page).locator('h1')).toHaveText('Assalamu Alaikum');
  await at('opener', 'back from the other tab: the button');

  // The tab bar keeps the focus; a full-screen modal takes and returns it.
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Settings' }).click();
  await expect(screen(page).locator('h1')).toHaveText('Settings');
  await at('button "Settings"', 'the tab bar keeps the focus');
  await nav.getByRole('button', { name: 'Scan QR code' }).click();
  await expect(page.getByRole('heading', { name: 'Scan masjid QR' })).toBeFocused();
  await page.getByRole('dialog', { name: 'Scan masjid QR' }).getByRole('button', { name: 'Close' }).click();
  await expect(nav.getByRole('button', { name: 'Scan QR code' })).toBeFocused();
});
