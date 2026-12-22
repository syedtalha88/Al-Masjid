// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { markLargeText } from '../src/large-text.ts';

// T9.4: which screens count as "large text". The layouts themselves are measured in e2e/a11y/text-scaling.spec.ts.

const root = document.documentElement;
const screenOf = (width: number, rootPx: number) => {
  vi.stubGlobal('innerWidth', width);
  root.style.fontSize = `${String(rootPx)}px`;
};

afterEach(() => {
  vi.unstubAllGlobals();
  root.removeAttribute('style');
  root.removeAttribute('data-large-text');
});

describe('markLargeText', () => {
  it.each([
    [412, 16, false],
    [320, 16, false], // the narrowest phone at normal size
    [412, 20, false], // text at 125 %: still as much room as a 330 px phone
    [412, 21, true], // text at 131 %
    [412, 32, true], // text at 200 %
    [320, 32, true],
    [206, 16, true], // a 412 px phone zoomed to 200 %
    [1280, 32, false], // a desktop browser at 200 % has room for the normal layout
  ])('%d px wide, root font %d px → %s', (width, rootPx, large) => {
    screenOf(width, rootPx);
    markLargeText();
    expect(root.hasAttribute('data-large-text')).toBe(large);
  });

  it('measures again after parsing (viewport tag) and when the screen changes size', () => {
    screenOf(980, 32);
    markLargeText();
    expect(root.hasAttribute('data-large-text')).toBe(false);
    screenOf(412, 32);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(root.hasAttribute('data-large-text')).toBe(true);
    screenOf(915, 32);
    window.dispatchEvent(new Event('resize'));
    expect(root.hasAttribute('data-large-text')).toBe(false);
  });
});
