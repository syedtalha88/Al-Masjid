import { expect, settle, test } from '@mc/config/playwright';

import { ADMIN_URL } from '../../playwright.config.ts';
import { expectQuick, interactions, recordInteractions, tapLikeAPerson } from '../support/inp.ts';
import { deltaOwner, open } from '../support/walk.ts';
import {
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from './helpers.ts';

// T9.3 / 01 §9: INP ≤ 200 ms in the admin app with 4× CPU throttling (see `e2e/app/inp.perf.spec.ts`). Runs in the
// `perf` project; needs the runtime-test stack.

test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

for (const run of [1, 2, 3])
  test(`INP: home, a sheet, a form, the timings (${String(run)})`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const admin = await deltaOwner(page, browser, (phone) => recordInteractions(phone));
    const top = admin.locator('section[data-screen]:not([inert])').last();
    const sheet = admin.locator('dialog[open]');
    await open(admin, ADMIN_URL);

    await tapLikeAPerson(admin, top.getByRole('button', { name: /^Community care/ }).first());
    await expect(sheet).toBeVisible();
    await settle(admin);
    await tapLikeAPerson(admin, sheet.getByRole('button', { name: /^Dua Request/ }));
    await expect(sheet).toHaveCount(0);
    await settle(admin);
    const form = await interactions(admin);

    await open(admin, `${ADMIN_URL}/timings`);
    const jamaat = new RegExp(`^${label('en', 'admin', 'timings.jamaat')}`);
    await tapLikeAPerson(admin, top.getByRole('button', { name: jamaat }).first());
    await expect(sheet).toBeVisible();
    await settle(admin);
    await tapLikeAPerson(admin, sheet.getByRole('radio', { name: label('en', 'admin', 'timings.modeFixed') }));
    await settle(admin);

    expectQuick([...form, ...(await interactions(admin))], 3);
  });
