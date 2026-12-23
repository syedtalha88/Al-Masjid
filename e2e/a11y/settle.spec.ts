import { expect, settle, test } from '@mc/config/playwright';

import { APP_URL } from '../../playwright.config.ts';
import { followByCode, gotoAfterStart } from '../support/device.ts';

// axe and the captures must see the final colours: while a segmented control slides, its white label can stand on the
// pale track for a few frames, and axe called that a contrast failure in CI (admin/guide.spec.ts, 23 Dec 2026).

test('axe waits for a sliding control before it measures contrast', async ({ page, browserName, expectAxeClean }) => {
  test.skip(browserName !== 'chromium', 'slows the motion down through the DevTools protocol');
  await page.goto(APP_URL);
  const [alpha] = await followByCode(page, APP_URL, ['TESTA001']);
  await page.goto(`${APP_URL}/masjid/${alpha ?? ''}/hadith`);
  const quran = page.getByRole('radio').nth(1);
  await expect(quran).toBeVisible();
  await expectAxeClean();
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Animation.enable');
  await devtools.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  await quran.click();
  await page.waitForTimeout(400); // into the slide: the colours have begun to change, the thumb is not there yet
  await expectAxeClean();
});

test('settle waits for rolling digits', async ({ page }) => {
  await page.goto(APP_URL);
  const [alpha] = await followByCode(page, APP_URL, ['TESTA001']);
  await gotoAfterStart(page, `${APP_URL}/masjid/${alpha ?? ''}/adhkar`);
  const counter = page.locator('[data-dhikr] button').first();
  await expect(counter).toBeVisible();
  // While a digit rolls its slot holds the old and the new character, each cut off in part.
  const rolling = page.locator('[data-digits] > * > :nth-child(2)');
  await counter.evaluate((button: HTMLElement) => {
    button.click();
  });
  await expect(rolling).not.toHaveCount(0);
  await counter.evaluate((button: HTMLElement) => {
    button.click();
  });
  await settle(page);
  expect(await rolling.count()).toBe(0);
});
