import type { Page } from '@playwright/test';

// T9.4 part 2 — what "logical focus order, visible ring, no focus on hidden parts" means, measured in the page
// (DECISIONS #227). The walk uses the real Tab key; nothing is read from the source order alone.

/** One place where Tab stops. Coordinates are those of the unscrolled content, so scrolling does not matter. */
interface Stop {
  readonly name: string;
  readonly region: 'dialog' | 'header' | 'content' | 'nav' | 'other';
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly rtl: boolean;
  /** Position in the document: a dialog starts at the button it focused, Tab then goes round. */
  readonly place: number;
  /** What is wrong with the stop itself (hidden, no ring, covered). */
  readonly faults: readonly string[];
}

/** The regions in the order Tab must meet them. */
const REGIONS: readonly Stop['region'][] = ['dialog', 'header', 'other', 'content', 'nav'];

/** The focused element as a {@link Stop}; `null` when the page itself (nothing) has the focus. */
const currentStop = (page: Page): Promise<(Stop & { readonly seen: 'no' | 'before' | 'just now' }) | null> =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement) || element === document.body) return null;
    // `just now`: a date field keeps the focus for its day, month and year.
    const mark = element.getAttribute('data-e2e-stop');
    const seen = mark === null ? 'no' : mark === 'last' ? 'just now' : 'before';
    document.querySelector('[data-e2e-stop="last"]')?.setAttribute('data-e2e-stop', '');
    element.setAttribute('data-e2e-stop', 'last');
    const text = (element.getAttribute('aria-label') ?? element.textContent).trim().replace(/\s+/g, ' ');
    const label = element instanceof HTMLInputElement ? (element.labels?.[0]?.textContent ?? '') : '';
    const name = `${element.getAttribute('role') ?? element.tagName.toLowerCase()} "${(text || label).slice(0, 40)}"`;
    const faults: string[] = [];
    if (element.closest('[inert]')) faults.push('is in an inert part');
    if (element.closest('[aria-hidden="true"]')) faults.push('is hidden from screen readers');

    // The ring is on the control or, for a native radio or checkbox drawn by its tile, on a box around it.
    const ring = (node: Element) => {
      const style = getComputedStyle(node);
      return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2;
    };
    const around = [element.parentElement?.parentElement, element.parentElement, element.nextElementSibling, element];
    const ringed = around.find((node) => node && ring(node));
    // The masjid code: an invisible field over eight boxes; the box that takes the next letter has the thick green edge.
    const drawn = getComputedStyle(element).opacity !== '0';
    if (!ringed && drawn) faults.push('shows no focus ring');

    // Scrolled into view, and not under a bar or a sheet (WCAG 2.2 — 2.4.11).
    const box = (ringed ?? element).getBoundingClientRect();
    const spots = [0.2, 0.5, 0.8].flatMap((x) =>
      [0.2, 0.5, 0.8].map((y) => document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)),
    );
    const visible = spots.some((spot) => spot && ((ringed ?? element).contains(spot) || spot.contains(element)));
    if (!visible) faults.push('is covered or off the screen');

    let top = box.top;
    let left = box.left;
    for (let node = element.parentElement; node; node = node.parentElement) {
      top += node.scrollTop;
      left += node.scrollLeft;
    }
    const region = element.closest('dialog, [role="dialog"] [data-sheet]')
      ? 'dialog'
      : element.closest('nav')
        ? 'nav'
        : element.closest('header')
          ? 'header'
          : element.closest('[data-screen-scroll]')
            ? 'content'
            : 'other';
    return {
      name,
      region,
      top,
      bottom: top + box.height,
      left,
      right: left + box.width,
      rtl: getComputedStyle(element.parentElement ?? element).direction === 'rtl',
      place: [...document.querySelectorAll('*')].indexOf(element),
      faults,
      seen,
    };
  });

/** Only a guard against an endless loop: the list of Super Admins alone has a stop for each login earlier runs left. */
const MAX_STOPS = 1000;

/** Presses Tab until the focus leaves the page or comes back to a stop it has been to. */
async function tabStops(page: Page): Promise<Stop[]> {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll('[data-e2e-stop]')) element.removeAttribute('data-e2e-stop');
  });
  const stops: Stop[] = [];
  let stayed = 0;
  for (let presses = 0; presses < MAX_STOPS; presses += 1) {
    await page.keyboard.press('Tab');
    const stop = await currentStop(page);
    if (!stop || stop.seen === 'before') return stops;
    // Four presses on one control: the only one of a dialog.
    stayed = stop.seen === 'just now' ? stayed + 1 : 0;
    if (stayed > 3) return stops;
    if (stop.seen === 'no') stops.push(stop);
  }
  throw new Error(`Tab found no end after ${String(MAX_STOPS)} stops`);
}

/** Controls a person can see and use on the open screen (or in the open dialog) that Tab never reached. */
const missed = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    const controls = [
      ...(dialog ?? document).querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [role="spinbutton"]',
      ),
    ];
    return controls
      .filter((control) => {
        if (control.hasAttribute('data-e2e-stop') || control.matches(':disabled')) return false;
        if (control.closest('[inert], [aria-hidden="true"]') || !control.checkVisibility()) return false;
        // One stop per group, arrow keys inside it (radio buttons, chips, tabs, the days of a month).
        if (control.tabIndex < 0)
          return !control.matches('[role="radio"], [role="tab"], [data-date], input[type="file"]');
        return !(control instanceof HTMLInputElement && control.type === 'radio');
      })
      .map((control) => `${control.tagName.toLowerCase()} "${control.textContent.trim().slice(0, 40)}"`);
  });

/**
 * Walks the open screen (or dialog) with Tab and reports every stop that is hidden, has no visible ring or is covered,
 * every step that jumps back — up the screen, or against the reading direction on one line — and every control that Tab
 * does not reach.
 *
 * @returns one line per problem (empty = a logical order).
 */
export async function focusOrderProblems(page: Page): Promise<string[]> {
  const walked = await tabStops(page);
  const first = walked.findIndex((stop) => stop.place === Math.min(...walked.map(({ place }) => place)));
  const inDialog = walked[0]?.region === 'dialog';
  const stops = inDialog ? [...walked.slice(first), ...walked.slice(0, first)] : walked;
  const problems = stops.flatMap((stop) => stop.faults.map((fault) => `${stop.name} ${fault}`));
  if (stops.length === 0) problems.push('Tab reaches nothing');
  for (const [index, stop] of stops.entries()) {
    const before = stops[index - 1];
    if (!before) continue;
    if (before.region !== stop.region) {
      if (REGIONS.indexOf(stop.region) < REGIONS.indexOf(before.region))
        problems.push(`${stop.name} (${stop.region}) comes after ${before.name} (${before.region})`);
      continue;
    }
    const overlap = Math.min(stop.bottom, before.bottom) - Math.max(stop.top, before.top);
    const oneLine = overlap > Math.min(stop.bottom - stop.top, before.bottom - before.top) / 2;
    // Going up is fine into the next column (the next card of a carousel).
    const nextColumn = stop.rtl ? stop.right <= before.left : stop.left >= before.right;
    if (!oneLine && !nextColumn && stop.top < before.top)
      problems.push(`${stop.name} is above ${before.name}, but comes after it`);
    const back = stop.rtl ? stop.right - before.right : before.left - stop.left;
    if (oneLine && back > 4) problems.push(`${stop.name} comes after ${before.name}, against the reading direction`);
  }
  return [...problems, ...(await missed(page)).map((name) => `${name} is not reached by Tab`)];
}

/** What has the focus: `title` (the open screen's heading), `dialog`, `opener` (marked before), a name, or `nothing`. */
export const focusPlace = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return 'nothing';
    if (element.closest('[inert]')) return 'a hidden part';
    if (element.hasAttribute('data-e2e-opener')) return 'opener';
    if (element.closest('dialog')) return 'dialog';
    if (element.matches('section[data-screen]:not([inert]) [data-screen-title]')) return 'title';
    return `${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}"`;
  });
