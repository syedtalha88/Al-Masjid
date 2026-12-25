import { axeViolations, expect, test } from '@mc/config/playwright';
import { devices } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from './helpers.ts';

// DECISIONS #253: a community member's Home has four actions and nothing that runs the masjid; they publish a notice in
// their own words, find it (and only it) in My Posts and delete it; a screen outside the role says so. What the server
// refuses is in `tenant-isolation.int`. Fake texts only.

test.describe('community member (#253)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('four actions; publishes, sees and deletes their own post only', async ({ page, browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(240_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
      headers: CSRF,
      data: {
        name: `Test Masjid Member ${Date.now().toString(36)}`,
        area: 'Test Area',
        city: 'Hyderabad',
        state: 'Telangana',
        address: 'Test address 1',
        lat: 17.385,
        lng: 78.4867,
      },
    });
    const { id: masjidId } = (await created.json()) as { id: string };

    // The Super Admin invites them with the new role.
    await page.goto(`${ADMIN_URL}/super/masjids/${masjidId}`);
    await page.getByRole('button', { name: 'Add admin' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add admin' });
    await sheet.getByRole('button', { name: /^Role/ }).click();
    await page.getByRole('radio', { name: 'Community member' }).click();
    await expect(sheet.getByText(/Changes only their own posts/)).toBeVisible();
    await stepUp(page); // adding an admin is ★
    const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
      headers: CSRF,
      data: { displayName: 'Test Member', uiLocale: 'en', masjidId, role: 'member' },
    });
    const { inviteUrl } = (await invited.json()) as { inviteUrl: string };

    const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    try {
      const member = await phone.newPage();
      await virtualAuthenticator(member);
      await registerWithInvite(member, inviteUrl, 'Test Member', 'en');
      await member.getByRole('checkbox', { name: 'I have read and I agree' }).check();
      await member.getByRole('button', { name: 'Continue' }).click();
      const quick = member.getByRole('region', { name: 'Quick actions' });
      await expect(quick.getByRole('button')).toHaveText(['Notice', 'Hadith / Ayah / Dua', 'Dua Request', 'My Posts']);
      await expect(member.getByText('You help this masjid as a community member.', { exact: false })).toBeVisible();
      await expect(member.locator('[data-group]')).toHaveCount(0);
      await expect(member.getByRole('button', { name: 'Show the masjid’s QR code' })).toBeVisible();
      expect(await axeViolations(member)).toEqual([]);

      await quick.getByRole('button', { name: 'Notice' }).click();
      await expect(member.locator('[data-template]')).toHaveText(['Write your own', 'Blood donation camp']);
      await member.getByRole('button', { name: 'Write your own' }).click();
      await member.getByRole('textbox', { name: 'Title' }).fill('Test notice by a member');
      await member.getByRole('textbox', { name: 'Message' }).fill('Test message.');
      await member.getByRole('button', { name: 'Next: Preview' }).click();
      await member.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(member.getByRole('heading', { name: 'Published' })).toBeVisible();

      await member.goto(`${ADMIN_URL}/posts`);
      const post = member.locator('[data-post]');
      await expect(post).toHaveCount(1);
      await expect(post).toContainText('Test notice by a member');
      await post.getByRole('button', { name: 'Delete' }).click();
      await member.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
      await expect(post).toHaveAttribute('data-status', 'deleted');

      const refused = await member.request.get(`${ADMIN_URL}/api/admin/masjids/${masjidId}/payment`);
      expect(refused.status()).toBe(403);

      // Not by typing an address either: the screen says so, with the way home.
      for (const path of ['/payment', '/needy', '/videos/new', `/super/masjids/${masjidId}`]) {
        await member.goto(`${ADMIN_URL}${path}`);
        await expect(member.getByRole('heading', { name: 'No permission' })).toBeVisible();
        await expect(member.getByText('You don’t have permission to do this.')).toBeVisible();
        await expect(member.getByRole('textbox')).toHaveCount(0);
      }
      expect(await axeViolations(member)).toEqual([]);
      await member.getByRole('button', { name: 'Go back' }).click();
      await expect(quick).toBeVisible();
    } finally {
      await phone.close();
    }
  });
});
