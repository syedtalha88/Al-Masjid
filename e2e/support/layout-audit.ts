import type { Page } from '@playwright/test';

import { TEXT_PAIRS } from '../../packages/ui/src/tokens/contrast.ts';
import { COLORS } from '../../packages/ui/src/tokens/tokens.ts';

// T9.4 part 1 — what "no clipping, no overlap, no sideways scroll" means, measured in the page (DECISIONS #224).

const TOKEN_OF: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(COLORS).map(([token, value]) => [value.toUpperCase(), token]),
);

/**
 * Doubles the root font size before the app draws: every type size, line height, control height and spacing token is in
 * rem, so this is what a browser's font-size setting of 200 % does (and Android's font size once a page opts in with
 * `<meta name="text-scale">`). It is not page zoom, which also doubles everything set in px.
 */
export async function scaleText(page: Page, percent: number): Promise<void> {
  await page.addInitScript((value) => {
    const apply = () => {
      // The style object, not a <style> element: the page's CSP stays enforced.
      document.documentElement.style.fontSize = `${String(value)}%`;
    };
    if (document.documentElement as Element | null) apply();
    else
      new MutationObserver((_, observer) => {
        observer.disconnect();
        apply();
      }).observe(document, { childList: true });
  }, percent);
}

/**
 * Looks for text that cannot be read on the open screen (the top screen, open dialogs and the fixed bars):
 * - `sideways`: the page or a vertical scroller scrolls horizontally (`scroller-x` rows and carousels are meant to);
 * - `off-screen`: a line runs past the edge of the screen outside such a row;
 * - `clipped`: an ancestor that hides its overflow cuts a line;
 * - `truncated`: a line ends in "…" (or a line clamp drops lines);
 * - `spills`: a line runs out of its button or link;
 * - `overlap`: two lines of different elements are drawn over each other.
 *
 * Lines are measured by their font box, which is taller than the letters (Nastaliq most of all): a quarter is taken off
 * the top and bottom first.
 *
 * @returns one line per problem (empty = readable).
 */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const TOLERANCE = 2;
    // Drawn on purpose where nobody reads it: labels for screen readers, drawings (also the guide's
    // miniature screens), the pager's other pages.
    const SKIP = '.sr-only, svg, [data-carousel-clone], [data-guide-picture], [data-page][aria-hidden="true"]';
    const problems = new Set<string>();
    const viewport = document.documentElement.clientWidth;
    const screens = [...document.querySelectorAll<HTMLElement>('section[data-screen]:not([inert])')];
    const dialogs = [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"]')];
    const bars = [...document.querySelectorAll<HTMLElement>('nav')];
    const scopes = dialogs.length > 0 ? dialogs.slice(-1) : [screens.at(-1) ?? document.body, ...bars];

    const name = (element: Element) => {
      const hook = [...element.attributes].find((attribute) => attribute.name.startsWith('data-'));
      return `<${element.tagName.toLowerCase()}${hook ? ` ${hook.name}` : ''} class="${(element.getAttribute('class') ?? '').slice(0, 70)}">`;
    };
    const sideways = (element: HTMLElement) =>
      element.scrollWidth > element.clientWidth + TOLERANCE && !element.matches('[class*="scroller-x"]');
    if (sideways(document.documentElement)) problems.add('sideways: the page');

    interface Line {
      readonly left: number;
      readonly right: number;
      readonly top: number;
      readonly bottom: number;
      readonly text: string;
      readonly parent: Element;
      readonly layer: Element;
    }
    // Rows past the first screens (`content-visibility: auto`) have no real height until they are drawn.
    for (const element of document.querySelectorAll<HTMLElement>('[class*="content-visibility"]'))
      element.style.contentVisibility = 'visible';
    const lines: Line[] = [];
    for (const scope of scopes) {
      for (const element of [scope, ...scope.querySelectorAll<HTMLElement>('*')]) {
        if (element.closest(SKIP)) continue;
        const overflow = getComputedStyle(element).overflowX;
        if ((overflow === 'auto' || overflow === 'scroll') && sideways(element))
          problems.add(`sideways: ${name(element)}`);
      }
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        const text = (node.textContent ?? '').trim();
        if (!parent || text === '' || parent.closest(SKIP)) continue;
        if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width < 1 || rect.height < 1) continue;
          const inset = rect.height / 4;
          const line = {
            left: rect.left,
            right: rect.right,
            top: rect.top + inset,
            bottom: rect.bottom - inset,
          };
          const label = `"${text.slice(0, 40)}" in ${name(parent)}`;
          let [checkX, checkY] = [true, true];
          let cut = false;
          let layer: Element | undefined;
          let control: Element | undefined;
          for (let box: Element | null = parent; box; box = box.parentElement) {
            const style = getComputedStyle(box);
            const area = box.getBoundingClientRect();
            if (!control && box.matches('button, a, label, summary')) {
              control = box;
              if (
                checkX &&
                checkY &&
                style.display !== 'inline' &&
                (line.left < area.left - TOLERANCE ||
                  line.right > area.right + TOLERANCE ||
                  line.top < area.top - TOLERANCE ||
                  line.bottom > area.bottom + TOLERANCE)
              )
                problems.add(`spills: ${label}`);
            }
            const cutX = line.left < area.left - TOLERANCE || line.right > area.right + TOLERANCE;
            const cutY = line.top < area.top - TOLERANCE || line.bottom > area.bottom + TOLERANCE;
            if (checkX && style.overflowX !== 'visible') {
              if (style.overflowX === 'auto' || style.overflowX === 'scroll')
                checkX = !box.matches('[class*="scroller-x"]');
              else if (cutX) {
                problems.add(`${style.textOverflow === 'ellipsis' ? 'truncated' : 'clipped'}: ${label}`);
                checkX = false;
                cut = true;
              }
            }
            if (checkY && style.overflowY !== 'visible') {
              if (style.overflowY === 'auto' || style.overflowY === 'scroll') checkY = false;
              else if (cutY) {
                problems.add(`${style.webkitLineClamp === 'none' ? 'clipped' : 'truncated'}: ${label}`);
                checkY = false;
                cut = true;
              }
            }
            if (
              !layer &&
              (style.position === 'fixed' ||
                style.position === 'sticky' ||
                style.overflowY === 'auto' ||
                style.overflowY === 'scroll')
            )
              layer = box;
          }
          if (checkX && (line.left < -TOLERANCE || line.right > viewport + TOLERANCE))
            problems.add(`off-screen: ${label}`);
          if (!cut) lines.push({ ...line, text, parent, layer: layer ?? scope });
        }
      }
    }
    lines.forEach((a, index) => {
      for (const b of lines.slice(index + 1)) {
        if (a.parent === b.parent || a.layer !== b.layer) continue;
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (width > TOLERANCE && height > TOLERANCE)
          problems.add(`overlap: "${a.text.slice(0, 40)}" and "${b.text.slice(0, 40)}" in ${name(b.parent)}`);
      }
    });
    return [...problems];
  });
}

/**
 * Text drawn in a colour pair nobody has measured: the text colour on the first opaque background behind it must be in
 * the contrast register (`packages/ui/src/tokens/contrast.ts`). Left out: text over a photo, a gradient or a
 * translucent layer (axe and the screenshots cover those) and disabled controls (exempt in WCAG 1.4.3).
 *
 * @returns one line per unregistered pair (empty = every pair on the screen is measured).
 */
export async function unmeasuredColors(page: Page): Promise<string[]> {
  const pairs = TEXT_PAIRS.map(([text, background]) => `${COLORS[text]} on ${COLORS[background]}`);
  const found = await page.evaluate((registered) => {
    const probe = document.createElement('canvas').getContext('2d');
    const hex = (value: string) => {
      if (!probe) return value;
      probe.fillStyle = value;
      return probe.fillStyle.toUpperCase();
    };
    const known = new Set(registered);
    const unknown = new Map<string, string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      const sample = (node.textContent ?? '').trim();
      if (!parent || sample === '') continue;
      if (parent.closest('script, style, svg, .sr-only, [inert], :disabled, [aria-disabled="true"]')) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      for (let box: Element | null = parent; box; box = box.parentElement) {
        const { backgroundColor, backgroundImage } = getComputedStyle(box);
        if (backgroundImage !== 'none') break;
        if (backgroundColor === 'rgba(0, 0, 0, 0)') continue;
        const background = hex(backgroundColor);
        if (!background.startsWith('#')) break;
        const pair = `${hex(getComputedStyle(parent).color)} on ${background}`;
        if (!known.has(pair)) unknown.set(pair, sample.slice(0, 40));
        break;
      }
    }
    return [...unknown];
  }, pairs);
  return found.map(([pair, sample]) => {
    const tokens = pair.split(' on ').map((color) => TOKEN_OF[color] ?? color);
    return `unmeasured colours: ${tokens.join(' on ')} ("${sample}")`;
  });
}
