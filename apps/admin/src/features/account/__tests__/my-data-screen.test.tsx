// @vitest-environment jsdom
// F84 (05 §4, DECISIONS #249) — B21 "My data": the admin's own details; the deletion request asks first, says what it
// means for an owner, needs the step-up and can be taken back; a Super Admin has no such button. Placeholders only.
import type { AdminMyData } from '@mc/shared/contracts';
import { NetworkError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../../auth/api/auth-api.ts';
import { StepUpCancelled } from '../../auth/components/StepUpProvider.tsx';
import { MyDataScreen } from '../components/MyDataScreen.tsx';

const show = vi.hoisted(() => vi.fn());
const stepUp = vi.hoisted(() => vi.fn((call: () => Promise<unknown>) => call()));
vi.mock('../../auth/api/auth-api.ts', () => ({
  authApi: { myData: vi.fn(), requestDeletion: vi.fn(), cancelDeletion: vi.fn() },
}));
vi.mock('../../auth/hooks/use-session.ts', () => ({ useErrorText: () => () => 'msg:error' }));
vi.mock('../../auth/components/StepUpProvider.tsx', () => ({
  StepUpCancelled: class extends Error {},
  StepUpProvider: ({ children }: { children: React.ReactNode }) => children,
  useStepUp: () => stepUp,
}));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', format: { date: () => 'a date', relative: () => 'a while ago' } }),
}));
vi.mock('@mc/ui/navigation', () => ({
  Screen: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  // The real one animates and needs `showModal`, which jsdom lacks.
  Dialog: (props: { open: boolean; body: React.ReactNode; confirmLabel: string; onConfirm: () => void }) =>
    props.open ? (
      <div role="dialog">
        {props.body}
        <button type="button" onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    ) : null,
}));

const DAY = '2026-12-01T10:00:00.000Z';
const mine: AdminMyData = {
  profile: {
    displayName: 'Test Owner',
    role: 'masjid_admin',
    uiLocale: 'en',
    phone: null,
    email: 'owner@example.com',
    createdAt: DAY,
    lastLoginAt: DAY,
  },
  masjids: [{ id: '0192f000-0000-7000-8000-000000000001', name: 'Test Masjid One', role: 'owner', since: DAY }],
  sessions: [{ createdAt: DAY, lastSeenAt: DAY }],
  passkeys: [{ label: 'Test phone', createdAt: DAY }],
  undertakings: [{ version: 'v1', acceptedAt: DAY }],
};
const myData = vi.mocked(authApi.myData);
const request = vi.mocked(authApi.requestDeletion);
const cancel = vi.mocked(authApi.cancelDeletion);

const open = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MyDataScreen />
    </QueryClientProvider>,
  );
};
const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('My data', () => {
  it('shows what is kept, and says so where nothing is saved', async () => {
    myData.mockResolvedValue(mine);
    open();
    expect(await screen.findByText('Test Owner')).toBeTruthy();
    expect(screen.getByText('owner@example.com').getAttribute('dir')).toBe('ltr');
    expect(screen.getByText('Test Masjid One')).toBeTruthy();
    expect(screen.getByText('Test phone')).toBeTruthy();
    // What is kept but not listed is named.
    expect(screen.getByText('msg:myData.alsoKept')).toBeTruthy();
    // No phone number is saved.
    expect(screen.getAllByText('msg:myData.none')).toHaveLength(1);
    cleanup();
    // Without a passkey there is no empty list of logins: the address is the way in.
    myData.mockResolvedValue({ ...mine, passkeys: [] });
    open();
    expect(await screen.findByText('Test Owner')).toBeTruthy();
    expect(screen.queryByText('msg:account.passkeys')).toBeNull();
  });

  it('asks before it sends the request, then shows that it waits, and takes it back', async () => {
    myData.mockResolvedValueOnce(mine);
    myData.mockResolvedValueOnce({ ...mine, deletionRequestedAt: DAY });
    myData.mockResolvedValue(mine);
    request.mockResolvedValue({ requestedAt: DAY });
    cancel.mockResolvedValue(undefined);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'msg:myData.deleteButton' }));
    expect(request).not.toHaveBeenCalled();
    expect(within(screen.getByRole('dialog')).getByText('msg:myData.confirmOwner')).toBeTruthy();

    press('msg:myData.confirmYes');
    expect(await screen.findByText('msg:myData.waiting')).toBeTruthy();
    expect(stepUp).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledWith({ message: 'msg:myData.sent', tone: 'success' });
    expect(screen.queryByRole('dialog')).toBeNull();

    press('msg:myData.keep');
    expect(await screen.findByRole('button', { name: 'msg:myData.deleteButton' })).toBeTruthy();
    expect(cancel).toHaveBeenCalledOnce();
    expect(show).toHaveBeenLastCalledWith({ message: 'msg:myData.kept', tone: 'success' });
  });

  it('after the removal says so, with nothing to ask for or take back', async () => {
    for (const asked of [{}, { deletionRequestedAt: DAY }]) {
      myData.mockResolvedValue({ ...mine, ...asked, masjids: [], removedAt: DAY });
      open();
      expect(await screen.findByText('msg:myData.removed')).toBeTruthy();
      expect(screen.queryAllByRole('button')).toEqual([]);
      cleanup();
    }
  });

  it('removed while the screen was open: "Keep my account" is refused and the screen shows the removal', async () => {
    myData.mockResolvedValueOnce({ ...mine, deletionRequestedAt: DAY });
    myData.mockResolvedValue({ ...mine, masjids: [], deletionRequestedAt: DAY, removedAt: DAY });
    cancel.mockRejectedValue(new NetworkError('failed'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'msg:myData.keep' }));
    expect(await screen.findByText('msg:myData.removed')).toBeTruthy();
    expect(show).toHaveBeenCalledWith({ message: 'msg:error', tone: 'error' });
  });

  it('says nothing when the screen lock is cancelled, and names any other failure', async () => {
    myData.mockResolvedValue({ ...mine, masjids: [] });
    request.mockRejectedValueOnce(new StepUpCancelled());
    request.mockRejectedValueOnce(new NetworkError('failed'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'msg:myData.deleteButton' }));
    // Without a masjid of their own there is no owner to replace.
    expect(screen.queryByText('msg:myData.confirmOwner')).toBeNull();
    press('msg:myData.confirmYes');
    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });
    expect(show).not.toHaveBeenCalled();
    // The question is still open for another try; after a real failure it closes, so that the message can be read.
    press('msg:myData.confirmYes');
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({ message: 'msg:error', tone: 'error' });
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers a Super Admin their data, not the request', async () => {
    myData.mockResolvedValue({ ...mine, profile: { ...mine.profile, role: 'super_admin' }, masjids: [] });
    open();
    expect(await screen.findByText('Test Owner')).toBeTruthy();
    expect(screen.queryByText('msg:myData.deleteTitle')).toBeNull();
    expect(screen.queryByText('msg:myData.masjids')).toBeNull();
  });

  it('offers another try when the data cannot be loaded', async () => {
    myData.mockRejectedValueOnce(new NetworkError('failed'));
    myData.mockResolvedValue(mine);
    open();
    expect(await screen.findByText('msg:error')).toBeTruthy();
    press('msg:appError.retry');
    expect(await screen.findByText('Test Owner')).toBeTruthy();
  });
});
