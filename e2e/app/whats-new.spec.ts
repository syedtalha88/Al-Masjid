import { type AppLocale, expect, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { APP_URL } from '../../playwright.config.ts';
import { label } from '../admin/helpers.ts';
import { storedDevice } from '../support/device.ts';

// PHASE_09 T9.8 — "What's new" (DECISIONS #218) in the musalli app: after an update the notes show once by themselves on
// Home, in every language, and again only from Settings → About; the privacy notice goes first. (The fixture's phones
// have seen every release, so no other spec meets the sheet; a first install: onboarding.spec.ts.)

const LOCALES: readonly AppLocale[] = ['en', 'hi', 'ur', 'te'];
const notes = (page: Page) => page.locator('[data-whats-new]');

/** Turns the phone into one that used the app before these notes (`change` overrides more of its document), restarts. */
async function afterUpdate(page: Page, change: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(
    (fields) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mc-device');
        open.onsuccess = () => {
          const store = open.result.transaction('kv', 'readwrite').objectStore('kv');
          const get = store.get('device');
          get.onsuccess = () => {
            const device = { ...(get.result as Record<string, unknown>), ...fields };
            delete device['whatsNewSeen'];
            const put = store.put(device, 'device');
            put.onsuccess = () => {
              resolve();
            };
            put.onerror = () => {
              reject(new Error('could not store the device'));
            };
          };
        };
      }),
    change,
  );
  await page.reload();
}

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ appLocale: locale });

    test(`after an update: shown once on Home, again only from About (${locale})`, async ({
      page,
      expectAxeClean,
      capture,
    }) => {
      const title = label(locale, 'settings', 'whatsNew.title');
      await page.goto(APP_URL);
      await expect(page.getByRole('navigation')).toBeVisible();
      await afterUpdate(page);
      const sheet = page.getByRole('dialog', { name: title });
      await expect(sheet).toBeVisible();
      await expect(notes(page).getByRole('listitem')).toHaveCount(3);
      await expect(notes(page)).not.toContainText('whatsNew.'); // no raw keys
      await expectAxeClean();
      await capture('whats-new');
      await sheet.getByRole('button', { name: label(locale, 'settings', 'whatsNew.done') }).click();
      await expect(sheet).toBeHidden();
      await expect.poll(async () => (await storedDevice(page))?.['whatsNewSeen']).toBe(1);

      // The next start: Home, longer than the sheet's delay, and no sheet.
      await page.reload();
      await expect(page.getByRole('navigation')).toBeVisible();
      await page.waitForTimeout(3000);
      await expect(sheet).toBeHidden();

      await page.goto(`${APP_URL}/settings/about`);
      await page.getByRole('button', { name: title }).click();
      await expect(sheet).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
    });
  });
}

test('the privacy notice goes first; the notes wait for the next start', async ({ page }) => {
  await page.goto(APP_URL);
  await expect(page.getByRole('navigation')).toBeVisible();
  await afterUpdate(page, { privacyVersion: 'e2e-older' });
  await expect(page.locator('[data-privacy-notice="changed"]')).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(notes(page)).toHaveCount(0);
});

test('a start on another screen is left alone', async ({ page }) => {
  await page.goto(`${APP_URL}/updates`);
  await expect(page.getByRole('navigation')).toBeVisible();
  await afterUpdate(page);
  await expect(page.getByRole('navigation')).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(notes(page)).toHaveCount(0);
});

test('reduced motion: the sheet still opens and closes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(APP_URL);
  await expect(page.getByRole('navigation')).toBeVisible();
  await afterUpdate(page);
  await expect(notes(page)).toBeVisible();
  await page.getByRole('button', { name: label('en', 'settings', 'whatsNew.done') }).click();
  await expect(notes(page)).toHaveCount(0);
});
