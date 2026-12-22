import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DECORATIVE, TEXT_PAIRS, UI_PARTS } from '../src/tokens/contrast.ts';
import { COLORS, type ColorToken } from '../src/tokens/tokens.ts';

// T9.4 (WCAG 2.2 AA 1.4.3 / 1.4.11): ratios computed from the tokens, for every pair in use — and the register of pairs
// is checked against the class names in both apps, so a new combination cannot be drawn without being measured.

type Rgb = readonly [number, number, number];

const rgb = (token: ColorToken): Rgb => {
  const hex = COLORS[token];
  const channel = (index: number) => Number.parseInt(hex.slice(index, index + 2), 16);
  return [channel(1), channel(3), channel(5)];
};
/** `mark` at `alpha` % over `background`. */
const over = (mark: Rgb, background: Rgb, alpha: number): Rgb => {
  const mix = (index: 0 | 1 | 2) => (mark[index] * alpha + background[index] * (100 - alpha)) / 100;
  return [mix(0), mix(1), mix(2)];
};
/** WCAG 2.x relative luminance. */
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((value) => {
    const share = value / 255;
    return share <= 0.040_45 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number]; // three channels in, three out
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('contrast of the colour tokens', () => {
  it('the formula gives the WCAG reference values', () => {
    expect(ratio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(ratio([119, 119, 119], [255, 255, 255])).toBeCloseTo(4.48, 2);
  });

  it.each(TEXT_PAIRS)('text: %s on %s ≥ 4.5:1', (text, background) => {
    expect(ratio(rgb(text), rgb(background))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(
    UI_PARTS.flatMap(({ part, mark, alpha = 100, on }) =>
      on.map((background) => ({ part, mark, alpha, background }) as const),
    ),
  )('$part: $mark ($alpha %) on $background ≥ 3:1', ({ mark, alpha, background }) => {
    const base = rgb(background);
    expect(ratio(over(rgb(mark), base, alpha), base)).toBeGreaterThanOrEqual(3);
  });
});

/** Pictures of screens in the masjid guide: miniatures nobody reads or taps (each has a text next to it). */
const PICTURES = /GuidePictures\.tsx$|HadithHeroArt\.tsx$|Illustrations\.tsx$/u;

interface Use {
  /** Everything before the utility: `data-[pressed]:`, `focus:` … */
  readonly state: string;
  readonly utility: string;
  readonly token: ColorToken;
  readonly alpha: string;
}
const names = Object.keys(COLORS)
  .sort((a, b) => b.length - a.length)
  .join('|');
const COLOR_CLASS = new RegExp(
  String.raw`(?<![\w-])((?:[a-z-]+(?:\[[^\]]*\])?:)*)(bg|text|fill|stroke|border|ring|outline|accent|caret|from|via|to)-(${names})(?:/(\d+))?(?![\w-])`,
  'gu',
);
const colorsIn = (text: string): Use[] =>
  [...text.matchAll(COLOR_CLASS)].map((match) => ({
    state: match[1] ?? '',
    utility: match[2] ?? '',
    token: match[3] as ColorToken, // the pattern lists the tokens
    alpha: match[4] ? `/${match[4]}` : '',
  }));

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const sources = globSync(['packages/ui/src/**/*.{ts,tsx}', 'apps/{app,admin}/src/**/*.{ts,tsx}'], { cwd: repo })
  .filter((file) => !/__tests__|\.test\.|tokens\.ts$|contrast\.ts$/u.test(file) && !PICTURES.test(file))
  .map((file) => ({ file, text: readFileSync(`${repo}/${file}`, 'utf8') }));

describe('the register covers what the apps draw', () => {
  const texts = new Set<string>(TEXT_PAIRS.map(([text]) => text));
  const marks = new Set(UI_PARTS.map(({ mark, alpha }) => `${mark}${alpha === undefined ? '' : `/${String(alpha)}`}`));
  const surfaces = new Set<string>([...TEXT_PAIRS.map(([, on]) => on), ...UI_PARTS.flatMap(({ on }) => on)]);

  it('reads the class names of both apps', () => {
    expect(sources.length).toBeGreaterThan(200);
  });

  it('every colour class is a measured text, part or background, or decorative with a reason', () => {
    const missing = new Set<string>();
    for (const { file, text } of sources) {
      for (const { utility, token, alpha } of colorsIn(text)) {
        const name = `${utility}-${token}${alpha}`;
        const known =
          name in DECORATIVE ||
          marks.has(`${token}${alpha}`) ||
          (utility === 'text' && texts.has(token)) ||
          ((utility === 'bg' || utility === 'fill') && alpha === '' && surfaces.has(token));
        if (!known) missing.add(`${name} (${file})`);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('every text colour written next to a background is a registered pair', () => {
    const pairs = new Set(TEXT_PAIRS.map((pair) => pair.join(' on ')));
    const parts = new Set(UI_PARTS.flatMap(({ mark, on }) => on.map((background) => `${mark} on ${background}`)));
    const missing = new Set<string>();
    for (const { file, text } of sources) {
      // One quoted string = classes that are on one element at the same time (template parts are conditional).
      for (const [, , classes = ''] of text.matchAll(/(['"])((?:(?!\1)[^\\\n`])*)\1/gu)) {
        const uses = colorsIn(classes).filter(({ state }) => !/disabled/u.test(state)); // 1.4.3 exempts those
        const backgrounds = uses.filter(({ utility, alpha }) => utility === 'bg' && alpha === '');
        for (const use of uses.filter(({ utility }) => utility === 'text')) {
          for (const background of backgrounds) {
            const pair = `${use.token} on ${background.token}`;
            // White on the shade over a photo depends on the photo: see DECORATIVE.
            if (background.token !== 'overlay' && !pairs.has(pair) && !parts.has(pair))
              missing.add(`${pair} (${file})`);
          }
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('no entry is left over: every decorative class is in use', () => {
    const used = new Set(
      globSync(['packages/ui/src/**/*.tsx', 'apps/{app,admin}/src/**/*.tsx'], { cwd: repo }).flatMap((file) =>
        colorsIn(readFileSync(`${repo}/${file}`, 'utf8')).map(
          ({ utility, token, alpha }) => `${utility}-${token}${alpha}`,
        ),
      ),
    );
    expect(Object.keys(DECORATIVE).filter((name) => !used.has(name))).toEqual([]);
  });
});
