import { useId, useLayoutEffect, useRef } from 'react';

import { Button } from '../components/Button.tsx';
import { rememberOpener, useReturnFocus, wrapTab } from '../components/focus.ts';
import { crossfadeIn } from '../motion/effects.ts';
import { haptic } from '../motion/haptics.ts';
import { SuccessCheck } from '../motion/SuccessCheck.tsx';

export interface PublishSuccessProps {
  /** "Published". */
  readonly title: string;
  /** "1,240 people will be notified." */
  readonly message?: string | undefined;
  readonly doneLabel: string;
  readonly onDone: () => void;
  /** "View" — opens the post in My Posts. */
  readonly view?: { readonly label: string; readonly onPress: () => void } | undefined;
}

/**
 * The publish moment (08 §5.12, 07 B5): a full-screen `SuccessCheck` with "Published" and who will be told, then
 * "Done" / "View". Fades in over the flow, success haptic on Android; with reduced motion the check appears drawn.
 * A native modal `<dialog>` like the sheets (the flow behind it is inert, Tab stays inside); Esc is "Done". Focus moves
 * to the title so screen readers announce it.
 */
export function PublishSuccess({ title, message, doneLabel, onDone, view }: PublishSuccessProps) {
  const titleId = useId();
  const root = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useReturnFocus(root, true);
  useLayoutEffect(() => {
    haptic('success');
    const element = root.current;
    if (!element) return;
    rememberOpener(element);
    if (!element.open) element.showModal();
    heading.current?.focus();
    const effect = crossfadeIn(element);
    return () => {
      effect.stop();
    };
  }, []);
  return (
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- the modal manages Tab for its focus trap (APG dialog pattern)
    <dialog
      ref={root}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        wrapTab(event, root.current);
      }}
      onCancel={(event) => {
        event.preventDefault();
        onDone();
      }}
      className="m-0 flex h-dvh max-h-none w-full max-w-none flex-col items-center justify-center gap-6 bg-bg px-screen pt-safe pb-safe text-center"
    >
      <SuccessCheck size={96} title={title} />
      <div className="flex flex-col gap-2">
        <h1 ref={heading} id={titleId} tabIndex={-1} className="type-title1 text-text outline-none">
          {title}
        </h1>
        {message ? <p className="type-body text-text-secondary">{message}</p> : null}
      </div>
      <div className="flex w-full max-w-sm flex-col gap-3">
        <Button size="lg" fullWidth onPress={onDone}>
          {doneLabel}
        </Button>
        {view ? (
          <Button size="lg" variant="outline" fullWidth onPress={view.onPress}>
            {view.label}
          </Button>
        ) : null}
      </div>
    </dialog>
  );
}
