// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WhatsNewSheet } from '../src/components/index.ts';
import { type WhatsNewContentProps, WhatsNewPrompt } from '../src/pwa/index.ts';
import { renderUi } from './render.tsx';

// T9.8 "What's new" (DECISIONS #218): when the sheet may show by itself, and what it holds.

const Fake = ({ open, onClose }: WhatsNewContentProps) =>
  open ? (
    <button type="button" onClick={onClose}>
      notes
    </button>
  ) : null;

const wait = (ms = 1500) => act(() => vi.advanceTimersByTimeAsync(ms));
const notes = () => screen.queryByRole('button', { name: 'notes' });

describe('WhatsNewPrompt', () => {
  const load = vi.fn(() => Promise.resolve(Fake));
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    load.mockClear();
    document.body.replaceChildren();
  });

  it('shows on Home a moment after the start, closes, and does not come back in this start', async () => {
    const view = render(<WhatsNewPrompt due load={load} />);
    await wait(1400);
    expect(notes()).toBeNull();
    await wait(100);
    fireEvent.click(screen.getByRole('button', { name: 'notes' }));
    expect(notes()).toBeNull();
    view.rerender(<WhatsNewPrompt due={false} load={load} />);
    view.rerender(<WhatsNewPrompt due load={load} />);
    await wait(5000);
    expect(notes()).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it('not due: nothing is loaded', async () => {
    render(<WhatsNewPrompt due={false} load={load} />);
    await wait(5000);
    expect(load).not.toHaveBeenCalled();
  });

  it('held back by something more important: stays away for the whole start, also after that is answered', async () => {
    const view = render(<WhatsNewPrompt due load={load} />);
    await wait(500);
    view.rerender(<WhatsNewPrompt due hold load={load} />);
    await wait(3000);
    view.rerender(<WhatsNewPrompt due load={load} />);
    await wait(3000);
    expect(load).not.toHaveBeenCalled();
  });

  it('not over another screen or an open dialog', async () => {
    window.history.replaceState(null, '', '/updates');
    render(<WhatsNewPrompt due load={load} />);
    await wait();
    expect(load).not.toHaveBeenCalled();
    cleanup();
    window.history.replaceState(null, '', '/');
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    render(<WhatsNewPrompt due load={load} />);
    await wait();
    expect(load).not.toHaveBeenCalled();
  });

  it('a screen opened while the chunk loads wins; a chunk that cannot load is ignored', async () => {
    let finish: (content: typeof Fake) => void = () => undefined;
    const slow = () =>
      new Promise<typeof Fake>((resolve) => {
        finish = resolve;
      });
    render(<WhatsNewPrompt due load={slow} />);
    await wait();
    window.history.replaceState(null, '', '/scan');
    await act(async () => {
      finish(Fake);
      await Promise.resolve();
    });
    expect(notes()).toBeNull();
    cleanup();
    window.history.replaceState(null, '', '/');
    render(<WhatsNewPrompt due load={() => Promise.reject(new Error('offline'))} />);
    await wait();
    expect(notes()).toBeNull();
  });
});

describe('WhatsNewSheet', () => {
  afterEach(cleanup);

  it('lists each note under its heading; the button closes', async () => {
    const onClose = vi.fn();
    await renderUi(
      <WhatsNewSheet
        open
        onClose={onClose}
        title="What's new"
        doneLabel="OK"
        items={[
          { key: 'a', icon: <svg />, title: 'Test feature A', body: 'Test body A' },
          { key: 'b', icon: <svg />, tone: 'sun', title: 'Test feature B', body: 'Test body B' },
        ]}
      />,
    );
    expect(await screen.findByRole('dialog', { name: "What's new" })).toBeDefined();
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'Test feature A',
      'Test feature B',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
