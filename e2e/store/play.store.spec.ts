import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { type AppLocale, expect, settle, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { APP_URL } from '../../playwright.config.ts';
import { followByCode, gotoAfterStart } from '../support/device.ts';

// `pnpm store:shots` (PHASE_09 T9.7, DECISIONS #237): the phone screenshots of the Google Play listing in four languages,
// 1080 × 1920 PNG without transparency (Play Console help 9866151). Not part of the e2e suite (project `store`).
//
// Against the local stack the screens hold the test masjids and marked placeholder texts, so those pictures are DRAFTS:
// they go to `android/out/store/drafts/` and must not be uploaded. Final pictures need a site with real, approved
// content: E2E_APP_URL=https://app.<domain> STORE_MASJIDS=<follow codes, comma-separated> pnpm store:shots
// They land in `android/out/store/final/` only when no screen of that language shows a placeholder word.

const OUT = join(import.meta.dirname, '../../android/out/store');
const CODES = (process.env['STORE_MASJIDS'] ?? 'TESTA001,TESTB002,TESTD004').split(',').map((code) => code.trim());
const PLAY_LOCALE: Readonly<Record<AppLocale, string>> = { en: 'en-IN', hi: 'hi-IN', ur: 'ur', te: 'te-IN' };

/** Words of the test data (10 §5) and of the demo masjid: a picture that shows one is a draft. */
const PLACEHOLDER = /dev[ -]only|DEV-SAMPLE|نص تجريبي|\btest\b|\bsample\b|\(demo\)|\bplaceholder\b/i;

const WIDTH = 1080;
const HEIGHT = 1920;
const SCALE = 2.5;
test.use({
  viewport: { width: WIDTH / SCALE, height: HEIGHT / SCALE },
  deviceScaleFactor: SCALE,
  serviceWorkers: 'block',
});

async function ready(page: Page): Promise<void> {
  const screen = page.locator('section[data-screen]:not([inert])').last();
  await expect(screen.locator('h1').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(screen.locator('.skeleton')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settle(page);
}

/** Width, height and colour type from a PNG's first chunk (2 = 24-bit colour, no transparency). */
function pngHeader(file: string): readonly [number, number, number] {
  const bytes = readFileSync(file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes.readUInt8(25)];
}

for (const locale of ['en', 'hi', 'ur', 'te'] as const) {
  test.describe(locale, () => {
    test.use({ appLocale: locale });

    test(`Google Play screenshots (${locale})`, async ({ page }) => {
      test.slow();
      const folder = PLAY_LOCALE[locale];
      const work = join(OUT, 'work', folder);
      for (const kind of ['work', 'drafts', 'final']) rmSync(join(OUT, kind, folder), { recursive: true, force: true });
      mkdirSync(work, { recursive: true });

      await page.goto(APP_URL);
      const ids = await followByCode(page, APP_URL, CODES);
      const [first] = ids;
      const last = ids.at(-1);
      if (first === undefined || last === undefined) throw new Error('STORE_MASJIDS names no masjid');

      let placeholder = false;
      for (const [index, [name, path]] of (
        [
          ['home', '/'],
          ['masjid', `/masjid/${first}`],
          ['timings', `/masjid/${first}/timings`],
          ['notices', `/masjid/${first}/announcements`],
          ['donations', `/masjid/${last}/campaigns`],
          ['qibla', '/qibla'],
        ] as const
      ).entries()) {
        await gotoAfterStart(page, `${APP_URL}${path}`);
        await ready(page);
        const file = join(work, `${String(index + 1)}-${name}.png`);
        await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
        expect(pngHeader(file), name).toEqual([WIDTH, HEIGHT, 2]);
        placeholder ||= PLACEHOLDER.test(await page.locator('body').innerText());
      }

      const target = join(OUT, placeholder ? 'drafts' : 'final');
      mkdirSync(target, { recursive: true });
      renameSync(work, join(target, folder));
      test.info().annotations.push({ type: 'store', description: `${folder}: ${placeholder ? 'DRAFT' : 'final'}` });
      process.stdout.write(`store: ${folder} → android/out/store/${placeholder ? 'drafts' : 'final'}/\n`);
    });
  });
}
