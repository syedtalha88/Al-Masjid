// The privacy policy as plain web pages, one per language (PHASE_09 T9.7, DECISIONS #237): `/legal/privacy.html`
// (English) and `/legal/privacy-<locale>.html`. Google Play, and anybody without the app, needs an address that shows
// the policy itself; inside the app a first visit shows onboarding instead. Same text as the reader in Settings
// (`packages/i18n/legal`), same draft marks, no script (strict CSP, 04 §7).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { parseLegalDoc } from '@mc/i18n/vite';
import { BRAND } from '@mc/shared/brand';
import { ICON_FILES } from '@mc/shared/pwa';
import type { Plugin } from 'vite';

const LOCALES = ['en', 'hi', 'ur', 'te'] as const;
type PageLocale = (typeof LOCALES)[number];
/** Each language's own name, for the links between the pages. */
const LANGUAGE_NAME: Readonly<Record<PageLocale, string>> = { en: 'English', hi: 'हिन्दी', ur: 'اردو', te: 'తెలుగు' };
const dirOf = (locale: PageLocale) => (locale === 'ur' ? 'rtl' : 'ltr');

/** Where the page of a language lies, relative to the web root. */
export const legalPageFile = (locale: PageLocale): string =>
  locale === 'en' ? 'legal/privacy.html' : `legal/privacy-${locale}.html`;

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const i18nRoot = () => join(dirname(createRequire(import.meta.url).resolve('@mc/i18n')), '..');

/** The settings catalogue's words for the page (the same as in the app's own reader). */
function labels(locale: PageLocale) {
  const catalog: unknown = JSON.parse(readFileSync(join(i18nRoot(), 'locales', locale, 'settings.json'), 'utf8'));
  return (key: string): string => {
    const text =
      typeof catalog === 'object' && catalog !== null ? (catalog as Record<string, unknown>)[key] : undefined;
    if (typeof text !== 'string') throw new Error(`mcLegalPages: settings.${key} missing in ${locale}`);
    return text;
  };
}

/**
 * One language's privacy policy as a complete HTML document.
 *
 * @param stylesheet - the app's stylesheet in the build, relative to the web root.
 * @throws Error when the document or a word is missing or malformed (a content bug fails the build).
 */
export function legalPageHtml(locale: PageLocale, stylesheet: string | undefined): string {
  const doc = parseLegalDoc(readFileSync(join(i18nRoot(), 'legal', locale, 'privacy.md'), 'utf8'));
  const label = labels(locale);
  const marks = [
    ...(doc.status === 'draft' ? [`<strong class="type-body text-danger">${escapeHtml(label('draft'))}</strong>`] : []),
    ...(doc.draftTranslation
      ? [`<strong class="type-body text-danger">${escapeHtml(label('draftTranslation'))}</strong>`]
      : []),
    `<span class="type-caption text-text-secondary">${escapeHtml(label('docVersion').replace('{version}', doc.version))}</span>`,
  ];
  const languages = LOCALES.filter((other) => other !== locale).map(
    (other) =>
      `<a href="/${legalPageFile(other)}" hreflang="${other}" lang="${other}" dir="${dirOf(other)}" class="flex min-h-11 items-center type-body text-primary-700 underline">${LANGUAGE_NAME[other]}</a>`,
  );
  const title = `${label('privacy')} · ${BRAND.name}`;
  return `<!doctype html>
<html lang="${locale}" dir="${dirOf(locale)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="${BRAND.colors.theme}" />
    <title>${escapeHtml(title)}</title>
    <link rel="icon" href="/${ICON_FILES.favicon}" type="image/svg+xml" />
    ${stylesheet ? `<link rel="stylesheet" href="/${stylesheet}" />` : ''}
  </head>
  <body>
    <main class="mx-auto flex max-w-content flex-col gap-4 px-gutter py-8">
      <p class="type-callout text-text-secondary">${escapeHtml(BRAND.name)}</p>
      <h1 class="type-title1 text-text">${escapeHtml(label('privacy'))}</h1>
      <div class="flex flex-wrap items-center gap-3">
        ${marks.join('\n        ')}
      </div>
      <nav class="flex flex-wrap gap-5">
        ${languages.join('\n        ')}
      </nav>
      <ul class="flex list-disc flex-col gap-3 ps-5 type-body text-text">
        ${doc.points.map((point) => `<li>${escapeHtml(point)}</li>`).join('\n        ')}
      </ul>
    </main>
  </body>
</html>
`;
}

/** Vite plugin: writes the four pages ({@link legalPageHtml}) into a build. */
export function mcLegalPages(): Plugin {
  return {
    name: 'mc-legal-pages',
    apply: 'build',
    generateBundle(_options, bundle) {
      const stylesheet = Object.values(bundle).find(
        (file) => file.type === 'asset' && file.fileName.startsWith('assets/') && file.fileName.endsWith('.css'),
      )?.fileName;
      for (const locale of LOCALES) {
        this.emitFile({ type: 'asset', fileName: legalPageFile(locale), source: legalPageHtml(locale, stylesheet) });
      }
    },
  };
}
