import { expect, settle, test } from '@mc/config/playwright';
import { devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from '../admin/helpers.ts';
import { followByCode, registerDevice } from '../support/device.ts';
import { open } from '../support/walk.ts';

// T9.4 part 2: the 10 flows of `owner/SCREEN_READER_TEST.md`. What TalkBack and VoiceOver get to speak — names, roles,
// states, live regions and where the focus lands — is checked here in the browser's accessibility tree, so the owner's
// script says what the app really exposes. How a phone pronounces it, and swiping itself, only a phone shows. A changed
// label here means: change the script too. Needs the dev seed; flows 9 and 10 the runtime-test stack.

const screen = (page: Page) => page.locator('section[data-screen]:not([inert])');
const sheet = (page: Page) => page.locator('dialog[open]:not([data-closing])');
const button = (page: Page, name: string | RegExp) => screen(page).getByRole('button', { name }).first();
/** What the app's polite live region says (a toast): the one on the page, or in the open sheet. */
const spoken = (page: Page, text: string | RegExp) =>
  expect(page.getByRole('status').filter({ hasText: text }).first()).toBeAttached();
/** The focus is on this heading: a screen reader reads it when the screen, step or sheet comes up. */
const heard = (page: Page, name: string | RegExp) =>
  expect(page.locator(':focus').and(page.getByRole('heading', { name }))).toBeAttached();

test.describe('flow 1: first launch', () => {
  test.use({ appDevice: 'fresh' });

  test('every onboarding page names itself; choices are radio buttons', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(APP_URL);
    await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible({ timeout: 30_000 }); // first load
    await expect(page.locator('body')).toMatchAriaSnapshot(`
      - banner:
        - img /Step 1 of \\d/
      - region "Assalamu Alaikum":
        - heading "Assalamu Alaikum" [level=1]
        - button "Get started"
    `);
    await page.getByRole('button', { name: 'Get started' }).click();
    await heard(page, 'Choose your language');
    await expect(page.getByRole('group', { name: 'Choose your language' })).toMatchAriaSnapshot(`
      - radio "English" [checked]
      - radio "हिन्दी"
      - radio "اردو"
      - radio "తెలుగు"
    `);
    await page.getByRole('button', { name: 'Continue' }).click();
    await heard(page, 'Who is using this app?');
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await page.locator('label').filter({ hasText: 'Brother' }).click();
    await expect(page.getByRole('radio', { name: 'Brother' })).toBeChecked();
    await page.getByRole('button', { name: 'Continue' }).click();
    await heard(page, 'Privacy at a glance');
    await page.getByRole('button', { name: 'Continue' }).click();
    await heard(page, 'Add your first masjid');
    await expect(page.getByRole('button', { name: 'Scan masjid QR' })).toBeVisible();
    await page.getByRole('button', { name: 'Later' }).click();
    // An install page may follow, by platform; then Home. First this page has to go: it stays until the phone has stored
    // the answer, and its own "Later" was taken for the install page's button just before it went (CI 23 Dec 2026).
    const home = page.getByRole('navigation', { name: 'Main' });
    const current = page.locator('[data-page][aria-hidden="false"]');
    await expect(current.getByRole('heading', { name: 'Add your first masjid' })).toBeHidden();
    const later = current.getByRole('button').last();
    await expect(home.or(later)).toBeVisible();
    if (!(await home.isVisible())) await later.click();
    await expect(home).toBeVisible();
    await heard(page, 'Assalamu Alaikum');
  });
});

test('flows 2, 3, 4: add a masjid by its code, hear the times, mute and leave it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(APP_URL);
  await registerDevice(page);
  await open(page, APP_URL);

  // 2 — by code (the camera needs sight; the code is under the QR on the poster).
  await button(page, 'Enter code').click();
  const code = sheet(page).getByRole('textbox', { name: 'Masjid code' });
  await expect(code).toBeFocused();
  await code.fill('TESTX999');
  await expect(sheet(page).getByRole('alert')).toContainText('We couldn’t find this masjid.');
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await code.fill('TESTD004');
  await heard(page, 'Follow masjid');
  await expect(sheet(page)).toMatchAriaSnapshot(`
    - dialog "Follow masjid":
      - heading "Follow masjid" [level=2]
      - button "Close"
      - heading "Test Masjid Delta" [level=3]
      - text: Verified
      - button "Follow masjid"
      - button "Cancel"
  `);
  await sheet(page).getByRole('button', { name: 'Follow masjid' }).click();
  await heard(page, 'Test Masjid Delta');

  // 3 — Home, then the timetable.
  await screen(page).getByRole('tab', { name: 'Prayer Timings' }).click();
  await expect(screen(page).getByRole('tab', { name: 'Prayer Timings' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Home' }).click();
  // The card shows the day of the next jamaat, after Isha already tomorrow, and says which: on a Friday Jumu'ah stands
  // in Dhuhr's place (CI failed on Thursday 24 Dec 2026 at 23:21).
  const masjids = screen(page).getByRole('list', { name: 'My Masjids' });
  const times = masjids.getByRole('list', { name: /^Jamaat times, \w+day,? / });
  const friday = ((await times.getAttribute('aria-label')) ?? '').startsWith('Jamaat times, Friday');
  await expect(masjids).toMatchAriaSnapshot(`
    - listitem:
      - button /Test Masjid Delta/
      - button /Next Prayer \\w+/
      - list /Jamaat times/:
        - listitem: /Fajr \\d+:\\d+ AM/
        - listitem: /${friday ? 'Jumu’ah' : 'Dhuhr'} \\d+:\\d+ PM/
        - listitem: /Asr \\d+:\\d+ PM/
        - listitem: /Maghrib \\d+:\\d+ PM/
        - listitem: /Isha \\d+:\\d+ PM/
  `);
  await button(page, /^Next Prayer/).click();
  await heard(page, 'Prayer Timings');
  await expect(screen(page).getByRole('table')).toMatchAriaSnapshot(`
    - rowgroup:
      - row "Adhan Jamaat"
    - rowgroup:
      - row /Fajr \\d+:\\d+ AM .* \\d+:\\d+ AM/:
        - rowheader "Fajr"
  `);
  const day = screen(page).getByRole('button', { name: /^Choose a date, Today/ });
  await expect(day).toBeVisible();
  await button(page, 'Next day').click();
  await expect(day).toHaveCount(0);
  await expect(button(page, 'Next day')).toBeFocused();

  // 4 — the masjid's own page.
  await button(page, 'Back').click();
  await button(page, /^Test Masjid Delta/).click();
  await heard(page, 'Test Masjid Delta');
  const bell = button(page, 'Notifications');
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await bell.click();
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  await spoken(page, 'Notifications are off for this masjid');
  await button(page, 'More options').click();
  await heard(page, 'Test Masjid Delta');
  await sheet(page).getByRole('button', { name: 'Unfollow' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Unfollow Test Masjid Delta?' });
  await expect(confirm).toHaveAccessibleDescription(/You’ll stop getting its timings and updates\./);
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Unfollow' }).click();
  await spoken(page, 'Unfollowed Test Masjid Delta');
  await heard(page, 'Assalamu Alaikum');
});

test('flows 5, 6: a dua request with Ameen, a donation by UPI', async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.goto(APP_URL);
  await followByCode(page, APP_URL, ['TESTA001', 'TESTD004']);
  await open(page, APP_URL);

  // 5 — the chips are one group; an entry says its masjid, text, age and "New".
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: /^Updates/ })
    .click();
  await screen(page).getByRole('radiogroup', { name: 'Filter updates' }).getByRole('radio', { name: 'Dua' }).click();
  await expect(screen(page).getByRole('radio', { name: 'Dua' })).toBeChecked();
  await button(page, /^Test Masjid Alpha .*Test Person A.* New$/).click();
  await heard(page, 'Dua Requests');
  await button(page, 'Ameen').click();
  const said = button(page, 'You said Ameen');
  await expect(said).toHaveAttribute('aria-pressed', 'true');
  await expect(said).toBeFocused();
  await expect(screen(page).locator('[aria-live="polite"]').filter({ hasText: 'said Ameen' })).toBeVisible();

  // 6 — amounts and progress in words; the sheet says who gets the money.
  if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, `${APP_URL}/items/seedD0000000`);
  await expect(screen(page).getByRole('article')).toMatchAriaSnapshot(`
    - heading "Test Masjid Renovation Fund" [level=2]
    - term: Received (reported by masjid)
    - definition: ₹72,000
    - term: Goal
    - definition: ₹1,00,000
    - progressbar "Received so far"
    - button "Donate Now"
    - button "Show UPI QR Code"
  `);
  await expect(screen(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '72');
  await button(page, 'Show UPI QR Code').click();
  await heard(page, 'Pay with UPI');
  await expect(sheet(page)).toMatchAriaSnapshot(`
    - dialog "Pay with UPI":
      - button "Close"
      - paragraph: Test Masjid Delta Committee
      - paragraph:
        - button "Copy UPI ID"
      - figure:
        - img "UPI QR code for Test Masjid Delta Committee"
      - button "Save QR to gallery"
  `);
  if (browserName === 'chromium') {
    // Spoken inside the sheet: the page behind it is silent.
    await sheet(page).getByRole('button', { name: 'Copy UPI ID' }).click();
    await expect(sheet(page).getByRole('status')).toHaveText('UPI ID copied');
  }
  await page.keyboard.press('Escape');
  await expect(button(page, 'Show UPI QR Code')).toBeFocused();
});

test('flows 7, 8: the qibla in words, another language, the contact form', async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.goto(APP_URL);
  await followByCode(page, APP_URL, ['TESTD004']);
  await open(page, APP_URL);

  // 7 — the bearing is text; "facing" is a live region.
  await button(page, 'Qibla direction').click();
  await heard(page, 'Qibla Direction');
  const qibla = page.getByRole('dialog', { name: 'Qibla Direction' });
  await expect(qibla).toMatchAriaSnapshot(`
    - heading "Qibla Direction" [level=1]
    - button "Close"
    - img /Compass. the Kaaba is \\d+° from North/
    - definition: /Qibla is \\d+° from North/
    - definition: /Distance to Makkah. [\\d,]+ km/
    - paragraph: "Using: Test Masjid Delta"
    - button "Use my location"
  `);
  await qibla.getByRole('button', { name: 'Close' }).click();
  await expect(button(page, 'Qibla direction')).toBeFocused();

  // 8 — the language changes at once, the focus stays; every field of the form has a name.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  await button(page, /^Contact & Grievance/).click();
  await heard(page, 'Contact & Grievance');
  await expect(screen(page).getByRole('region', { name: 'Send a grievance' })).toMatchAriaSnapshot(`
    - group "What is it about?":
      - radio "My privacy or my data"
    - textbox "What happened?"
    - textbox "Your e-mail or phone Optional"
    - button "Send" [disabled]
  `);
  await button(page, 'Back').click();
  await expect(button(page, /^Contact & Grievance/)).toBeFocused();
  // iPhones cannot vibrate from a web app: no switch there.
  if (browserName === 'chromium') await expect(screen(page).getByRole('switch', { name: 'Vibration' })).toBeChecked();
  await button(page, /^Language/).click();
  await heard(page, 'Choose your language');
  await sheet(page).locator('label').filter({ hasText: 'हिन्दी' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(sheet(page)).toHaveCount(0);
  await expect(button(page, /^भाषा/)).toBeFocused();
});

test('flows 9, 10: log in, change a jamaat time, publish a notice', async ({ page, browser, browserName }) => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
  test.setTimeout(180_000);
  await resetRateLimits(page.request);
  await virtualAuthenticator(page);
  const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
  await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
  const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
    headers: CSRF,
    data: {
      name: `Test Masjid Spoken ${Date.now().toString(36)}`, // the stack database outlives a run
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
  await stepUp(page); // adding an admin is ★
  const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName: 'Test Imam', uiLocale: 'en', masjidId, role: 'owner' },
  });
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  const admin = await phone.newPage();
  await virtualAuthenticator(admin);
  await registerWithInvite(admin, inviteUrl, 'Test Imam', 'en');
  await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
  await admin.getByRole('button', { name: 'Continue' }).click();
  await heard(admin, /^Test Masjid Spoken/);

  // 9 — the login page, back in with the passkey.
  await phone.clearCookies();
  await admin.goto(ADMIN_URL);
  await expect(admin.locator('body')).toMatchAriaSnapshot(`
    - main:
      - heading "Masjid Admin" [level=1]
      - button "Register your masjid"
    - button "Log in"
    - button "Log in with e-mail"
  `);
  await admin.getByRole('button', { name: 'Log in', exact: true }).click();
  await heard(admin, /^Test Masjid Spoken/);
  await button(admin, 'Prayer Times').click();
  await heard(admin, 'Prayer Times');
  for (const prayer of ['Fajr', 'Dhuhr', 'Asr', 'Isha']) {
    const row = admin.locator(`[data-prayer="${prayer.toLowerCase()}"]`).getByRole('button', { name: /^Jamaat/ });
    await row.click();
    await heard(admin, `${prayer} jamaat`);
    if (prayer === 'Fajr') {
      await expect(sheet(admin)).toMatchAriaSnapshot(`
        - radiogroup "How it is set":
          - radio "Fixed time"
          - radio "After adhan" [checked]
        - button "1 minute less"
        - status: 10 minutes after adhan
        - button "1 minute more"
        - button "Done"
      `);
      await sheet(admin).getByRole('button', { name: '1 minute more' }).click();
      await expect(sheet(admin).getByRole('status').first()).toHaveText('11 minutes after adhan');
      await sheet(admin).getByRole('radio', { name: 'Fixed time' }).click();
      const hour = sheet(admin).getByRole('spinbutton', { name: 'Hour' });
      const before = Number(await hour.getAttribute('aria-valuenow'));
      await hour.focus();
      await admin.keyboard.press('ArrowUp'); // what a screen reader's "increase" does
      await expect(hour).toHaveAttribute('aria-valuenow', String((before % 12) + 1));
      await expect(hour).toHaveAttribute('aria-valuetext', /\d/);
      await sheet(admin).getByRole('radio', { name: 'After adhan' }).click();
    }
    await sheet(admin).getByRole('button', { name: 'Done' }).click();
    await expect(sheet(admin)).toHaveCount(0);
    await expect(row).toBeFocused();
  }
  await button(admin, 'Save timings').click();
  await expect(admin.getByRole('dialog', { name: 'Save these timings?' })).toBeVisible();
  await sheet(admin).getByRole('button', { name: 'Save', exact: true }).click();
  await heard(admin, 'Saved');
  await admin.getByRole('button', { name: 'Done' }).click();
  await heard(admin, /^Test Masjid Spoken/);

  // 10 — what is missing is read out; the preview comes before "Publish"; the result is a named dialog.
  await button(admin, 'Notice').click();
  await heard(admin, 'Notice');
  await button(admin, 'Write your own').click();
  await expect(screen(admin).getByText('Step 2 of 3')).toBeVisible();
  await settle(admin);
  await button(admin, 'Next: Preview').click();
  await expect(admin.locator(':focus')).toContainText('Please write a title');
  await screen(admin).getByRole('textbox', { name: 'Title' }).fill('Test notice');
  await screen(admin).getByRole('textbox', { name: 'Message' }).fill('Test message');
  await button(admin, 'Next: Preview').click();
  await expect(screen(admin).getByRole('heading', { name: 'Preview & publish' })).toBeVisible();
  await settle(admin);
  await heard(admin, 'Notice');
  await expect(screen(admin).getByRole('region', { name: 'Preview' })).toMatchAriaSnapshot(`
    - radiogroup "Show in"
    - button "Test notice"
  `);
  const notify = screen(admin).getByRole('switch', { name: 'Notify followers' });
  if ((await notify.getAttribute('aria-checked')) === 'true') await notify.click();
  await expect(notify).not.toBeChecked();
  await button(admin, 'Publish').click();
  await expect(admin.getByRole('dialog', { name: 'Published' })).toBeVisible();
  await heard(admin, 'Published');
  await admin.getByRole('button', { name: 'Done' }).click();
  await heard(admin, /^Test Masjid Spoken/);
  await phone.close();
});
