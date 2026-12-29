import { type KeyboardEvent, type RefObject, useEffect } from 'react';

const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Radio buttons are one Tab stop, the checked one: the others are not where Tab comes from or goes to. */
function skippedRadio(element: HTMLElement, container: HTMLElement): boolean {
  if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || element.checked) return false;
  return [...container.querySelectorAll<HTMLInputElement>('input:checked')].some(({ name }) => name === element.name);
}

/**
 * Keeps Tab inside a modal (06 §6 Sheet "focus trap"). A native modal `<dialog>` makes the page inert, but
 * Tab past its last control moves focus to the browser's own UI; this wraps it to the first control instead
 * (and Shift+Tab from the first to the last), as the APG dialog pattern describes.
 *
 * @param event - the dialog's keydown event.
 * @param container - the dialog element.
 */
export function wrapTab(event: KeyboardEvent, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || !container) return;
  const items = [...container.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (element) =>
      !element.closest('[inert]') && element.getClientRects().length > 0 && !skippedRadio(element, container),
  );
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Text that is longer than its sheet and holds no control: Tab must be able to reach it, or the keyboard can't scroll it
 * (F110). Decided when Tab is pressed, so touch users pay nothing and content that loaded late counts.
 *
 * @param area - the scrolling part of the sheet.
 * @param titleId - names the area for screen readers.
 */
export function reachScrollArea(area: HTMLElement | null, titleId: string): void {
  if (!area) return;
  if (area.scrollHeight > area.clientHeight && !area.querySelector(TABBABLE)) {
    area.tabIndex = 0;
    area.setAttribute('role', 'region');
    area.setAttribute('aria-labelledby', titleId);
  } else if (area !== document.activeElement) {
    for (const name of ['tabindex', 'role', 'aria-labelledby']) area.removeAttribute(name);
  }
}

let pressed = false;

/**
 * A button was pressed: it takes the focus. Safari leaves the focus where it was when a button is tapped, and a sheet or
 * screen opened by the press goes back to the focused control.
 */
export function pressFocus(button: HTMLElement): void {
  pressed = true;
  button.focus({ preventScroll: true });
}

/**
 * Has a button been pressed since the page was opened? A screen that shows after that (onboarding or the login ended) takes
 * the focus; the one the page opened with leaves it at the top of the page.
 */
export const wasPressed = (): boolean => pressed;

/** Each open sheet or dialog → where its focus goes back to ({@link focusTrail} when it opened). */
const openers = new WeakMap<Element, readonly HTMLElement[]>();

/** Nothing usable has the focus: the page itself, a control that is now disabled, or something in a covered (inert) part. */
export function focusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.matches(':disabled') || active.closest('[inert]') !== null;
}

/**
 * Where to go back to later, nearest first: the focused control and, when that is in a sheet, the control that opened the
 * sheet — a menu row that opens a confirm dialog is gone when the dialog closes, the "More" button is not.
 */
export function focusTrail(): readonly HTMLElement[] {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return [];
  const dialog = active.closest('dialog');
  return [active, ...((dialog && openers.get(dialog)) ?? [])];
}

/** Focuses a screen's title (its `<h1>`); while its content still loads the screen itself, then the title once it is there. */
export function focusTitle(screen: Element | null | undefined): void {
  if (!(screen instanceof HTMLElement)) return;
  const focus = () => {
    const title = screen.querySelector<HTMLElement>('[data-screen-title]');
    (title ?? screen).focus({ preventScroll: true });
    return title !== null;
  };
  if (focus()) return;
  const observer = new MutationObserver(() => {
    if (document.activeElement !== screen || focus()) observer.disconnect();
  });
  observer.observe(screen, { childList: true, subtree: true });
}

/**
 * Gives the focus back to the first control of `trail` that can take it (still there, not covered); else to the title of
 * `screen` (default: the open screen).
 */
export function restoreFocus(trail: readonly HTMLElement[] | undefined, screen?: Element): void {
  for (const target of trail ?? []) {
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return;
  }
  focusTitle(screen ?? document.querySelector('section[data-screen]:not([inert])'));
}

/**
 * The focused `control` is about to disappear (or was just disabled): the title of its sheet, or of its screen, takes over
 * — unless something else has the focus by then, or the sheet or screen went away with it (those return the focus
 * themselves).
 */
export function recoverFocus(control: Element): void {
  const home = control.closest('dialog, [data-screen]');
  setTimeout(() => {
    if (!home?.isConnected || !focusLost()) return;
    if (home instanceof HTMLDialogElement) home.querySelector<HTMLElement>('h1, h2')?.focus({ preventScroll: true });
    else focusTitle(home);
  }, 0);
}

/** Call right before `showModal()`: remembers what had the focus. */
export function rememberOpener(dialog: HTMLElement): void {
  openers.set(dialog, focusTrail());
}

/**
 * Returns the focus when a modal is gone — closed, or taken away with the part of the screen it belonged to. The browser
 * does it only for `dialog.close()`, and only while the opener is still there.
 */
export function useReturnFocus(dialog: RefObject<HTMLElement | null>, mounted: boolean): void {
  useEffect(() => {
    const node = dialog.current;
    if (!mounted || !node) return;
    return () => {
      if (focusLost()) restoreFocus(openers.get(node));
    };
  }, [dialog, mounted]);
}
