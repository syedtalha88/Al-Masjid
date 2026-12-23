import { expect, settle, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { APP_URL } from '../../playwright.config.ts';
import { followByCode } from '../support/device.ts';

// T9.3 / 08 §6 "Lite motion": weak phones, and phones that keep dropping frames, do not get the expensive effects. What a
// person can see of it in the app today is the background of a modal: with full motion the app behind shrinks, with lite
// motion only the modal slides. (The hero's growing: `hero-motion.test.ts`. The rules themselves: `motion.test.tsx`.)
// Needs the dev seed.

/** Makes the page believe it runs on a phone with these cores and this memory (`null`: the browser does not tell). */
async function pretendDevice(page: Page, cores: number, memory: number | null) {
  await page.addInitScript(
    ([hardwareConcurrency, deviceMemory]) => {
      Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => hardwareConcurrency });
      Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => deviceMemory ?? undefined });
    },
    [cores, memory] as const,
  );
}

const top = (page: Page) => page.locator('section[data-screen]:not([inert])').last();

async function start(page: Page) {
  await page.goto(APP_URL);
  await followByCode(page, APP_URL, ['TESTD004']);
  await expect(top(page).getByText('Test Masjid Delta').first()).toBeVisible();
  await settle(page);
}

/** Opens and closes the Qibla modal; the smallest scale of the app behind it, and whether the modal itself slid in. */
async function openModal(page: Page): Promise<{ readonly background: number; readonly slid: boolean }> {
  await page.evaluate(() => {
    const seen = { background: 1, places: new Set<string>(), stop: false };
    (window as unknown as { mcSeen: typeof seen }).mcSeen = seen;
    const app = document.querySelector('[data-tab]')?.parentElement;
    const frame = () => {
      if (app) seen.background = Math.min(seen.background, new DOMMatrix(getComputedStyle(app).transform).a);
      const modal = document.querySelector('[role="dialog"][aria-modal="true"]');
      if (modal) seen.places.add(getComputedStyle(modal).transform);
      if (!seen.stop) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.getByRole('button', { name: 'Qibla direction' }).click();
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toBeVisible();
  await settle(page);
  const seen = await page.evaluate(() => {
    const { mcSeen } = window as unknown as {
      mcSeen: { background: number; places: Set<string>; stop: boolean };
    };
    mcSeen.stop = true;
    return { background: mcSeen.background, slid: mcSeen.places.size > 2 };
  });
  await page.goBack();
  await expect(page).toHaveURL(`${APP_URL}/`);
  await settle(page);
  return seen;
}

for (const [cores, memory, lite] of [
  [4, 2, true],
  [4, null, true],
  [4, 4, false],
  [8, 2, false],
] as const) {
  test(`${String(cores)} cores, memory ${memory === null ? 'unknown' : `${String(memory)} GB`}: ${lite ? 'lite' : 'full'} motion`, async ({
    page,
  }) => {
    await pretendDevice(page, cores, memory);
    await start(page);
    const seen = await openModal(page);
    expect(seen.slid, 'the modal slides in both').toBe(true);
    if (lite) expect(seen.background).toBe(1);
    else expect(seen.background).toBeCloseTo(0.94, 2);
  });
}

/** From now on every movement of the app loses about ten frames once: one "burst". */
async function dropFrames(page: Page, on: boolean) {
  await page.evaluate((enabled) => {
    const state = window as unknown as { mcJank?: MutationObserver };
    state.mcJank?.disconnect();
    if (!enabled) return;
    let planned = false;
    state.mcJank = new MutationObserver(() => {
      if (planned || !document.querySelector('[data-animating]')) return;
      planned = true;
      setTimeout(() => {
        const end = performance.now() + 160;
        while (performance.now() < end);
      }, 60);
      setTimeout(() => {
        planned = false;
      }, 700);
    });
    state.mcJank.observe(document.body, { attributes: true, attributeFilter: ['data-animating'], subtree: true });
  }, on);
}

test('a strong phone that keeps dropping frames gets lite motion for the rest of the session', async ({ page }) => {
  await pretendDevice(page, 8, 8);
  await start(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /^My Masjids/ }).click();
  await settle(page);

  // A sheet opens and closes twice, with a burst each time: sheets count like screens do, and three bursts are enough.
  await dropFrames(page, true);
  const add = top(page).getByRole('button', { name: 'Add Masjid' }).first();
  for (let round = 0; round < 2; round += 1) {
    await add.click();
    await expect(page.locator('[data-sheet]')).toBeInViewport();
    await settle(page);
    await page.waitForTimeout(750);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-sheet]')).toHaveCount(0);
    await page.waitForTimeout(750);
  }
  await dropFrames(page, false);

  await nav.getByRole('button', { name: /^Home/ }).click();
  await settle(page);
  const seen = await openModal(page);
  expect(seen.slid).toBe(true);
  expect(seen.background).toBe(1);

  // A new start of the app is a new session: full motion again.
  await page.reload();
  await expect(top(page).getByText('Test Masjid Delta').first()).toBeVisible();
  await settle(page);
  expect((await openModal(page)).background).toBeCloseTo(0.94, 2);
});
