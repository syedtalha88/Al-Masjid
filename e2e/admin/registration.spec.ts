import { expect, test } from '@mc/config/playwright';
import type { APIRequestContext, Locator } from '@playwright/test';
import { devices } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import {
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  virtualAuthenticator,
} from './helpers.ts';

// Demo plan D5e (DECISIONS #199 / #201) — masjid self-registration end to end: on a phone without a passkey the
// applicant confirms an e-mail with a mailed code, fills the short form and sends it; the Super Admin finds it under
// "Registrations", shows the phone (★), approves it through the pre-filled masjid form (★) and lands on the new pending
// masjid; the applicant then logs in with an e-mail code. Mail goes to the local Mailpit container. Needs the
// runtime-test stack. Names and addresses are placeholders.

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';
const run = Date.now().toString(36);
const ADDRESS = `applicant.${run}@example.com`;
const MASJID = `Test Masjid Register ${run}`;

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

/** Subjects of every mail sent to `to`, newest first. */
async function subjectsFor(request: APIRequestContext, to: string): Promise<string[]> {
  const response = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  const body = (await response.json()) as { messages?: { Subject?: string }[] };
  return (body.messages ?? []).map((message) => message.Subject ?? '');
}

test.describe('Masjid self-registration (#199 D5e)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('register on a phone, approve as Super Admin, log in with the e-mail', async ({
    page,
    browser,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the Super Admin uses the Chromium virtual authenticator');
    test.setTimeout(240_000);
    const mailpit = await page.request.get(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
    test.skip(mailpit?.ok() !== true, 'needs the local Mailpit container (pnpm db:start)');
    await resetRateLimits(page.request);

    // The applicant: Login → "Register your masjid" → confirm the e-mail → the form → sent.
    const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    const applicant = await phone.newPage();
    await applicant.goto(`${ADMIN_URL}/`);
    await applicant.getByRole('button', { name: 'Register your masjid' }).click();
    await expect(applicant.getByRole('heading', { name: 'Register your masjid' })).toBeVisible();
    await applicant.getByLabel('Your e-mail address').fill(ADDRESS);
    await applicant.getByRole('button', { name: 'Send code' }).click();
    await expect(applicant.getByText(`We sent a 6-digit code to ${ADDRESS}`)).toBeVisible();
    const code = await codeFor(page.request, ADDRESS);
    await applicant.getByLabel('6-digit code from the e-mail').fill(code);
    await applicant.getByRole('button', { name: 'Confirm e-mail' }).click();

    await expect(applicant.getByRole('heading', { name: 'About your masjid' })).toBeVisible();
    await expect(applicant.getByText(`Confirmed: ${ADDRESS}`)).toBeVisible();
    // A wrong number is caught on the phone; nothing is sent.
    await applicant.getByLabel('Masjid name').fill(MASJID);
    await applicant.getByLabel('Area / locality').fill('Test Area');
    await applicant.getByLabel('City or town').fill('Hyderabad');
    await applicant.getByLabel('State').fill('Telangana');
    await applicant.getByLabel('Address').fill('Test address 1, pay someone @paytm');
    await applicant.getByLabel('Google Maps link').fill('https://www.google.com/maps/@17.385,78.4867,17z');
    await applicant.getByLabel('Your name').fill('Test Applicant');
    // The role cards sit just above the sticky "Send request" bar: choose with the keyboard, as a screen-reader user would.
    await applicant.getByRole('radio', { name: 'Imam' }).focus();
    await applicant.keyboard.press('Space');
    await expect(applicant.getByRole('radio', { name: 'Imam' })).toBeChecked();
    await applicant.getByLabel('Your mobile number').fill('12345');
    await applicant.getByRole('button', { name: 'Send request' }).click();
    await expect(applicant.getByText('Enter a 10-digit Indian mobile number.')).toBeVisible();
    await applicant.getByLabel('Your mobile number').fill('98765 43210');
    await applicant.getByRole('button', { name: 'Send request' }).click();
    await expect(applicant.getByRole('heading', { name: 'Request sent' })).toBeVisible();
    await expect.poll(async () => (await subjectsFor(page.request, ADDRESS)).length).toBeGreaterThanOrEqual(2);

    // The Super Admin: dashboard card → Registrations → the request.
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    await page.goto(`${ADMIN_URL}/super/registrations`);
    await page.getByRole('button', { name: MASJID }).click();
    await expect(page.getByRole('heading', { name: MASJID })).toBeVisible();
    await expect(page.locator('dd', { hasText: 'Test Applicant' })).toBeVisible();

    const stepUpDialog = page.getByRole('dialog', { name: label('en', 'super', 'stepUp.title') });
    const stepUp = stepUpDialog.getByRole('button', { name: label('en', 'super', 'stepUp.confirm') });
    /** ★: the screen-lock check appears unless the last one is still fresh; then `done` shows. */
    const confirm = async (done: Locator) => {
      await expect(stepUp.or(done)).toBeVisible();
      if (await stepUp.isVisible()) await stepUp.click();
      await expect(done).toBeVisible();
      await expect(stepUpDialog).toBeHidden();
    };
    await page.getByRole('button', { name: 'Show phone' }).click();
    await confirm(page.getByRole('button', { name: 'Call +919876543210' }));

    await page.getByRole('button', { name: 'Approve…' }).click();
    await expect(page.getByLabel('Name (English)')).toHaveValue(MASJID);
    await expect(page.getByLabel('Location')).toHaveValue('https://www.google.com/maps/@17.385,78.4867,17z');
    // Followers will read the address: a UPI ID in it is refused, with a sentence that says so (DECISIONS #160).
    await page.getByRole('button', { name: 'Approve and create the masjid' }).click();
    await confirm(page.locator('form').getByText('Please remove the UPI ID, IFSC code or payment link from the text.'));
    await page.getByLabel('Address').fill('Test address 1');
    await page.getByRole('button', { name: 'Approve and create the masjid' }).click();
    await confirm(page.getByText('Approved — the masjid was created as pending.').first());
    await expect(page).toHaveURL(/\/super\/masjids\/[0-9a-f-]+$/);
    await expect.poll(async () => (await subjectsFor(page.request, ADDRESS)).length).toBeGreaterThanOrEqual(3);

    // The request has left the waiting list.
    await page.goto(`${ADMIN_URL}/super/registrations`);
    await expect(page.getByRole('button', { name: MASJID })).toBeHidden();

    // The applicant is now the masjid's admin and logs in with the confirmed e-mail.
    await applicant.goto(`${ADMIN_URL}/`);
    await applicant.getByRole('button', { name: 'Log in with e-mail' }).click();
    await applicant.getByLabel('Your e-mail address').fill(ADDRESS);
    await applicant.getByRole('button', { name: 'Send code' }).click();
    const loginCode = await codeFor(page.request, ADDRESS, [code]);
    await applicant.getByLabel('6-digit code from the e-mail').fill(loginCode);
    await applicant.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect.poll(async () => (await applicant.request.get(`${ADMIN_URL}/api/admin/auth/me`)).status()).toBe(200);
    await phone.close();
  });
});
