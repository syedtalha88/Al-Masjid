import { expect, test } from '@mc/config/playwright';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { devices } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import { homeReady } from '../support/admin-home.ts';
import {
  CSRF,
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp as confirmed,
  virtualAuthenticator,
} from './helpers.ts';

// Demo plan D5a (DECISIONS #199) — e-mail login end to end: a masjid admin adds an e-mail address on "My account" (screen
// lock again, then the code from the mail), logs out, and logs back in with a code mailed to that address; and (D5b) a
// new admin accepts the invite with an e-mail code on a phone without passkeys. Mail goes
// to the local Mailpit container (`infra/compose/docker-compose.dev.yml`, http://localhost:8025). Needs the
// runtime-test stack. Addresses are example.com placeholders.

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';
const run = Date.now().toString(36);
const ADDRESS = `imam.${run}@example.com`;

/** The newest 6-digit code mailed to `to` (polls Mailpit; subjects carry the code). */
async function codeFor(request: APIRequestContext, to: string, notIn: readonly string[] = []): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const body = (await response.json()) as { messages?: { Subject?: string }[] };
        found = body.messages
          ?.map((message) => /\b(\d{6})\b/.exec(message.Subject ?? '')?.[1])
          .find((code): code is string => code !== undefined && !notIn.includes(code));
        return found;
      },
      { timeout: 15_000 },
    )
    .toBeDefined();
  return found ?? '';
}

/** What the browser tells the page when the person switches to another app and back. */
const visibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, state);

async function adminOn(browser: Browser, inviteUrl: string, name: string): Promise<Page> {
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const admin = await phone.newPage();
  await virtualAuthenticator(admin, { synced: true });
  await registerWithInvite(admin, inviteUrl, name, 'en');
  await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
  await admin.getByRole('button', { name: 'Continue' }).click();
  await expect(homeReady(admin)).toBeVisible();
  return admin;
}

/** Super Admin (registered with a passkey on `page`) creates a masjid and invites its owner; returns the link. */
async function ownerInvite(page: Page, tag: string): Promise<string> {
  await virtualAuthenticator(page);
  const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
  await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
  const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
    headers: CSRF,
    data: {
      name: `Test Masjid Mail ${run} ${tag}`,
      area: 'Test Area',
      city: 'Hyderabad',
      state: 'Telangana',
      address: 'Test address 1',
      lat: 17.385,
      lng: 78.4867,
    },
  });
  const { id: masjidId } = (await created.json()) as { id: string };
  await confirmed(page); // adding an admin is ★
  const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName: 'Test Imam', uiLocale: 'en', masjidId, role: 'owner' },
  });
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  return inviteUrl;
}

test.describe('E-mail login (#199)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('add an e-mail on My account, log out, log back in with a mailed code', async ({
    page,
    browser,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
    test.setTimeout(240_000);
    const mailpit = await page.request.get(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
    test.skip(mailpit?.ok() !== true, 'needs the local Mailpit container (pnpm db:start)');
    await resetRateLimits(page.request);
    const inviteUrl = await ownerInvite(page, 'login');
    const admin = await adminOn(browser, inviteUrl, 'Test Imam');

    // My account → E-mail login → Add e-mail: screen lock again, then the code mailed to the new address.
    await admin.goto(`${ADMIN_URL}/account`);
    await expect(admin.getByRole('heading', { name: 'E-mail login' })).toBeVisible();
    await admin.getByRole('button', { name: 'Add e-mail' }).click();
    await admin.getByLabel('Your e-mail address').fill(ADDRESS);
    await admin.getByRole('button', { name: 'Send code' }).click();
    // The screen-lock check appears unless the last one is still fresh (it is, right after registering).
    const sent = admin.getByText(`We sent a 6-digit code to ${ADDRESS}`);
    const stepUpDialog = admin.getByRole('dialog', { name: label('en', 'super', 'stepUp.title') });
    const stepUp = stepUpDialog.getByRole('button', { name: label('en', 'super', 'stepUp.confirm') });
    await expect(stepUp.or(sent)).toBeVisible();
    if (await stepUp.isVisible()) await stepUp.click();
    await expect(sent).toBeVisible();
    await expect(stepUpDialog).toBeHidden(); // while it closes it is still modal and the sheet below is inert
    const addCode = await codeFor(page.request, ADDRESS);
    const addSheet = admin.getByRole('dialog', { name: 'Add e-mail' });
    await addSheet.getByLabel('6-digit code from the e-mail').fill(addCode);
    await addSheet.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(admin.locator('p', { hasText: 'E-mail login is ready.' })).toBeVisible(); // the toast, not its live-region copy
    await expect(addSheet).toBeHidden();
    await expect(admin.getByText(ADDRESS, { exact: true })).toBeVisible();

    // Log out, then log in with a code: the address step, a wrong code, the right code.
    await admin.getByRole('button', { name: 'Log out', exact: true }).click();
    await admin.getByRole('button', { name: 'Log in with e-mail' }).click();
    await admin.getByLabel('Your e-mail address').fill(ADDRESS.toUpperCase());
    await admin.getByRole('button', { name: 'Send code' }).click();
    await expect(admin.getByText(`If ${ADDRESS} belongs to a masjid admin`)).toBeVisible();
    const loginCode = await codeFor(page.request, ADDRESS, [addCode]);
    // The code is in the mail app: the page goes to the background, loses the network and comes back. The code step must
    // still be there (review of T9.3, DECISIONS #236), and nothing asks for the session over and over.
    let sessionChecks = 0;
    admin.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/admin/auth/me') sessionChecks += 1;
    });
    await visibility(admin, 'hidden');
    await admin.context().setOffline(true);
    await admin.context().setOffline(false);
    await visibility(admin, 'visible');
    await admin.waitForTimeout(1500); // long enough for a wrong question and its answer
    await expect(admin.getByLabel('6-digit code from the e-mail')).toBeVisible();
    await expect(admin.getByText(`If ${ADDRESS} belongs to a masjid admin`)).toBeVisible();
    expect(sessionChecks).toBe(0);
    await admin.getByLabel('6-digit code from the e-mail').fill(loginCode === '000000' ? '111111' : '000000');
    await admin.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(admin.getByText('That code didn’t work.', { exact: false })).toBeVisible();
    await admin.getByLabel('6-digit code from the e-mail').fill(loginCode);
    await admin.getByRole('button', { name: 'Log in', exact: true }).click();
    // Like a passkey login, the app stays on the screen the admin logged out from (My account), now signed in again.
    await expect(admin.getByRole('heading', { name: 'My account' })).toBeVisible();
    await expect(admin.getByText(ADDRESS, { exact: true })).toBeVisible();
    expect((await admin.request.get(`${ADMIN_URL}/api/admin/auth/me`)).status()).toBe(200);

    // Removing a lost phone's login (#232, AM1): with one passkey the e-mail login would be the only way in and stays …
    const removeLogin = admin.getByRole('button', { name: /^Remove: / });
    const dialog = admin.getByRole('alertdialog');
    const says = (key: string) => dialog.getByText(label('en', 'admin', key).replace('{email}', ADDRESS));
    await removeLogin.click();
    await expect(says('account.passkeyEmailStays')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    // … with another one it ends together with the passkey, and the screen says so.
    await confirmed(admin);
    const link = await admin.request.post(`${ADMIN_URL}/api/admin/auth/passkeys/invite`, { headers: CSRF });
    expect(link.status()).toBe(201);
    const lostPhone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    const lost = await lostPhone.newPage();
    await virtualAuthenticator(lost);
    await lost.goto(((await link.json()) as { inviteUrl: string }).inviteUrl);
    await lost.getByRole('button', { name: label('en', 'admin', 'invite.addDevice') }).click();
    await expect(lost.getByText(label('en', 'admin', 'invite.done')).first()).toBeVisible();
    await admin.reload();
    await expect(removeLogin).toHaveCount(2);
    // The login of the phone in hand: logged out here, but the e-mail login stays as the way back (AN3).
    await lost.goto(`${ADMIN_URL}/account`);
    await lost
      .getByRole('button', { name: /^Remove: / })
      .last()
      .click();
    const text = label('en', 'admin', 'account.passkeyThisPhoneEmail').replace('{email}', ADDRESS);
    await expect(lost.getByRole('alertdialog').getByText(text)).toBeVisible();
    await expect(lost.getByRole('alertdialog').getByRole('switch')).toHaveCount(0);
    // A synced login can be on a lost phone as well: the dialog says so and offers to end the e-mail login too (AP2).
    await removeLogin.first().click();
    await expect(says('account.passkeyShared')).toBeVisible();
    const emailToo = dialog.getByRole('switch', { name: label('en', 'admin', 'account.passkeyEmailToo') });
    await expect(emailToo).toHaveAttribute('aria-checked', 'false');
    await emailToo.click();
    const asked: string[] = [];
    await admin.route('**/api/admin/auth/passkeys/*', (route) => {
      asked.push(`${route.request().method()} ${new URL(route.request().url()).search}`);
      return route.abort(); // only what is asked: what the server does with it is tested in the API
    });
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => asked).toEqual(['DELETE ?email=remove']);
    await admin.unroute('**/api/admin/auth/passkeys/*');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await removeLogin.last().click(); // oldest first, so the new one is last
    await expect(says('account.passkeyEmailEnds')).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(admin.getByText(label('en', 'admin', 'account.passkeyRemovedEmailOff')).first()).toBeVisible();
    await expect(admin.getByText(label('en', 'admin', 'account.emailNone'))).toBeVisible();
    await expect(removeLogin).toHaveCount(1);
    expect((await lost.request.get(`${ADMIN_URL}/api/admin/auth/me`)).status()).toBe(401);
    await lostPhone.close();
    await admin.context().close();
  });

  test('accept an invite with an e-mail code; without a passkey, confirm a change with an e-mail code (D5b, D5c)', async ({
    page,
    browser,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the Super Admin setup uses the Chromium virtual authenticator');
    test.setTimeout(240_000);
    const mailpit = await page.request.get(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
    test.skip(mailpit?.ok() !== true, 'needs the local Mailpit container (pnpm db:start)');
    await resetRateLimits(page.request);
    const inviteUrl = await ownerInvite(page, 'invite');
    const address = `owner.${run}@example.com`;

    // A phone with no passkey support at all: the e-mail way is enough.
    const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    const admin = await phone.newPage();
    await admin.goto(inviteUrl);
    await expect(admin.getByRole('heading', { name: 'Assalamu Alaikum, Test Imam' })).toBeVisible();
    await admin.getByRole('button', { name: 'Use my e-mail instead' }).click();
    await admin.getByLabel('Your e-mail address').fill(address);
    await admin.getByRole('button', { name: 'Send code' }).click();
    await expect(admin.getByText(`We sent a 6-digit code to ${address}`)).toBeVisible();
    const code = await codeFor(page.request, address);
    await admin.getByLabel('6-digit code from the e-mail').fill(code);
    await admin.getByRole('button', { name: 'Create my login' }).click();
    await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
    await admin.getByRole('button', { name: 'Continue' }).click();
    await expect(homeReady(admin)).toBeVisible();

    // The link is used up; the address now logs in.
    await admin.goto(inviteUrl);
    await expect(admin.getByText('This invite link can’t be used')).toBeVisible();
    await admin.goto(`${ADMIN_URL}/account`);
    await expect(admin.getByText(address, { exact: true })).toBeVisible();

    // D5c: no passkey, so changing the address is confirmed with a code mailed to the CURRENT address first.
    const next = `owner.new.${run}@example.com`;
    await admin.getByRole('button', { name: 'Change e-mail' }).click();
    const changeSheet = admin.getByRole('dialog', { name: 'Change e-mail' });
    await changeSheet.getByLabel('Your e-mail address').fill(next);
    await changeSheet.getByRole('button', { name: 'Send code' }).click();
    const stepUp = admin.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(stepUp.getByText(`we will send a 6-digit code to ${address}`)).toBeVisible();
    await stepUp.getByRole('button', { name: 'Send code' }).click();
    const stepUpCode = await codeFor(page.request, address, [code]);
    await stepUp.getByLabel('6-digit code from the e-mail').fill(stepUpCode);
    await stepUp.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(stepUp).toBeHidden();
    // The add-address step ran again by itself: its code went to the new address.
    await expect(changeSheet.getByText(`We sent a 6-digit code to ${next}`)).toBeVisible();
    await changeSheet.getByLabel('6-digit code from the e-mail').fill(await codeFor(page.request, next));
    await changeSheet.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(admin.locator('p', { hasText: 'E-mail login is ready.' })).toBeVisible();
    await expect(changeSheet).toBeHidden();
    await expect(admin.getByText(next, { exact: true })).toBeVisible();
    await phone.close();
  });
});
