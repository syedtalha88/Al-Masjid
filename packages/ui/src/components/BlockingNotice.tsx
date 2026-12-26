import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { WarningIcon } from '../icons/glyph/WarningIcon.tsx';
import { animateChannel, initLayer } from '../navigation/driver.ts';
import { rememberOpener, useReturnFocus, wrapTab } from './focus.ts';

export interface BlockingNoticeProps {
  /** Shows while true. There is no button: whoever set it takes it away when the cause has ended. */
  readonly open: boolean;
  readonly title: string;
  readonly children: ReactNode;
}

/**
 * A notice over everything that nobody can close, for the time when no button behind it would work (the admin app while
 * the database is down, F88). A native modal `<dialog>`: it also covers an open sheet, and the page behind it keeps its
 * state and gets the focus back. Fades in and out.
 */
export function BlockingNotice({ open, title, children }: BlockingNoticeProps) {
  const titleId = useId();
  const bodyId = useId();
  const [mounted, setMounted] = useState(open);
  const dialog = useRef<HTMLDialogElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const leaving = useRef(false);

  if (open && !mounted) setMounted(true);
  useReturnFocus(dialog, mounted);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    leaving.current = false;
    if (!node.open) {
      rememberOpener(node);
      node.showModal();
      heading.current?.focus({ preventScroll: true });
      initLayer(layer.current, { opacity: 0 });
    }
    void animateChannel(layer.current, 'opacity', 1, 'fade');
  }, [open, mounted]);

  useEffect(() => {
    if (open || !mounted) return;
    leaving.current = true;
    void animateChannel(layer.current, 'opacity', 0, 'fade').then((done) => {
      if (!done || !leaving.current) return;
      dialog.current?.close();
      setMounted(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when asked to go
  }, [open]);

  if (!mounted) return null;
  return (
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- the modal manages Tab for its focus trap (APG dialog pattern)
    <dialog
      ref={dialog}
      role="alertdialog"
      data-blocking-notice
      data-closing={open ? undefined : ''}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onKeyDown={(event) => {
        wrapTab(event, dialog.current);
      }}
      onCancel={(event) => {
        event.preventDefault(); // Esc, the phone's Back
      }}
      onClose={(event) => {
        // A browser closes a dialog at the second Back whatever the page says: it comes back.
        if (!leaving.current) event.currentTarget.showModal();
      }}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-transparent"
    >
      <div ref={layer} className="absolute inset-0 flex items-center justify-center bg-overlay p-6 opacity-0">
        <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-lg bg-surface p-6 text-center shadow-e2">
          <span
            aria-hidden
            className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-sun-bg text-facilities"
          >
            <WarningIcon size={28} />
          </span>
          <h2 ref={heading} id={titleId} tabIndex={-1} className="type-headline break-words text-text outline-none">
            {title}
          </h2>
          <div id={bodyId} className="mt-2 flex flex-col gap-3 type-callout text-text-secondary">
            {children}
          </div>
        </div>
      </div>
    </dialog>
  );
}
