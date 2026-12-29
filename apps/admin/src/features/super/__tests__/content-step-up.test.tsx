// @vitest-environment jsdom
// C8 and C9 (DECISIONS #266): verifying an entry, changing what it says and changing a template go through the step-up;
// closing the step-up is no error; new tags alone don't touch what a dhikr says, so they need none.
import type { SuperLibraryEntry, SuperTemplate } from '@mc/shared/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Route as EntryRoute } from '../../../routes/super.library.$id.tsx';
import { Route as TemplateRoute } from '../../../routes/super.templates.$key.tsx';
import { StepUpCancelled } from '../../auth/components/StepUpProvider.tsx';
import { superApi } from '../api/super-api.ts';
import { LibraryDetailsSheet } from '../components/LibraryDetailsSheet.tsx';

const show = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn<(call: () => Promise<unknown>) => Promise<unknown>>());
vi.mock('../api/super-api.ts', () => ({
  superApi: {
    libraryEntry: vi.fn(),
    verifyLibraryEntry: vi.fn(),
    updateLibraryEntry: vi.fn(),
    template: vi.fn(),
    updateTemplate: vi.fn(),
  },
}));
vi.mock('../../auth/hooks/use-session.ts', () => ({ useErrorText: () => () => 'msg:error' }));
vi.mock('../../auth/components/StepUpProvider.tsx', () => ({
  StepUpCancelled: class extends Error {},
  useStepUp: () => run,
}));
vi.mock('../components/SuperFrame.tsx', () => ({
  SuperFrame: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../components/TemplateForm.tsx', () => ({ iconOf: (icon: string) => icon, TemplateForm: () => null }));
vi.mock('@mc/i18n/react', () => ({
  Bdi: ({ children }: { children: ReactNode }) => <bdi>{children}</bdi>,
  useLocale: () => ({ format: { date: () => 'date' } }),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@mc/ui/navigation', () => ({ useScreen: () => ({ params: { id: 'e1', key: 'test_template' } }) }));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  ArabicText: () => null,
  FreeText: () => null,
  Dialog: () => null,
  // The real one needs `showModal`.
  Sheet: ({ open, children, footer }: { open: boolean; children: ReactNode; footer: ReactNode }) =>
    open ? (
      <div role="dialog">
        {children}
        {footer}
      </div>
    ) : null,
}));

const ENTRY: SuperLibraryEntry = {
  id: 'e1',
  kind: 'dhikr',
  status: 'draft',
  arabic: 'نَصٌّ تجريبي للعرض فقط',
  transliteration: {},
  translation: { en: 'Sample' },
  reference: 'DEV-SAMPLE-1',
  sourceName: 'Development fixture',
  sourceLicense: 'N/A',
  tags: ['sabr'],
  repeat: 33,
  occasions: ['morning'],
  importBatchId: 'b1',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const four = (text: string) => ({ en: text, hi: text, ur: text, te: text });
const TEMPLATE: SuperTemplate = {
  key: 'test_template',
  category: 'general',
  icon: 'megaphone',
  isImportantDefault: false,
  title: four('Test'),
  body: four('Test'),
  params: [],
  status: 'draft',
  translationReviewed: true,
  system: false,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const open = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
const page = (route: { options: { component?: unknown } }) => {
  const Page = route.options.component as ComponentType; // set in both route files
  return open(<Page />);
};
const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

beforeEach(() => {
  run.mockImplementation((call) => call());
  vi.mocked(superApi.libraryEntry).mockResolvedValue({ entry: ENTRY });
  vi.mocked(superApi.verifyLibraryEntry).mockResolvedValue({ entry: ENTRY });
  vi.mocked(superApi.updateLibraryEntry).mockResolvedValue({ entry: ENTRY });
  vi.mocked(superApi.template).mockResolvedValue({ template: TEMPLATE });
  vi.mocked(superApi.updateTemplate).mockResolvedValue({ template: TEMPLATE });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('C8 verify', () => {
  const verify = async () => {
    page(EntryRoute);
    fireEvent.click(await screen.findByRole('button', { name: 'library.verify' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'library.verifier' }), { target: { value: 'Test Reviewer' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'library.verify' }).at(-1) as HTMLElement); // the sheet's
  };

  it('goes through the step-up', async () => {
    await verify();
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({ message: 'library.verified', tone: 'success' });
    });
    expect(run).toHaveBeenCalledOnce();
    expect(superApi.verifyLibraryEntry).toHaveBeenCalledWith('e1', 'Test Reviewer');
  });

  it('a closed step-up is no error, and the sheet stays', async () => {
    run.mockRejectedValue(new StepUpCancelled());
    await verify();
    await waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    expect(show).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('C8 "Edit details"', () => {
  const sheet = () => open(<LibraryDetailsSheet entry={ENTRY} open onClose={vi.fn()} />);

  it('sends new tags alone, without what the dhikr says', async () => {
    sheet();
    fireEvent.change(screen.getByRole('textbox', { name: /library\.tags/ }), { target: { value: 'sabr shukr' } });
    press('library.saveDetails');
    await waitFor(() => {
      expect(superApi.updateLibraryEntry).toHaveBeenCalledWith('e1', { tags: ['sabr', 'shukr'] });
    });
  });

  it('sends a changed count through the step-up; another error is shown', async () => {
    run.mockImplementationOnce((call) => call().then(() => Promise.reject(new Error('refused'))));
    sheet();
    fireEvent.change(screen.getByRole('textbox', { name: /library\.repeatLabel/ }), { target: { value: '' } });
    press('library.saveDetails');
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({ message: 'msg:error', tone: 'error' });
    });
    expect(superApi.updateLibraryEntry).toHaveBeenCalledWith('e1', { tags: ['sabr'], repeat: null });
  });
});

describe('C9 activate', () => {
  it('goes through the step-up; closing it is no error', async () => {
    run.mockRejectedValueOnce(new StepUpCancelled());
    page(TemplateRoute);
    fireEvent.click(await screen.findByRole('button', { name: 'templates.activate' }));
    await waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    expect(show).not.toHaveBeenCalled();
    press('templates.activate');
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({ message: 'templates.activated', tone: 'success' });
    });
    expect(superApi.updateTemplate).toHaveBeenCalledWith('test_template', { status: 'active' });
  });
});
