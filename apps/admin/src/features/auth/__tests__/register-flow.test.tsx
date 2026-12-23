// @vitest-environment jsdom
// Review of T9.3 (DECISIONS #236): an applicant who comes back from the mail app finds the code step, also when the first
// question about an already confirmed address had failed and is asked again at that moment.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { RegisterFlow } from '../components/RegisterFlow.tsx';

vi.mock('../api/auth-api.ts', () => ({
  authApi: { registerStatus: vi.fn(), methods: vi.fn(), registerEmailStart: vi.fn(), registerEmailVerify: vi.fn() },
}));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('keeps the code step when the app comes back', async () => {
  vi.mocked(authApi.registerStatus).mockRejectedValue(new Error('no answer'));
  vi.mocked(authApi.methods).mockResolvedValue({ email: true, google: false });
  vi.mocked(authApi.registerEmailStart).mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })}>
      <RegisterFlow />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('msg:login.emailLabel'), { target: { value: 'imam@example.com' } });
  fireEvent.click(screen.getByText('msg:login.sendCode'));
  const code = await screen.findByLabelText('msg:login.codeLabel');
  vi.mocked(authApi.registerStatus).mockReturnValue(new Promise(() => undefined));
  act(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(authApi.registerStatus).toHaveBeenCalledTimes(3); // the first try, its retry, and now
  expect(screen.getByLabelText('msg:login.codeLabel')).toBe(code); // the same field, with what was typed
});
