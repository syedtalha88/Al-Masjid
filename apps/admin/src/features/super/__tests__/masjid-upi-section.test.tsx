// @vitest-environment jsdom
// "UPI IDs shown to donors" (F82, DECISIONS #233 and the note of the review U1, U4, U5): a saved switch-off whose cache
// purge or alerts are missing says so and offers the same call again; the other places with the same ID are named; an ID
// that stays off without a listed person can be allowed again. Fake UPI IDs only.
import type { MasjidUpi } from '@mc/shared/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { superApi } from '../api/super-api.ts';
import { MasjidUpiSection } from '../components/MasjidUpiSection.tsx';

const show = vi.hoisted(() => vi.fn());
vi.mock('../api/super-api.ts', () => ({ superApi: { masjidUpi: vi.fn(), switchUpi: vi.fn(), allowUpi: vi.fn() } }));
vi.mock('../../auth/hooks/use-session.ts', () => ({ useErrorText: () => () => 'msg:error' }));
vi.mock('../../auth/components/StepUpProvider.tsx', () => ({
  StepUpCancelled: class extends Error {},
  useStepUp: () => (call: () => Promise<unknown>) => call(),
}));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', format: { date: () => 'a date' } }),
}));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  // The real ones animate and need `showModal`, which jsdom lacks.
  Sheet: ({ open, children, footer }: { open: boolean; children: React.ReactNode; footer: React.ReactNode }) =>
    open ? (
      <div role="dialog">
        {children}
        {footer}
      </div>
    ) : null,
  Dialog: ({ open, confirmLabel, onConfirm }: { open: boolean; confirmLabel: string; onConfirm: () => void }) =>
    open ? (
      <div role="dialog">
        <button type="button" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

const person = {
  id: 'person-1',
  displayName: 'Test P.',
  vpa: 'person.one@okexample',
  payeeName: 'Test Payee',
  stopped: null,
  alsoShown: [
    { masjidId: 'm2', masjidName: 'Test Masjid Two', personName: 'Other P.' },
    { masjidId: 'm3', masjidName: 'Test Masjid Three', personName: null },
  ],
};
const upi: MasjidUpi = {
  payment: null,
  people: [person],
  blocked: [{ personId: 'person-9', vpa: 'gone.one@okexample', at: '2026-12-23T10:00:00.000Z' }],
};
const press = (name: string, within_: HTMLElement = document.body) => {
  fireEvent.click(within(within_).getByRole('button', { name }));
};

beforeEach(() => {
  vi.mocked(superApi.masjidUpi).mockResolvedValue(upi);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MasjidUpiSection masjidId="m1" />
    </QueryClientProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const stop = async () => {
  await screen.findByText(person.vpa);
  press('msg:upi.stop');
  const sheet = screen.getByRole('dialog');
  fireEvent.change(within(sheet).getByRole('textbox'), { target: { value: 'Reported by a donor' } });
  press('msg:upi.stop', sheet);
};

describe('MasjidUpiSection', () => {
  it('the alerts could not be queued: said, and the same call again until they are', async () => {
    vi.mocked(superApi.switchUpi)
      .mockResolvedValueOnce({ changed: true, cdnPurgeQueued: true, alertsQueued: false })
      .mockResolvedValueOnce({ changed: false, cdnPurgeQueued: true, alertsQueued: true });
    await stop();
    expect(await screen.findByText('msg:upi.alertsFailed')).toBeTruthy();
    expect(show).toHaveBeenLastCalledWith({ message: 'msg:upi.alertsFailed', tone: 'error' });
    press('msg:upi.tryAgain');
    await waitFor(() => {
      expect(screen.queryByText('msg:upi.alertsFailed')).toBeNull();
    });
    const [first, second] = vi.mocked(superApi.switchUpi).mock.calls;
    expect(second).toEqual(first);
    expect(first?.[1]).toBe('Reported by a donor');
  });

  it('both are missing: both are said, with one button', async () => {
    vi.mocked(superApi.switchUpi).mockResolvedValue({ changed: true, cdnPurgeQueued: false, alertsQueued: false });
    await stop();
    expect(await screen.findByText('msg:upi.purgeFailed')).toBeTruthy();
    expect(screen.getByText('msg:upi.alertsFailed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'msg:upi.purgeAgain' })).toBeTruthy();
  });

  it('names the other places that show the same ID', async () => {
    const note = (await screen.findByText('msg:upi.alsoShown')).parentElement;
    expect(
      within(note ?? document.body)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Test Masjid Two · Other P.', 'Test Masjid Three · msg:upi.masjidOwn']);
  });

  it('an ID that stays off can be allowed again', async () => {
    vi.mocked(superApi.allowUpi).mockResolvedValue(undefined);
    await screen.findByText('gone.one@okexample');
    press('msg:upi.allow');
    press('msg:upi.allow', screen.getByRole('dialog'));
    await waitFor(() => {
      expect(show).toHaveBeenLastCalledWith({ message: 'msg:upi.allowed', tone: 'success' });
    });
    expect(superApi.allowUpi).toHaveBeenCalledWith(upi.blocked[0]);
  });
});
