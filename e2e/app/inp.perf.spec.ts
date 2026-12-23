import { expect, settle, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { APP_URL } from '../../playwright.config.ts';
import { followByCode } from '../support/device.ts';
import { expectQuick, interactions, recordInteractions, tapLikeAPerson } from '../support/inp.ts';

// T9.3 / 01 §9: every tap answers within 200 ms (INP) with 4× CPU throttling — also the first tap on something, whose
// code may still have to load. With this few interactions INP is the slowest one. Runs in the `perf` project. Needs the
// dev seed.

const top = (page: Page) => page.locator('section[data-screen]:not([inert])').last();

for (const run of [1, 2, 3])
  test(`INP: a visit through the main screens (${String(run)})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(APP_URL);
    await followByCode(page, APP_URL, ['TESTD004', 'TESTA001', 'TESTB002']);
    await recordInteractions(page);
    await page.reload();
    const tap = async (name: string | RegExp) => {
      await tapLikeAPerson(page, top(page).getByRole('button', { name }).first());
      await settle(page);
    };
    const tab = async (name: RegExp) => {
      await tapLikeAPerson(page, page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }));
      await settle(page);
    };
    await expect(top(page).getByText('Test Masjid Delta').first()).toBeVisible();

    await tap(/^Test Masjid Delta/);
    await expect(page).toHaveURL(/\/masjid\//);
    await tapLikeAPerson(page, top(page).getByRole('tab', { name: 'Prayer Timings' }));
    await settle(page);
    await tapLikeAPerson(page, top(page).getByRole('tab', { name: 'Overview' }));
    await settle(page);
    await tap('Back');
    await tab(/^My Masjids/);
    await tap('Add Masjid');
    await expect(page.locator('dialog[open]')).toBeVisible();
    await tapLikeAPerson(page, page.locator('dialog[open]').getByRole('button', { name: 'Close' }));
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await tab(/^Updates/);
    await tab(/^Settings/);
    await tab(/^Home/);
    await tap('Qibla direction');
    await expect(page).toHaveURL(/\/qibla$/);
    expectQuick(await interactions(page), 6);
  });

test.describe('first launch', () => {
  test.use({ appDevice: 'fresh' });

  for (const run of [1, 2, 3])
    test(`INP: the first onboarding pages (${String(run)})`, async ({ page }) => {
      await recordInteractions(page);
      await page.goto(APP_URL);
      const next = page.locator('[data-page][aria-hidden="false"] section').getByRole('button').last();
      const heading = page.locator('[data-page][aria-hidden="false"] h1');
      for (let index = 0; index < 2; index += 1) {
        const before = await heading.textContent();
        await tapLikeAPerson(page, next); // at once: the other screens still load in the background
        await expect(heading).not.toHaveText(before ?? '');
        await settle(page);
      }
      expectQuick(await interactions(page), 2);
    });
});
