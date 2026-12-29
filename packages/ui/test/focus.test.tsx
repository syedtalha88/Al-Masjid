// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from '../src/components/Dialog.tsx';
import { focusTitle, reachScrollArea, restoreFocus } from '../src/components/focus.ts';
import { Pager } from '../src/components/Pager.tsx';
import { Sheet } from '../src/components/Sheet.tsx';
import { YouTubeFacade } from '../src/content/VideoCard.tsx';
import { Pressable } from '../src/motion/Pressable.tsx';
import { renderUi } from './render.tsx';

// T9.4 part 2 (DECISIONS #227): the focus is never left on nothing. `e2e/a11y/focus.spec.ts` checks the same in a real
// browser, where `inert`, Tab and the native dialog work; here are the decisions.

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const focused = () => document.activeElement;
/** A tap where the browser leaves the focus alone (Safari). */
const tap = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

/** `chained`: a menu row opens a confirm dialog; else the sheet is rendered only while it is open, as some screens do. */
function Menu({ chained = false }: { readonly chained?: boolean }) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <section data-screen="a">
      <h1 data-screen-title tabIndex={-1}>
        Screen
      </h1>
      <Pressable
        onPress={() => {
          setMenu(true);
        }}
      >
        More
      </Pressable>
      {menu || chained ? (
        <Sheet
          open={menu}
          title="Menu"
          onClose={() => {
            setMenu(false);
          }}
        >
          <Pressable
            onPress={() => {
              setMenu(false);
              if (chained) setConfirm(true);
            }}
          >
            Leave
          </Pressable>
        </Sheet>
      ) : null}
      <Dialog
        open={confirm}
        title="Sure?"
        body="Body"
        confirmLabel="Yes"
        onConfirm={vi.fn()}
        onClose={() => {
          setConfirm(false);
        }}
      />
    </section>
  );
}

describe('sheets and dialogs', () => {
  it('a sheet that is taken away while open gives the focus back to its opener', async () => {
    await renderUi(<Menu />, { reduced: true });
    tap('More');
    await waitFor(() => {
      expect(focused()).toBe(screen.getByRole('heading', { name: 'Menu' }));
    });
    tap('Leave');
    await waitFor(() => {
      expect(focused()).toBe(screen.getByRole('button', { name: 'More' }));
    });
  });

  it('menu → confirm dialog → cancel: back to the button that opened the menu', async () => {
    await renderUi(<Menu chained />, { reduced: true });
    tap('More');
    await screen.findByRole('dialog', { name: 'Menu' });
    tap('Leave');
    await screen.findByRole('dialog', { name: 'Sure?' });
    tap('Cancel');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(focused()).toBe(screen.getByRole('button', { name: 'More' }));
    });
  });
});

describe('restoreFocus / focusTitle', () => {
  it('skips what is gone and falls back to the title of the open screen', () => {
    document.body.innerHTML =
      '<section data-screen="a" inert><h1 data-screen-title tabindex="-1">A</h1></section>' +
      '<section data-screen="b"><h1 data-screen-title tabindex="-1">B</h1></section>';
    restoreFocus([document.createElement('button')]);
    expect(focused()?.textContent).toBe('B');
  });

  it('a screen that still loads holds the focus until its title is there — unless the person moved on', async () => {
    document.body.innerHTML = '<button>x</button><section data-screen="a" tabindex="-1"></section>';
    const section = document.querySelector('section');
    const add = async () => {
      const title = document.createElement('h1');
      title.dataset['screenTitle'] = '';
      title.tabIndex = -1;
      title.textContent = 'Loaded';
      section?.replaceChildren(title);
      await Promise.resolve(); // the observer's microtask
    };
    focusTitle(section);
    expect(focused()).toBe(section);
    await add();
    expect(focused()?.textContent).toBe('Loaded');

    section?.replaceChildren();
    focusTitle(section);
    document.querySelector('button')?.focus();
    await add();
    expect(focused()?.textContent).toBe('x');
  });
});

describe('controls that go away under the finger', () => {
  function Stepper({ gone }: { readonly gone: 'removed' | 'disabled' }) {
    const [pressed, setPressed] = useState(false);
    return (
      <section data-screen="a">
        <h1 data-screen-title tabIndex={-1}>
          Screen
        </h1>
        <Pressable>Previous</Pressable>
        {pressed && gone === 'removed' ? null : (
          <Pressable
            disabled={pressed}
            onPress={() => {
              setPressed(true);
            }}
          >
            Next
          </Pressable>
        )}
      </section>
    );
  }

  it('a tap focuses the button (Safari does not), a removed one hands over to the title', async () => {
    await renderUi(<Stepper gone="removed" />);
    tap('Next');
    await waitFor(() => {
      expect(focused()?.textContent).toBe('Screen');
    });
  });

  it('a stepper at its end hands over to its neighbour', async () => {
    await renderUi(<Stepper gone="disabled" />);
    tap('Next');
    expect(focused()?.textContent).toBe('Previous');
  });

  it('a row that closes its sheet and is disabled with it does not hand over to "Unfollow"', async () => {
    function Rows() {
      const [open, setOpen] = useState(false);
      return (
        <section data-screen="a">
          <Pressable
            onPress={() => {
              setOpen(true);
            }}
          >
            More
          </Pressable>
          <Sheet open={open} title="Menu" closeButton={false} onClose={vi.fn()}>
            <Pressable
              disabled={!open}
              onPress={() => {
                setOpen(false);
              }}
            >
              Move up
            </Pressable>
            <Pressable>Unfollow</Pressable>
          </Sheet>
        </section>
      );
    }
    await renderUi(<Rows />, { reduced: true });
    tap('More');
    await screen.findByRole('dialog', { name: 'Menu' });
    const unfollow = screen.getByRole('button', { name: 'Unfollow' });
    const landed = vi.fn();
    unfollow.addEventListener('focus', landed);
    tap('Move up');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(focused()).toBe(screen.getByRole('button', { name: 'More' }));
    });
    expect(landed).not.toHaveBeenCalled();
  });

  it('a pager moves to the heading of the new page, not on the first render', async () => {
    const pages = (index: number) => (
      <Pager pageCount={2} index={index} onIndexChange={vi.fn()}>
        {(page) => <h1 tabIndex={-1}>{`Page ${String(page)}`}</h1>}
      </Pager>
    );
    const { rerender } = await renderUi(pages(0), { reduced: true });
    expect(focused()).toBe(document.body);
    act(() => {
      rerender(pages(1));
    });
    expect(focused()?.textContent).toBe('Page 1');
  });

  it('the video player takes over from the Play button', async () => {
    await renderUi(<YouTubeFacade title="Test bayan" thumbSrc={null} embedSrc="about:blank" offline={false} />);
    fireEvent.click(screen.getByRole('button'));
    expect(focused()?.tagName).toBe('IFRAME');
  });
});

describe('reachScrollArea (F110)', () => {
  const area = (html: string, content: number) => {
    const node = document.createElement('div');
    node.innerHTML = html;
    Object.defineProperties(node, { scrollHeight: { value: content }, clientHeight: { value: 100 } });
    document.body.append(node);
    return node;
  };

  it('long text without a control becomes a named Tab stop; short text, or text with a control, does not', () => {
    const long = area('<p>Text</p>', 500);
    reachScrollArea(long, 'title');
    expect([long.tabIndex, long.getAttribute('role'), long.getAttribute('aria-labelledby')]).toEqual([
      0,
      'region',
      'title',
    ]);
    for (const other of [area('<p>Text</p>', 100), area('<button>Go</button>', 500)]) {
      reachScrollArea(other, 'title');
      expect(other.hasAttribute('tabindex')).toBe(false);
    }
    expect(() => {
      reachScrollArea(null, 'title');
    }).not.toThrow();
  });

  it('a control that appears later takes over, but never while the text has the focus', () => {
    const node = area('<p>Text</p>', 500);
    reachScrollArea(node, 'title');
    node.focus();
    node.append(document.createElement('button'));
    reachScrollArea(node, 'title');
    expect(node.tabIndex).toBe(0);
    node.blur();
    reachScrollArea(node, 'title');
    expect(node.hasAttribute('role')).toBe(false);
  });
});
