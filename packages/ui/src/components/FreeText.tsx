// Text somebody typed — a notice, a name, a note (F99, DECISIONS #248). It may be in another language than the screen
// around it, so it brings its own direction: from its words (`textDirection`), not from its first letter as
// `dir="auto"` does, which laid an Urdu notice beginning with "10:00 AM" out left to right.
import { directionRuns, textDirection, timeParts } from '@mc/domain/text-direction';
import { type ComponentPropsWithoutRef, Fragment, type ReactNode } from 'react';

export interface FreeTextProps extends Omit<ComponentPropsWithoutRef<'span'>, 'children' | 'dir'> {
  readonly as?: 'span' | 'p' | 'h2' | 'h3' | 'bdi' | 'dd' | 'blockquote' | 'figcaption';
  readonly children: string;
}

/** Times keep their order inside right-to-left text: "10:00 AM", not "AM 10:00". */
const withTimes = (text: string, rtl: boolean): ReactNode =>
  rtl
    ? timeParts(text).map((part, index) =>
        part.time ? (
          <bdi key={index} dir="ltr">
            {part.text}
          </bdi>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )
    : text;

/**
 * Shows `children` in the direction it is written in. Paragraphs in different directions (Urdu, then English) become
 * blocks of their own; text without letters and digits follows the screen.
 */
export function FreeText({ as: Element = 'span', children, ...rest }: FreeTextProps) {
  const runs = directionRuns(children);
  const [first] = runs;
  if (runs.length === 1) {
    return (
      <Element {...rest} dir={first?.dir}>
        {withTimes(children, first?.dir === 'rtl')}
      </Element>
    );
  }
  return (
    <Element {...rest} dir={textDirection(children)}>
      {runs.map((run, index) => (
        <span key={index} dir={run.dir} className="block">
          {withTimes(run.text, run.dir === 'rtl')}
        </span>
      ))}
    </Element>
  );
}
