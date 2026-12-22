import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { BRAND } from '@mc/shared/brand';
import { describe, expect, it } from 'vitest';

import { GENERATED } from '../scripts/generate.ts';
import { COLORS } from '../src/tokens/tokens.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('generated CSS', () => {
  it.each(Object.entries(GENERATED))('%s is up to date (run `pnpm --filter @mc/ui generate`)', (file, build) => {
    const committed = readFileSync(`${root}${file}`, 'utf8').replace(/\r\n/g, '\n');
    expect(committed).toBe(build());
  });

  it('removes the default Tailwind palette so raw colors cannot be used', () => {
    const tokens = GENERATED['tokens.css']();
    for (const namespace of ['color', 'font', 'text', 'radius', 'shadow', 'ease', 'animate']) {
      expect(tokens).toContain(`--${namespace}-*: initial;`);
    }
  });
});

describe('color tokens (06 §2, PROGRESS F8)', () => {
  it('every token is a #RRGGBB hex value except the translucent overlay', () => {
    for (const [name, value] of Object.entries(COLORS)) {
      if (name === 'overlay') continue;
      expect(value, name).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it('brand.ts colors (manifest, theme-color, brand mark) equal the tokens', () => {
    expect(BRAND.colors.background).toBe(COLORS.bg);
    expect(BRAND.colors.theme).toBe(COLORS.bg);
    expect(BRAND.colors.primary).toBe(COLORS['primary-700']);
    expect(BRAND.colors.onPrimary).toBe(COLORS['on-primary']);
  });
});
