import { expect, test } from '@mc/config/playwright';
import { type Browser, devices, type Page } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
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

// F81 (DECISIONS #232), through the real admin app: an admin removes one of their own logins on "My account" (never the
// only one; that phone is logged out), and a Super Admin locks another one out. The API-level refusals (other people's
// logins, no step-up, oneself, races) are in packages/api and packages/db tests. Needs the runtime-test stack.

const run = Date.now().toString(36);
const text = (key: string) => label('en', 'admin', key);
const superText = (key: string, name = '') => label('en', 'super', key).replace('{name}', name);

async function otherPhone(browser: Browser): Promise<Page> {
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const page = await phone.newPage();
  await virtualAuthenticator(page);
  return page;
}

/** A second phone with its own login, through a fresh "Add another phone" link. */
async function addPhone(page: Page, browser: Browser, name: string): Promise<Page> {
  await stepUp(page);
  const response = await page.request.post(`${ADMIN_URL}/api/admin/auth/passkeys/invite`, { headers: CSRF });
  expect(response.status()).toBe(201);
  const { inviteUrl } = (await response.json()) as { inviteUrl: string };
  const phone = await otherPhone(browser);
  await phone.goto(inviteUrl);
  await phone.getByRole('button', { name: text('invite.addDevice') }).click();
  await expect(phone.getByText(text('invite.done')).first()).toBeVisible();
  expect((await me(phone)).status(), name).toBe(200);
  return phone;
}

/** ★ the first action after a login asks for the screen lock. */
async function confirmIt(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toBeHidden();
}

const removeButtons = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`^${text('account.passkeyRemove')}: `) });

async function removeLogin(page: Page, index: number): Promise<void> {
  await removeButtons(page).nth(index).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText(text('account.passkeyRemoveBody'))).toBeVisible();
  await dialog.getByRole('button', { name: text('account.passkeyRemove') }).click();
}

test.describe('lock-outs (F81)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the virtual authenticator is a Chromium DevTools feature',
  );

  test('an own login is removed on My account; never the only one', async ({ page, browser }) => {
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'E2E Two Phones');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'E2E Two Phones');

    await page.goto(`${ADMIN_URL}/account`);
    await removeButtons(page).click();
    await expect(page.getByText(text('account.passkeyOnly')).first()).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    const second = await addPhone(page, browser, 'second phone');
    await page.reload();
    await expect(removeButtons(page)).toHaveCount(2);
    const { passkeys } = (await (await page.request.get(`${ADMIN_URL}/api/admin/auth/passkeys`)).json()) as {
      passkeys: { id: string; createdAt: string }[];
    };
    const newest = passkeys.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
    await removeLogin(page, passkeys.indexOf(newest));
    await expect(page.getByText(text('account.passkeyRemoved')).first()).toBeVisible();
    await expect(removeButtons(page)).toHaveCount(1);
    expect((await me(page)).status()).toBe(200);
    expect((await me(second)).status()).toBe(401);

    // Removing the login this phone uses logs this phone out.
    const third = await addPhone(page, browser, 'third phone');
    await third.goto(`${ADMIN_URL}/account`);
    await expect(removeButtons(third)).toHaveCount(2);
    const list = (await (await third.request.get(`${ADMIN_URL}/api/admin/auth/passkeys`)).json()) as {
      passkeys: { id: string; createdAt: string }[];
    };
    const own = list.passkeys.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
    await removeButtons(third).nth(list.passkeys.indexOf(own)).click();
    // The dialog says it first, because nobody else can know whether the login that is left still works (#232, AN3).
    await expect(third.getByRole('alertdialog').getByText(text('account.passkeyThisPhone'))).toBeVisible();
    await third
      .getByRole('alertdialog')
      .getByRole('button', { name: text('account.passkeyRemove') })
      .click();
    await confirmIt(third);
    await expect(third.getByRole('button', { name: text('login.button'), exact: true })).toBeVisible();
    expect((await me(third)).status()).toBe(401);
    expect((await me(page)).status()).toBe(401);
    await second.context().close();
    await third.context().close();
  });

  test('a Super Admin locks another one out', async ({ page, browser }) => {
    await resetRateLimits(page.request);
    await virtualAuthenticator(page);
    const mine = `E2E Keeper ${run}`;
    const name = `E2E Lost ${run}`;
    await registerWithInvite(page, `${ADMIN_URL}/invite#${await seedSuperAdminInvite(page.request, mine)}`, mine);
    const lost = await otherPhone(browser);
    await registerWithInvite(lost, `${ADMIN_URL}/invite#${await seedSuperAdminInvite(page.request, name)}`, name);
    expect((await me(lost)).status()).toBe(200);

    await page.goto(`${ADMIN_URL}/super/settings`);
    await page.getByRole('button', { name: new RegExp(`^${superText('supers.title')}`) }).click();
    const sheet = page.getByRole('dialog', { name: superText('supers.title') });
    await expect(sheet.getByText(mine)).toBeVisible();
    await expect(sheet.getByRole('button', { name: superText('supers.lockLabel', mine) })).toHaveCount(0);
    await sheet.getByRole('button', { name: superText('supers.lockLabel', name) }).click();
    const confirm = page.getByRole('alertdialog', { name: superText('supers.confirmTitle', name) });
    await expect(confirm.getByText(superText('supers.confirmBody'))).toBeVisible();
    await confirm.getByRole('button', { name: superText('supers.lock'), exact: true }).click();
    await confirmIt(page);
    await expect(page.getByText(superText('supers.locked', name)).first()).toBeVisible();
    await expect(sheet.getByRole('button', { name: superText('supers.lockLabel', name) })).toHaveCount(0);

    expect((await me(lost)).status()).toBe(401);
    await lost.goto(`${ADMIN_URL}/`);
    await lost.getByRole('button', { name: text('login.button'), exact: true }).click();
    await expect.poll(async () => (await me(lost)).status()).toBe(401);
    expect((await me(page)).status()).toBe(200);
    await lost.context().close();
  });

  for (const locale of ['en', 'hi', 'ur', 'te'] as const satisfies readonly Locale[]) {
    test(`the screens fit a 360 px phone (${locale})`, async ({ page }, info) => {
      await resetRateLimits(page.request);
      await page.setViewportSize({ width: 360, height: 760 });
      await virtualAuthenticator(page);
      const name = `E2E Screens ${run}`;
      const token = await seedSuperAdminInvite(page.request, name, locale);
      await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, name, locale);
      const fits = async (shot: string) => {
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(wide, shot).toBeLessThanOrEqual(0);
        await info.attach(shot, {
          body: await page.screenshot({ path: info.outputPath(`${shot}.png`) }),
          contentType: 'image/png',
        });
      };

      await page.goto(`${ADMIN_URL}/account`);
      const remove = page.getByRole('button', {
        name: new RegExp(`^${label(locale, 'admin', 'account.passkeyRemove')}: `),
      });
      await expect(remove).toBeVisible();
      await fits('account');
      await page.goto(`${ADMIN_URL}/super/settings`);
      const row = page.getByRole('button', { name: new RegExp(`^${label(locale, 'super', 'supers.title')}`) });
      await expect(row).toBeVisible();
      await fits('settings');
      await row.click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByText(name).first()).toBeVisible();
      await fits('super-admins');
      await sheet
        .getByRole('button', { name: new RegExp(label(locale, 'super', 'supers.lock')) })
        .first()
        .click();
      await expect(page.getByText(label(locale, 'super', 'supers.confirmBody'))).toBeVisible();
      await fits('lock-confirm');
    });
  }
});
