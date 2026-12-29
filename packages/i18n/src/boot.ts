import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, LOCALES, RTL_LOCALES } from './locales.ts';

/** A `<link>` element as far as the boot script uses it. */
export interface BootLink {
  rel: string;
  as: string;
  type: string;
  crossOrigin: string | null;
  href: string;
}

/** Minimal environment the boot function touches (injectable for tests). */
export interface BootEnvironment {
  readonly localStorage: { getItem(key: string): string | null } | undefined;
  readonly navigator:
    | {
        readonly languages?: readonly string[] | undefined;
        readonly serviceWorker?: { readonly controller: unknown } | undefined;
      }
    | undefined;
  readonly document: {
    readonly documentElement: { lang: string; dir: string };
    readonly head?: { appendChild(node: BootLink): unknown } | null;
    createElement?(tag: 'link'): BootLink;
  };
}

/** Font files to preload per locale: locale → absolute URLs (built by the Vite plugin from hashed assets). */
export type FontPreloads = Readonly<Record<string, readonly string[]>>;

/** Module files to load next to the main code: locale (or `*` for every locale) → absolute URLs. */
export interface ModulePreloads {
  /** On every start: the language files. */
  readonly always: Readonly<Record<string, readonly string[]>>;
  /** Only while no service worker controls the page (a first visit): the files of the first screen. */
  readonly firstVisit: Readonly<Record<string, readonly string[]>>;
}

/**
 * Sets `<html lang dir>` before the first paint (09 §5), preloads the active locale's UI fonts (09 §6) and the modules
 * the start needs (F42): without that the language files are asked for only when the main code runs, and the first
 * screen only after them.
 * Runs as a classic, render-blocking external script (`/boot.js`) because the CSP forbids inline scripts
 * (04 §7, PROGRESS F7). Must stay self-contained — it is serialized with `Function.prototype.toString` — and
 * never throw (storage can be blocked).
 *
 * Order: stored choice (`mc.locale`) → browser languages → default.
 */
export function bootDocumentLocale(
  env: BootEnvironment,
  storageKey: string,
  supported: readonly string[],
  rtl: readonly string[],
  fallback: string,
  preloads?: FontPreloads,
  modules?: ModulePreloads,
): string {
  let locale = fallback;
  try {
    const stored = env.localStorage?.getItem(storageKey);
    if (stored !== null && stored !== undefined && supported.includes(stored)) {
      locale = stored;
    } else {
      for (const tag of env.navigator?.languages ?? []) {
        const primary = tag.toLowerCase().split(/[-_]/)[0] ?? '';
        if (supported.includes(primary)) {
          locale = primary;
          break;
        }
      }
    }
  } catch {
    locale = fallback;
  }
  env.document.documentElement.lang = locale;
  env.document.documentElement.dir = rtl.includes(locale) ? 'rtl' : 'ltr';
  try {
    const head = env.document.head;
    for (const href of preloads?.[locale] ?? []) {
      if (!head || !env.document.createElement) break;
      const link = env.document.createElement('link');
      link.rel = 'preload';
      link.as = 'font';
      link.type = 'font/woff2';
      // Fonts are always fetched in CORS mode; a preload without it would be fetched twice.
      link.crossOrigin = 'anonymous';
      link.href = href;
      head.appendChild(link);
    }
    const firstVisit = !env.navigator?.serviceWorker?.controller;
    for (const files of firstVisit ? [modules?.always, modules?.firstVisit] : [modules?.always]) {
      for (const href of [...(files?.[locale] ?? []), ...(files?.['*'] ?? [])]) {
        if (!head || !env.document.createElement) break;
        const link = env.document.createElement('link');
        link.rel = 'modulepreload';
        link.crossOrigin = 'anonymous';
        link.href = href;
        head.appendChild(link);
      }
    }
  } catch {
    // Preloading is an optimization only.
  }
  return locale;
}

/**
 * The `/boot.js` source served by both apps (see vite-plugin.ts).
 *
 * @param preloads - locale → font URLs to preload; empty in dev (unhashed sources are not worth it).
 * @param before - self-contained functions (no imports, no closures — serialized with `toString`) that must run
 *   before any app module, e.g. `configureZodForCsp` from `@mc/shared/browser`; each runs in its own try/catch.
 * @param modules - module files to load next to the main code.
 */
export function bootScript(
  preloads: FontPreloads = {},
  before: readonly (() => void)[] = [],
  modules?: ModulePreloads,
): string {
  const args = [LOCALE_STORAGE_KEY, LOCALES, RTL_LOCALES, DEFAULT_LOCALE, preloads, ...(modules ? [modules] : [])].map(
    (value) => JSON.stringify(value),
  );
  const prelude = before.map((fn) => `try { (${fn.toString()})(); } catch {}\n`).join('');
  return `${prelude}(${bootDocumentLocale.toString()})(window, ${args.join(', ')});\n`;
}

/** Boot script without preloads (dev server). */
export const BOOT_SCRIPT = bootScript();
