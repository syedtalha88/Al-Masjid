import { axeViolations, expect, test } from '@mc/config/playwright';
import { type APIRequestContext, chromium, devices, type Page } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import { homeReady } from '../support/admin-home.ts';
import {
  CSRF,
  HOOKS,
  label,
  type Locale,
  me,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from './helpers.ts';

// F84 (05 §4, DECISIONS #249), through the real admin app: a masjid owner opens "My data", asks for the deletion of the
// account (step-up with a mailed code, so it runs on both phones), takes it back and asks again. The Super Admin sees the
// request, cannot remove the only owner, and removes them once there is another one. The Super Admin side runs in Chromium
// (virtual passkey). Mail goes to the local Mailpit container. Placeholders only.

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';
const LOCALES: readonly Locale[] = ['en', 'hi', 'ur', 'te'];
const text = (key: string, locale: Locale = 'en') => label(locale, 'admin', key);
const superText = (key: string) => label('en', 'super', key);

/** The newest 6-digit code mailed to `to` that was not used yet. */
async function codeFor(request: APIRequestContext, to: string, used: readonly string[] = []): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const body = (await response.json()) as { messages?: { Subject?: string }[] };
        found = body.messages
          ?.map((message) => /\b(\d{6})\b/.exec(message.Subject ?? '')?.[1])
          .find((code): code is string => code !== undefined && !used.includes(code));
        return found;
      },
      { timeout: 15_000 },
    )
    .toBeDefined();
  return found ?? '';
}

async function newOwner(boss: Page, masjidId: string, displayName: string): Promise<{ id: string; inviteUrl: string }> {
  await stepUp(boss); // adding an admin is ★
  const invited = await boss.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName, uiLocale: 'en', masjidId, role: 'owner' },
  });
  expect(invited.status()).toBe(201);
  return (await invited.json()) as { id: string; inviteUrl: string };
}

test.describe('My data and the deletion request (F84)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('an owner asks for the deletion of the account; the Super Admin finishes it after a handover', async ({
    page,
    expectAxeClean,
    capture,
  }) => {
    test.setTimeout(300_000);
    const mailpit = await page.request.get(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
    test.skip(mailpit?.ok() !== true, 'needs the local Mailpit container (pnpm db:start)');
    await resetRateLimits(page.request);
    const run = `${Date.now().toString(36)}${String(test.info().parallelIndex)}`;
    const name = `Test Owner ${run}`;
    const address = `mydata.${run}@example.com`;
    const helper = await chromium.launch({ args: ['--ignore-certificate-errors'] });
    try {
      const phone = async () => {
        const opened = await (await helper.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true })).newPage();
        await virtualAuthenticator(opened);
        return opened;
      };
      const boss = await phone();
      const token = await seedSuperAdminInvite(boss.request, 'Test Boss', 'en');
      await registerWithInvite(boss, `${ADMIN_URL}/invite#${token}`, 'Test Boss', 'en');
      const created = await boss.request.post(`${ADMIN_URL}/api/super/masjids`, {
        headers: CSRF,
        data: {
          name: `Test Masjid Data ${run}`,
          area: 'Test Area',
          city: 'Hyderabad',
          state: 'Telangana',
          address: 'Test address 1',
          lat: 17.385,
          lng: 78.4867,
        },
      });
      expect(created.status()).toBe(201);
      const { id: masjidId } = (await created.json()) as { id: string };
      const owner = await newOwner(boss, masjidId, name);

      // The owner joins with an e-mail code: no passkey on this phone.
      await page.goto(owner.inviteUrl);
      await page.getByRole('button', { name: 'Use my e-mail instead' }).click();
      await page.getByLabel('Your e-mail address').fill(address);
      await page.getByRole('button', { name: 'Send code' }).click();
      const joinCode = await codeFor(page.request, address);
      await page.getByLabel('6-digit code from the e-mail').fill(joinCode);
      await page.getByRole('button', { name: 'Create my login' }).click();
      await page.getByRole('checkbox', { name: text('undertaking.agree') }).check();
      await page.getByRole('button', { name: text('undertaking.continue') }).click();
      await expect(homeReady(page)).toBeVisible();

      // My account → My data: what is kept.
      await page.goto(`${ADMIN_URL}/account`);
      await page.getByRole('button', { name: new RegExp(`^${text('myData.title')}`) }).click();
      await expect(page).toHaveURL(`${ADMIN_URL}/account/data`);
      const screen = page.locator('section[data-screen]:not([inert])');
      await expect(screen.getByText(name, { exact: true })).toBeVisible();
      await expect(screen.getByText(address, { exact: true })).toBeVisible();
      await expect(screen.getByText(`Test Masjid Data ${run}`, { exact: true })).toBeVisible();
      await expectAxeClean();
      await capture('b21-my-data');

      // Ask: a clear question first, then the step-up (a mailed code), then it waits.
      const ask = screen.getByRole('button', { name: text('myData.deleteButton') });
      await ask.click();
      const question = page.getByRole('alertdialog');
      await expect(question.getByText(text('myData.confirmOwner'))).toBeVisible();
      await capture('b21-my-data-question');
      await question.getByRole('button', { name: text('myData.confirmYes') }).click();
      const confirm = page.getByRole('dialog', { name: superText('stepUp.title') });
      await confirm.getByRole('button', { name: 'Send code' }).click();
      await confirm.getByLabel('6-digit code from the e-mail').fill(await codeFor(page.request, address, [joinCode]));
      await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
      const keep = screen.getByRole('button', { name: text('myData.keep') });
      await expect(keep).toBeVisible();
      await expect(question).toHaveCount(0);
      expect((await me(page)).status(), 'still logged in').toBe(200);

      // Every language, Urdu mirrored, with the request waiting.
      for (const locale of LOCALES) {
        await page.evaluate((value) => {
          localStorage.setItem('mc.locale', value);
        }, locale);
        await page.reload();
        await expect(screen.getByRole('button', { name: text('myData.keep', locale) })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(wide, `${locale}: no sideways scrolling`).toBeLessThanOrEqual(0);
        await expectAxeClean();
        await capture('b21-my-data-waiting');
      }
      await page.evaluate(() => {
        localStorage.setItem('mc.locale', 'en');
      });
      await page.reload();

      // Changed their mind, and asked again (the step-up is still fresh).
      await keep.click();
      await expect(ask).toBeVisible();
      await ask.click();
      await question.getByRole('button', { name: text('myData.confirmYes') }).click();
      await expect(keep).toBeVisible();

      // Super Admin: the card on the dashboard leads to the list.
      await boss.goto(`${ADMIN_URL}/super`);
      await boss.locator('[data-attention-card="deletionRequests"]').click();
      await expect(boss).toHaveURL(`${ADMIN_URL}/super/deletion-requests`);
      const bossScreen = boss.locator('section[data-screen]:not([inert])');
      const request = bossScreen.getByRole('listitem').filter({ hasText: name });
      await expect(request.getByText(superText('deletions.onlyOwner'))).toBeVisible();
      await expect(bossScreen.getByText(address)).toHaveCount(0);
      expect(await axeViolations(boss)).toEqual([]);
      await boss.screenshot({ path: test.info().outputPath('c2c-deletion-requests.png'), fullPage: true });
      await request.getByRole('button').click();
      await expect(boss).toHaveURL(`${ADMIN_URL}/super/masjids/${masjidId}`);

      // The only owner cannot go: the dialog says why, and stays.
      const person = bossScreen.getByRole('button', { name: new RegExp(name) });
      const remove = async () => {
        await person.click();
        await boss
          .getByRole('dialog', { name })
          .getByRole('button', { name: superText('admin.remove') })
          .click();
        await boss
          .getByRole('alertdialog')
          .getByRole('button', { name: superText('admin.remove') })
          .click();
      };
      await stepUp(boss);
      await remove();
      const refusal = boss.getByRole('alertdialog').getByRole('alert');
      await expect(refusal).toContainText('needs another owner');
      await expect(boss.getByRole('alertdialog')).toContainText('asked on');
      await boss.screenshot({ path: test.info().outputPath('c2-only-owner.png') });

      // They take the request back while this list is open: nobody is removed. Then they ask again.
      await boss.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
      // While the question fades out it still takes the Escape key, and the sheet under it would stay open.
      await expect(boss.getByRole('alertdialog')).toHaveCount(0);
      await boss.keyboard.press('Escape');
      await expect(boss.getByRole('dialog')).toHaveCount(0);
      await keep.click();
      await expect(ask).toBeVisible();
      await remove();
      await expect(refusal).toContainText('took the request back');
      await boss.screenshot({ path: test.info().outputPath('c2-request-taken-back.png') });
      await ask.click();
      await question.getByRole('button', { name: text('myData.confirmYes') }).click();
      await expect(keep).toBeVisible();

      // Another owner joins; now the removal goes through and the first owner is out.
      const next = await newOwner(boss, masjidId, 'Test Second Owner');
      const second = await phone();
      await registerWithInvite(second, next.inviteUrl, 'Test Second Owner', 'en');
      await boss.reload();
      await remove();
      await expect(person).toHaveCount(0);
      await expect.poll(async () => (await me(page)).status()).toBe(401);
      await boss.goto(`${ADMIN_URL}/super/deletion-requests`);
      await expect(bossScreen.getByText(superText('deletions.doneLead'))).toBeVisible();
      await expect(bossScreen.getByRole('listitem').filter({ hasText: name })).toContainText('Removed on');
    } finally {
      await helper.close();
    }
  });
});
