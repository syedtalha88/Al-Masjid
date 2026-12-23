import type { Page } from '@playwright/test';

// Cumulative Layout Shift (01 §9 "≤ 0.05") as the browser reports it, from the very start of a page. Chromium only.

type ShiftWindow = Window & { __mcShifts?: number[] };

/** Collects every layout shift that no tap caused, in every page `page` loads from now on. */
export const recordShifts = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const shifts: number[] = [];
    (window as ShiftWindow).__mcShifts = shifts;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) shifts.push(entry.value);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

/** The sum of all shifts so far (at least as much as CLS, which counts the worst five seconds). */
export const totalShift = (page: Page): Promise<number> =>
  page.evaluate(() => ((window as ShiftWindow).__mcShifts ?? [Number.NaN]).reduce((sum, value) => sum + value, 0));
