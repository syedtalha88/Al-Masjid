import { expect, test } from '@mc/config/playwright';
import { devices, type Page } from '@playwright/test';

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

// F78 (07 B1, B20): the Super Admin saves the team's WhatsApp number in Settings; somebody who is not logged in sees it on
// Login as a link that opens the chat, and the quick-start guide shows and prints it. Without one: only the sentence, and a
// line on paper to write on. A placeholder number; it is taken away again at the end.

const LOCALES: readonly Locale[] = ['en', 'hi', 'ur', 'te'];
const NATIVE: Readonly<Record<Locale, string>> = { en: 'English', hi: 'हिन्दी', ur: 'اردو', te: 'తెలుగు' };

/** Types into the field and saves. A new number is ★: the first time the step-up asks; removing one needs none. */
async function saveNumber(page: Page, typed: string, asks: boolean): Promise<void> {
  await page.goto(`${ADMIN_URL}/super/settings`);
  await page.getByRole('textbox', { name: label('en', 'super', 'settings.whatsapp') }).fill(typed);
  const answer = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/super/settings') && response.request().method() === 'PATCH' && response.ok(),
  );
  await page.getByRole('button', { name: label('en', 'super', 'settings.save') }).click();
  if (asks) {
    await page
      .getByRole('dialog', { name: label('en', 'super', 'stepUp.title') })
      .getByRole('button', { name: label('en', 'super', 'stepUp.confirm') })
      .click();
  }
  await answer;
}

test.describe('the support number (F78)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('Settings → Login without an account → the guide on the screen and on paper', async ({
    page,
    browser,
    browserName,
    expectAxeClean,
    capture,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(240_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Boss', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Boss', 'en');

    const settings = label('en', 'super', 'settings.whatsappInvalid');
    await page.goto(`${ADMIN_URL}/super/settings`);
    for (const wrong of ['12345678', '+98765 00001']) {
      await page.getByRole('textbox', { name: label('en', 'super', 'settings.whatsapp') }).fill(wrong);
      await expect(page.getByText(settings)).toBeVisible();
      await expect(page.getByRole('button', { name: label('en', 'super', 'settings.save') })).toBeDisabled();
      await page.getByRole('textbox', { name: label('en', 'super', 'settings.whatsapp') }).fill('');
      await expect(page.getByText(settings)).toBeHidden();
    }

    const visitor = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    try {
      await saveNumber(page, '98765 00001', true); // as people type it
      const phone = await visitor.newPage();
      const link = phone.getByRole('link', { name: '+91 98765 00001' });
      // The server keeps its last answer for 10 seconds.
      await expect(async () => {
        await phone.goto(ADMIN_URL);
        await expect(link).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 40_000 });
      await expect(link).toContainText(label('en', 'admin', 'login.trouble'));
      await expect(link).toHaveAttribute('href', 'https://wa.me/919876500001');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      const box = await link.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(56);
      await phone.screenshot({ path: test.info().outputPath('b1-login-en.png') });
      await phone.evaluate(() => {
        localStorage.setItem('mc.locale', 'ur');
      });
      await phone.goto(ADMIN_URL);
      await expect(link).toContainText(label('ur', 'admin', 'login.trouble'));
      await phone.screenshot({ path: test.info().outputPath('b1-login-ur.png') });

      // The guide, in every language: the number is there, and its box holds it.
      await page.goto(`${ADMIN_URL}/guide`);
      for (const locale of LOCALES) {
        await page.emulateMedia({ media: 'screen' });
        await page.getByRole('radio', { name: NATIVE[locale] }).click();
        const step = page.locator(`[data-guide="${locale}"] [data-guide-step="help"]`);
        await expect(step.getByRole('link', { name: '+91 98765 00001' })).toBeVisible();
        if (locale === 'en') {
          await expectAxeClean();
          await step.scrollIntoViewIfNeeded();
          await capture('b20-guide-number');
        }
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.emulateMedia({ media: 'print' });
        const cell = page.locator(`[data-guide-sheet="${locale}"] [data-guide-cell="help"]`);
        await expect(cell.locator('[data-help-number]')).toHaveText('+91 98765 00001');
        const fits = await cell.evaluate((element) => {
          const outer = element.getBoundingClientRect();
          return [...element.querySelectorAll('*')].every((child) => {
            const inner = child.getBoundingClientRect();
            return inner.bottom <= outer.bottom + 1 && inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
          });
        });
        expect(fits, locale).toBe(true);
        if (locale === 'ur') await cell.screenshot({ path: test.info().outputPath('b20-paper-ur.png') });
      }
      await page.emulateMedia({ media: 'screen' });

      await saveNumber(page, '', false);
      await expect(async () => {
        await phone.goto(ADMIN_URL);
        await expect(phone.getByText(label('ur', 'admin', 'login.trouble'))).toBeVisible();
        await expect(link).toHaveCount(0);
      }).toPass({ timeout: 40_000 });
    } finally {
      await visitor.close();
    }
  });
});
