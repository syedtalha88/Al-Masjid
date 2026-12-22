import { APP_LOCALES, expect, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from './helpers.ts';

// T9.8 (DECISIONS #220) — pilot masjids: the Super Admin turns the mark on at a masjid's page (tag, still on after a
// reload), finds it in the masjid list's "Pilot" chip and sees the dashboard's masjid figures for the pilot masjids only;
// "See all" there opens the filtered list; turned off, it is gone from both. The dashboard in 4 languages, Urdu
// mirrored, axe clean. (That the mark never reaches followers or masjid admins: pilot-routes.int.test.ts.)

type Locale = (typeof APP_LOCALES)[number];

async function signInSuper(page: Page, locale: Locale) {
  await resetRateLimits(page.request);
  await virtualAuthenticator(page);
  const token = await seedSuperAdminInvite(page.request, 'Test Owner', locale);
  await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', locale);
}

/** A masjid with a name of its own (the stack database outlives a run). */
async function createMasjid(page: Page) {
  const name = `Test Pilot Masjid ${Date.now().toString(36)}`;
  const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
    headers: CSRF,
    data: {
      name,
      area: 'Test Area',
      city: 'Hyderabad',
      state: 'Telangana',
      address: 'Test address',
      lat: 17.385,
      lng: 78.4867,
    },
  });
  expect(created.status()).toBe(201);
  return { name, id: ((await created.json()) as { id: string }).id };
}

test.describe('pilot masjids (T9.8)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.skip(({ browserName }) => browserName !== 'chromium', 'the virtual authenticator is a Chromium feature');

  test('mark a masjid, filter the list and the dashboard, take the mark off', async ({
    page,
    expectAxeClean,
    capture,
  }) => {
    test.setTimeout(180_000);
    await signInSuper(page, 'en');
    const masjid = await createMasjid(page);

    await page.goto(`${ADMIN_URL}/super/masjids/${masjid.id}`);
    const mark = page.getByRole('switch', { name: 'Pilot masjid' });
    await expect(mark).not.toBeChecked();
    await mark.click();
    await expect(page.getByText('Pilot', { exact: true })).toBeVisible();
    await page.reload();
    await expect(mark).toBeChecked();
    await expectAxeClean();
    await capture('c2-pilot-masjid');

    // C1: the masjid figures follow the choice; "See all" opens the filtered list.
    await page.goto(`${ADMIN_URL}/super`);
    await page.getByRole('radio', { name: 'Pilot masjids' }).click();
    const row = page.getByRole('button', { name: new RegExp(masjid.name, 'u') });
    await expect(row).toBeVisible();
    await page.getByRole('button', { name: 'See All' }).first().click();
    await expect(page).toHaveURL(/\/super\/masjids\?pilot=true$/u);
    await expect(page.getByRole('radio', { name: 'Pilot', exact: true })).toBeChecked();
    await expect(row).toContainText('Pilot');

    await page.goto(`${ADMIN_URL}/super/masjids/${masjid.id}`);
    await mark.click();
    await expect(mark).not.toBeChecked();
    await expect(page.getByText('Pilot', { exact: true })).toHaveCount(0);
    await page.goto(`${ADMIN_URL}/super/masjids?pilot=true`);
    await expect(page.getByRole('radio', { name: 'Pilot', exact: true })).toBeChecked();
    await expect(page.getByRole('radiogroup')).toBeVisible();
    await expect(row).toHaveCount(0);
  });

  for (const locale of APP_LOCALES) {
    test.describe(locale, () => {
      test.use({ appLocale: locale });

      test('the pilot view of the dashboard in this language; axe clean', async ({ page, expectAxeClean, capture }) => {
        test.setTimeout(120_000);
        await signInSuper(page, locale);
        const masjid = await createMasjid(page);
        const pilot = (on: boolean) =>
          page.request.patch(`${ADMIN_URL}/api/super/masjids/${masjid.id}/pilot`, {
            headers: CSRF,
            data: { pilot: on },
          });
        expect((await pilot(true)).status()).toBe(200);
        try {
          await page.goto(`${ADMIN_URL}/super`);
          await page.getByRole('radio', { name: label(locale, 'super', 'dashboard.showPilot') }).click();
          await expect(page.getByText(masjid.name)).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
          await expectAxeClean();
          await capture('c1-dashboard-pilot');
        } finally {
          await pilot(false);
        }
      });
    });
  }
});
