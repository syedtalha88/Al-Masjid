// The direction of text people typed (F99, DECISIONS #248). `dir="auto"`, `<bdi>` and the system's own text views take
// the direction of the FIRST letter, so an Urdu notice that begins with "10:00 AM", a name in Latin letters or a link
// is laid out left to right and its words stand in the wrong order. Here the words are counted instead.

export type TextDirection = 'ltr' | 'rtl';

/** Consecutive lines of one direction; `dir` is undefined only when the whole text has neither letters nor digits. */
export interface DirectionRun {
  readonly dir: TextDirection | undefined;
  readonly text: string;
}

/** Unicode marks and isolates (UAX #9): right-to-left mark, left-to-right mark, left-to-right isolate and its end. */
const RLM = '\u200F';
const LRM = '\u200E';
const LRI = '\u2066';
const PDI = '\u2069';

/** "10:00 AM", "5 p.m.", "10.30am" — the letters say nothing about the language of the text around them. */
const TIME = /\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b\.?/giu;
/** Links, e-mail addresses and UPI IDs. */
const ADDRESS = /(?:https?:\/\/|www\.)\S+|[^\s@]{1,64}@\S+/giu;
const WORD = /\p{L}[\p{L}\p{M}'’\u200C\u200D]*/gu;
const RTL_LETTER = /^[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/**
 * The share of right-to-left words from which a mixed text runs right to left. Well below a half, because Urdu text often
 * carries names and terms in Latin letters, while English, Hindi and Telugu text rarely carries Urdu words.
 */
const RTL_SHARE = 0.3;

const wordsOf = (text: string) => text.replace(ADDRESS, ' ').replace(TIME, ' ').match(WORD);

/**
 * The direction most of `text` is written in: its words are counted, without times, links and addresses.
 *
 * @returns `ltr` for text with digits but no words (a time, a phone number, an amount keep their order); `undefined`
 *   for text with neither (empty, emoji, punctuation), which follows whatever stands around it. Never throws.
 */
export function textDirection(text: string): TextDirection | undefined {
  const words = wordsOf(text);
  if (!words) return /[\p{L}\p{N}]/u.test(text) ? 'ltr' : undefined;
  const rtl = words.filter((word) => RTL_LETTER.test(word)).length;
  return rtl / words.length >= RTL_SHARE ? 'rtl' : 'ltr';
}

/**
 * `text` cut into runs of lines with the same direction: a notice in Urdu and then in English gets two. A line without
 * words (blank, "10:00 AM", a phone number) goes with the line before it, at the start with the first one that has some.
 *
 * @returns at least one run; the runs' texts put together are `text` again, line breaks included.
 */
export function directionRuns(text: string): readonly DirectionRun[] {
  const runs: { dir: TextDirection | undefined; text: string }[] = [];
  let lead = '';
  for (const line of text.match(/[^\n]*\n|[^\n]+/gu) ?? []) {
    const last = runs.at(-1);
    const dir = wordsOf(line) ? textDirection(line) : last?.dir;
    if (dir === undefined) lead += line;
    else if (last?.dir === dir) last.text += line;
    else {
      runs.push({ dir, text: lead + line });
      lead = '';
    }
  }
  return runs.length > 0 ? runs : [{ dir: textDirection(text), text }];
}

export interface TextPart {
  readonly text: string;
  /** A time that needs its own left-to-right isolate inside right-to-left text ("10:00 AM", not "AM 10:00", F58). */
  readonly time: boolean;
}

/**
 * `text` cut at its clock times with AM / PM. Left alone are a time that already stands in an isolate (a template's) and
 * what looks like one in a link, an e-mail address or a UPI ID: a mark in there would break the address.
 *
 * @returns the parts in order, none of them empty; put together they are `text` again.
 */
export function timeParts(text: string): readonly TextPart[] {
  const addresses = Array.from(text.matchAll(ADDRESS), ({ index, 0: found }) => ({ index, end: index + found.length }));
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(TIME)) {
    const end = match.index + match[0].length;
    if (text[match.index - 1] === LRI) continue;
    if (addresses.some((address) => match.index < address.end && end > address.index)) continue;
    if (match.index > from) parts.push({ text: text.slice(from, match.index), time: false });
    from = end;
    parts.push({ text: match[0], time: true });
  }
  if (from < text.length) parts.push({ text: text.slice(from), time: false });
  return parts;
}

/**
 * `text` for places that take no `dir` (a notification, a shared message): where its first letter would give a line the
 * wrong direction, an invisible direction mark goes in front, and times in right-to-left lines are isolated. Text
 * that is laid out correctly without help comes back unchanged. Only for text about to be shown: never for text that is
 * stored, sent to the API, or encoded in a link or QR code (a payee name must stay what it is).
 */
export function markDirection(text: string): string {
  return directionRuns(text)
    .map((run) =>
      run.text
        .split('\n')
        .map((line) => markLine(line, run.dir))
        .join('\n'),
    )
    .join('');
}

function markLine(line: string, dir: TextDirection | undefined): string {
  if (line.trim() === '') return line;
  if (dir === 'rtl') {
    const isolated = timeParts(line)
      .map((part) => (part.time ? `${LRI}${part.text}${PDI}` : part.text))
      .join('');
    return RTL_LETTER.test(line) || line.startsWith(RLM) ? isolated : `${RLM}${isolated}`;
  }
  const first = /\p{L}/u.exec(line)?.[0];
  return dir === 'ltr' && first !== undefined && RTL_LETTER.test(first) && !line.startsWith(LRM)
    ? `${LRM}${line}`
    : line;
}
