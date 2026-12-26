import { axeViolations, expect, test } from '@mc/config/playwright';
import { devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import {
  CSRF,
  HOOKS,
  label,
  type Locale,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from './helpers.ts';

// PHASE_01 T1.10 acceptance: every Phase 01 admin screen in en / hi / ur / te — screenshot + axe (WCAG 2.1 AA, no
// violation of any impact); Urdu renders right-to-left. Masjid-admin screens (B1 invite, B2 undertaking, B3 home, B13
// account) and the Super Admin screens (C1, C2 list/detail/new/edit, C10, C11); later phases add theirs — Phase 05
// (T5.7): B8 UPI and donation drives, B9 chanda, B19 needy people, C1 / C4 UPI approvals. Needs the runtime-test stack
// (E2E_TEST_HOOKS=1). Fake names only (10 §Fixtures).

const LOCALES: readonly Locale[] = ['en', 'hi', 'ur', 'te'];

/** A Content Library import row — the 10 §5 placeholders only (never real religious text). */
const LIBRARY_ROW = {
  kind: 'hadith',
  arabic: 'نص تجريبي للعرض فقط',
  transliteration: { en: 'Sample transliteration — DEV ONLY' },
  translation: {
    en: 'Sample translation text for development. Not a real hadith.',
    hi: 'विकास के लिए नमूना अनुवाद। यह वास्तविक हदीस नहीं है।',
    ur: 'ترقی کے لیے نمونہ ترجمہ۔ یہ اصل حدیث نہیں ہے۔',
    te: 'అభివృద్ధి కోసం నమూనా అనువాదం. ఇది నిజమైన హదీస్ కాదు.',
  },
  source_name: 'Development fixture',
  source_license: 'N/A — not for production',
  tags: ['patience'],
};
const libraryFile = (entries: readonly object[]) =>
  Buffer.from(JSON.stringify({ format: 'masjid-connect-library', version: 1, entries }));

/** A day in India ("YYYY-MM-DD"), `offset` days from today. */
const istDay = (offset: number) =>
  new Date(Date.now() + 5.5 * 60 * 60 * 1000 + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const run = Date.now().toString(36); // the stack database outlives a run
/** This run's fake UPI ID for the locale's masjid (10 §5: the `okexample` handle). */
const screensVpa = (locale: Locale) => `screens.${locale}.${run}@okexample`;

async function settled(page: Page, path: string): Promise<void> {
  await page.goto(`${ADMIN_URL}${path}`);
  await page.waitForLoadState('networkidle');
  // The network is also idle between two tries of a failed request. While `/auth/me` is tried again (after 1 s, then 2 s)
  // the session gate shows its own skeleton, outside the screens: wait for the screen itself.
  await expect(page.locator('section[data-screen]:not([inert]) h1').first()).toBeAttached({ timeout: 15_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  // A screen still showing its skeleton has not loaded (a failing request retries quietly) — never shoot that.
  await expect(page.locator('section[data-screen]:not([inert]) .skeleton')).toHaveCount(0);
}

for (const locale of LOCALES) {
  test.describe(`admin screens (${locale})`, () => {
    test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
    test.use({ appLocale: locale });

    test('every screen: screenshot + axe clean', async ({ page, browser, browserName, capture, expectAxeClean }) => {
      test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
      test.setTimeout(240_000); // every admin + super screen in one journey (grows per phase; ~2 min here)
      await resetRateLimits(page.request);
      const dir = locale === 'ur' ? 'rtl' : 'ltr';
      const shot = async (name: string) => {
        await expectAxeClean();
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await capture(name);
      };

      // --- Super Admin ---
      await virtualAuthenticator(page);
      const token = await seedSuperAdminInvite(page.request, 'Test Owner', locale);
      await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', locale, async () => {
        await shot('b1-invite-super');
      });
      const masjid = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
        headers: CSRF,
        data: {
          name: `Test Masjid ${locale}`,
          area: 'Test Area',
          city: 'Hyderabad',
          state: 'Telangana',
          address: 'Test address 1',
          lat: 17.385,
          lng: 78.4867,
        },
      });
      expect(masjid.status()).toBe(201);
      const { id: masjidId } = (await masjid.json()) as { id: string };
      for (const [name, path] of [
        ['b3-home-super', '/'],
        ['c1-dashboard', '/super'],
        ['c2-masjids', '/super/masjids'],
        ['c2-masjid-new', '/super/masjids/new'],
        ['c2-masjid-detail', `/super/masjids/${masjidId}`],
        ['c2-masjid-edit', `/super/masjids/${masjidId}/edit`],
        ['c10-settings', '/super/settings'],
        ['c11-audit', '/super/audit'],
        ['b13-account-super', '/account'],
        ['b21-my-data-super', '/account/data'],
        ['c2c-deletion-requests', '/super/deletion-requests'],
        ['b20-guide', '/guide'],
      ] as const) {
        await settled(page, path);
        await shot(name);
        if (name !== 'c2-masjids') continue;
        // F122: the button in the header keeps its label on one line.
        const lines = await page
          .locator('section[data-screen]:not([inert]) header')
          .getByText(label(locale, 'super', 'masjids.new'), { exact: true })
          .evaluate((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
          });
        expect(lines).toBe(1);
      }

      // --- C8 Content Library (T3.4): list → import (dry-run report, ★ import) → review → verify sheet ---
      await settled(page, '/super/library');
      await shot('c8-library');
      const reference = `DEV-SAMPLE-E2E-${locale.toUpperCase()}-${Date.now().toString(36)}`; // the stack database outlives a run
      const entry = (suffix: string) => ({ ...LIBRARY_ROW, reference: `${reference}-${suffix}` });
      await settled(page, '/super/library/import');
      await page.locator('input[type="file"]').setInputFiles({
        name: 'library.json',
        mimeType: 'application/json',
        buffer: libraryFile([entry('1'), entry('2')]),
      });
      const importAll = page.locator('section[data-screen]:not([inert])').getByRole('button', { name: /2/ });
      await expect(importAll).toBeVisible();
      await shot('c8-import-report');
      await importAll.click();
      const stepUpDialog = page.getByRole('dialog', { name: label(locale, 'super', 'stepUp.title') });
      await stepUpDialog.getByRole('button', { name: label(locale, 'super', 'stepUp.confirm') }).click();
      await expect(page.getByRole('button', { name: label(locale, 'super', 'library.reviewDrafts') })).toBeVisible();
      const listed = await page.request.get(`${ADMIN_URL}/api/super/library?q=${encodeURIComponent(`${reference}-1`)}`);
      const [first] = ((await listed.json()) as { entries: { id: string }[] }).entries;
      expect(first).toBeDefined();
      await settled(page, `/super/library/${first?.id ?? ''}`);
      await shot('c8-entry');
      await page.getByRole('button', { name: label(locale, 'super', 'library.verify') }).click();
      await expect(page.getByRole('textbox', { name: label(locale, 'super', 'library.verifier') })).toBeVisible();
      await shot('c8-verify');

      // --- C9 notice templates (T3.5): list, an editor with its live preview, a new template ---
      for (const [name, path] of [
        ['c9-templates', '/super/templates'],
        ['c9-template', '/super/templates/no_water_time_range'],
        ['c9-template-new', '/super/templates/new'],
      ] as const) {
        await settled(page, path);
        await shot(name);
      }

      // --- a masjid admin on their own phone ---
      await stepUp(page); // adding an admin is ★
      const created = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
        headers: CSRF,
        data: { displayName: 'Test Imam', uiLocale: locale, masjidId, role: 'owner' },
      });
      expect(created.status()).toBe(201);
      const { inviteUrl } = (await created.json()) as { inviteUrl: string };
      const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
      try {
        const adminPage = await phone.newPage();
        await virtualAuthenticator(adminPage);
        const adminShot = async (name: string) => {
          expect(await axeViolations(adminPage), `axe ${name}`).toEqual([]);
          await expect(adminPage.locator('html')).toHaveAttribute('dir', dir);
          const file = await adminPage.screenshot({ path: test.info().outputPath(`screens/${locale}/${name}.png`) });
          await test.info().attach(name, { body: file, contentType: 'image/png' });
        };
        await registerWithInvite(adminPage, inviteUrl, 'Test Imam', locale, () => adminShot('b1-invite-admin'));
        await expect(
          adminPage.getByRole('heading', { name: label(locale, 'admin', 'undertaking.title') }),
        ).toBeVisible();
        await adminShot('b2-undertaking');
        await adminPage.getByRole('checkbox', { name: label(locale, 'admin', 'undertaking.agree') }).check();
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'undertaking.continue') }).click();
        await expect(adminPage.getByText(`Test Masjid ${locale}`).first()).toBeVisible();
        // T3.1: the today strip of a masjid without timings asks to set them; the quota pill shows today's usage.
        await expect(adminPage.getByText(label(locale, 'admin', 'home.today.unset'))).toBeVisible();
        await expect(adminPage.getByRole('button', { name: label(locale, 'admin', 'home.today.set') })).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b3-home-admin');
        // T3.2 B4: the editor of a masjid without timings, a jamaat sheet, and the musalli preview in its frame.
        await adminPage.goto(`${ADMIN_URL}/timings`);
        await expect(adminPage.getByText(label(locale, 'admin', 'timings.needAll'))).toBeVisible();
        await adminShot('b4-timings');
        const jamaat = label(locale, 'admin', 'timings.jamaat');
        await adminPage
          .locator('[data-prayer="fajr"]')
          .getByRole('button', { name: new RegExp(`^${jamaat}`) })
          .click();
        await expect(adminPage.getByRole('dialog')).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b4-jamaat-sheet');
        await adminPage.keyboard.press('Escape');
        await expect(adminPage.getByRole('dialog')).toHaveCount(0);
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'timings.preview') }).click();
        await expect(adminPage.locator('[data-preview-locale]')).toBeVisible();
        await adminPage.waitForTimeout(600);
        await adminShot('b4-preview');
        await adminPage.keyboard.press('Escape');
        // T3.3 B11: the empty list under the Ramadan card; then an entry (API) with Ramadan mode on, the entry, its
        // musalli preview, and a new entry's form.
        await adminPage.goto(`${ADMIN_URL}/special`);
        await expect(adminPage.getByText(label(locale, 'admin', 'special.emptyTitle'))).toBeVisible();
        await adminShot('b11-special-empty');
        const masjidApi = `${ADMIN_URL}/api/admin/masjids/${masjidId}`;
        const special = await adminPage.request.post(`${masjidApi}/special`, {
          headers: CSRF,
          data: {
            type: 'eid_ul_fitr',
            date: istDay(1),
            label: 'Test label',
            times: [{ time: '07:30', label: 'Test slot one' }, { time: '08:30' }],
            notify: false,
          },
        });
        expect(special.status()).toBe(201);
        const ramadan = await adminPage.request.put(`${masjidApi}/ramadan`, {
          headers: CSRF,
          data: { start: istDay(0), end: istDay(29), sehriPrecaution: 5, iftarPrecaution: 2 },
        });
        expect(ramadan.status()).toBe(200);
        await adminPage.reload();
        await expect(adminPage.locator('[data-special]')).toHaveCount(1);
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b11-special');
        await adminPage.locator('[data-special]').click();
        await expect(adminPage).toHaveURL(/\/special\/[0-9a-f-]{36}$/);
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b11-special-edit');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'special.preview') }).click();
        await expect(adminPage.locator('[data-preview-locale]')).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b11-special-preview');
        await adminPage.keyboard.press('Escape');
        await adminPage.goto(`${ADMIN_URL}/special/new`);
        await expect(
          adminPage.getByRole('heading', { name: label(locale, 'admin', 'special.newTitle') }),
        ).toBeVisible();
        await adminShot('b11-special-new');
        // T3.6 B5: the template grid; a template's Fill step with what is missing named; the filled hours; the
        // preview with the musalli card; the "Write your own" form.
        await adminPage.goto(`${ADMIN_URL}/notice`);
        const camp = adminPage.locator('[data-template="blood_donation_camp"]');
        await expect(camp).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b5-choose');
        await camp.click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/notice/fill`);
        const next = adminPage.getByRole('button', { name: label(locale, 'admin', 'notice.next') });
        await next.click();
        await expect(adminPage.locator('[data-notice-issues]')).toBeVisible();
        await adminShot('b5-fill-missing');
        for (const slot of [0, 1]) {
          await adminPage.locator('[data-param="hours"]').getByRole('button').nth(slot).click();
          await adminPage
            .getByRole('dialog')
            .getByRole('button', { name: label(locale, 'admin', 'timings.done') })
            .click();
          await expect(adminPage.getByRole('dialog')).toHaveCount(0);
        }
        await adminPage.locator('[data-param="date"]').getByRole('button').click();
        await adminPage.getByRole('dialog').locator('[aria-current="date"]').click();
        await expect(adminPage.getByRole('dialog')).toHaveCount(0);
        await adminPage.locator('[data-param="place"]').getByRole('textbox').fill('Test Hall');
        await adminPage.locator('[data-param="contact"]').getByRole('textbox').fill('+91 00000 00007');
        await adminShot('b5-fill');
        await next.click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/notice/preview`);
        await expect(adminPage.locator('[data-preview-locale]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b5-preview');
        await adminPage.goto(`${ADMIN_URL}/notice`);
        await adminPage.locator('[data-template="own"]').click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/notice/fill`);
        await expect(adminPage.getByRole('textbox', { name: label(locale, 'admin', 'notice.ownTitle') })).toBeVisible();
        await adminShot('b5-fill-own');
        // T3.7 B6: today's suggestion; the "Choose another" sheet; the note step; the preview (Today's hero).
        await adminPage.goto(`${ADMIN_URL}/daily`);
        await expect(adminPage.locator('[data-suggestion]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b6-choose');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'daily.chooseAnother') }).click();
        const sheet = adminPage.getByRole('dialog');
        await expect(sheet.locator('[data-entry]').first()).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b6-search');
        await sheet.locator('[data-entry]').first().click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/daily/note`);
        const dailyNote = adminPage.getByRole('textbox', {
          name: new RegExp(`^${label(locale, 'admin', 'daily.note')}`),
        });
        await dailyNote.click(); // waits for the closing sheet to release the stack (inert meanwhile)
        await dailyNote.fill('Test note from the masjid.');
        await adminShot('b6-note');
        // T3.13 B14: the voice-note recorder under the note (Record, Choose audio file, the ownership tick).
        const recorder = adminPage.locator('section[data-screen]:not([inert]) [data-voice-field]');
        await recorder.scrollIntoViewIfNeeded();
        await expect(recorder).toBeVisible();
        await adminShot('b14-recorder');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'notice.next') }).click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/daily/preview`);
        await expect(adminPage.locator('[data-preview-locale]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b6-preview');
        // T3.8 B7: the three category cards; an inteqal's details (janaza fields); the duas to attach; the preview.
        await adminPage.goto(`${ADMIN_URL}/dua`);
        await expect(adminPage.locator('[data-category]')).toHaveCount(3);
        await adminShot('b7-category');
        await adminPage.locator('[data-category="inteqal"]').click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/dua/details`);
        await expect(adminPage.locator('[data-janaza]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b7-details');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'dua.next') }).click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/dua/attach`);
        const duaEntry = adminPage.locator('section[data-screen]:not([inert]) [data-entry]').first();
        await expect(duaEntry).toBeVisible();
        await adminShot('b7-attach');
        await duaEntry.click();
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/dua/preview`);
        await expect(adminPage.locator('[data-preview-locale]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b7-preview');
        // T3.9 B12: My Posts with a notice (API); its View sheet; the delete confirmation.
        const posted = await adminPage.request.post(`${ADMIN_URL}/api/admin/masjids/${masjidId}/items/announcement`, {
          headers: CSRF,
          data: {
            content: { kind: 'text', title: 'Test post title', body: 'Test post body', locale },
            category: 'general',
            isImportant: false,
            notify: false,
          },
        });
        expect(posted.status()).toBe(201);
        await adminPage.goto(`${ADMIN_URL}/posts`);
        const postCard = adminPage.locator('[data-post]').filter({ hasText: 'Test post title' });
        await expect(postCard).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b12-posts');
        await postCard.getByRole('button', { name: label(locale, 'admin', 'posts.view') }).click();
        await expect(adminPage.getByRole('dialog')).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b12-view');
        await adminPage.keyboard.press('Escape');
        await expect(adminPage.getByRole('dialog')).toHaveCount(0);
        await postCard.getByRole('button', { name: label(locale, 'admin', 'posts.delete') }).click();
        await expect(adminPage.getByRole('alertdialog')).toBeVisible();
        await adminPage.waitForTimeout(400);
        await adminShot('b12-delete');
        await adminPage.keyboard.press('Escape');
        // T4.5: the notification history (the quota pill opens it) with one notifying post. The masjid goes live first:
        // a pending masjid's posts are not public, so the worker ends their notification ("item no longer published").
        // Going live needs complete timings (409 without them).
        const schedule = await adminPage.request.get(`${ADMIN_URL}/api/admin/masjids/${masjidId}/timings`);
        const auto = { adhanMode: 'auto', adhanAdjustMin: 0, jamaatMode: 'offset', jamaatOffsetMin: 15 };
        expect(
          (
            await adminPage.request.put(`${ADMIN_URL}/api/admin/masjids/${masjidId}/timings`, {
              headers: { ...CSRF, 'If-Match': schedule.headers()['etag'] ?? '"0"' },
              data: {
                prayers: { fajr: auto, dhuhr: auto, asr: auto, maghrib: auto, isha: auto },
                jumuah: [{ seq: 1, jamaatTime: '13:30' }],
                notify: false,
              },
            })
          ).status(),
        ).toBe(200);
        expect(
          (await page.request.post(`${ADMIN_URL}/api/super/masjids/${masjidId}/activate`, { headers: CSRF })).status(),
        ).toBe(204);
        const notifying = await adminPage.request.post(
          `${ADMIN_URL}/api/admin/masjids/${masjidId}/items/announcement`,
          {
            headers: CSRF,
            data: {
              content: { kind: 'text', title: 'Test notified title', body: 'Test post body', locale },
              category: 'general',
              isImportant: false,
              notify: true,
            },
          },
        );
        expect(notifying.status()).toBe(201);
        await settled(adminPage, '/notifications');
        await expect(adminPage.locator('[data-job][data-status="completed"]')).toHaveCount(1, { timeout: 30_000 });
        await adminShot('b3-notifications');
        // T3.14 B16: adhkar after salah with two seed dhikr (API), the Home card preview; the "Add dhikr" sheet.
        const dhikr = await adminPage.request.get(`${ADMIN_URL}/api/admin/masjids/${masjidId}/library?kind=dhikr`);
        const dhikrIds = ((await dhikr.json()) as { entries: { id: string }[] }).entries.map((entry) => entry.id);
        expect(
          (
            await adminPage.request.put(`${ADMIN_URL}/api/admin/masjids/${masjidId}/adhkar`, {
              headers: CSRF,
              data: { enabled: true, libraryIds: dhikrIds.slice(0, 2) },
            })
          ).status(),
        ).toBe(200);
        await adminPage.goto(`${ADMIN_URL}/adhkar`);
        await expect(adminPage.locator('[data-dhikr]')).toHaveCount(2);
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b16-adhkar');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'adhkar.add') }).click();
        await expect(adminPage.getByRole('dialog')).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b16-add');
        await adminPage.keyboard.press('Escape');
        // T3.15 B15: Ruqyah — the masjid's own text and a library dhikr (API), the list, the editor with its preview, a new
        // entry's first step.
        const ruqyahPath = `${ADMIN_URL}/api/admin/masjids/${masjidId}/ruqyah`;
        const ownText = await adminPage.request.post(ruqyahPath, {
          headers: CSRF,
          data: {
            category: 'nazar',
            source: 'text',
            title: 'Sample masjid entry',
            text: {
              arabic: LIBRARY_ROW.arabic,
              translation: LIBRARY_ROW.translation[locale],
              translationLocale: locale,
            },
            instructions: { text: LIBRARY_ROW.translation[locale], locale },
          },
        });
        expect(ownText.status()).toBe(201);
        const { id: ownTextId } = (await ownText.json()) as { id: string };
        expect(
          (
            await adminPage.request.post(ruqyahPath, {
              headers: CSRF,
              data: { category: 'shifa', source: 'library', libraryId: dhikrIds[0] },
            })
          ).status(),
        ).toBe(201);
        await settled(adminPage, '/ruqyah');
        await expect(adminPage.locator('[data-ruqyah-row]')).toHaveCount(2);
        await adminShot('b15-ruqyah');
        await settled(adminPage, `/ruqyah/${ownTextId}`);
        await expect(adminPage.locator('[data-ruqyah-added-by]')).toBeVisible();
        await adminShot('b15-ruqyah-edit');
        await settled(adminPage, '/ruqyah/new');
        await adminShot('b15-ruqyah-new');
        // T3.10 B13: the profile (names, place, Hijri adjustment, My account) and the "Request a change" sheet.
        await adminPage.goto(`${ADMIN_URL}/profile`);
        await expect(adminPage.locator('[data-names]')).toBeVisible();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b13-profile');
        await adminPage.getByRole('button', { name: label(locale, 'admin', 'profile.requestChange') }).click();
        await expect(adminPage.getByRole('dialog')).toBeVisible();
        await adminPage.waitForTimeout(600); // the sheet's spring settles before the shot
        await adminShot('b13-request');
        await adminPage.keyboard.press('Escape');
        // T3.16 B17: Ilm contacts in the profile — one for sisters (API, fake number), the editor with its preview, a new
        // contact (consent unticked, Save disabled).
        const contact = await adminPage.request.post(`${ADMIN_URL}/api/admin/masjids/${masjidId}/contacts`, {
          headers: CSRF,
          data: {
            name: `Test Contact ${locale}`,
            role: 'Sample role',
            topics: 'Sample topics',
            whatsapp: '+910000000001',
            audience: 'sisters',
            consentConfirmed: true,
          },
        });
        expect(contact.status()).toBe(201);
        const { id: contactId } = (await contact.json()) as { id: string };
        await adminPage.goto(`${ADMIN_URL}/profile`);
        const contactsSection = adminPage.locator('[data-contacts-admin]');
        await expect(contactsSection.locator('[data-contact-row]')).toHaveCount(1);
        await contactsSection.scrollIntoViewIfNeeded();
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b17-contacts');
        await settled(adminPage, `/contacts/${contactId}`);
        await expect(adminPage.locator('[data-ilm-contact]')).toBeVisible();
        await adminShot('b17-contact-edit');
        await settled(adminPage, '/contacts/new');
        await expect(
          adminPage.getByRole('button', { name: label(locale, 'admin', 'contacts.save'), exact: true }),
        ).toBeDisabled();
        await adminShot('b17-contact-new');
        // T3.17 B18: the Blood Camp tile's route opens step 2 of B5 with the camp template.
        await settled(adminPage, '/blood-camp');
        await expect(adminPage).toHaveURL(`${ADMIN_URL}/notice/fill`);
        await expect(adminPage.locator('[data-param="contact"]')).toBeVisible();
        await adminShot('b18-camp-fill');
        // PHASE_05 T5.7 — a masjid without UPI details yet: B8 UPI setup, the request waiting for the Super Admin, the
        // donation screen asking for UPI first, B9 chanda and B19 needy people empty (Delta's full screens: next test).
        await settled(adminPage, '/payment');
        await expect(adminPage.locator('[data-payment-form]')).toBeVisible();
        await adminShot('b8-payment-setup');
        const upiRequest = await adminPage.request.post(`${masjidApi}/payment/requests`, {
          headers: CSRF,
          data: { vpa: screensVpa(locale), payeeName: 'Test Masjid Committee', note: 'Test note' },
        });
        expect(upiRequest.status()).toBe(201);
        await settled(adminPage, '/payment');
        await expect(adminPage.locator('[data-payment-waiting]')).toBeVisible();
        await adminShot('b8-payment-waiting');
        await settled(adminPage, '/donation');
        await expect(adminPage.locator('[data-donation-no-upi]')).toBeVisible();
        await adminShot('b8-donation-no-upi');
        await settled(adminPage, '/chanda');
        await expect(adminPage.locator('[data-chanda]')).toBeVisible();
        await adminShot('b9-chanda-empty');
        await settled(adminPage, '/needy');
        await expect(adminPage.locator('[data-needy]')).toBeVisible();
        await adminShot('b19-needy-empty');
        // PHASE_06 T6.5 (07 B10): the empty bayan list, and "Add a bayan" with a checked link (mock adapter), the
        // preview card and the Sisters-only warning — in this locale.
        await settled(adminPage, '/videos');
        await expect(adminPage.locator('[data-videos]')).toBeVisible();
        await adminShot('b10-videos-empty');
        await settled(adminPage, '/videos/new');
        const videoEditor = adminPage.locator('[data-video-editor]');
        await videoEditor
          .getByRole('textbox', { name: label(locale, 'admin', 'video.linkLabel') })
          .fill('https://youtu.be/AbC_123-xYz');
        await videoEditor.getByRole('button', { name: label(locale, 'admin', 'video.check') }).click();
        await expect(videoEditor.locator('[data-video-preview]')).toBeVisible();
        await videoEditor.getByText(label(locale, 'admin', 'video.audience.sisters'), { exact: true }).click();
        await expect(videoEditor.locator('[data-video-sisters-warning]')).toBeVisible();
        await adminPage.waitForTimeout(400); // the warning's entrance settles before the shot
        await adminShot('b10-video-new');
        await adminPage.goto(`${ADMIN_URL}/account`);
        await adminPage.waitForLoadState('networkidle');
        await adminShot('b13-account-admin');
      } finally {
        await phone.close();
      }

      // C1 with the waiting UPI change, C4 before and after approval (★). The hold is not passed here: moving
      // api-admin's clock would end other Super Admin sessions — journey 9 (payment.spec.ts) covers going live.
      await settled(page, '/super');
      await expect(page.locator('[data-change-requests]')).toBeVisible();
      await shot('c1-dashboard-requests');
      await settled(page, '/super/payments');
      const upiRow = page.locator('[data-payment-row]').filter({ hasText: screensVpa(locale) });
      await expect(upiRow).toBeVisible();
      await shot('c4-payments');
      await upiRow.getByRole('checkbox', { name: label(locale, 'super', 'payments.checkCommittee') }).check();
      await upiRow.getByRole('checkbox', { name: label(locale, 'super', 'payments.checkName') }).check();
      await upiRow.getByRole('button', { name: new RegExp(`^${label(locale, 'super', 'payments.approve')}`) }).click();
      const approveStepUp = page
        .getByRole('dialog', { name: label(locale, 'super', 'stepUp.title') })
        .getByRole('button', { name: label(locale, 'super', 'stepUp.confirm') });
      const stopChange = upiRow.getByRole('button', { name: label(locale, 'super', 'payments.stop') });
      await expect(approveStepUp.or(stopChange)).toBeVisible();
      if (await approveStepUp.isVisible()) await approveStepUp.click();
      await expect(stopChange).toBeVisible(); // on hold: only "Stop this change" is left
      await page.waitForTimeout(600); // the toast settles before the shot
      await shot('c4-payments-on-hold');

      // B1 login (signed out).
      await page.request.post(`${ADMIN_URL}/api/admin/auth/logout`, { headers: CSRF });
      await page.goto(ADMIN_URL);
      await expect(
        page.getByRole('button', { name: label(locale, 'admin', 'login.button'), exact: true }),
      ).toBeVisible();
      await page.waitForLoadState('networkidle');
      await shot('b1-login');
    });

    // PHASE_05 T5.7 — the donation screens with data: an admin of the seed's Test Masjid Delta (live UPI details,
    // donation drives, weekly chanda, four needy people — fake UPI IDs only). Looks, never saves: Delta stays as seeded.
    test('Phase 05 screens with data (seed Delta): screenshot + axe clean', async ({ page, browser, browserName }) => {
      test.skip(browserName !== 'chromium', 'the virtual authenticator is a Chromium DevTools feature');
      test.setTimeout(180_000);
      await resetRateLimits(page.request);
      const dir = locale === 'ur' ? 'rtl' : 'ltr';
      await virtualAuthenticator(page);
      const token = await seedSuperAdminInvite(page.request, 'Test Owner', locale);
      await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', locale);
      const resolved = await page.request.get(`${APP_URL}/api/v1/masjids/resolve/TESTD004`);
      expect(resolved.status()).toBe(200);
      const { masjid: delta } = (await resolved.json()) as { masjid: { id: string } };
      // Delta takes ≤ 5 admins: the Treasurers earlier runs left (one per locale) go first (D7 — re-runs on a used DB).
      const listed = await page.request.get(`${ADMIN_URL}/api/super/admins?masjidId=${delta.id}`);
      expect(listed.status()).toBe(200);
      const { admins } = (await listed.json()) as { admins: { id: string; displayName: string }[] };
      const earlier = admins.filter((entry) => entry.displayName === 'Test Treasurer');
      await stepUp(page); // removing and adding an admin are ★
      for (const entry of earlier) {
        const removed = await page.request.delete(`${ADMIN_URL}/api/super/admins/${entry.id}/masjids/${delta.id}`, {
          headers: CSRF,
        });
        expect(removed.status()).toBe(204);
      }
      const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
        headers: CSRF,
        data: { displayName: 'Test Treasurer', uiLocale: locale, masjidId: delta.id, role: 'owner' },
      });
      expect(invited.status()).toBe(201);
      const { inviteUrl } = (await invited.json()) as { inviteUrl: string };

      const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
      try {
        const admin = await phone.newPage();
        await virtualAuthenticator(admin);
        const shot = async (name: string) => {
          expect(await axeViolations(admin), `axe ${name}`).toEqual([]);
          await expect(admin.locator('html')).toHaveAttribute('dir', dir);
          const file = await admin.screenshot({ path: test.info().outputPath(`screens/${locale}/${name}.png`) });
          await test.info().attach(name, { body: file, contentType: 'image/png' });
        };
        const sheetShot = async (button: string, name: string) => {
          await admin.getByRole('button', { name: button, exact: true }).first().click();
          await expect(admin.getByRole('dialog')).toBeVisible();
          await admin.waitForTimeout(600); // the sheet's spring settles before the shot
          await shot(name);
          await admin.keyboard.press('Escape');
          await expect(admin.getByRole('dialog')).toHaveCount(0);
        };
        await registerWithInvite(admin, inviteUrl, 'Test Treasurer', locale);
        await admin.getByRole('checkbox', { name: label(locale, 'admin', 'undertaking.agree') }).check();
        await admin.getByRole('button', { name: label(locale, 'admin', 'undertaking.continue') }).click();
        await expect(admin.getByRole('heading', { name: label(locale, 'admin', 'home.quickActions') })).toBeVisible();

        await settled(admin, '/payment');
        await expect(admin.locator('[data-payment-form]')).toBeVisible();
        await shot('b8-payment-change');
        await settled(admin, '/donation');
        await expect(admin.locator('[data-drive]').first()).toBeVisible();
        await shot('b8-donation');
        await sheetShot(label(locale, 'admin', 'donation.updateAmount'), 'b8-donation-update');
        await settled(admin, '/donation/new');
        await expect(admin.locator('[data-drive-editor]')).toBeVisible();
        await shot('b8-donation-new');
        await settled(admin, '/chanda');
        await expect(admin.locator('[data-chanda-row]').first()).toBeVisible();
        await shot('b9-chanda');
        await settled(admin, '/needy');
        await expect(admin.locator('[data-person]')).toHaveCount(4);
        await shot('b19-needy');
        await sheetShot(label(locale, 'admin', 'needy.updateReceived'), 'b19-needy-received');
        await settled(admin, '/needy/new');
        await expect(admin.locator('[data-needy-editor]')).toBeVisible();
        await shot('b19-needy-new');
      } finally {
        await phone.close();
      }
    });
  });
}
