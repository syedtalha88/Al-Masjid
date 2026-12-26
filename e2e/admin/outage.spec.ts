import { expect, test } from '@mc/config/playwright';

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

// F88 (07 B22): the database is down. A change fails, `/health` says why, and the notice covers the screen: nothing behind
// it can be pressed, and it can't be closed. What was typed stays. When the database is back it goes by itself. The answers
// are pretended here; the real thing (MongoDB stopped) was tried by hand, see DECISIONS #258.

test.describe('the database is down (F88)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('the notice comes, stays, keeps what was typed and goes by itself', async ({
    page,
    browserName,
    expectAxeClean,
    capture,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(180_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Boss', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Boss', 'en');
    await page.goto(`${ADMIN_URL}/super/settings`);
    const field = page.getByRole('textbox', { name: label('en', 'super', 'settings.whatsapp') });
    await field.fill('98765 00002');

    let asked = 0;
    let down = true;
    await page.route('**/api/admin/health', (route) => {
      asked += 1;
      return route.fulfill({
        status: down ? 503 : 200,
        json: { ok: !down, service: 'api-admin', version: 't', db: down ? 'down' : 'ok', redis: 'ok' },
      });
    });
    await page.route('**/api/super/settings', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/problem+json',
        body: JSON.stringify({ type: 'about:blank', title: 'x', status: 500, code: 'INTERNAL_ERROR' }),
      }),
    );
    expect(asked).toBe(0);
    await page.getByRole('button', { name: label('en', 'super', 'settings.save') }).click();
    const notice = page.getByRole('alertdialog', { name: label('en', 'admin', 'outage.title') });
    const confirm = page
      .getByRole('dialog', { name: label('en', 'super', 'stepUp.title') })
      .getByRole('button', { name: label('en', 'super', 'stepUp.confirm') });
    await expect(notice.or(confirm)).toBeVisible();
    if (await confirm.isVisible()) await confirm.click();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(label('en', 'admin', 'outage.check'));
    await expect(notice).toContainText(label('en', 'admin', 'outage.wait'));
    // A trial click checks everything a click needs: the notice is in the way.
    const save = page.getByRole('button', { name: label('en', 'super', 'settings.save') });
    await expect(save.click({ trial: true, timeout: 1_000 })).rejects.toThrow(/intercepts pointer events/u);
    await expectAxeClean();
    await capture('b22-outage');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
    await expect(notice).toBeVisible();

    down = false;
    await page.unroute('**/api/super/settings');
    await expect(notice).toBeHidden({ timeout: 40_000 });
    expect(asked).toBeLessThanOrEqual(3);
    await expect(field).toHaveValue('98765 00002');

    // Nothing to type again: the same button saves it now.
    await save.click();
    const saved = page.locator('p', { hasText: label('en', 'super', 'settings.saved') });
    await expect(saved.or(confirm)).toBeVisible();
    if (await confirm.isVisible()) await confirm.click();
    await expect(saved).toBeVisible();
    const removed = await page.request.patch(`${ADMIN_URL}/api/super/settings`, {
      headers: CSRF,
      data: { supportWhatsapp: null },
    });
    expect(removed.ok()).toBe(true);
  });
});
