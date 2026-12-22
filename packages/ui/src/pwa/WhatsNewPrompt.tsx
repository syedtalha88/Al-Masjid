import { type ComponentType, useEffect, useRef, useState } from 'react';

/** After Home has drawn (and after the start-up redirects of a tapped notification or link). */
const SHOW_DELAY_MS = 1500;

export interface WhatsNewContentProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export interface WhatsNewPromptProps {
  /** This phone has not seen the current release's notes, and it used the app before they came. */
  readonly due: boolean;
  /** Something more important asks for attention at this start (the privacy notice, the notifications question). */
  readonly hold?: boolean;
  /** Loads the app's sheet (a lazy chunk). Must be a stable function. */
  readonly load: () => Promise<ComponentType<WhatsNewContentProps>>;
}

/** Home is in front and nothing covers it. */
const homeIsFree = () => window.location.pathname === '/' && document.querySelector('dialog[open]') === null;

/**
 * Shows the "What's new" sheet by itself after an update (T9.8, DECISIONS #218): at most once per start, only on Home,
 * never over another sheet or dialog. When the moment does not suit (`hold`, another screen, a chunk that cannot load)
 * it stays away until the next start. The sheet itself remembers that it was seen when it closes.
 */
export function WhatsNewPrompt({ due, hold = false, load }: WhatsNewPromptProps) {
  const settled = useRef(false);
  const [Content, setContent] = useState<ComponentType<WhatsNewContentProps> | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (settled.current) return;
    if (hold) {
      settled.current = true;
      return;
    }
    if (!due) return;
    const show = async () => {
      settled.current = true;
      if (!homeIsFree()) return;
      const loaded = await load();
      if (!homeIsFree()) return;
      setContent(() => loaded);
      setOpen(true);
    };
    const timer = setTimeout(() => {
      // A missing chunk (offline, a newer deployment) must never break the app: the notes wait for the next start.
      show().catch(() => undefined);
    }, SHOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [due, hold, load]);
  if (!Content) return null;
  return (
    <Content
      open={open}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
}
