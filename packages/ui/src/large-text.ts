/**
 * Marks `<html data-large-text>` while the screen is narrower than 20 times the root font size, i.e. has less room for the
 * text than a 320 px phone at normal size: text at about 130 % and more on a phone, or a phone zoomed as much (T9.4,
 * DECISIONS #224). `large-text.css` and the `large:` classes then let text wrap and stack rows.
 *
 * Runs first in `/boot.js` (`mcLocaleBoot({ before })`), serialized with `toString`: it must stay self-contained.
 * Measured again once the page is parsed (the viewport tag comes after the script) and when the screen changes size.
 */
export function markLargeText(): void {
  const root = document.documentElement;
  const measure = () => {
    root.toggleAttribute('data-large-text', innerWidth < 20 * Number.parseFloat(getComputedStyle(root).fontSize));
  };
  measure();
  document.addEventListener('DOMContentLoaded', measure);
  addEventListener('resize', measure);
}
