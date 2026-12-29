import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { mcIcuPrecompile, mcLegalGate, mcLocaleBoot } from '@mc/i18n/vite';
import { ASSET_LINKS_FILE, assetLinks } from '@mc/shared/android';
import { BRAND } from '@mc/shared/brand';
import { configureZodForCsp } from '@mc/shared/browser';
import { assertProductionClient, CLIENT_ENV_PREFIX, parseClientEnv } from '@mc/shared/env';
import { fontBaseName, LOCALE_PRELOAD_FONTS } from '@mc/ui/fonts';
import { markLargeText } from '@mc/ui/large-text';
import { askAgainForLostModules } from '@mc/ui/lost-modules';
import { assetNames, CHUNK_GROUPS, mcLegalPages, mcLicenses, mcPwa } from '@mc/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Active-locale UI fonts preloaded by /boot.js (09 §6). */
const preloadFonts = Object.fromEntries(
  Object.entries(LOCALE_PRELOAD_FONTS).map(([locale, keys]) => [locale, keys.map(fontBaseName)]),
);

/** Fills `%MC_APP_NAME%` / `%MC_THEME_COLOR%` in index.html from brand.ts (single source; no hex in apps/**). */
const brandHtml = (): Plugin => ({
  name: 'mc-brand-html',
  transformIndexHtml: (html) =>
    html.replaceAll('%MC_APP_NAME%', BRAND.name).replaceAll('%MC_THEME_COLOR%', BRAND.colors.theme),
});

/**
 * Link previews (03 §3, DECISIONS #91): `og.html` = the built shell + one Caddy template action that pulls the
 * HTML-escaped OpenGraph tags for `/m/:code` and `/p/:publicId` from api-public. Caddy runs it as a template for those
 * two (strictly matched) paths only; the action reads only the regexp captures of that match.
 */
export const OG_TEMPLATE_ACTION =
  '{{httpInclude (printf "/api/v1/og/%s/%s" (placeholder "http.regexp.og.1") (placeholder "http.regexp.og.2"))}}';
const ogShell = (): Plugin => ({
  name: 'mc-og-shell',
  apply: 'build',
  enforce: 'post',
  writeBundle(options) {
    const dir = options.dir ?? 'dist';
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    // Caddy would treat any "{{" in the shell as template syntax.
    if (html.includes('{{')) throw new Error('mc-og-shell: index.html must not contain "{{"');
    if (!html.includes('</head>')) throw new Error('mc-og-shell: index.html has no </head>');
    writeFileSync(join(dir, 'og.html'), html.replace('</head>', `${OG_TEMPLATE_ACTION}\n</head>`));
  },
});

/**
 * `/.well-known/assetlinks.json` (PHASE_09 T9.7, DECISIONS #237): lets the Android app open our links and hide the
 * address bar. Written only when the fingerprints are set in `packages/shared/src/android.ts`.
 */
const androidLinks = (): Plugin => ({
  name: 'mc-android-links',
  apply: 'build',
  generateBundle() {
    const statement = assetLinks();
    if (statement === null) return;
    this.emitFile({ type: 'asset', fileName: ASSET_LINKS_FILE, source: `${JSON.stringify(statement, null, 2)}\n` });
  },
});

const PKG_NAME = '@mc/app';

/** Musalli PWA (apps/app). Dev: http://localhost:5173, `/api` proxied to api-public (01 §6). */
export default defineConfig(({ mode }) => {
  // Validate every VITE_* variable at build/dev start: only VITE_PUBLIC_* may exist (04 §11, CLAUDE.md §8).
  const clientEnv = parseClientEnv('app', loadEnv(mode, import.meta.dirname, 'VITE_'));
  // The production image refuses staging's or a test's values (PHASE_09 T9.6).
  assertProductionClient('app', clientEnv, process.env['MC_BUILD_ENV']);

  return {
    envPrefix: CLIENT_ENV_PREFIX,
    plugins: [
      tanstackRouter({ target: 'react', autoCodeSplitting: true }),
      react(),
      tailwindcss(),
      brandHtml(),
      ogShell(),
      // Catalogue strings → ICU ASTs, parser left out of the bundle (F14, DECISIONS #92).
      mcIcuPrecompile(),
      // 05 §10 (T8.6): a production build refuses legal texts still marked draft.
      mcLegalGate(),
      // 05 §10 (T8.6): /licenses.json from the production dependency tree.
      mcLicenses(PKG_NAME),
      // The privacy policy as a plain page, for the Google Play listing (T9.7).
      mcLegalPages(),
      androidLinks(),
      // Zod must be jitless before any schema is built, or its eval probe trips Trusted Types (04 §7).
      mcLocaleBoot({
        preloadFonts,
        before: [configureZodForCsp, markLargeText, askAgainForLostModules],
        start: {
          namespaces: ['common', 'errors'],
          modules: ['/packages/ui/src/motion/features.ts'],
          firstVisit: { module: '/features/onboarding/Onboarding.tsx', namespaces: ['onboarding'] },
        },
      }),
      ...mcPwa({ app: 'app' }),
    ],
    server: {
      port: 5173,
      strictPort: true,
      proxy: { '/api': { target: 'http://127.0.0.1:8787' } },
    },
    preview: { port: 4173, strictPort: true },
    build: {
      target: 'es2022',
      // Hidden source maps: generated for Sentry upload in CI, never referenced or served (T0.13).
      sourcemap: 'hidden',
      // No inline polyfill script → strict CSP without 'unsafe-inline' (04 §7, T0.5).
      modulePreload: { polyfill: false },
      // Few, well filled files instead of hundreds of tiny ones (T9.3).
      rolldownOptions: { output: { ...assetNames(), codeSplitting: { groups: CHUNK_GROUPS } } },
    },
  };
});
