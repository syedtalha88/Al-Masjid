import { expect, test } from '@mc/config/playwright';
import type { Locator, Page } from '@playwright/test';

// INP (01 §9 "≤ 200 ms") measured in the page with the Event Timing API, as browsers report it: per interaction the time
// from the tap or key until the next frame is on the screen. Chromium only.

interface Interaction {
  readonly ms: number;
  readonly type: string;
  readonly target: string;
  /** Waiting for the main thread, running the handlers, until the next frame shows (ms). */
  readonly parts: readonly [delay: number, handlers: number, frame: number];
}
type InpWindow = Window & { __mcInp?: Map<number, Interaction> };

/** Slows the CPU down and records every interaction, in every page `page` loads from now on. */
export async function recordInteractions(page: Page, cpuThrottle = 4): Promise<void> {
  await page.addInitScript(() => {
    const seen = new Map<number, Interaction>();
    (window as InpWindow).__mcInp = seen;
    // `durationThreshold` is missing in TypeScript's own types.
    const options: PerformanceObserverInit & { durationThreshold: number } = {
      type: 'event',
      durationThreshold: 16,
      buffered: true,
    };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        const id = entry.interactionId;
        if (id === 0 || entry.duration <= (seen.get(id)?.ms ?? 0)) continue;
        const target = entry.target instanceof Element ? entry.target.closest('button, a, input, [role]') : null;
        seen.set(id, {
          ms: entry.duration,
          type: entry.name,
          parts: [
            Math.round(entry.processingStart - entry.startTime),
            Math.round(entry.processingEnd - entry.processingStart),
            Math.round(entry.startTime + entry.duration - entry.processingEnd),
          ],
          target: (target?.getAttribute('aria-label') ?? target?.textContent ?? '').trim().slice(0, 40),
        });
      }
    }).observe(options);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle });
}

/** How long a finger rests on the glass in a normal tap (ms). */
const TOUCH_MS = 90;

/**
 * A tap as a person does it. Playwright's own `tap()` lifts the finger in the same moment: the pressed state is never
 * drawn, and the browser then counts the time until the next screen as the answer to the touch.
 */
export async function tapLikeAPerson(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click({ trial: true }); // visible, still and not covered
  const box = await target.boundingBox();
  if (!box) throw new Error('nothing to tap');
  const cdp = await page.context().newCDPSession(page);
  const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await page.waitForTimeout(TOUCH_MS);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Every interaction that took 16 ms or longer (the browser does not report shorter ones). */
export async function interactions(page: Page): Promise<Interaction[]> {
  await page.waitForTimeout(300); // the entries come after the frame
  return page.evaluate(() => [...((window as InpWindow).__mcInp?.values() ?? [])]);
}

/** 01 §9: INP ≤ 200 ms. */
const BUDGET_MS = 200;
/** A shared CI runner is slower than the PC this was measured on: over the budget is reported, over this it fails (#236). */
const LIMIT_MS = 300;

/** The slowest interaction counts: with fewer than 50 of them that is how INP is defined. `atLeast` proves the recorder works. */
export function expectQuick(all: readonly Interaction[], atLeast: number): void {
  const list = [...all]
    .sort((a, b) => b.ms - a.ms)
    .map(({ ms, type, target, parts }) => `${String(ms)} ms (${parts.join(' + ')}) ${type} "${target}"`)
    .join('\n');
  const slowest = Math.max(0, ...all.map(({ ms }) => ms));
  test.info().annotations.push({ type: slowest > BUDGET_MS ? 'INP over the budget' : 'INP', description: list });
  if (slowest > BUDGET_MS) process.stdout.write(`INP over ${String(BUDGET_MS)} ms:\n${list}\n`);
  expect(all.length, 'the recorder saw the taps').toBeGreaterThanOrEqual(atLeast);
  expect(slowest, list).toBeLessThanOrEqual(LIMIT_MS);
}
