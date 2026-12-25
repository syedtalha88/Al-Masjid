// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AnnouncementCard } from '../src/components/ContentCards.tsx';
import { TextArea, TextField } from '../src/components/Fields.tsx';
import { FreeText } from '../src/components/FreeText.tsx';
import { ListRow } from '../src/components/ListRow.tsx';
import { TimelineList } from '../src/components/TimelineList.tsx';
import { SpecialDateCard } from '../src/content/SpecialDateCard.tsx';
import { renderUi } from './render.tsx';

// F99, DECISIONS #248: typed text brings its own direction, from its words. Neutral notices only (10 §5).
const URDU = '10:00 AM سے پانی بند رہے گا';
const ENGLISH = 'No water from 10:00 AM';
const noop = () => undefined;

afterEach(cleanup);

/** The innermost element around the text that begins with `start`, whatever it is split into. */
const dirOf = (text: string): string | null | undefined =>
  [...document.querySelectorAll('[dir]')]
    .filter((node) => node.textContent === text)
    .at(-1)
    ?.getAttribute('dir');

describe.each(['en', 'ur'] as const)('FreeText in the %s interface', (locale) => {
  it('lays Urdu out right to left when it begins with a time, and keeps the time in order', async () => {
    await renderUi(<FreeText as="p">{URDU}</FreeText>, { locale });
    expect(dirOf(URDU)).toBe('rtl');
    expect(screen.getByText('10:00 AM').getAttribute('dir')).toBe('ltr');
  });

  it('lays English, Hindi and Telugu out left to right, as plain text', async () => {
    for (const text of [ENGLISH, '10:00 AM से पानी नहीं आएगा', '10:00 AM నుండి నీరు రాదు']) {
      await renderUi(<FreeText>{text}</FreeText>, { locale });
      expect(screen.getByText(text).getAttribute('dir')).toBe('ltr');
    }
  });

  it('gives paragraphs in two languages a block each, without losing a line break', async () => {
    const text = `${URDU}\n\n${ENGLISH}`;
    await renderUi(
      <FreeText as="p" data-body className="whitespace-pre-line">
        {text}
      </FreeText>,
      { locale },
    );
    const body = document.querySelector('[data-body]');
    expect(body?.textContent).toBe(text);
    expect([...(body?.children ?? [])].map((node) => node.getAttribute('dir'))).toEqual(['rtl', 'ltr']);
  });

  it('follows the screen when there is nothing to go by', async () => {
    await renderUi(<FreeText>📢</FreeText>, { locale });
    expect(screen.getByText('📢').hasAttribute('dir')).toBe(false);
    await renderUi(<FreeText data-empty>{''}</FreeText>, { locale });
    expect(document.querySelector('[data-empty]')?.hasAttribute('dir')).toBe(false);
  });
});

describe('places that show typed text', () => {
  it('announcement card: title and body', async () => {
    await renderUi(<AnnouncementCard icon={null} title={URDU} time="now" body={`${URDU}۔`} tags={[]} onPress={noop} />);
    expect(dirOf(URDU)).toBe('rtl');
    expect(dirOf(`${URDU}۔`)).toBe('rtl');
    expect(screen.getByRole('button', { name: URDU })).toBeTruthy();
  });

  it('timeline: title and snippet', async () => {
    const row = { key: 'a', icon: null, title: URDU, snippet: ENGLISH, time: 'now', onPress: noop };
    await renderUi(<TimelineList rows={[row]} />, { locale: 'ur' });
    expect(dirOf(URDU)).toBe('rtl');
    expect(dirOf(ENGLISH)).toBe('ltr');
  });

  it('list row: only a title marked as typed', async () => {
    await renderUi(<ListRow title={URDU} freeTitle />);
    expect(dirOf(URDU)).toBe('rtl');
    cleanup();
    await renderUi(<ListRow title={URDU} />);
    expect(screen.getByText(URDU).hasAttribute('dir')).toBe(false);
  });

  it('special date: label and note', async () => {
    const special = {
      id: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
      type: 'other',
      date: '2026-10-24',
      label: 'Test Hall میں سالانہ اجلاس',
      times: [{ time: '20:45', label: 'Test Hall میں' }],
      note: URDU,
    } as const;
    await renderUi(<SpecialDateCard special={special} />);
    for (const text of [special.label, special.times[0].label, URDU]) expect(dirOf(text)).toBe('rtl');
  });
});

describe('fields with dir="auto"', () => {
  function Form() {
    const [value, setValue] = useState('');
    const props = {
      value,
      onChange: (event: { target: { value: string } }) => {
        setValue(event.target.value);
      },
    };
    return (
      <>
        <TextField label="Title" dir="auto" {...props} />
        <TextArea label="Text" dir="auto" {...props} />
        <TextField label="UPI ID" dir="ltr" {...props} />
      </>
    );
  }

  it('follow what is typed; empty and mixed paragraphs stay with the browser', async () => {
    await renderUi(<Form />);
    const dirs = () => ['Title', 'Text', 'UPI ID'].map((name) => screen.getByLabelText(name).getAttribute('dir'));
    const type = (value: string) => fireEvent.change(screen.getByLabelText('Text'), { target: { value } });
    expect(dirs()).toEqual(['auto', 'auto', 'ltr']);
    type(URDU);
    expect(dirs()).toEqual(['rtl', 'rtl', 'ltr']);
    type(ENGLISH);
    expect(dirs()).toEqual(['ltr', 'ltr', 'ltr']);
    type(`${URDU}\n${ENGLISH}`);
    expect(screen.getByLabelText('Text').getAttribute('dir')).toBe('auto');
  });

  it('leave a field without a controlled value to the browser', async () => {
    await renderUi(<TextArea label="Text" dir="auto" defaultValue={URDU} />);
    expect(screen.getByLabelText('Text').getAttribute('dir')).toBe('auto');
  });
});
