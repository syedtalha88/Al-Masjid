import { expect, test } from '@mc/config/playwright';

import { APP_URL } from '../../playwright.config.ts';
import { followByCode, gotoAfterStart } from '../support/device.ts';

// The stack navigator (08 §3) while a screen is still sliding in. Needs the dev seed (TESTA001 = Test Masjid Alpha).

test('something scrolled into view on an incoming screen never shifts the app sideways', async ({ page }) => {
  await page.goto(APP_URL);
  const [masjidId = ''] = await followByCode(page, APP_URL, ['TESTA001']);
  await gotoAfterStart(page, `${APP_URL}/masjid/${masjidId}/hadith`);
  const readFull = page.locator('section[data-screen]:not([inert])').getByRole('button', { name: 'Read Full' }).first();
  await expect(readFull).toBeVisible();

  // In every frame of the push, do what a screen reader, the keyboard focus or a test tool does: bring a control of the
  // new screen into view. Whatever sits around the screens must not take a scroll position from it, or the page stands
  // beside the finger until the next layout: the press starts on one button and ends on its neighbour.
  await page.evaluate(() => {
    const seen = { frames: 0, shifted: 0 };
    Object.assign(window, { mcPush: seen });
    const covered = new Set(document.querySelectorAll('section[data-screen]'));
    const frame = () => {
      const incoming = [...document.querySelectorAll('section[data-screen]')].find((node) => !covered.has(node));
      const control = incoming?.querySelector('article button');
      if (incoming && control && incoming.getBoundingClientRect().left > 1) {
        seen.frames += 1;
        control.scrollIntoView({ block: 'nearest', inline: 'start', behavior: 'instant' });
        for (let node = incoming.parentElement; node; node = node.parentElement) {
          seen.shifted = Math.max(seen.shifted, Math.abs(node.scrollLeft));
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await readFull.click();
  await expect(page.getByRole('button', { name: 'Larger Arabic text' })).toBeVisible();
  await expect(page.locator('[data-animating]')).toHaveCount(0);

  const push = await page.evaluate(() => (window as unknown as { mcPush: { frames: number; shifted: number } }).mcPush);
  expect(push.frames, 'the control was there while the screen moved').toBeGreaterThan(0);
  expect(push.shifted).toBe(0);
});
