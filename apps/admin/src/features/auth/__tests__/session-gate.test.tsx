// @vitest-environment jsdom
// T9.3: the login screen appears once, with all its buttons (they used to arrive later and push the page up), and a flow
// whose code did not arrive says so instead of leaving a blank page.
import { ProblemError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { SessionGate } from '../components/SessionGate.tsx';

vi.mock('../api/auth-api.ts', () => ({ authApi: { me: vi.fn(), methods: vi.fn() } }));
vi.mock('../components/RegisterFlow.tsx', () => {
  throw new Error('the file did not arrive');
});
vi.mock('@mc/ui/observability', () => ({ reportError: vi.fn() }));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

const signedOut = () =>
  new ProblemError({ type: 'about:blank', title: 'x', status: 401, code: 'UNAUTHENTICATED' }, undefined);

const open = (path = '/') => {
  window.history.replaceState(null, '', path);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionGate>the app</SessionGate>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('SessionGate', () => {
  it('shows the login screen only when it knows which buttons belong on it', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    let answer: (methods: { email: boolean; google: boolean }) => void = () => undefined;
    vi.mocked(authApi.methods).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    open();
    await vi.waitFor(() => {
      expect(authApi.me).toHaveBeenCalled();
      expect(authApi.methods).toHaveBeenCalled(); // together, not one after the other
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('msg:login.button')).toBeNull();
    answer({ email: true, google: true });
    await screen.findByText('msg:login.button');
    expect(screen.getByText('msg:login.withEmail')).toBeTruthy();
    expect(screen.getByText('msg:login.withGoogle')).toBeTruthy();
  });

  it('offers the screen lock alone when the question about the other ways fails', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    vi.mocked(authApi.methods).mockRejectedValue(new Error('no answer'));
    open();
    await screen.findByText('msg:login.button');
    expect(screen.queryByText('msg:login.withEmail')).toBeNull();
  });

  it('says so when the code of a flow does not arrive', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open('/register');
    await screen.findByText('msg:appError.title');
    expect(screen.getByText('msg:appError.retry')).toBeTruthy();
    quiet.mockRestore();
  });
});
