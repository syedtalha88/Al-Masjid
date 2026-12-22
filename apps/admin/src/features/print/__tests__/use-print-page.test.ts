// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { usePrintPage } from '../hooks/use-print-page.ts';

// jsdom has no constructable stylesheets: a stand-in that keeps the text it was given.
class FakeSheet {
  text = '';
  replaceSync(text: string) {
    this.text = text;
  }
}
const adopted = () => (document.adoptedStyleSheets as unknown as FakeSheet[]).map((sheet) => sheet.text);

describe('usePrintPage', () => {
  beforeEach(() => {
    vi.stubGlobal('CSSStyleSheet', FakeSheet);
    Object.defineProperty(document, 'adoptedStyleSheets', { value: [], writable: true, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'adoptedStyleSheets');
  });

  it('adopts one edge-to-edge page rule, replaces it with the size and removes it with the screen', () => {
    const other = new FakeSheet();
    other.text = 'other';
    document.adoptedStyleSheets = [other as unknown as CSSStyleSheet];
    const view = renderHook(
      ({ size }) => {
        usePrintPage(size);
      },
      { initialProps: { size: 'a4' as 'a4' | 'a5' } },
    );
    expect(adopted()).toEqual(['other', '@page { size: A4; margin: 0; }']);
    view.rerender({ size: 'a5' });
    expect(adopted()).toEqual(['other', '@page { size: A5; margin: 0; }']);
    view.unmount();
    expect(adopted()).toEqual(['other']);
  });

  it('does nothing in a browser without constructable stylesheets', () => {
    vi.stubGlobal('CSSStyleSheet', undefined);
    const view = renderHook(() => {
      usePrintPage('a4');
    });
    expect(adopted()).toEqual([]);
    view.unmount();
  });
});
