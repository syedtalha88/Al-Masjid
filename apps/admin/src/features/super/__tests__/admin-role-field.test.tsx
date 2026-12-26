// @vitest-environment jsdom
// The role in the person's sheet (F119): nothing to save until another role is chosen; a refusal stays readable in the sheet and
// asks for the list again; a step-up that was closed is no error.
import type { SuperAdminRow } from '@mc/shared/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StepUpCancelled } from '../../auth/components/StepUpProvider.tsx';
import { superApi } from '../api/super-api.ts';
import { AdminRoleField } from '../components/AdminRoleField.tsx';

const show = vi.hoisted(() => vi.fn());
/** The step-up: every save must go through it. */
const run = vi.hoisted(() => vi.fn<(call: () => Promise<unknown>) => Promise<unknown>>());
vi.mock('../api/super-api.ts', () => ({ superApi: { changeRole: vi.fn() } }));
vi.mock('../../auth/hooks/use-session.ts', () => ({ useErrorText: () => () => 'msg:error' }));
vi.mock('../../auth/components/StepUpProvider.tsx', () => ({
  StepUpCancelled: class extends Error {},
  useStepUp: () => run,
}));
vi.mock('@mc/i18n/react', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  // The real one opens a sheet, which needs `showModal`.
  Select: ({
    label,
    value,
    onChange,
    options,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    options: readonly { value: string; label: string }[];
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

const person = (role: SuperAdminRow['role']): SuperAdminRow => ({
  id: 'a1',
  displayName: 'Test Admin',
  role,
  status: 'active',
  uiLocale: 'en',
  hasPhone: false,
});
const onSaved = vi.fn();
const onRefused = vi.fn();
const open = (role: SuperAdminRow['role']) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AdminRoleField admin={person(role)} masjidId="m1" onSaved={onSaved} onRefused={onRefused} />
    </QueryClientProvider>,
  );
const choose = (role: SuperAdminRow['role']) => {
  fireEvent.change(screen.getByRole('combobox', { name: 'admin.role' }), { target: { value: role } });
};
const save = () => screen.queryByRole('button', { name: 'admin.saveRole' });

beforeEach(() => {
  run.mockImplementation((call) => call());
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('AdminRoleField', () => {
  it('has nothing to save for the role they have; another one says what it allows and is saved', async () => {
    vi.mocked(superApi.changeRole).mockResolvedValue(undefined);
    open('member');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(save()).toBeNull();
    choose('editor');
    expect(screen.getByText('admin.roleHints.editor')).toBeTruthy();
    choose('member');
    expect(save()).toBeNull();
    choose('owner');
    fireEvent.click(save() ?? document.body);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(run).toHaveBeenCalledOnce();
    expect(superApi.changeRole).toHaveBeenCalledWith('a1', 'm1', 'owner');
    expect(show).toHaveBeenCalledWith({ message: 'admin.roleChanged', tone: 'success' });
  });

  it('says what happens to an owner’s UPI request; a refusal stays until another role is chosen', async () => {
    vi.mocked(superApi.changeRole).mockRejectedValue(new Error('LAST_OWNER'));
    open('owner');
    choose('member');
    expect(screen.getByText('admin.roleHints.member admin.roleFromOwner')).toBeTruthy();
    fireEvent.click(save() ?? document.body);
    expect((await screen.findByRole('alert')).textContent).toBe('msg:error');
    expect(onRefused).toHaveBeenCalledOnce();
    expect(onSaved).not.toHaveBeenCalled();
    choose('editor');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a closed step-up is no error, and nothing is sent', async () => {
    run.mockRejectedValue(new StepUpCancelled());
    open('editor');
    choose('owner');
    fireEvent.click(save() ?? document.body);
    await waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    await waitFor(() => {
      expect(save()?.hasAttribute('disabled')).toBe(false);
    });
    expect(superApi.changeRole).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onRefused).not.toHaveBeenCalled();
  });
});
