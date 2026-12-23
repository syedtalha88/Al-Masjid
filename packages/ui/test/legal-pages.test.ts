import { describe, expect, it } from 'vitest';

import { legalPageFile, legalPageHtml, PRECACHE } from '../src/vite/pwa.ts';

// PHASE_09 T9.7 (DECISIONS #237): the privacy policy as plain pages, for Google Play and for people without the app.

describe('legal pages', () => {
  it.each([
    ['en', 'ltr', 'legal/privacy.html'],
    ['hi', 'ltr', 'legal/privacy-hi.html'],
    ['ur', 'rtl', 'legal/privacy-ur.html'],
    ['te', 'ltr', 'legal/privacy-te.html'],
  ] as const)('%s: own language and direction, the whole text, links to the others, no script', (locale, dir, file) => {
    expect(legalPageFile(locale)).toBe(file);
    const html = legalPageHtml(locale, 'assets/index-abc.css');
    expect(html).toContain(`<html lang="${locale}" dir="${dir}">`);
    expect(html).toContain('<link rel="stylesheet" href="/assets/index-abc.css" />');
    expect(html.match(/<li>/g)?.length).toBeGreaterThan(10);
    expect(html.match(/hreflang=/g)).toHaveLength(3);
    expect(html).not.toContain(`href="/${file}"`);
    // Strict CSP (04 §7): nothing inline.
    expect(html).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/);
  });

  it('shows the draft marks while the text is a draft', () => {
    expect(legalPageHtml('en', undefined)).toContain('DRAFT — requires legal review');
  });

  it('is not downloaded with the app', () => {
    expect(PRECACHE.globIgnores).toContain('legal/**');
  });
});
