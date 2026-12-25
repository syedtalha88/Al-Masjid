import { expect, test } from '@mc/config/playwright';
import { devices } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from './helpers.ts';

// F123: an alert about one masjid opens the admin app with that masjid selected, although another one was selected before:
// also when the person has to log in first. A masjid that is not theirs changes nothing. The tap itself (service worker) is
// covered by apps/admin/src/sw/__tests__; here is the address it opens. Nobody can be added to a second masjid in the app
// yet, so `/auth/me` gets one more: the person is a community member there. Placeholders only.

const run = Date.now().toString(36);
const SECOND = { id: '7f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b', name: 'Test Masjid Second', role: 'member' };

test.describe('the masjid of an alert (F123)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('opens with the masjid of the alert, also after a login; an unknown masjid changes nothing', async ({
    page,
    browser,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(180_000);
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Boss', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Boss', 'en');
    const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
      headers: CSRF,
      data: {
        name: `Test Masjid Alert ${run}`,
        area: 'Test Area',
        city: 'Hyderabad',
        state: 'Telangana',
        address: 'Test address 1',
        lat: 17.385,
        lng: 78.4867,
      },
    });
    const { id: masjidId } = (await created.json()) as { id: string };
    await stepUp(page); // adding an admin is ★
    const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
      headers: CSRF,
      data: { displayName: 'Test Owner', uiLocale: 'en', masjidId, role: 'owner' },
    });
    const { inviteUrl } = (await invited.json()) as { inviteUrl: string };

    const phone = await browser.newContext({
      ...devices['Pixel 7'],
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block', // so that the changed answer below is always used
    });
    try {
      const admin = await phone.newPage();
      await virtualAuthenticator(admin);
      await registerWithInvite(admin, inviteUrl, 'Test Owner', 'en');
      await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
      await admin.getByRole('button', { name: 'Continue' }).click();
      await expect(admin.getByRole('region', { name: 'Quick actions' })).toBeVisible();
      await phone.route('**/api/admin/auth/me', async (route) => {
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        const me = (await response.json()) as { masjids: object[] };
        return route.fulfill({ response, json: { ...me, masjids: [SECOND, ...me.masjids] } });
      });

      const refused = admin.getByRole('heading', { name: 'No permission' });
      const payment = admin.getByRole('heading', { name: label('en', 'admin', 'payment.formTitle') });
      const chosen = () => admin.evaluate(() => localStorage.getItem('mc.admin.masjid'));

      // The fault: the other masjid is selected, where they may not see the UPI details.
      await admin.goto(`${ADMIN_URL}/payment`);
      await expect(refused).toBeVisible();
      // Not theirs, or no id: as if nothing had been said.
      for (const other of ['8f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b', 'x']) {
        await admin.goto(`${ADMIN_URL}/payment?masjid=${other}`);
        await expect(refused).toBeVisible();
        await expect(admin).toHaveURL(`${ADMIN_URL}/payment`);
        expect(await chosen()).toBeNull();
      }

      await admin.goto(`${ADMIN_URL}/payment?masjid=${masjidId}`);
      await expect(payment).toBeVisible();
      await expect(admin).toHaveURL(`${ADMIN_URL}/payment`);
      expect(await chosen()).toBe(masjidId);

      // Logged out when they tap: the login comes first, then the screen of the alert, with its masjid.
      await admin.evaluate((id) => {
        localStorage.setItem('mc.admin.masjid', id);
      }, SECOND.id);
      const out = await admin.request.post(`${ADMIN_URL}/api/admin/auth/logout`, { headers: CSRF });
      expect(out.ok()).toBe(true);
      await admin.goto(`${ADMIN_URL}/payment?masjid=${masjidId}`);
      await admin.getByRole('button', { name: label('en', 'admin', 'login.button'), exact: true }).click();
      await expect(payment).toBeVisible();
      expect(await chosen()).toBe(masjidId);
    } finally {
      await phone.close();
    }
  });
});
