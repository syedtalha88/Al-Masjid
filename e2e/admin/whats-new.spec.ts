import { expect, test } from '@mc/config/playwright';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  HOOKS,
  label,
  type Locale,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from './helpers.ts';

// PHASE_09 T9.8 — "What's new" (DECISIONS #218) in the admin app: never at the first login on a phone; after an update
// once, on Home; again from My account.

const LOCALES: readonly Locale[] = ['en', 'hi', 'ur', 'te'];
const KEY = 'mc.admin.whatsNew';

test.describe("What's new (T9.8)", () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('first login: nothing; after an update: once on Home, then from My account', async ({
    page,
    browserName,
    expectAxeClean,
    capture,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(180_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const notes = page.locator('[data-whats-new]');
    const stored = () => page.evaluate((key) => localStorage.getItem(key), KEY);

    // The first login on this phone: the current release is stored, no sheet.
    await expect(page.locator('[data-super-entry]')).toBeVisible();
    await expect.poll(stored).toBe('1');
    await page.waitForTimeout(3000);
    await expect(notes).toHaveCount(0);

    for (const locale of LOCALES) {
      await page.evaluate(
        ([key, language]) => {
          localStorage.setItem(key, '0'); // an older release
          localStorage.setItem('mc.locale', language);
        },
        [KEY, locale] as const,
      );
      await page.reload();
      const sheet = page.getByRole('dialog', { name: label(locale, 'admin', 'whatsNew.title') });
      await expect(sheet).toBeVisible();
      await expect(notes.getByRole('listitem')).toHaveCount(3);
      await expectAxeClean();
      await capture('admin-whats-new');
      await sheet.getByRole('button', { name: label(locale, 'admin', 'whatsNew.done') }).click();
      await expect(sheet).toBeHidden();
      expect(await stored()).toBe('1');
    }

    await page.reload();
    await expect(page.locator('[data-super-entry]')).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(notes).toHaveCount(0);

    await page.goto(`${ADMIN_URL}/account`);
    await page.getByRole('button', { name: label('te', 'admin', 'whatsNew.title') }).click();
    await expect(notes).toBeVisible();
  });
});
