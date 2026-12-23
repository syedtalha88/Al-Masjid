import { wasPressed } from '@mc/ui/components';
import { type ReactNode, useEffect, useRef } from 'react';

export interface FlowLayoutProps {
  readonly children: ReactNode;
  /** Which step of the flow shows. A change moves the focus to the step's heading. */
  readonly view?: string;
  /** The one obvious action, pinned to the bottom (07 Part B principles). */
  readonly footer?: ReactNode;
}

/**
 * Full-page layout for the flows that run before the app shell (invite, login, undertaking): warm canvas, phone-width
 * column, content scrolls, the primary action stays at the bottom above the safe area. A page or step that follows a tap
 * takes the focus (its heading), as a pushed screen does; the page the browser opened with does not.
 */
export function FlowLayout({ children, footer, view }: FlowLayoutProps) {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const heading = main.current?.querySelector<HTMLElement>('h1, h2');
    if (!heading || !wasPressed()) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [view]);
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <main
        ref={main}
        className="mx-auto flex w-full max-w-content flex-1 flex-col px-screen pt-safe [&_:is(h1,h2)]:outline-none"
      >
        <div className="flex flex-1 flex-col pt-8 pb-6">{children}</div>
      </main>
      {footer ? (
        <div className="sticky bottom-0 bg-bg">
          <div className="mx-auto flex w-full max-w-content flex-col gap-3 px-screen pt-3 pb-safe">{footer}</div>
        </div>
      ) : null}
    </div>
  );
}
