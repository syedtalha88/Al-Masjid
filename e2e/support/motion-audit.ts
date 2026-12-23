import type { Page } from '@playwright/test';

// T9.4 part 2 (08 §6): what counts as movement, recorded in the page while it is used.

interface Recorder {
  /** Element → the different `transform`s its style went through. */
  readonly transforms: Map<Element, Set<string>>;
  readonly found: Set<string>;
}
type RecorderWindow = Window & { __mcMotion?: Recorder };

/**
 * Records everything that moves from now on, in every page the context loads: running CSS transitions and animations of a
 * position, size or rotation; styles written frame by frame (the springs of the navigator, sheets, pager); and smooth
 * scrolling asked for by a script. The spinner is left out: it keeps turning on purpose (08 §6 leaves it functional).
 */
export async function recordMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const recorder: Recorder = { transforms: new Map(), found: new Set() };
    (window as RecorderWindow).__mcMotion = recorder;
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${(element.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')}`;

    new MutationObserver((changes) => {
      for (const { target } of changes) {
        if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue;
        const { transform } = target.style;
        const seen = recorder.transforms.get(target) ?? new Set();
        // No transform and an identity one look the same.
        seen.add(
          /^(?:(?:translate[XY]?|translate3d|scale)\((?:0(?:px|%)?|1|, )+\) ?)*$/.test(transform) ? '' : transform,
        );
        recorder.transforms.set(target, seen);
      }
    }).observe(document, { attributes: true, attributeFilter: ['style'], subtree: true });

    const MOVES = /^(transform|translate|scale|rotate|left|right|top|bottom|width|height|margin.*|inset.*)$/;
    const watch = () => {
      for (const animation of document.getAnimations()) {
        const effect = animation.effect;
        if (animation.playState !== 'running' || !(effect instanceof KeyframeEffect) || !effect.target) continue;
        if (animation instanceof CSSAnimation && animation.animationName === 'mc-spin') continue;
        const moving = effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => MOVES.test(key)));
        if (moving.length > 0) recorder.found.add(`${name(effect.target)} animates ${moving[0] ?? ''}`);
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);

    for (const method of ['scroll', 'scrollTo', 'scrollBy', 'scrollIntoView'] as const) {
      // Wraps the browser's own method; every call goes through unchanged.
      const own = Reflect.get(Element.prototype, method) as (...args: unknown[]) => unknown;
      Reflect.set(Element.prototype, method, function (this: Element, ...args: unknown[]) {
        if ((args[0] as ScrollOptions | undefined)?.behavior === 'smooth')
          recorder.found.add(`${name(this)} scrolls smoothly`);
        return own.apply(this, args);
      });
    }
  });
}

/** Forgets what moved so far (e.g. while a finger dragged: following the finger is not an animation). */
export const forgetMotion = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const recorder = (window as RecorderWindow).__mcMotion;
    recorder?.transforms.clear();
    recorder?.found.clear();
  });

/**
 * What moved since the last call. A jump from one place to another is no movement: a style counts from the third
 * different `transform` on.
 */
export async function motionSeen(page: Page): Promise<string[]> {
  const seen = await page.evaluate(() => {
    const recorder = (window as RecorderWindow).__mcMotion;
    if (!recorder) return ['the recorder is not in the page'];
    const steps = [...recorder.transforms]
      .filter(([, transforms]) => transforms.size > 2)
      .map(([element, transforms]) => [element.getAttribute('class') ?? element.tagName, transforms] as const);
    return [
      ...recorder.found,
      ...steps.map(([element, transforms]) => `${element.slice(0, 50)} moved in ${String(transforms.size)} steps`),
    ];
  });
  await forgetMotion(page);
  return seen;
}
