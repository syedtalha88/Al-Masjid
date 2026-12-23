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
import { forgetMotion, motionSeen, recordMotion } from '../support/motion-audit.ts';
import { deltaOwner, open } from '../support/walk.ts';

// T9.4 part 2 (08 §6, DECISIONS #227): with "reduce motion" on, nothing slides, scales, turns or scrolls by itself — and
// every step still ends where it should. The same steps with full motion must be seen moving: that proves the recorder
// sees them. Needs the dev seed; the admin part the runtime-test stack.

const top = (page: Page) => page.locator('section[data-screen]:not([inert]), [role="dialog"]:not(dialog)').last();
const title = (page: Page) => page.locator('section[data-screen]:not([inert]) h1');
const pause = (page: Page, ms: number) => page.waitForTimeout(ms);

/** Runs named steps on `page` and collects `<step>: <what moved>`. */
function walker(page: Page) {
  const names: string[] = [];
  const moved: string[] = [];
  /** `act` does the step, `arrived` asserts its result; then the page comes to rest and the recorder is read. */
  const step = async (name: string, act: () => Promise<unknown>, arrived: () => Promise<unknown>) => {
    names.push(name);
    await settle(page);
    await forgetMotion(page);
    await act();
    await arrived();
    await settle(page);
    await pause(page, 100);
    moved.push(...(await motionSeen(page)).map((what) => `${name}: ${what}`));
  };
  return { step, names, moved };
}

/** Drags with the mouse from one point to another; the finger's own movement is not recorded, only what the release does. */
async function dragAndRelease(page: Page, from: readonly [number, number], to: readonly [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  for (let part = 1; part <= 8; part += 1) {
    await page.mouse.move(from[0] + ((to[0] - from[0]) * part) / 8, from[1] + ((to[1] - from[1]) * part) / 8);
    await pause(page, 40);
  }
  await pause(page, 120); // at rest: a release without speed
  await forgetMotion(page);
  await page.mouse.up();
}

/** Every kind of movement of the musalli app, one step each. */
async function appSteps(page: Page) {
  const { step, names, moved } = walker(page);
  await page.goto(APP_URL);
  const [delta = ''] = await followByCode(page, APP_URL, ['TESTD004', 'TESTA001', 'TESTB002']);
  await open(page, APP_URL);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const press = (name: string | RegExp) => top(page).getByRole('button', { name }).first().click();

  await step(
    'push',
    () => press(/^Test Masjid Delta/),
    () => expect(title(page)).toHaveText('Test Masjid Delta'),
  );
  const timings = top(page).getByRole('tab', { name: 'Prayer Timings' });
  await step(
    'tabs in a screen',
    () => timings.click(),
    () => expect(timings).toHaveAttribute('aria-selected', 'true'),
  );
  await step(
    'swipe back, let go early',
    () => dragAndRelease(page, [4, 400], [90, 400]),
    () => expect(title(page)).toHaveText('Test Masjid Delta'),
  );
  await step(
    'back',
    () => press('Back'),
    () => expect(title(page)).toHaveText('Assalamu Alaikum'),
  );
  await step(
    'tab bar',
    () => nav.getByRole('button', { name: /^Updates/ }).click(),
    () => expect(title(page)).toHaveText('Updates'),
  );
  const chip = top(page).getByRole('radio', { name: 'Donations' });
  await step(
    'filter chip',
    () => chip.click(),
    () => expect(chip).toBeChecked(),
  );
  const scroller = top(page).locator('[data-screen-scroll]');
  await step(
    'scroll the title away',
    () =>
      scroller.evaluate(async (node) => {
        for (let y = 0; y <= 240; y += 12) {
          node.scrollTop = y;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }),
    () => expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(100),
  );
  await step(
    'tab again scrolls to the top',
    () => nav.getByRole('button', { name: /^Updates/ }).click(),
    () => expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBe(0),
  );

  // A pull, through Chromium's own touch events.
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] });
  await step(
    'pull to refresh, let go',
    async () => {
      await touch('touchStart', 300);
      for (let y = 320; y <= 480; y += 20) await touch('touchMove', y);
      await pause(page, 100);
      await forgetMotion(page);
      await touch('touchEnd', 480);
    },
    () => expect(top(page).locator('[data-pull-indicator]')).toHaveCSS('opacity', '0'),
  );

  await nav.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.locator('dialog[open]');
  await step(
    'sheet opens',
    () => press(/^Language/),
    () => expect(sheet).toBeVisible(),
  );
  const handle = await sheet.locator('[data-sheet-handle]').boundingBox();
  const [x, y] = [(handle?.x ?? 0) + (handle?.width ?? 0) / 2, (handle?.y ?? 0) + 6];
  await step(
    'sheet pulled, let go early',
    () => dragAndRelease(page, [x, y], [x, y + 40]),
    () => expect(sheet).toBeVisible(),
  );
  await step(
    'sheet closes',
    () => page.keyboard.press('Escape'),
    () => expect(sheet).toHaveCount(0),
  );
  const vibration = top(page).getByRole('switch', { name: 'Vibration' });
  await step(
    'switch',
    () => vibration.click(),
    () => expect(vibration).toHaveAttribute('aria-checked', 'false'),
  );
  await step(
    'full-screen modal opens',
    () => nav.getByRole('button', { name: 'Scan QR code' }).click(),
    () => expect(page.getByRole('heading', { name: 'Scan masjid QR' })).toBeVisible(),
  );
  await step(
    'full-screen modal closes',
    () => press('Close'),
    () => expect(title(page)).toHaveText('Settings'),
  );

  await open(page, `${APP_URL}/masjid/${delta}/timings`);
  const day = top(page).getByRole('button', { name: /^Choose a date/ });
  const today = await day.textContent();
  await step(
    'next day',
    () => press('Next day'),
    () => expect(day).not.toHaveText(today ?? ''),
  );
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, `${APP_URL}/items/seedD0000000`);
  const share = top(page).getByRole('button', { name: 'Share' });
  await share.scrollIntoViewIfNeeded();
  const box = await share.boundingBox();
  await step(
    'button held down',
    async () => {
      await page.mouse.move((box?.x ?? 0) + 20, (box?.y ?? 0) + 20);
      await page.mouse.down();
    },
    async () => {
      await expect(share).toHaveAttribute('data-pressed', '');
      await pause(page, 300);
    },
  );
  // Let go outside: no press.
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await step(
    'toast comes and goes',
    async () => {
      await press('Show UPI QR Code');
      await expect(sheet).toBeVisible();
      await settle(page);
      await forgetMotion(page);
      await sheet.getByRole('button', { name: /^Copy/ }).first().click();
    },
    async () => {
      const toast = sheet.locator('.on-dark p');
      await expect(toast).toBeVisible();
      await expect(toast).toHaveCount(0, { timeout: 8_000 });
    },
  );

  await open(page, `${APP_URL}/items/seedA0000001`);
  await step(
    'Ameen',
    () => press('Ameen'),
    () => expect(top(page).getByRole('button', { name: 'You said Ameen' })).toBeVisible(),
  );

  await open(page, `${APP_URL}/qibla`);
  const dial = page.locator('[data-qibla-dial]');
  /** The phone points at `heading`: the same reading again and again, as a sensor sends it. */
  const face = (heading: number) =>
    page.evaluate(async (value) => {
      for (let reading = 0; reading < 40; reading += 1) {
        const event = new Event('deviceorientationabsolute');
        Object.assign(event, { alpha: (360 - value) % 360, beta: 0, gamma: 0, absolute: true });
        window.dispatchEvent(event);
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }, heading);
  await face(10);
  await pause(page, 1_000);
  await step(
    'compass turns',
    () => face(100),
    async () => {
      await expect(dial.locator('> g').first()).toHaveAttribute('style', /rotate\(-(?:99|100)/u);
      await pause(page, 300);
    },
  );
  return { names, moved };
}

test.describe('reduced motion (T9.4)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'touch and the passkey go through Chromium DevTools');

  test('musalli app: nothing moves, every step arrives', async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordMotion(page);
    expect((await appSteps(page)).moved).toEqual([]);
  });

  test('the same steps with full motion are seen moving', async ({ page }) => {
    test.setTimeout(180_000);
    await recordMotion(page);
    const { names, moved } = await appSteps(page);
    // The tab bar fades the other tab in (08 §3.3); whether anything else on it moves depends on the moment.
    const still = names.filter((name) => name !== 'tab bar' && !moved.some((line) => line.startsWith(`${name}:`)));
    expect(still).toEqual([]);
  });
});

test.describe('reduced motion: first launch (T9.4)', () => {
  test.use({ appDevice: 'fresh' });

  test('onboarding pages change without sliding', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordMotion(page);
    await page.goto(APP_URL);
    const { step, moved } = walker(page);
    const heading = page.locator('[data-page][aria-hidden="false"] h1');
    const next = page.locator('[data-page][aria-hidden="false"] section').getByRole('button').last();
    for (let index = 0; index < 2; index += 1) {
      const before = await heading.textContent();
      await step(
        `page ${String(index + 2)}`,
        () => next.click(),
        () => expect(heading).not.toHaveText(before ?? ''),
      );
      await expect(heading).toBeFocused();
    }
    expect(moved).toEqual([]);
  });
});

test.describe('reduced motion: admin app (T9.4)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('nothing moves, every step arrives', async ({ page, browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(180_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const admin = await deltaOwner(page, browser, async (phone) => {
      await phone.emulateMedia({ reducedMotion: 'reduce' });
      await recordMotion(phone);
    });
    const { step, moved } = walker(admin);
    const press = (name: string | RegExp) => top(admin).getByRole('button', { name }).first().click();
    const sheet = admin.locator('dialog[open]');

    await step(
      'group card → sheet',
      () => press(/^Community care/),
      () => expect(sheet).toBeVisible(),
    );
    await step(
      'sheet row → screen',
      () => sheet.getByRole('button', { name: /^Dua Request/ }).click(),
      () => expect(title(admin)).toBeVisible(),
    );
    await open(admin, `${ADMIN_URL}/timings`);
    await press(new RegExp(`^${label('en', 'admin', 'timings.jamaat')}`));
    await expect(sheet).toBeVisible();
    const fixed = sheet.getByRole('radio', { name: label('en', 'admin', 'timings.modeFixed') });
    await step(
      'segmented control',
      () => fixed.click(),
      () => expect(fixed).toBeChecked(),
    );
    const minutes = sheet.getByRole('spinbutton').nth(1);
    const before = await minutes.getAttribute('aria-valuenow');
    await step(
      'time wheel',
      async () => {
        await minutes.focus();
        await admin.keyboard.press('ArrowUp');
      },
      () => expect(minutes).not.toHaveAttribute('aria-valuenow', before ?? ''),
    );
    expect(moved).toEqual([]);
    await admin.context().close();
  });
});
