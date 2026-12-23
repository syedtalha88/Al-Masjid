import { type CSSProperties, type KeyboardEvent, useLayoutEffect, useRef } from 'react';

import { Pressable } from '../motion/Pressable.tsx';

export interface Segment<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
}

export interface SegmentedControlProps<Id extends string> {
  readonly segments: readonly Segment<Id>[];
  readonly value: Id;
  readonly onChange: (id: Id) => void;
  /** Accessible name of the group ("Show"). */
  readonly label: string;
  readonly className?: string;
}

/**
 * Arrow keys move the selection (mirrored in RTL), Home/End jump; a radio group's selection follows focus.
 *
 * @returns the index to select, or null for other keys.
 */
export function arrowTarget(key: string, index: number, count: number, rtl: boolean): number | null {
  switch (key) {
    case 'ArrowRight':
      return Math.min(Math.max(index + (rtl ? -1 : 1), 0), count - 1);
    case 'ArrowLeft':
      return Math.min(Math.max(index + (rtl ? 1 : -1), 0), count - 1);
    case 'ArrowDown':
      return Math.min(index + 1, count - 1);
    case 'ArrowUp':
      return Math.max(index - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * Two-to-four option switch (06 §6, ref-3 "Hadith | Quran"): surface-muted pill, the active segment filled
 * primary-700 with white text; the thumb slides (`spring.smooth`, transform only), text colors crossfade.
 * A radio group: one tab stop, arrow keys move the selection. When a word is wider than its share of the row (long
 * Telugu labels on a narrow phone) the options stand below each other, as they do at large text.
 */
export function SegmentedControl<Id extends string>({
  segments,
  value,
  onChange,
  label,
  className,
}: SegmentedControlProps<Id>) {
  const group = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(
    segments.findIndex((segment) => segment.id === value),
    0,
  );
  // One segment wide (container minus its 4 px padding on each side), moved by `--mc-index` segment widths.
  const thumb: CSSProperties & { '--mc-index': number } = {
    '--mc-index': activeIndex,
    width: `calc((100% - 0.5rem) / ${String(segments.length)})`,
  };

  // Measured side by side, in the observer: after layout, before paint. The labels are observed too: they change with the
  // font and the text size.
  useLayoutEffect(() => {
    const node = group.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const options = [...node.querySelectorAll<HTMLElement>('[role="radio"]')];
    const text = (option: HTMLElement) => option.firstElementChild as HTMLElement; // the <span> below
    const observer = new ResizeObserver(() => {
      node.removeAttribute('data-stacked');
      const tooWide = options.some((option) => text(option).offsetWidth > option.clientWidth);
      node.toggleAttribute('data-stacked', tooWide);
    });
    for (const target of [node, ...options.map(text)]) observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [segments.length]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const next = arrowTarget(event.key, index, segments.length, rtl);
    const target = next === null ? undefined : segments[next];
    if (!target || next === null) return;
    event.preventDefault();
    onChange(target.id);
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={`relative flex rounded-full bg-surface-muted p-1 stacked:flex-col stacked:rounded-lg ${className ?? ''}`}
    >
      <span
        aria-hidden
        className="absolute inset-y-1 start-1 rounded-full bg-primary-700 transition-thumb stacked:hidden [transform:translateX(calc(var(--mc-index)*100%))] rtl:[transform:translateX(calc(var(--mc-index)*-100%))]"
        style={thumb}
      />
      {segments.map((segment, index) => {
        const selected = index === activeIndex;
        return (
          <Pressable
            key={segment.id}
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onPress={() => {
              onChange(segment.id);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
            className={`relative z-10 flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-full type-subhead-strong transition-state before:w-2 before:shrink-[999] after:w-2 after:shrink-[999] ${
              selected ? 'text-on-primary stacked:bg-primary-700' : 'text-text-secondary'
            }`}
          >
            {/* The room beside the label (before, after) gives way first, then the label wraps between words. */}
            <span className="px-1">{segment.label}</span>
          </Pressable>
        );
      })}
    </div>
  );
}
