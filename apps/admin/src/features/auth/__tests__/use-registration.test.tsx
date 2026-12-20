// @vitest-environment jsdom
// Demo plan D5e (DECISIONS #199, DECISIONS #201) — the self-registration hook: without a proved address the flow asks for it;
// with one it shows the form; a bad form never reaches the server; a good one is trimmed and sent with the screen's
// language; an expired 30-minute window sends the applicant back to prove the address, keeping what they typed.
import { ProblemError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { checkRegisterForm, mapLinkOf, type RegisterForm, useRegistration } from '../hooks/use-registration.ts';

vi.mock('../api/auth-api.ts', () => ({ authApi: { registerStatus: vi.fn(), register: vi.fn() } }));
vi.mock('../hooks/use-session.ts', () => ({
  useErrorText: () => (error: unknown) => (error instanceof ProblemError ? `err:${error.problem.code}` : 'err'),
}));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'ur' }),
}));

const status = vi.mocked(authApi.registerStatus);
const register = vi.mocked(authApi.register);
const problem = (status: number, code: string) =>
  new ProblemError({ type: 'about:blank', title: code, status, code }, undefined);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

const WORDS = { required: 'R', mapUrl: 'M', phone: 'P' };
const FILLED: RegisterForm = {
  masjidName: ' Masjid Test One ',
  area: 'Test Area',
  city: 'Test City',
  state: 'Test State',
  address: '',
  mapUrl: '',
  applicantName: 'Test Applicant',
  applicantRole: 'imam',
  phone: '98765 43210',
  note: '',
};

/** Types every field of FILLED, one `set` call each (as the screen does). */
function fill(set: ReturnType<typeof useRegistration>['set']) {
  set('masjidName', FILLED.masjidName);
  set('area', FILLED.area);
  set('city', FILLED.city);
  set('state', FILLED.state);
  set('address', FILLED.address);
  set('mapUrl', FILLED.mapUrl);
  set('applicantName', FILLED.applicantName);
  set('applicantRole', FILLED.applicantRole);
  set('phone', FILLED.phone);
  set('note', FILLED.note);
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('checkRegisterForm', () => {
  it('names each missing or wrong field', () => {
    const empty = { ...FILLED, masjidName: ' ', city: '', applicantRole: null, phone: '12345' };
    expect(checkRegisterForm(empty, WORDS)).toEqual({
      masjidName: 'R',
      city: 'R',
      applicantRole: 'R',
      phone: 'P',
    });
    expect(checkRegisterForm({ ...FILLED, mapUrl: 'https://example.com/x' }, WORDS)).toEqual({ mapUrl: 'M' });
    expect(checkRegisterForm({ ...FILLED, mapUrl: 'https://maps.app.goo.gl/abc' }, WORDS)).toEqual({});
    // DECISIONS #211: a phone's Share button copies the place's name before the link.
    expect(
      checkRegisterForm({ ...FILLED, mapUrl: 'Masjid-e-Noor\nTolichowki\nhttps://maps.app.goo.gl/abc' }, WORDS),
    ).toEqual({});
    expect(mapLinkOf('Masjid-e-Noor https://maps.app.goo.gl/abc.')).toBe('https://maps.app.goo.gl/abc');
    expect(mapLinkOf('  no link ')).toBe('no link');
  });
});

describe('useRegistration', () => {
  it('asks for the address until the server holds a proved one', async () => {
    status.mockResolvedValue({ email: null });
    const { result } = renderHook(() => useRegistration(), { wrapper });
    await waitFor(() => {
      expect(result.current.status.isSuccess).toBe(true);
    });
    expect(result.current.step).toBe('prove');
  });

  it('checks the form first, then sends it trimmed with the screen language', async () => {
    status.mockResolvedValue({ email: 'imam@example.com' });
    register.mockResolvedValue({ id: 'r1' });
    const { result } = renderHook(() => useRegistration(), { wrapper });
    await waitFor(() => {
      expect(result.current.step).toBe('form');
    });

    await act(() => result.current.submit());
    expect(register).not.toHaveBeenCalled();
    expect(result.current.errors.masjidName).toBe('msg:register.required');

    act(() => {
      fill(result.current.set);
    });
    expect(result.current.errors).toEqual({});
    await act(() => result.current.submit());
    expect(register).toHaveBeenCalledWith({
      masjidName: 'Masjid Test One',
      area: 'Test Area',
      city: 'Test City',
      state: 'Test State',
      address: '',
      applicantName: 'Test Applicant',
      applicantRole: 'imam',
      phone: '98765 43210',
      uiLocale: 'ur',
    });
    expect(result.current).toMatchObject({ step: 'sent', sentTo: 'imam@example.com', error: null });
  });

  it('goes back to proving the address when the 30 minutes ran out, keeping the form', async () => {
    status.mockResolvedValue({ email: 'imam@example.com' });
    register.mockRejectedValue(problem(401, 'REGISTRATION_EXPIRED'));
    const { result } = renderHook(() => useRegistration(), { wrapper });
    await waitFor(() => {
      expect(result.current.step).toBe('form');
    });
    act(() => {
      fill(result.current.set);
    });
    status.mockResolvedValue({ email: null });
    await act(() => result.current.submit());
    await waitFor(() => {
      expect(result.current.step).toBe('prove');
    });
    expect(result.current.error).toBe('err:REGISTRATION_EXPIRED');
    expect(result.current.form.masjidName).toBe(' Masjid Test One ');
  });
});
