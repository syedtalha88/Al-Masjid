import { useEffect } from 'react';

/** Paper sizes the admin app prints on. */
export type PaperSize = 'a4' | 'a5';

/**
 * The printed page size while a printable screen is open: one `@page` rule in a constructable stylesheet (allowed by the
 * CSP, which forbids inline <style>), replaced when the size changes and removed when the screen closes. A browser
 * without constructable stylesheets keeps its own page size.
 *
 * @param size - the paper, edge to edge (the sheet draws its own margins).
 */
export function usePrintPage(size: PaperSize): void {
  useEffect(() => {
    if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`@page { size: ${size === 'a4' ? 'A4' : 'A5'}; margin: 0; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
    };
  }, [size]);
}
