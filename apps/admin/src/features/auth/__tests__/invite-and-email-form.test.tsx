// @vitest-environment jsdom
// The two small gaps of DECISIONS #232: Enter while a code is being sent or checked must not submit again, and "too many
// tries" on an invite link is not "already used or expired" — that would send the admin off for a new link.
import { ProblemError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { EmailLogin } from '../components/EmailLogin.tsx';
import { InviteFlow } from '../components/InviteFlow.tsx';
import type { EmailLogin as EmailLoginState } from '../hooks/use-email-login.ts';

vi.mock('../api/auth-api.ts', () => ({ authApi: { invite: vi.fn(), methods: vi.fn() } }));
vi.mock('../hooks/use-google-sign-in.ts', () => ({ useGoogleSignIn: () => ({ busy: false, error: null }) }));
vi.mock('../hooks/use-session.ts', () => ({ ME_KEY: ['me'], useErrorText: () => () => 'msg:error' }));
vi.mock('../components/FlowLayout.tsx', () => ({
  FlowLayout: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => (
    <main>
      {children}
      {footer}
    </main>
  ),
}));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('EmailLogin', () => {
  const login = (over: Partial<EmailLoginState>): EmailLoginState => ({
    step: 'email',
    email: 'imam@example.com',
    code: '',
    sentTo: '',
    busy: false,
    error: null,
    setEmail: vi.fn(),
    setCode: vi.fn(),
    restart: vi.fn(),
    send: vi.fn(() => Promise.resolve()),
    verify: vi.fn(() => Promise.resolve()),

    ...over,
  });
  const submit = (state: EmailLoginState) => {
    const { container } = render(<EmailLogin login={state} />);
    const form = container.querySelector('form');
    if (!form) throw new Error('no form');
    fireEvent.submit(form);
  };

  it.each(['email', 'code'] as const)('submits once: nothing while busy (%s step)', (step) => {
    const send = vi.fn(() => Promise.resolve());
    const verify = vi.fn(() => Promise.resolve());
    submit(login({ step, send, verify }));
    expect(send).toHaveBeenCalledTimes(step === 'email' ? 1 : 0);
    expect(verify).toHaveBeenCalledTimes(step === 'code' ? 1 : 0);
    cleanup();
    submit(login({ step, send, verify, busy: true }));
    expect(send.mock.calls.length + verify.mock.calls.length).toBe(1);
  });
});

describe('InviteFlow, a link that does not open', () => {
  const open = (status: number, code: string) => {
    vi.mocked(authApi.invite).mockRejectedValue(
      new ProblemError({ type: 'about:blank', title: code, status, code }, undefined),
    );
    vi.mocked(authApi.methods).mockResolvedValue({ email: false, google: false });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <InviteFlow onDone={vi.fn()} />
      </QueryClientProvider>,
    );
  };
  beforeEach(() => {
    window.history.replaceState(null, '', `/invite#${'a'.repeat(43)}`);
  });

  it('says used or expired for an invalid link, without "Try again"', async () => {
    open(404, 'INVITE_INVALID');
    expect(await screen.findByText('msg:invite.invalidTitle')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says "wait a moment" for too many tries, and tries again on tap', async () => {
    open(429, 'RATE_LIMITED');
    expect(await screen.findByText('msg:invite.limitTitle')).toBeTruthy();
    expect(screen.queryByText('msg:invite.invalidTitle')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'msg:appError.retry' }));
    await vi.waitFor(() => {
      expect(authApi.invite).toHaveBeenCalledTimes(2);
    });
  });

  it('shows any other server problem as an error with "Try again"', async () => {
    open(503, 'UNAVAILABLE');
    expect(await screen.findByText('msg:appError.title')).toBeTruthy();
    expect(screen.getByRole('button')).toBeTruthy();
  });
});
