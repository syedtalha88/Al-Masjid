import { expect, test } from '@mc/config/playwright';
import { chromium, devices, type Page } from '@playwright/test';

import { ADMIN_URL } from '../../playwright.config.ts';
import { homeReady } from '../support/admin-home.ts';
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

// PHASE_09 T9.8 — the admin quick-start guide: a masjid admin opens it from Home, reads it on the phone and prints it.
// In each of the four languages: six steps with a picture each, Urdu right-to-left, nothing cut off, and the paper copy
// is exactly one A4 page (`page.pdf` in Chromium; WebKit has no PDF output, so there the sheet's size and its cells are
// measured in print media). Axe clean.

const LOCALES: readonly Locale[] = ['en', 'hi', 'ur', 'te'];
const NATIVE: Readonly<Record<Locale, string>> = { en: 'English', hi: 'हिन्दी', ur: 'اردو', te: 'తెలుగు' };
const STEPS = ['signIn', 'times', 'notice', 'fix', 'poster', 'help'];
const A4 = [595.28, 841.89];
const run = Date.now().toString(36); // the stack database outlives a run

/** Page count and the first page's MediaBox [width, height] in points, read from the PDF text. */
function pdfPages(pdf: Buffer): { readonly pages: number; readonly box: readonly number[] } {
  const text = pdf.toString('latin1');
  const pages = (text.match(/\/Type\s*\/Page(?!s)/gu) ?? []).length;
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/u.exec(text);
  return { pages, box: box ? [Number(box[1]), Number(box[2])] : [] };
}

/** A new masjid's admin, signed in on `admin` (Chromium: the invite needs the virtual passkey authenticator). */
async function signInMasjidAdmin(owner: Page, admin: Page): Promise<void> {
  await virtualAuthenticator(owner);
  const token = await seedSuperAdminInvite(owner.request, 'Test Owner', 'en');
  await registerWithInvite(owner, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
  const created = await owner.request.post(`${ADMIN_URL}/api/super/masjids`, {
    headers: CSRF,
    data: {
      name: `Test Masjid Guide ${run}`,
      area: 'Test Area',
      city: 'Hyderabad',
      state: 'Telangana',
      address: 'Test address 1',
      lat: 17.385,
      lng: 78.4867,
    },
  });
  const { id: masjidId } = (await created.json()) as { id: string };
  await stepUp(owner); // adding an admin is ★
  const invited = await owner.request.post(`${ADMIN_URL}/api/super/admins`, {
    headers: CSRF,
    data: { displayName: 'Test Imam', uiLocale: 'en', masjidId, role: 'owner' },
  });
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  await virtualAuthenticator(admin);
  await registerWithInvite(admin, inviteUrl, 'Test Imam', 'en');
  await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
  await admin.getByRole('button', { name: 'Continue' }).click();
  await expect(homeReady(admin)).toBeVisible();
}

test.describe('Quick-start guide (T9.8)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');

  test('Home → guide: readable on the phone, one A4 page in every language', async ({
    page,
    browserName,
    expectAxeClean,
    capture,
  }) => {
    test.setTimeout(240_000);
    await resetRateLimits(page.request);

    // Passkeys need Chromium's virtual authenticator: sign in there, then carry the session cookies to this browser.
    const helper = await chromium.launch({ args: ['--ignore-certificate-errors'] });
    try {
      const context = () => helper.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
      const owner = await (await context()).newPage();
      const admin = await (await context()).newPage();
      await signInMasjidAdmin(owner, admin);
      await page.context().addCookies(await admin.context().cookies());
    } finally {
      await helper.close();
    }

    // window.print() opens the system dialog: count the calls instead.
    await page.addInitScript(() => {
      const w = window as unknown as { prints: string[] }; // test-only counter on the page
      w.prints = [];
      window.print = () => {
        w.prints.push(document.querySelector('[data-guide-sheet]')?.getAttribute('data-guide-sheet') ?? 'none');
      };
    });
    await page.goto(ADMIN_URL);
    await expect(homeReady(page)).toBeVisible();
    await page.getByRole('button', { name: new RegExp(`^${label('en', 'admin', 'guide.title')}`) }).click();
    await expect(page).toHaveURL(`${ADMIN_URL}/guide`);

    for (const locale of LOCALES) {
      await test.step(locale, async () => {
        await page.getByRole('radio', { name: NATIVE[locale] }).click();
        const guide = page.locator(`[data-guide="${locale}"]`);
        await expect(guide).toBeVisible();
        await expect(guide).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
        await expect(guide.locator('[data-guide-step]')).toHaveCount(STEPS.length);
        await expect(guide.locator('[data-guide-picture]')).toHaveCount(STEPS.length);
        await expect(guide).toContainText(label(locale, 'admin', 'timings.save'));
        await expect(guide).toContainText(label(locale, 'guide', 'poster.scan'));
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        // No sideways scrolling on the phone.
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(
          0,
        );
        await expectAxeClean();
        await capture(`b20-guide-${locale}`);

        await page.getByRole('button', { name: label('en', 'admin', 'guide.print') }).click();
        await expect
          .poll(() => page.evaluate(() => (window as unknown as { prints: string[] }).prints.at(-1)))
          .toBe(locale);

        await page.emulateMedia({ media: 'print' });
        const sheet = page.locator(`[data-guide-print] [data-guide-sheet="${locale}"]`);
        await expect(sheet).toBeVisible();
        await expect(page.locator('[data-guide-step]').first()).toBeHidden();
        // The sheet clips what doesn't fit, so one page is not enough: every box must hold its own content.
        // Measured with the longest address the guide will carry (staging), not the shorter local one.
        const cut = await sheet.evaluate((article, longHost) => {
          const texts: [Text, string][] = [];
          const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node instanceof Text && node.data.includes(location.host)) texts.push([node, node.data]);
          }
          for (const [node, was] of texts) node.data = was.replace(location.host, longHost);
          const inside = (outer: DOMRect, inner: DOMRect) =>
            inner.top >= outer.top - 1 &&
            inner.bottom <= outer.bottom + 1 &&
            inner.left >= outer.left - 1 &&
            inner.right <= outer.right + 1;
          const page = article.getBoundingClientRect();
          const problems: string[] = [];
          if (!inside(page, article.lastElementChild?.getBoundingClientRect() ?? page)) problems.push('footer');
          for (const cell of article.querySelectorAll('[data-guide-cell]')) {
            const box = cell.getBoundingClientRect();
            const name = cell.getAttribute('data-guide-cell') ?? '';
            for (const child of cell.querySelectorAll('*')) {
              if (!inside(box, child.getBoundingClientRect())) problems.push(`${name}: ${child.tagName}`);
            }
            const picture = cell.querySelector('[data-guide-picture] > *');
            if (picture && (picture.scrollHeight > picture.clientHeight || picture.scrollWidth > picture.clientWidth)) {
              problems.push(`${name}: picture`);
            }
          }
          for (const [node, was] of texts) node.data = was;
          return { problems, hosts: texts.length, width: page.width, height: page.height };
        }, 'admin-staging.example-host.org');
        expect(cut.hosts).toBe(2); // step 1 and the footer
        await capture(`b20-guide-print-${locale}`, { target: sheet });
        expect(cut.problems).toEqual([]);
        expect(cut.width).toBeCloseTo((210 / 25.4) * 96, 0);
        expect(cut.height).toBeCloseTo((297 / 25.4) * 96, 0);
        await page.emulateMedia({ media: null });

        if (browserName === 'chromium') {
          const pdf = pdfPages(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
          expect(pdf.pages).toBe(1);
          expect(pdf.box[0]).toBeCloseTo(A4[0] ?? 0, 0);
          expect(pdf.box[1]).toBeCloseTo(A4[1] ?? 0, 0);
        }
      });
    }
  });
});
