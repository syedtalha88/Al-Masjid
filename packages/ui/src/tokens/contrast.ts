import type { ColorToken } from './tokens.ts';

// The contrast register (T9.4, WCAG 2.2 AA; DECISIONS #225): every colour pair the two apps draw. `test/contrast.test.ts`
// computes each ratio from the tokens and fails when a component uses a colour that is not registered here; the
// large-text walk (`e2e/a11y`) does the same with the pairs that are really on the screens. Tests only — not in a bundle.

type Pair = readonly [foreground: ColorToken, background: ColorToken];

const on = (backgrounds: readonly ColorToken[], ...foregrounds: ColorToken[]): Pair[] =>
  backgrounds.flatMap((background) => foregrounds.map((foreground): Pair => [foreground, background]));

/** Text (any size) and the background it stands on: ≥ 4.5:1 (1.4.3). Larger text is not given the lower limit. */
export const TEXT_PAIRS: readonly Pair[] = [
  ...on(['bg', 'surface', 'surface-muted'], 'text', 'text-secondary', 'text-tertiary', 'primary-700', 'primary-800'),
  ...on(['bg', 'surface', 'mint-50'], 'primary-900'),
  ...on(['mint-50'], 'text', 'text-secondary', 'text-tertiary', 'primary-700', 'primary-800'),
  ...on(['mint-100'], 'text', 'text-secondary', 'primary-700', 'primary-800'),
  ...on(['mint-200'], 'primary-800', 'primary-900'), // pressed secondary button; selected text
  ...on(['border'], 'text-secondary'), // pressed chip
  ...on(['primary-700', 'primary-800', 'primary-900', 'danger', 'text'], 'on-primary'),
  ...on(['bg', 'surface', 'danger-bg'], 'danger'),
  ...on(['danger-bg', 'sun-bg', 'info-bg'], 'text', 'text-secondary'),
  ...on(['text-secondary'], 'mint-100'), // pressed toast action
  ...on(['text'], 'surface', 'mint-100'), // toast
  ...on(['rose-bg'], 'rose'),
  ...on(['info-bg'], 'info'),
  ...on(['slate-bg', 'surface'], 'slate'),
  ...on(['purple-bg', 'surface'], 'purple'),
  ...on(['heart-bg', 'surface'], 'heart'),
  ...on(['sun-bg', 'surface'], 'facilities'),
];

/** One part of the interface that carries meaning: `mark` (optionally translucent) against what it stands on. */
export interface UiPart {
  readonly part: string;
  readonly mark: ColorToken;
  /** Opacity in % when the mark is drawn translucent. */
  readonly alpha?: number;
  readonly on: readonly ColorToken[];
}

/** Icons without words, edges of fields, states, focus and chart marks: ≥ 3:1 (1.4.11). */
export const UI_PARTS: readonly UiPart[] = [
  { part: 'edge of a text field, picker or code box', mark: 'control-border', on: ['surface', 'bg'] },
  { part: 'edge of an unchecked radio tile', mark: 'control-border', on: ['surface', 'bg'] },
  { part: 'edge of a field in error', mark: 'danger', on: ['surface', 'bg'] },
  { part: 'edge of the field being typed in', mark: 'primary-600', on: ['surface', 'bg'] },
  { part: 'edge of a chosen tile', mark: 'primary-700', on: ['surface', 'bg', 'mint-50'] },
  { part: 'unchecked checkbox or radio', mark: 'text-tertiary', on: ['surface', 'bg'] },
  { part: 'toggle: on', mark: 'primary-700', on: ['surface', 'bg'] },
  { part: 'toggle: off', mark: 'text-tertiary', alpha: 80, on: ['surface', 'bg'] },
  { part: 'keyboard focus', mark: 'focus', on: ['surface', 'bg', 'surface-muted', 'mint-50', 'mint-100', 'mint-200'] },
  { part: 'keyboard focus on a dark layer', mark: 'mint-100', on: ['text', 'primary-900'] },
  { part: 'progress bar', mark: 'primary-500', on: ['mint-100', 'surface'] },
  { part: 'chanda and statistics bars, their outline', mark: 'primary-500', on: ['surface', 'bg'] },
  { part: 'chart: a week not entered yet', mark: 'control-border', on: ['surface', 'bg'] },
  { part: 'icon of a success toast', mark: 'primary-500', on: ['text'] },
  { part: 'sent tick', mark: 'primary-500', on: ['surface', 'bg'] },
  { part: 'next prayer', mark: 'primary-600', on: ['surface', 'bg', 'mint-50'] },
  { part: 'voice note: played part and slider', mark: 'primary-700', on: ['surface', 'surface-muted', 'mint-50'] },
  { part: 'current step or page dot', mark: 'primary-700', on: ['surface', 'bg'] },
  { part: 'compass: needle and marks', mark: 'primary-700', on: ['surface', 'bg'] },
  { part: 'compass: marks', mark: 'text-secondary', on: ['surface', 'bg'] },
  { part: 'compass: facing the qibla', mark: 'primary-500', on: ['surface', 'bg'] },
  { part: 'compass: north', mark: 'danger', on: ['surface', 'bg'] },
  { part: 'scanner frame', mark: 'on-primary', on: ['primary-900'] },
  { part: 'scanner frame: code found', mark: 'primary-500', on: ['primary-900'] },
  { part: 'printed poster and QR code', mark: 'text', on: ['surface'] },
];

/** Colours that carry no meaning by themselves, by class, with the reason they are outside 1.4.11. */
export const DECORATIVE: Readonly<Record<string, string>> = {
  'border-border': 'hairline between rows or around a card: spacing and headings already separate them',
  'bg-border': 'sheet grabber (the sheet has a close button), pager dots that are not current, unplayed voice bars',
  'stroke-border': 'grid line of a chart or ring of the compass; the values are written next to it',
  'bg-mint-200': 'fill of a bar that has an outline; pressed state; step dots (the step is written as text)',
  'bg-mint-200/80': 'moving scan line: the frame and the hint say what to do',
  'text-sun': 'sun and moon next to a prayer name',
  'fill-sun': 'illustration',
  'stroke-sun': 'illustration',
  'stroke-mint-200': 'illustration',
  'stroke-facilities': 'illustration',
  'fill-facilities': 'illustration',
  'fill-mint-50': 'illustration',
  'fill-mint-100': 'illustration',
  'fill-surface-muted': 'illustration',
  'border-bg': 'gap around a badge',
  'ring-surface': 'gap around the scan button',
  'stroke-surface': 'gap around a chart point; tick inside a filled circle has its own pair',
  'ring-primary-600/25': 'glow outside the 1.5 px edge of the code box being typed in',
  'from-overlay': 'shade over a photo under white icons that have their own dark disc',
  'bg-overlay': 'backdrop; the play button on a video has a white icon on it (axe and the screenshots cover photos)',
};
