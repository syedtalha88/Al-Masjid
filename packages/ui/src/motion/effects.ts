// Small one-shot effects built on the motion tokens (08 §5.11) for screens outside the navigator.
import { animate } from 'motion/react';

import { feedback, loop, spring, tween } from './tokens.ts';

/** A running effect; `stop()` leaves the element in its final state. */
export interface Effect {
  stop(): void;
}

/**
 * Fades an element in with `tween.fade` (e.g. the onboarding content after a language change hides the LTR ↔ RTL
 * flip — 08 §5.11). Opacity only.
 */
export function crossfadeIn(element: HTMLElement): Effect {
  element.style.opacity = '0';
  const controls = animate(0, 1, {
    ...tween.fade,
    onUpdate: (value) => {
      element.style.opacity = String(value);
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.opacity = '1';
    },
  };
}

/** Draws SVG strokes in once (`pathLength` 0 → 1, `tween.drawIn` — the onboarding welcome illustration). */
export function drawStrokesIn(elements: readonly SVGGeometryElement[]): Effect {
  if (elements.length === 0) return { stop: () => undefined };
  const controls = animate([...elements], { pathLength: [0, 1] }, tween.drawIn);
  return {
    stop() {
      controls.complete();
    },
  };
}

// The effects below animate a number and write the transform themselves (`animate(from, to, { onUpdate })`): the same
// small code path as `crossfadeIn`, which the app loads at start anyway — element animation would pull in more of
// Motion for lazy screens (measured +4 kB gz on the initial bundle, T2.5).

/** Invalid input: a short sideways shake (`feedback.shakePx` over `feedback.shakeMs`, 08 §5.10). Transform only. */
export function shake(element: HTMLElement): Effect {
  const keyframes: number[] = [...feedback.shakePx];
  const controls = animate(0, keyframes, {
    duration: feedback.shakeMs / 1000,
    ease: 'easeInOut',
    onUpdate: (x) => {
      element.style.transform = `translateX(${String(x)}px)`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.transform = '';
    },
  };
}

/**
 * Celebration pop (Ameen, 08 §5.6): `element` scales 0.92 → 1.06 (`spring.snappy`) → 1 (`spring.bouncy`) while `lift`
 * (the icon) rises 3 px and returns the same way. Springs take two keyframes, so each moves in two legs. Transform
 * only; callers skip it with reduced motion.
 */
export function celebratePop(element: HTMLElement, lift?: HTMLElement): Effect {
  const legs: { stop(): void }[] = [];
  const run = (from: number, to: number, back: number, write: (value: number) => void) => {
    legs.push(
      animate(from, to, {
        ...spring.snappy,
        onUpdate: write,
        onComplete: () => {
          legs.push(animate(to, back, { ...spring.bouncy, onUpdate: write }));
        },
      }),
    );
  };
  run(0.92, 1.06, 1, (scale) => {
    element.style.transform = `scale(${String(scale)})`;
  });
  if (lift) {
    run(0, -3, 0, (y) => {
      lift.style.transform = `translateY(${String(y)}px)`;
    });
  }
  return {
    stop() {
      for (const leg of legs) leg.stop();
      element.style.transform = '';
      if (lift) lift.style.transform = '';
    },
  };
}

/** Endless gentle scale pulse (scanner brackets, 08 §5.8). Callers skip it with reduced motion. */
export function breathe(element: HTMLElement): Effect {
  const controls = animate(1, loop.scanBreatheScale, {
    duration: loop.scanBreatheMs / 2000,
    ease: 'easeInOut',
    repeat: Number.POSITIVE_INFINITY,
    repeatType: 'mirror',
    onUpdate: (scale) => {
      element.style.transform = `scale(${String(scale)})`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.transform = '';
    },
  };
}

/**
 * Endless sweep down `distancePx` and back (the scanner line, 08 §5.8). Callers skip it with reduced motion.
 *
 * @param distancePx - how far the element travels (the scan window height minus the line).
 */
export function sweep(element: HTMLElement, distancePx: number): Effect {
  const controls = animate(0, distancePx, {
    duration: loop.scanSweepMs / 1000,
    ease: 'easeInOut',
    repeat: Number.POSITIVE_INFINITY,
    repeatType: 'mirror',
    onUpdate: (y) => {
      element.style.transform = `translateY(${String(y)}px)`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.transform = '';
    },
  };
}

/** Snaps an element from scale 1 to `scale` with `spring.snappy` (scanner brackets on a found code, 08 §5.8). */
export function snapTo(element: HTMLElement, scale: number): Effect {
  const controls = animate(1, scale, {
    ...spring.snappy,
    onUpdate: (value) => {
      element.style.transform = `scale(${String(value)})`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.transform = '';
    },
  };
}

/** Content that appears inside a sheet starts this much smaller (08 §5.7 QR sheet: 0.96 → 1). */
const SETTLE_FROM_SCALE = 0.96;

/**
 * Fades and scales an element in (0.96 → 1, `spring.smooth`) once a sheet opening with `spring.smooth` has settled —
 * the UPI QR code (08 §5.7). Transform/opacity only; callers skip it with reduced motion.
 */
export function settleIn(element: HTMLElement): Effect {
  element.style.opacity = '0';
  element.style.transform = `scale(${String(SETTLE_FROM_SCALE)})`;
  const controls = animate(0, 1, {
    ...spring.smooth,
    delay: spring.smooth.visualDuration,
    onUpdate: (progress) => {
      element.style.opacity = String(Math.min(progress, 1));
      element.style.transform = `scale(${String(SETTLE_FROM_SCALE + (1 - SETTLE_FROM_SCALE) * progress)})`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.opacity = '';
      element.style.transform = '';
    },
  };
}

/**
 * Something of `height` px was put in above `element`: it glides down to its new place (`spring.smooth`) instead of
 * jumping there — a late banner on Home (08 §5.10: content below translates with a banner). Call it before the next frame
 * is drawn (a layout effect). Transform only; callers skip it with reduced motion.
 */
export function makeRoom(element: HTMLElement, height: number): Effect {
  const place = (y: number) => {
    element.style.transform = y === 0 ? '' : `translateY(${String(y)}px)`;
  };
  place(-height);
  const controls = animate(-height, 0, { ...spring.smooth, onUpdate: place });
  return {
    stop() {
      controls.stop();
      place(0);
    },
  };
}

/** How far content slides in when stepping between days (08 §5.5 date stepper), px. */
const SLIDE_PX = 40;

/**
 * New content slides in from the side it comes from (+1 = next → from the inline end) and fades in (`tween.quick`). The
 * caller passes the direction already mirrored for RTL; with reduced motion use `crossfadeIn`.
 */
export function slideIn(element: HTMLElement, direction: 1 | -1): Effect {
  const controls = animate(0, 1, {
    ...tween.quick,
    onUpdate: (progress) => {
      element.style.opacity = String(progress);
      element.style.transform = `translateX(${String(direction * SLIDE_PX * (1 - progress))}px)`;
    },
  });
  return {
    stop() {
      controls.stop();
      element.style.opacity = '';
      element.style.transform = '';
    },
  };
}
