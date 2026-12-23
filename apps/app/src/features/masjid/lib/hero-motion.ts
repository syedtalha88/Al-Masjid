// Hero parallax of Masjid Detail (08 §4) — one transform per scroll position.

/** The hero moves at this fraction of the scroll. */
const PARALLAX = 0.4;
/** It grows up to this size when the page is pulled down past its top (overscroll). */
const MAX_OVERSCROLL_SCALE = 1.15;

/**
 * The hero's CSS transform at `scrollTop` px (negative while overscrolling) for a hero `height` px tall. `lite` (lite
 * motion, 08 §6) keeps the cheap translation and drops the growing.
 */
export function heroTransform(scrollTop: number, height: number, lite: boolean): string {
  if (scrollTop >= 0) return `translateY(${String(scrollTop * PARALLAX)}px)`;
  if (lite) return 'none';
  return `scale(${String(Math.min(1 - scrollTop / Math.max(height, 1), MAX_OVERSCROLL_SCALE))})`;
}
