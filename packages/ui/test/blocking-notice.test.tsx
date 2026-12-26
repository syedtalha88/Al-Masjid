// @vitest-environment jsdom
// F88: the notice nobody can close. Esc, Back and a second Back leave it there; it goes only when it is told to, and the
// focus returns to where the person was.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { BlockingNotice } from '../src/components/index.ts';
import { renderUi } from './render.tsx';

afterEach(cleanup);

let setOpen: (open: boolean) => void = () => undefined;
function Demo() {
  const [open, set] = useState(false);
  useEffect(() => {
    setOpen = set;
  }, []);
  return (
    <>
      <input aria-label="Notice text" />
      <BlockingNotice open={open} title="Test title">
        Test body
      </BlockingNotice>
    </>
  );
}

describe('BlockingNotice', () => {
  it('stays until it is taken away, then gives the focus back to the field', async () => {
    await renderUi(<Demo />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const field = screen.getByLabelText('Notice text');
    fireEvent.change(field, { target: { value: 'half a sentence' } });
    field.focus();
    act(() => {
      setOpen(true);
    });
    const notice = await screen.findByRole('alertdialog', { name: 'Test title', description: 'Test body' });
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Test title' }));
    expect(screen.queryByRole('button')).toBeNull();

    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(notice, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    act(() => {
      (notice as HTMLDialogElement).close(); // what the browser does at the second Back
    });
    expect(notice.hasAttribute('open')).toBe(true);

    act(() => {
      setOpen(false);
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.activeElement).toBe(field);
    });
    expect((field as HTMLInputElement).value).toBe('half a sentence');
  });

  it('comes back when it is needed again while it fades out', async () => {
    await renderUi(<Demo />);
    act(() => {
      setOpen(true);
    });
    await screen.findByRole('alertdialog');
    act(() => {
      setOpen(false);
    });
    act(() => {
      setOpen(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 600)); // longer than the fade
    expect(screen.getByRole('alertdialog').hasAttribute('open')).toBe(true);
  });
});
