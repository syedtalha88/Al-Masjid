// @vitest-environment jsdom
// C2 "Ruqyah and contacts" (F83, DECISIONS #270): removing one asks for a category first, sends it with the note through
// the step-up; a cache that could not be cleared can be cleared again with the same call; closing the step-up is no error.
// Fake names and numbers only (10 §Fixtures).
import type { SuperSections } from '@mc/shared/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, Context, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Route } from '../../../routes/super.masjids.$id.sections.tsx';
import { StepUpCancelled } from '../../auth/components/StepUpProvider.tsx';
import { superApi } from '../api/super-api.ts';

const show = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn<(call: () => Promise<unknown>) => Promise<unknown>>());
/** As in the app: only what SuperFrame holds has the step-up; the screen itself does not. */
const InFrame = vi.hoisted(() => ({ context: null as Context<boolean> | null }));
vi.mock('../api/super-api.ts', () => ({
  superApi: {
    masjid: () => Promise.resolve({ masjid: { name: 'Test Masjid' } }),
    sections: vi.fn(),
    removeSection: vi.fn(),
    legalOrders: vi.fn(),
  },
}));
vi.mock('../../auth/hooks/use-session.ts', () => ({ useErrorText: () => () => 'msg:error' }));
vi.mock('../../auth/components/StepUpProvider.tsx', async () => {
  const { createContext, useContext } = await import('react');
  const context = createContext(false);
  InFrame.context = context;
  return {
    StepUpCancelled: class extends Error {},
    useStepUp: () => {
      if (!useContext(context)) throw new Error('useStepUp() outside SuperFrame');
      return run;
    },
  };
});
vi.mock('../components/SuperFrame.tsx', () => ({
  SuperFrame: ({ children }: { children: ReactNode }) =>
    InFrame.context ? <InFrame.context.Provider value>{children}</InFrame.context.Provider> : null,
}));
vi.mock('@mc/i18n/react', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@mc/ui/navigation', () => ({ useScreen: () => ({ params: { id: 'm1' } }) }));
vi.mock('@mc/ui/content', () => ({
  RuqyahCard: ({ entry }: { entry: { title: string } }) => <p>{entry.title}</p>,
  IlmContactCard: ({ contact }: { contact: { name: string } }) => <p>{contact.name}</p>,
}));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  // The real ones animate and need `showModal`, which jsdom lacks.
  Select: ({ value, onChange }: { value: string | null; onChange: (value: string) => void }) => (
    <button
      type="button"
      onClick={() => {
        onChange('private_info');
      }}
    >{`category:${value ?? 'none'}`}</button>
  ),
  Dialog: (props: { open: boolean; body: ReactNode; confirmLabel: string; onConfirm: () => void }) =>
    props.open ? (
      <div role="dialog">
        {props.body}
        <button type="button" onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    ) : null,
}));

const SECTIONS: SuperSections = {
  ruqyah: [{ id: 'r1', category: 'general', source: 'audio', title: 'Sample recording — test only' }],
  contacts: [{ id: 'c1', name: 'Test Contact', whatsapp: '+910000000009', audience: 'sisters' }],
};
const REMOVE = 'reports.remove ★';

const open = async (name: string) => {
  const text = await screen.findByText(name);
  const row = text.closest('li');
  if (!row) throw new Error('no row');
  fireEvent.click(within(row).getByRole('button', { name: REMOVE }));
  return within(screen.getByRole('dialog'));
};

beforeEach(() => {
  run.mockImplementation((call) => call());
  vi.mocked(superApi.sections).mockResolvedValue(SECTIONS);
  const Screen = Route.options.component as ComponentType; // set by `createFileRoute`
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Screen />
    </QueryClientProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Ruqyah and contacts of a masjid', () => {
  it('says it is final, needs a category, and sends it with the note', async () => {
    vi.mocked(superApi.removeSection).mockResolvedValue({ cdnPurgeQueued: true });
    const dialog = await open('Test Contact');
    dialog.getByText('sections.removeBody');
    fireEvent.click(dialog.getByRole('button', { name: REMOVE }));
    expect(superApi.removeSection).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'category:none' }));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: ' Placeholder ' } });
    fireEvent.click(dialog.getByRole('button', { name: REMOVE }));
    await waitFor(() => {
      expect(superApi.removeSection).toHaveBeenCalledWith('contact', 'c1', {
        category: 'private_info',
        note: 'Placeholder',
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(show).toHaveBeenCalledWith({ message: 'reports.removed', tone: 'success' });
    // The next one starts empty.
    const next = await open('Sample recording — test only');
    next.getByRole('button', { name: 'category:none' });
  });

  it('a cache that could not be cleared: the same call again', async () => {
    vi.mocked(superApi.removeSection)
      .mockResolvedValueOnce({ cdnPurgeQueued: false })
      .mockResolvedValueOnce({ cdnPurgeQueued: true });
    const dialog = await open('Sample recording — test only');
    fireEvent.click(dialog.getByRole('button', { name: 'category:none' }));
    fireEvent.click(dialog.getByRole('button', { name: REMOVE }));
    fireEvent.click(await screen.findByRole('button', { name: 'reports.clearCache' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'reports.clearCache' })).toBeNull();
    });
    expect(vi.mocked(superApi.removeSection).mock.calls).toEqual([
      ['ruqyah', 'r1', { category: 'private_info' }],
      ['ruqyah', 'r1', { category: 'private_info' }],
    ]);
  });

  it('closing the step-up is no error and removes nothing', async () => {
    run.mockRejectedValue(new StepUpCancelled());
    const dialog = await open('Test Contact');
    fireEvent.click(dialog.getByRole('button', { name: 'category:none' }));
    fireEvent.click(dialog.getByRole('button', { name: REMOVE }));
    await waitFor(() => {
      expect(run).toHaveBeenCalled();
    });
    expect(show).not.toHaveBeenCalled();
    expect(superApi.removeSection).not.toHaveBeenCalled();
  });
});
