import { axeViolations, expect, test } from '@mc/config/playwright';
import { type Browser, devices, type Page } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  label,
  type Locale,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from './helpers.ts';

// F119 (DECISIONS #253), through the real admin app: the Super Admin hands a masjid over by changing two roles. Nobody is
// removed or invited again, both phones stay logged in, and each one's Home follows its new role. The last owner can't step
// down. Races, the UPI request and the refusals over HTTP are in packages/db and packages/api. Placeholders only.

const run = Date.now().toString(36);
const text = (key: string, locale: Locale = 'en') => label(locale, 'super', key);

async function adminOn(browser: Browser, inviteUrl: string, name: string): Promise<Page> {
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const admin = await phone.newPage();
  await virtualAuthenticator(admin);
  await registerWithInvite(admin, inviteUrl, name, 'en');
  await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
  await admin.getByRole('button', { name: 'Continue' }).click();
  await expect(admin.getByRole('region', { name: 'Quick actions' })).toBeVisible();
  return admin;
}

test.describe('change role (F119)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('a member becomes owner, the first owner becomes a member; the last owner stays', async ({
    page,
    browser,
    browserName,
    capture,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(240_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Boss', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Boss', 'en');
    const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
      headers: CSRF,
      data: {
        name: `Test Masjid Role ${run}`,
        area: 'Test Area',
        city: 'Hyderabad',
        state: 'Telangana',
        address: 'Test address 1',
        lat: 17.385,
        lng: 78.4867,
      },
    });
    const { id: masjidId } = (await created.json()) as { id: string };
    const invite = async (displayName: string, role: 'owner' | 'member') => {
      const response = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
        headers: CSRF,
        data: { displayName, uiLocale: 'en', masjidId, role },
      });
      return ((await response.json()) as { inviteUrl: string }).inviteUrl;
    };
    const first = await adminOn(browser, await invite('Test First', 'owner'), 'Test First');
    const second = await adminOn(browser, await invite('Test Second', 'member'), 'Test Second');
    const groups = (phone: Page) => phone.locator('[data-group]');
    try {
      await expect(groups(first).first()).toBeVisible();
      await expect(groups(second)).toHaveCount(0);

      await page.goto(`${ADMIN_URL}/super/masjids/${masjidId}`);
      const choose = async (name: string, role: string) => {
        await page.getByRole('button', { name, exact: true }).click();
        const sheet = page.getByRole('dialog', { name });
        await sheet.getByRole('button', { name: new RegExp(`^${text('admin.role')}`) }).click();
        await page.getByRole('radio', { name: text(`admin.roles.${role}`) }).click();
        return sheet;
      };
      const save = { name: text('admin.saveRole') };

      // The only owner can't step down: the reason stays in the sheet.
      let sheet = await choose('Test First', 'member');
      await expect(sheet.getByText(text('admin.roleFromOwner'), { exact: false })).toBeVisible();
      await sheet.getByRole('button', save).click();
      await page
        .getByRole('dialog', { name: text('stepUp.title') })
        .getByRole('button', { name: 'Confirm' })
        .click();
      await expect(sheet.getByRole('alert')).toHaveText(label('en', 'errors', 'LAST_OWNER'));
      expect(await axeViolations(page)).toEqual([]);
      await capture('c2-role-last-owner');
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();

      // The handover.
      sheet = await choose('Test Second', 'owner');
      await expect(sheet.getByText(text('admin.roleHints.owner'))).toBeVisible();
      await sheet.getByRole('button', save).click();
      await expect(page.getByText(text('admin.roleChanged')).first()).toBeVisible();
      await expect(sheet).toBeHidden();
      const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
      await expect(row('Test Second')).toContainText(text('admin.roles.owner'));
      sheet = await choose('Test First', 'member');
      await sheet.getByRole('button', save).click();
      await expect(sheet).toBeHidden();
      await expect(row('Test First')).toContainText(text('admin.roles.member'));

      // Both are still logged in; the server follows at once, the screens with the next opening.
      const payment = (phone: Page) => phone.request.get(`${ADMIN_URL}/api/admin/masjids/${masjidId}/payment`);
      expect((await payment(first)).status()).toBe(403);
      expect((await payment(second)).status()).toBe(200);
      await first.goto(`${ADMIN_URL}/payment`);
      await expect(first.getByRole('heading', { name: 'No permission' })).toBeVisible();
      await second.goto(ADMIN_URL);
      await expect(groups(second).first()).toBeVisible();

      // The sheet in the other languages, Urdu mirrored.
      for (const locale of ['hi', 'ur', 'te'] as const) {
        await page.evaluate((value) => {
          localStorage.setItem('mc.locale', value);
        }, locale);
        await page.reload();
        await page.getByRole('button', { name: 'Test Second', exact: true }).click();
        const translated = page.getByRole('dialog', { name: 'Test Second' });
        await translated.getByRole('button', { name: new RegExp(`^${text('admin.role', locale)}`) }).click();
        await page.getByRole('radio', { name: text('admin.roles.editor', locale) }).click();
        await expect(translated.getByRole('button', { name: text('admin.saveRole', locale) })).toBeVisible();
        await capture(`c2-role-${locale}`);
      }
    } finally {
      await first.context().close();
      await second.context().close();
    }
  });
});
