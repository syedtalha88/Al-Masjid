// `pnpm store:graphics` (PHASE_09 T9.7, DECISIONS #237): the Google Play icon (512 × 512) and one feature graphic per
// language (1024 × 500, no transparency — Play Console help 9866151) from the brand mark, the design tokens and the
// app's own fonts. Output is committed in `android/store/graphics/`: these files are uploaded by hand.
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { BRAND } from '../../packages/shared/src/brand.ts';
import { brandMarkSvg } from '../../packages/shared/src/brand-mark.ts';
import { FONT_FILES } from '../../packages/ui/src/fonts/fonts.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = join(root, 'android/store/graphics');
const resolve = createRequire(join(root, 'packages/ui/package.json')).resolve;

const LOCALES = [
  { locale: 'en', font: 'inter' },
  { locale: 'hi', font: 'devanagari' },
  { locale: 'ur', font: 'nastaliq' },
  { locale: 'te', font: 'telugu' },
] as const;

/** A font of the app as an inline `@font-face` (the page has no server to load it from). */
const face = (key: keyof typeof FONT_FILES) =>
  `@font-face{font-family:'${key}';font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(
    resolve(FONT_FILES[key].file),
  ).toString('base64')}) format('woff2')}`;

const tagline = (locale: string): string => {
  const listing = JSON.parse(readFileSync(join(root, `android/store/listing/${locale}.json`), 'utf8')) as {
    tagline: string;
  };
  return listing.tagline;
};

const { primary, adminPrimary, onPrimary } = BRAND.colors;
/** Name, tagline and mark stay in the middle: Google Play cuts the edges on some screens. */
const graphic = (locale: string, font: keyof typeof FONT_FILES) => `<!doctype html>
<html lang="${locale}" dir="${locale === 'ur' ? 'rtl' : 'ltr'}"><head><style>
${face('inter')}${font === 'inter' ? '' : face(font)}
body{margin:0;width:1024px;height:500px;overflow:hidden;color:${onPrimary};
  background:linear-gradient(135deg,${primary},${adminPrimary});display:flex;align-items:center;justify-content:center}
main{display:flex;align-items:center;gap:12px;max-width:820px}
svg{width:300px;height:300px;flex:none}
h1{margin:0;font:700 60px/1.15 'inter'}
p{margin:14px 0 0;font:500 32px/${font === 'nastaliq' ? '2.1' : '1.4'} 'inter','${font}'}
</style></head><body><main>${brandMarkSvg('monochrome')}<div><h1 dir="ltr">${BRAND.name}</h1><p>${tagline(locale)}</p></div></main></body></html>`;

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
try {
  const shoot = async (file: string, width: number, height: number, html: string) => {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(out, file) });
    await page.close();
  };
  // Full square: Google Play rounds the corners itself.
  await shoot('icon-512.png', 512, 512, `<body style="margin:0">${brandMarkSvg('apple')}</body>`);
  for (const { locale, font } of LOCALES) {
    await shoot(`feature-graphic-${locale}.png`, 1024, 500, graphic(locale, font));
  }
  process.stdout.write(`store: wrote ${String(LOCALES.length + 1)} pictures to ${out}\n`);
} finally {
  await browser.close();
}
