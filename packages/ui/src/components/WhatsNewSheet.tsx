import type { ReactNode } from 'react';

import { Button } from './Button.tsx';
import { IconCircle } from './IconCircle.tsx';
import { Sheet } from './Sheet.tsx';
import type { Tone } from './tone.ts';

export interface WhatsNewItem {
  readonly key: string;
  /** The feature's own icon (24–28 px glyph) — the note is recognisable without reading. */
  readonly icon: ReactNode;
  readonly tone?: Tone;
  readonly title: string;
  readonly body: string;
}

export interface WhatsNewSheetProps {
  readonly open: boolean;
  /** Any way of closing: the button, ×, drag down, backdrop, Esc. */
  readonly onClose: () => void;
  readonly title: string;
  readonly doneLabel: string;
  readonly items: readonly WhatsNewItem[];
}

/** "What's new" (T9.8, DECISIONS #218): the notes of the current release, one picture and two short lines each. */
export function WhatsNewSheet({ open, onClose, title, doneLabel, items }: WhatsNewSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <Button size="lg" fullWidth onPress={onClose}>
          {doneLabel}
        </Button>
      }
    >
      <ul className="flex flex-col gap-5 pt-2 pb-2" data-whats-new>
        {items.map((item) => (
          <li key={item.key} className="flex items-start gap-4">
            <IconCircle size={56} {...(item.tone ? { tone: item.tone } : {})}>
              {item.icon}
            </IconCircle>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h3 className="type-headline text-text">{item.title}</h3>
              <p className="type-callout text-text-secondary">{item.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
