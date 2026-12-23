import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { type BrowserContext, type CDPSession, expect, type Locator, type Page, test as base } from '@playwright/test';

import { type AnalyzeOptions, analyzeTrace, judgeSmooth, parseTrace, type TraceReport } from './trace.ts';

// `@mc/config/playwright` — the e2e base every spec imports instead of `@playwright/test` (10 §1, PHASE_00
// T0.12): a CSP-violation guard on every test, an axe check, the app locale as a test option, per-locale
// screenshots and a Chromium perf trace (08 §8).

/** The four UI locales (09 §1). Mirrors `@mc/i18n`, which this tooling package must not depend on. */
export const APP_LOCALES = ['en', 'hi', 'ur', 'te'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

/** localStorage key the apps' `/boot.js` reads before first paint (DECISIONS #38). */
const LOCALE_STORAGE_KEY = 'mc.locale';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Console messages browsers print for CSP / Trusted Types violations. */
const CSP_CONSOLE =
  /content security policy|refused to (load|execute|apply|connect|frame|evaluate|create)|trusted type/i;

/**
 * CSP reports caused by Playwright's own screenshot stylesheet: inline style blocked. WebKit always reports it;
 * Chromium (Playwright 1.63) logs "Applying inline style violates …" when the screenshot uses the `style` option.
 */
const SCREENSHOT_STYLE =
  /^style-src(?:-elem|-attr)? blocked (?:inline|\(inline\))|^console: (?:Refused to apply .*style|Applying inline style violates)/i;

/** Trace categories holding every event `analyzeTrace` reads (checked against a real trace). */
const TRACE_CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'v8.execute',
  // Diagnosis only (`MC_PERF_STACKS=1`): JS stacks on Layout / style events — which code forced a layout. Off by
  // default: capturing stacks costs time inside the measured frames.
  ...(process.env['MC_PERF_STACKS'] ? ['disabled-by-default-devtools.timeline.stack'] : []),
];

export interface AxeOptions {
  /** Limit the scan to this selector. */
  readonly include?: string;
  readonly exclude?: readonly string[];
  /** Rule ids to skip — each needs a reason at the call site. */
  readonly disableRules?: readonly string[];
}

export interface ScreenshotOptions {
  /** Element to capture (default: the full page). */
  readonly target?: Locator;
  /** CSS selector hidden during the capture (e.g. the fixed tab bar over a section). */
  readonly hide?: string;
}

export interface PerfTrace {
  /** Throttles the CPU (default 4× — 08 §8) and starts a Chromium trace. Chromium only. */
  start(options?: { readonly cpuThrottle?: number }): Promise<void>;
  /** Stops tracing and throttling, attaches the raw trace to the report and returns its analysis. */
  stop(options?: AnalyzeOptions): Promise<TraceReport>;
}

export interface McFixtures {
  /** UI language for the test (`test.use({ appLocale: 'ur' })`); unset = the app's own detection. */
  appLocale: AppLocale | undefined;
  /**
   * The musalli app's device store before the page loads (T2.4): `onboarded` (default — specs of the app shell skip
   * onboarding) or `fresh` (first launch: onboarding). The seeded device has accepted no privacy version, so it never
   * registers (no API traffic).
   */
  appDevice: 'onboarded' | 'fresh';
  /** The onboarded device's Brother/Sister choice (default `brothers`; T3.16 Ilm contacts). */
  appAudience: 'brothers' | 'sisters';
  /** CSP violations seen so far; the test fails at teardown unless this is empty (T0.5, 04 §7). */
  cspViolations: string[];
  /** Fails with a readable list when axe (WCAG 2.1 AA) finds any violation. Waits for motion to settle first. */
  expectAxeClean: (options?: AxeOptions) => Promise<void>;
  /** Saves `<project outputDir>/screens/<project>/<locale>/<name>.png` and attaches it; returns the path. */
  capture: (name: string, options?: ScreenshotOptions) => Promise<string>;
  perfTrace: PerfTrace;
}

/**
 * Waits until nothing moves: the navigator/sheet driver marks moving layers with `data-animating`, and CSS transitions
 * (a sliding thumb, a colour crossfade) are asked for directly. A rolling digit (`DigitRoll`: a countdown's minute, a
 * date) has the old and the new character in one slot until it is done. Endless animations (skeletons, pulses) do not count.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      document.querySelector('[data-animating], [data-digits] > * > :nth-child(2)') === null &&
      !document
        .getAnimations()
        .some((animation) => animation instanceof CSSTransition && animation.playState === 'running'),
  );
}

/**
 * axe (WCAG 2.1 AA) on any page — e.g. a second browser context in a test — after motion has settled.
 *
 * @returns one readable line per violation (empty = clean).
 */
export async function axeViolations(page: Page, { include, exclude = [], disableRules = [] }: AxeOptions = {}) {
  await settle(page); // a mid-fade frame is not the real contrast
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (include !== undefined) builder = builder.include(include);
  for (const selector of exclude) builder = builder.exclude(selector);
  if (disableRules.length > 0) builder = builder.disableRules([...disableRules]);
  const { violations } = await builder.analyze();
  return violations.map(
    (violation) =>
      `${violation.impact ?? '?'}: ${violation.id} — ${violation.help} (${violation.nodes
        .slice(0, 3)
        .map((node) => node.target.join(' '))
        .join(' | ')})`,
  );
}

/**
 * Seeds an onboarded musalli device (IndexedDB `mc-device` / `kv` / `device`, apps/app/src/lib/device) in every page of
 * `context` — what the `appDevice: 'onboarded'` fixture does for the test's own context. Use it for extra phones made
 * with `browser.newContext()`. The seeding transaction is created before the app's own read (its open request is first),
 * so the app always sees the seeded document; an existing document is kept.
 */
export async function seedOnboardedDevice(
  context: BrowserContext,
  locale = 'en',
  audiencePref: 'brothers' | 'sisters' = 'brothers',
): Promise<void> {
  await context.addInitScript(
    ([seedLocale, seedAudience]: readonly [string, string]) => {
      try {
        const open = indexedDB.open('mc-device');
        open.onupgradeneeded = () => {
          open.result.createObjectStore('kv');
        };
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('kv')) return;
          const store = db.transaction('kv', 'readwrite').objectStore('kv');
          const existing = store.get('device');
          existing.onsuccess = () => {
            if (existing.result !== undefined) return;
            store.put(
              {
                version: 1,
                locale: seedLocale,
                audiencePref: seedAudience,
                onboardedAt: '2026-01-01T00:00:00.000Z',
                // Accepted now: the yearly privacy reminder (T8.6) never interrupts an unrelated spec.
                privacyAcceptedAt: new Date().toISOString(),
                // Every release's notes seen: the "What's new" sheet (T9.8) never opens over an unrelated spec.
                whatsNewSeen: 9999,
                registrationPending: false,
                follows: [],
                saved: [],
                ameens: [],
                pendingAmeens: [],
                settings: { vibration: true, arabicScale: 1, transliteration: true },
              },
              'device',
            );
          };
        };
      } catch {
        // Opaque origins (about:blank) have no IndexedDB.
      }
    },
    [locale, audiencePref] as const,
  );
}

export const test = base.extend<McFixtures>({
  appLocale: [undefined, { option: true }],
  appDevice: ['onboarded', { option: true }],
  appAudience: ['brothers', { option: true }],

  context: async ({ context, appLocale, appDevice, appAudience }, use) => {
    if (appDevice === 'onboarded') await seedOnboardedDevice(context, appLocale ?? 'en', appAudience);
    if (appLocale !== undefined) {
      // Only when nothing is stored yet, so a test that switches language keeps its choice across reloads.
      await context.addInitScript(
        ([key, value]) => {
          try {
            if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
          } catch {
            // Opaque origins (about:blank) have no storage.
          }
        },
        [LOCALE_STORAGE_KEY, appLocale] as const,
      );
    }
    await use(context);
  },

  cspViolations: [
    async ({ context }, use) => {
      const violations: string[] = [];
      await context.exposeBinding('__mcReportCsp', (_source, text: unknown) => {
        violations.push(String(text));
      });
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          // Binding installed by exposeBinding above (test-only global).
          const report = (window as unknown as { __mcReportCsp?: (text: string) => void }).__mcReportCsp;
          report?.(
            `${event.effectiveDirective} blocked ${event.blockedURI || '(inline)'} at ${event.sourceFile || '?'}:${String(event.lineNumber)}`,
          );
        });
      });
      context.on('console', (message) => {
        if (message.type() === 'error' && CSP_CONSOLE.test(message.text()))
          violations.push(`console: ${message.text()}`);
      });
      await use(violations);
      expect(violations, 'CSP violations (04 §7)').toEqual([]);
    },
    { auto: true },
  ],

  expectAxeClean: async ({ page }, use) => {
    await use(async (options = {}) => {
      expect(await axeViolations(page, options), 'axe violations (WCAG 2.1 AA)').toEqual([]);
    });
  },

  capture: async ({ page, cspViolations }, use, testInfo) => {
    await use(async (name, { target, hide } = {}) => {
      await settle(page);
      const lang = await page.evaluate(() => document.documentElement.lang);
      const locale = lang === '' ? 'en' : lang;
      const path = join(testInfo.project.outputDir, 'screens', testInfo.project.name, locale, `${name}.png`);
      const options = {
        path,
        animations: 'disabled' as const,
        ...(hide === undefined ? {} : { style: `${hide} { visibility: hidden !important; }` }),
      };
      const before = cspViolations.length;
      if (target === undefined) await page.screenshot({ ...options, fullPage: true });
      else await target.screenshot(options);
      // Playwright injects a <style> element while screenshotting (caret, animations, `style`); the page CSP
      // reports it (WebKit always, Chromium for `style`). Drop exactly those reports — everything else still fails.
      // WebKit delivers its console report asynchronously — under CI load well after 50 ms, which leaked into the
      // test as a "violation". Wait until no new report arrived for 150 ms (at most 1.5 s).
      let seen = -1;
      for (let waited = 0; waited < 1500 && seen !== cspViolations.length; waited += 150) {
        seen = cspViolations.length;
        await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
      }
      const during = cspViolations.splice(before);
      cspViolations.push(...during.filter((violation) => !SCREENSHOT_STYLE.test(violation)));
      await testInfo.attach(`${locale}/${name}`, { path, contentType: 'image/png' });
      return path;
    });
  },

  perfTrace: async ({ page, browser, browserName }, use, testInfo) => {
    let cdp: CDPSession | undefined;
    const state = { tracing: false, count: 0 };
    await use({
      async start({ cpuThrottle = Number(process.env['MC_PERF_CPU'] ?? 4) } = {}) {
        if (browserName !== 'chromium') throw new Error('perfTrace needs Chromium (the `perf` project)');
        cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle });
        await browser.startTracing(page, { categories: TRACE_CATEGORIES });
        state.tracing = true;
      },
      async stop(options) {
        const buffer = await browser.stopTracing();
        state.tracing = false;
        await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        state.count += 1;
        const path = testInfo.outputPath(`chromium-trace-${String(state.count)}.json`);
        await writeFile(path, buffer);
        await testInfo.attach('chromium-trace', { path, contentType: 'application/json' });
        return analyzeTrace(parseTrace(buffer.toString('utf8')), options);
      },
    });
    if (state.tracing) await browser.stopTracing();
  },
});

export interface SmoothOptions {
  /** 08 §8: dropped frames < 5 %. */
  readonly maxDroppedRatio?: number;
}

/**
 * 08 §8 assertions: no long task (threshold chosen in `perfTrace.stop`) and visible dropped frames under the limit in
 * most of up to five runs ({@link judgeSmooth}), and no layout forced inside animation frames in any. The numbers of
 * every run are printed, also of a passed test, so that a creeping slowdown can be seen before it fails.
 *
 * @param measure - one complete run: load the page, warm up, trace, return the report.
 */
export async function expectSmooth(
  measure: () => Promise<TraceReport>,
  { maxDroppedRatio = 0.05 }: SmoothOptions = {},
): Promise<void> {
  const info = base.info();
  info.setTimeout(180_000);
  const { smooth, summary, forcedLayouts } = await judgeSmooth(measure, maxDroppedRatio);
  info.annotations.push({ type: 'motion', description: summary });
  process.stdout.write(`${info.title}\n${summary}\n`);
  expect(smooth, `most runs were not smooth:\n${summary}`).toBe(true);
  expect(forcedLayouts, 'layouts forced inside requestAnimationFrame callbacks').toEqual([]);
}

export { expect };
